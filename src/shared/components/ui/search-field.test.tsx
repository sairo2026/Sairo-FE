// @vitest-environment jsdom
import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { submittedTerm } from "@/shared/hooks/use-entity-search";
import { SearchField } from "./search-field";

const onAutoSearch = vi.fn();
const onSearch = vi.fn();

function Harness() {
  const [value, setValue] = useState("");
  return (
    <>
      <SearchField
        value={value}
        onValueChange={setValue}
        onSearch={() => onSearch(value)}
        onAutoSearch={onAutoSearch}
      />
      <button onClick={() => setValue("")}>초기화</button>
    </>
  );
}

const input = () => screen.getByRole("searchbox");
function type(value: string, isComposing = false) {
  const event = createEvent.input(input(), { target: { value } });
  Object.defineProperty(event, "isComposing", { value: isComposing });
  fireEvent(input(), event);
}
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  onAutoSearch.mockClear();
  onSearch.mockClear();
  render(<Harness />);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("목록 검색창 자동 검색", () => {
  it("두 글자부터 입력이 멈춘 뒤 한 번만 찾는다", () => {
    type("국");
    wait(1_000);
    expect(onAutoSearch).not.toHaveBeenCalled();
    type("국민");
    wait(200);
    type("국민대");
    wait(299);
    expect(onAutoSearch).not.toHaveBeenCalled();
    wait(1);
    expect(onAutoSearch.mock.calls).toEqual([["국민대"]]);
  });

  it("한글 조합이 끝나기를 기다리지 않고 완성된 글자까지로 찾는다", () => {
    type("국민", true);
    wait(300);
    expect(onAutoSearch.mock.calls).toEqual([["국민"]]);
    fireEvent.compositionEnd(input());
    wait(300);
    expect(onAutoSearch).toHaveBeenCalledTimes(1);
    type("국민대", true);
    wait(100);
    type("국민대ㅎ", true);
    wait(300);
    expect(onAutoSearch.mock.calls).toEqual([["국민"], ["국민대"]]);
    fireEvent.compositionEnd(input());
    wait(1_000);
    expect(onAutoSearch).toHaveBeenCalledTimes(2);
    // 낱자음만 남긴 채 조합을 끝내도 아무것도 찾지 못하는 말로 보내지 않는다.
    type("국민대ㅎ");
    wait(300);
    expect(onAutoSearch).toHaveBeenLastCalledWith("국민대");
  });

  it("완성된 말이 아직 한 글자면 글자가 끝나기를 기다린다", () => {
    type("국ㅁ", true);
    wait(1_000);
    expect(onAutoSearch).not.toHaveBeenCalled();
    type("국민", true);
    wait(300);
    expect(onAutoSearch.mock.calls).toEqual([["국민"]]);
  });

  it("쓰다 만 낱자음이 남아도 한 글자 안내는 완성된 말을 기준으로 보인다", () => {
    type("국ㅁ");
    expect(screen.getByText(/한 글자로 찾으려면 검색을 눌러 주세요/)).toBeTruthy();
    expect(submittedTerm("국민ㄷ")).toBe("국민");
    expect(submittedTerm("ㄱ")).toBe("ㄱ");
  });

  it("Enter는 바로 찾고 예약한 검색을 다시 보내지 않으며, 조합을 끝내는 Enter는 막는다", () => {
    type("국민");
    const composing = createEvent.keyDown(input(), { key: "Enter", isComposing: true });
    fireEvent(input(), composing);
    expect(composing.defaultPrevented).toBe(true);
    fireEvent.submit(screen.getByRole("search"));
    expect(onSearch.mock.calls).toEqual([["국민"]]);
    wait(1_000);
    expect(onAutoSearch).not.toHaveBeenCalled();
  });

  it("찾던 말을 한 글자만 남기면 이전 검색을 풀고, 한 글자로 찾는 방법을 안내한다", () => {
    const hint = /한 글자로 찾으려면 검색을 눌러 주세요/;
    type("국민");
    wait(300);
    expect(onAutoSearch.mock.calls).toEqual([["국민"]]);
    expect(screen.queryByText(hint)).toBeNull();
    type("국");
    expect(screen.getByText(hint)).toBeTruthy();
    wait(299);
    expect(onAutoSearch).toHaveBeenCalledTimes(1);
    wait(1);
    expect(onAutoSearch.mock.calls).toEqual([["국민"], [""]]);
    type("군");
    wait(1_000);
    expect(onAutoSearch).toHaveBeenCalledTimes(2);
    fireEvent.submit(screen.getByRole("search"));
    expect(onSearch.mock.calls).toEqual([["군"]]);
    expect(screen.queryByText(hint)).toBeNull();
    type("굴");
    wait(300);
    expect(onAutoSearch.mock.calls).toEqual([["국민"], [""], [""]]);
  });

  it("모두 지우면 바로 빈 검색어로 되돌리고, 밖에서 초기화하면 예약한 검색을 버린다", () => {
    type("국민");
    type("");
    expect(onAutoSearch.mock.calls).toEqual([[""]]);
    type("국민");
    fireEvent.click(screen.getByRole("button", { name: "초기화" }));
    wait(1_000);
    expect(onAutoSearch).toHaveBeenCalledTimes(1);
  });
});

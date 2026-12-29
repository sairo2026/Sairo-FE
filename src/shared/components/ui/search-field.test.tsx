// @vitest-environment jsdom
import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

  it("한글 조합 중에는 완성된 글자까지만 찾고, 미완성 글자는 조합이 끝난 뒤 찾는다", () => {
    type("국민", true);
    wait(300);
    expect(onAutoSearch.mock.calls).toEqual([["국민"]]);
    fireEvent.compositionEnd(input());
    wait(300);
    expect(onAutoSearch).toHaveBeenCalledTimes(1);
    type("국민ㄷ", true);
    wait(1_000);
    expect(onAutoSearch).toHaveBeenCalledTimes(1);
    fireEvent.compositionEnd(input());
    wait(300);
    expect(onAutoSearch).toHaveBeenLastCalledWith("국민ㄷ");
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

// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useUnsavedChangesGuard } from "./use-unsaved-changes-guard";

afterEach(() => cleanup());

function Harness({ enabled = true }: { enabled?: boolean }) {
  const [text, setText] = useState("");
  const { isDirty: dirty, markSaved } = useUnsavedChangesGuard({ text }, enabled);
  return (
    <div>
      <input aria-label="입력" value={text} onChange={(event) => setText(event.target.value)} />
      <span data-testid="dirty">{String(dirty)}</span>
      <button type="button" onClick={() => markSaved({ text })}>
        저장 성공
      </button>
    </div>
  );
}

function leave(): BeforeUnloadEvent {
  const event = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
  window.dispatchEvent(event);
  return event;
}

describe("저장하지 않은 입력 보호", () => {
  it("처음 값 그대로면 떠나려 해도 막지 않는다", () => {
    render(<Harness />);
    expect(leave().defaultPrevented).toBe(false);
  });

  it("값이 바뀌면 떠나기 전에 확인을 요구하고, 원래 값으로 돌리면 해제한다", () => {
    const { getByLabelText, getByTestId } = render(<Harness />);
    const input = getByLabelText("입력") as HTMLInputElement;
    const set = (value: string) =>
      act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    set("김중개");
    expect(getByTestId("dirty").textContent).toBe("true");
    expect(leave().defaultPrevented).toBe(true);
    set("");
    expect(getByTestId("dirty").textContent).toBe("false");
    expect(leave().defaultPrevented).toBe(false);
  });

  it("서버 저장에 성공하면 저장한 값이 새 기준이 되어 떠나도 막지 않고, 이후 바꾸면 다시 막는다", () => {
    const { getByLabelText, getByText, getByTestId } = render(<Harness />);
    const input = getByLabelText("입력") as HTMLInputElement;
    const set = (value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
          input,
          value,
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    set("김중개");
    expect(leave().defaultPrevented).toBe(true);
    act(() => getByText("저장 성공").click());
    expect(getByTestId("dirty").textContent).toBe("false");
    expect(leave().defaultPrevented).toBe(false);
    set("김중개2");
    expect(leave().defaultPrevented).toBe(true);
  });

  it("경고가 켜진 상태에서 화면을 닫아도 리스너를 거둔다", () => {
    const { getByLabelText, unmount } = render(<Harness />);
    const input = getByLabelText("입력") as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "a");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(leave().defaultPrevented).toBe(true);
    unmount();
    expect(leave().defaultPrevented).toBe(false);
  });

  it("끄면 값이 바뀌어도 막지 않고, 화면을 닫으면 리스너를 거둔다", () => {
    const { getByLabelText, unmount } = render(<Harness enabled={false} />);
    const input = getByLabelText("입력") as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "a");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(leave().defaultPrevented).toBe(false);
    unmount();
    expect(leave().defaultPrevented).toBe(false);
  });
});

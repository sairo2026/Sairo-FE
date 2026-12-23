// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useUnsavedChangesGuard } from "./use-unsaved-changes-guard";

afterEach(() => cleanup());

function Harness({ enabled = true }: { enabled?: boolean }) {
  const [text, setText] = useState("");
  const dirty = useUnsavedChangesGuard({ text }, enabled);
  return (
    <div>
      <input aria-label="입력" value={text} onChange={(event) => setText(event.target.value)} />
      <span data-testid="dirty">{String(dirty)}</span>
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

// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Modal } from "./modal";

afterEach(cleanup);

function scrollBodyOf(dialog: HTMLElement): HTMLElement {
  const body = dialog.querySelector<HTMLElement>(".overflow-y-auto");
  if (!body) throw new Error("스크롤 본문이 없습니다");
  return body;
}

describe("높이가 제한된 대화상자의 스크롤 안내", () => {
  it("입력 대화상자 본문 아래에 내용이 더 있으면 안내를 띄우고 맨 아래에서 감춘다", () => {
    render(
      <Modal isOpen size="form" title="업무 수정" onClose={() => {}}>
        <p>긴 입력 양식</p>
      </Modal>,
    );
    const body = scrollBodyOf(screen.getByRole("dialog", { name: "업무 수정" }));
    Object.defineProperty(body, "scrollHeight", { configurable: true, value: 900 });
    Object.defineProperty(body, "clientHeight", { configurable: true, value: 400 });
    act(() => {
      body.scrollTop = 0;
      body.dispatchEvent(new Event("scroll"));
    });
    const hint = screen.getByTestId("more-below-hint");
    expect(hint.getAttribute("aria-hidden")).toBe("true");
    expect(hint.getAttribute("data-visible")).toBe("true");
    act(() => {
      body.scrollTop = 500;
      body.dispatchEvent(new Event("scroll"));
    });
    expect(screen.getByTestId("more-below-hint").getAttribute("data-visible")).toBe("false");
  });

  it("높이 제한이 없는 기본 대화상자에는 안내를 두지 않는다", () => {
    render(
      <Modal isOpen title="확인" onClose={() => {}}>
        <p>짧은 안내</p>
      </Modal>,
    );
    expect(screen.queryByTestId("more-below-hint")).toBeNull();
  });
});

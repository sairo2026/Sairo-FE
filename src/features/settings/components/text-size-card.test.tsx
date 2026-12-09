// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEXT_SIZE_ATTRIBUTE, TEXT_SIZE_STORAGE_KEY, applyTextSize } from "@/shared/lib/text-size";
import { TextSizeCard } from "./text-size-card";

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute(TEXT_SIZE_ATTRIBUTE);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function radio(name: string) {
  return screen.getByRole("radio", { name }) as HTMLInputElement;
}

describe("글자 크기 설정 카드", () => {
  it("처음에는 보통이 선택돼 있다", () => {
    render(<TextSizeCard />);
    expect(radio("보통").checked).toBe(true);
    expect(radio("크게").checked).toBe(false);
    expect(radio("아주 크게").checked).toBe(false);
  });

  it("고르면 화면에 적용하고 이 기기에 저장한다", async () => {
    render(<TextSizeCard />);
    await userEvent.click(radio("크게"));
    expect(radio("크게").checked).toBe(true);
    expect(document.documentElement.getAttribute(TEXT_SIZE_ATTRIBUTE)).toBe("large");
    expect(window.localStorage.getItem(TEXT_SIZE_STORAGE_KEY)).toBe("large");
    expect(screen.getByRole("status").textContent).toContain("'크게'");

    await userEvent.click(radio("아주 크게"));
    expect(document.documentElement.getAttribute(TEXT_SIZE_ATTRIBUTE)).toBe("xlarge");
    expect(window.localStorage.getItem(TEXT_SIZE_STORAGE_KEY)).toBe("xlarge");
  });

  it("보통으로 되돌리면 속성과 저장값을 지운다", async () => {
    render(<TextSizeCard />);
    await userEvent.click(radio("크게"));
    await userEvent.click(radio("보통"));
    expect(document.documentElement.hasAttribute(TEXT_SIZE_ATTRIBUTE)).toBe(false);
    expect(window.localStorage.getItem(TEXT_SIZE_STORAGE_KEY)).toBeNull();
  });

  it("새로 열어도 저장한 값이 선택돼 있다", async () => {
    const first = render(<TextSizeCard />);
    await userEvent.click(radio("아주 크게"));
    first.unmount();
    render(<TextSizeCard />);
    expect(radio("아주 크게").checked).toBe(true);
  });

  it("잘못 저장된 값이 있으면 보통으로 복구해 보여 준다", () => {
    window.localStorage.setItem(TEXT_SIZE_STORAGE_KEY, "gigantic");
    render(<TextSizeCard />);
    expect(radio("보통").checked).toBe(true);
    applyTextSize("normal");
    expect(document.documentElement.hasAttribute(TEXT_SIZE_ATTRIBUTE)).toBe(false);
  });

  it("저장소를 쓸 수 없으면 지금 화면에만 적용된다고 알린다", async () => {
    vi.spyOn(Object.getPrototypeOf(window.localStorage), "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    render(<TextSizeCard />);
    await userEvent.click(radio("크게"));
    expect(document.documentElement.getAttribute(TEXT_SIZE_ATTRIBUTE)).toBe("large");
    expect(screen.getByRole("status").textContent).toContain("저장할 수 없어");
  });
});

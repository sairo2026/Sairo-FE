// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import Link from "next/link";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileTabBar, type MobileTabBarProps } from "./mobile-tab-bar";

const PROPS: MobileTabBarProps = {
  tabs: [
    { key: "home", label: "홈", href: "/home" },
    { key: "properties", label: "매물", href: "/properties" },
  ],
  work: [{ key: "contracts", label: "계약 관리", href: "/contracts" }],
  manage: [{ key: "settlements", label: "월말결산", href: "/settlements" }],
  activeKey: "home",
};

const FULL_HEIGHT = 740;

function resizeTo(height: number) {
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

function bar() {
  return document.querySelector("[data-mobile-tab-bar]")?.getAttribute("data-mobile-tab-bar");
}

beforeEach(() => {
  Object.defineProperty(window, "innerHeight", { configurable: true, value: FULL_HEIGHT });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("하단 탭", () => {
  it("현재 탭을 알리고 넓은 화면에서는 숨긴다", () => {
    render(<MobileTabBar {...PROPS} />);
    const nav = screen.getByRole("navigation", { name: "하단 메뉴" });
    expect(nav.className).toContain("lg:hidden");
    expect(nav.className).toContain("safe-area-inset-bottom");
    expect(within(nav).getByRole("link", { name: "홈" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "매물" }).getAttribute("aria-current")).toBeNull();
  });

  it("더보기에서 업무는 바로 보이고 관리 메뉴는 접혀 있다", () => {
    render(<MobileTabBar {...PROPS} />);
    fireEvent.click(screen.getByRole("button", { name: "더보기" }));
    const sheet = screen.getByRole("dialog", { name: "더보기" });
    expect(within(sheet).getByRole("link", { name: "계약 관리" })).toBeTruthy();
    expect(sheet.querySelector("details")?.open).toBe(false);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("관리 화면에 있거나 이용이 제한된 상태면 관리 메뉴를 펼쳐 연다", () => {
    const { rerender } = render(<MobileTabBar {...PROPS} activeKey="settlements" />);
    fireEvent.click(screen.getByRole("button", { name: /^더보기/ }));
    expect(document.querySelector("details")?.open).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    rerender(<MobileTabBar {...PROPS} opensManage />);
    fireEvent.click(screen.getByRole("button", { name: "더보기" }));
    expect(document.querySelector("details")?.open).toBe(true);
  });

  it("더보기를 연 채 화면이 넓어지면 닫고 초점을 왼쪽 메뉴의 현재 항목으로 옮긴다", () => {
    const wide = Object.assign(new EventTarget(), { matches: false });
    const matchMedia = vi.fn(() => wide);
    vi.stubGlobal("matchMedia", matchMedia);
    render(
      <>
        <nav id="wide-menu">
          <Link href="/home">홈 (오늘 할 일)</Link>
          <Link href="/properties" aria-current="page">
            매물 관리
          </Link>
        </nav>
        <MobileTabBar {...PROPS} wideMenuId="wide-menu" />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "더보기" }));
    expect(matchMedia).toHaveBeenCalledWith("(min-width: 64rem)");
    act(() => {
      wide.dispatchEvent(new Event("change"));
    });
    expect(screen.getByRole("dialog", { name: "더보기" })).toBeTruthy();

    wide.matches = true;
    act(() => {
      wide.dispatchEvent(new Event("change"));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "매물 관리" }));
    // 초점 가두기가 풀렸으면 Tab과 Escape를 가로채지 않는다.
    expect(fireEvent.keyDown(document, { key: "Tab" })).toBe(true);
    expect(fireEvent.keyDown(document, { key: "Escape" })).toBe(true);
  });

  it("직접 닫으면 초점이 더보기 단추로 돌아간다", () => {
    render(<MobileTabBar {...PROPS} />);
    const more = screen.getByRole("button", { name: "더보기" });
    more.focus();
    fireEvent.click(more);
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(document.activeElement).toBe(more);
  });

  it("메뉴를 고르면 더보기를 닫는다", () => {
    render(<MobileTabBar {...PROPS} />);
    fireEvent.click(screen.getByRole("button", { name: "더보기" }));
    const link = screen.getByRole("link", { name: "계약 관리" });
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("화면 키보드", () => {
  function renderWithField(field: ReactNode) {
    vi.useFakeTimers();
    render(
      <>
        {field}
        <MobileTabBar {...PROPS} />
      </>,
    );
  }

  it("입력 중에 화면이 줄면 하단 탭을 감추고 키보드가 내려가면 다시 보인다", () => {
    renderWithField(<input aria-label="매물명" />);
    act(() => screen.getByLabelText("매물명").focus());
    expect(bar()).toBe("shown");
    resizeTo(420);
    expect(bar()).toBe("hidden");
    resizeTo(FULL_HEIGHT);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(bar()).toBe("shown");
  });

  it.each([
    ["가려진", 560, 600, 1],
    ["이미 보이는", 200, 240, 0],
  ])("키보드가 올라올 때 %s 입력란은 보이는 곳으로 옮긴다(%i~%i)", (_name, top, bottom, times) => {
    renderWithField(<input aria-label="매물명" />);
    const field = screen.getByLabelText("매물명");
    const scrollIntoView = vi.fn();
    field.scrollIntoView = scrollIntoView;
    vi.spyOn(field, "getBoundingClientRect").mockReturnValue({
      top,
      bottom,
      height: bottom - top,
    } as DOMRect);
    act(() => field.focus());
    expect(scrollIntoView).not.toHaveBeenCalled();
    resizeTo(420);
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(scrollIntoView).toHaveBeenCalledTimes(times);
  });

  it("입력란을 옮겨 다니는 동안에는 하단 탭이 깜박이지 않는다", () => {
    renderWithField(
      <>
        <input aria-label="매물명" />
        <textarea aria-label="메모" />
      </>,
    );
    act(() => screen.getByLabelText("매물명").focus());
    resizeTo(420);
    act(() => screen.getByLabelText("메모").focus());
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(bar()).toBe("hidden");
  });

  it("주소창만 접히거나 입력란이 아닌 곳에 초점이 있으면 그대로 둔다", () => {
    renderWithField(
      <>
        <input aria-label="매물명" />
        <input type="checkbox" aria-label="선택" />
      </>,
    );
    act(() => screen.getByLabelText("매물명").focus());
    resizeTo(FULL_HEIGHT - 80);
    expect(bar()).toBe("shown");
    act(() => screen.getByLabelText("선택").focus());
    resizeTo(420);
    expect(bar()).toBe("shown");
  });
});

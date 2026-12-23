// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OfflineBanner } from "./offline-banner";
import { ReconnectingScreen } from "./reconnecting-screen";

function setOnline(value: boolean) {
  Object.defineProperty(window.navigator, "onLine", { value, configurable: true });
  act(() => {
    window.dispatchEvent(new Event(value ? "online" : "offline"));
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
});

describe("OfflineBanner", () => {
  it("연결된 상태에서는 아무것도 보여 주지 않는다", () => {
    const { container } = render(<OfflineBanner />);
    expect(container.textContent).toBe("");
  });

  it("연결이 끊기면 안내를 한 개만 보여 주고, 서버 장애라고 말하지 않는다", () => {
    render(<OfflineBanner />);
    setOnline(false);
    setOnline(false);
    expect(screen.getAllByTestId("offline-banner")).toHaveLength(1);
    expect(screen.getByText(/인터넷 연결이 끊긴 것으로 보입니다/)).toBeTruthy();
    expect(screen.queryByText(/서버/)).toBeNull();
    // 다른 화면 안내(status)와 겹치지 않도록 빈 status를 만들지 않는다.
    expect(screen.queryByRole("status")).toBeNull();
    // 입력이 화면에 남는다고 단정하지 않는다.
    expect(screen.queryByText(/화면에 남아/)).toBeNull();
  });

  it("연결이 돌아오면 같은 자리에서 돌아왔다고 알리고 잠시 뒤 닫는다", () => {
    vi.useFakeTimers();
    render(<OfflineBanner />);
    setOnline(false);
    setOnline(true);
    expect(screen.getAllByTestId("offline-banner")).toHaveLength(1);
    expect(screen.getByText(/연결이 돌아왔습니다/)).toBeTruthy();
    const region = screen.getByTestId("offline-banner");
    act(() => {
      vi.advanceTimersByTime(5_100);
    });
    // 알림 영역은 그대로 두고 내용만 사라진다(스크린리더가 변경을 읽을 수 있게).
    expect(screen.getByTestId("offline-banner")).toBe(region);
    expect(region.textContent).toBe("");
  });

  it("연결이 자주 끊겼다 돌아와도 안내가 쌓이지 않는다", () => {
    render(<OfflineBanner />);
    for (let i = 0; i < 4; i += 1) {
      setOnline(false);
      setOnline(true);
    }
    setOnline(false);
    expect(screen.getAllByTestId("offline-banner")).toHaveLength(1);
    expect(screen.getAllByText(/인터넷 연결이 끊긴 것으로 보입니다/)).toHaveLength(1);
  });
});

describe("ReconnectingScreen", () => {
  it("이 기기가 오프라인이면 인터넷 연결을 확인하라고 안내한다", () => {
    Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });
    render(<ReconnectingScreen onRetry={() => {}} />);
    expect(screen.getByText(/인터넷 연결이 끊긴 것으로 보입니다/)).toBeTruthy();
  });

  it("오프라인이 아니면 원인을 단정하지 않고, 1분 뒤 고객지원 안내를 더한다", () => {
    vi.useFakeTimers();
    render(<ReconnectingScreen onRetry={() => {}} />);
    expect(screen.getByText(/원인은 아직 확인되지 않았습니다/)).toBeTruthy();
    expect(screen.queryByText(/다시 시작되고/)).toBeNull();
    expect(screen.queryByText(/1분 넘게 연결되지 않고 있습니다/)).toBeNull();
    act(() => {
      vi.advanceTimersByTime(60_100);
    });
    expect(screen.getByText(/1분 넘게 연결되지 않고 있습니다/)).toBeTruthy();
    expect(screen.queryByText(/이미 저장한 내용/)).toBeNull();
  });
});

// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { UNCERTAIN_HOLD_MS, useUncertainLock } from "./use-uncertain-lock";

afterEach(cleanup);

function setup() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

describe("useUncertainLock", () => {
  it("요청을 보낸 순간부터 막고, 화면이 사라졌다 다시 생겨도 같은 상태면 계속 막는다", () => {
    const { client, wrapper } = setup();
    const first = renderHook(() => useUncertainLock(7, "EXECUTING|a"), { wrapper });
    expect(first.result.current.isHeld).toBe(false);
    act(() => first.result.current.markPending("이전 취소", "EXECUTING|a"));
    expect(first.result.current.isHeld).toBe(true);
    expect(first.result.current.isPending).toBe(true);
    // 조회 실패로 화면이 교체돼 훅이 사라졌다가 같은 상태로 복구된다.
    first.unmount();
    const second = renderHook(() => useUncertainLock(7, "EXECUTING|a"), { wrapper });
    expect(second.result.current.isHeld).toBe(true);
    expect(second.result.current.action).toBe("이전 취소");
    expect(client.getQueryData(["migration", "uncertain", 7])).not.toBeNull();
  });

  it("성공하거나 확정된 거절이면 clear로 풀리고, 응답을 못 받으면 결과 미확정으로 이어서 막는다", () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useUncertainLock(8, "k"), { wrapper });
    act(() => result.current.markPending("이전 실행", "k"));
    act(() => result.current.clear());
    expect(result.current.isHeld).toBe(false);
    act(() => result.current.markPending("이전 실행", "k"));
    act(() => result.current.markUncertain("이전 실행", "k"));
    expect(result.current.isHeld).toBe(true);
    expect(result.current.isPending).toBe(false);
    expect(result.current.secondsLeft).toBeLessThanOrEqual(UNCERTAIN_HOLD_MS / 1000);
  });

  it("상태가 바뀌면 이전 기록을 지워, 나중에 같은 상태로 돌아와도 되살아나지 않는다", () => {
    const { client, wrapper } = setup();
    let key = "a";
    const { result, rerender } = renderHook(() => useUncertainLock(9, key), { wrapper });
    act(() => result.current.markUncertain("이전 취소", "a"));
    expect(result.current.isHeld).toBe(true);
    key = "b";
    rerender();
    expect(result.current.isHeld).toBe(false);
    expect(client.getQueryData(["migration", "uncertain", 9])).toBeNull();
    key = "a";
    rerender();
    expect(result.current.isHeld).toBe(false);
  });
});

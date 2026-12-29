// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportBatchDetail } from "../api/wire";
import { adoptNewerBatch, migrationKeys } from "./migration-queries";
import { UNCERTAIN_HOLD_MS, useUncertainLock } from "./use-uncertain-lock";

// 같은 작업자에서 앞선 시험이 가짜 타이머를 남겨도 쿼리 알림이 멈추지 않게 한다.
beforeEach(() => vi.useRealTimers());
afterEach(cleanup);

function setup() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

const recordOf = (client: QueryClient, batchId: number) =>
  client.getQueryData(["migration", "uncertain", batchId]);

describe("useUncertainLock", () => {
  it("요청을 보낸 순간부터 막고, 화면이 사라졌다 다시 생겨도 같은 상태면 계속 막는다", async () => {
    const { client, wrapper } = setup();
    const first = renderHook(() => useUncertainLock(7, "EXECUTING|a"), { wrapper });
    expect(first.result.current.isHeld).toBe(false);
    act(() => first.result.current.markPending("가져오기 취소", "EXECUTING|a"));
    await waitFor(() => expect(first.result.current.isHeld).toBe(true));
    expect(first.result.current.isPending).toBe(true);
    // 조회 실패로 화면이 교체돼 훅이 사라졌다가 같은 상태로 복구된다.
    first.unmount();
    const second = renderHook(() => useUncertainLock(7, "EXECUTING|a"), { wrapper });
    await waitFor(() => expect(second.result.current.isHeld).toBe(true));
    expect(second.result.current.action).toBe("가져오기 취소");
    expect(recordOf(client, 7)).not.toBeNull();
  });

  it("확정된 거절이면 clear로 풀리고, 응답을 못 받으면 결과 미확정으로 이어서 막는다", async () => {
    const { client, wrapper } = setup();
    const { result } = renderHook(() => useUncertainLock(8, "k"), { wrapper });
    act(() => result.current.markPending("가져오기 실행", "k"));
    act(() => result.current.clear());
    expect(recordOf(client, 8)).toBeNull();
    await waitFor(() => expect(result.current.isHeld).toBe(false));
    act(() => result.current.markPending("가져오기 실행", "k"));
    act(() => result.current.markUncertain("가져오기 실행", "k"));
    expect(recordOf(client, 8)).toMatchObject({ phase: "uncertain" });
    await waitFor(() => expect(result.current.isHeld).toBe(true));
    expect(result.current.isPending).toBe(false);
    expect(result.current.secondsLeft).toBeLessThanOrEqual(UNCERTAIN_HOLD_MS / 1000);
  });

  it("성공 응답 뒤에도 최신 상태를 읽어 확인할 때까지 막고, 조회가 실패하면 결과 미확정으로 잇는다", async () => {
    const { client, wrapper } = setup();
    const first = renderHook(() => useUncertainLock(5, "k"), { wrapper });
    let finish: (() => void) | undefined;
    const reload = () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      });
    let done: Promise<void> | undefined;
    act(() => {
      done = first.result.current.settle("가져오기 취소", "k", reload);
    });
    expect(recordOf(client, 5)).toMatchObject({ phase: "confirming" });
    await waitFor(() => expect(first.result.current.isHeld).toBe(true));
    expect(first.result.current.isPending).toBe(false);
    // 화면이 교체돼 훅이 사라졌다 돌아와도 확인이 끝나기 전에는 계속 막는다.
    first.unmount();
    const second = renderHook(() => useUncertainLock(5, "k"), { wrapper });
    await waitFor(() => expect(second.result.current.isHeld).toBe(true));
    // 상세 재조회가 새 데이터를 받지 못한 채 끝나면(조회 실패) 결과 미확정으로 이어진다.
    await act(async () => {
      finish?.();
      await done;
    });
    expect(recordOf(client, 5)).toMatchObject({ phase: "uncertain" });
    await waitFor(() => expect(second.result.current.isHeld).toBe(true));
  });

  it("최신 상태를 읽어 확인했으면 같은 상태여도 풀린다", async () => {
    const { client, wrapper } = setup();
    const { result } = renderHook(() => useUncertainLock(6, "k"), { wrapper });
    await act(async () => {
      await result.current.settle("가져오기 취소", "k", async () => {
        client.setQueryData(migrationKeys.batch(6), { batchId: 6 });
      });
    });
    expect(recordOf(client, 6)).toBeNull();
    await waitFor(() => expect(result.current.isHeld).toBe(false));
  });

  it("직원처럼 사무소·세션별 키로 배치를 보고 있어도 최신 상태를 확인하면 풀리고 새 버전도 그 키에 반영한다", async () => {
    const { client, wrapper } = setup();
    const queryKey = [...migrationKeys.batch(7), "AGENT", 1, "epoch"];
    let version = 1;
    const { result } = renderHook(
      () => {
        useQuery({ queryKey, queryFn: () => ({ batchId: 7, version }) });
        return useUncertainLock(7, "k");
      },
      { wrapper },
    );
    await waitFor(() => expect(client.getQueryData(queryKey)).toEqual({ batchId: 7, version: 1 }));
    version = 2;
    await act(async () => {
      await result.current.settle("가져오기 실행", "k", () =>
        client.invalidateQueries({ queryKey: migrationKeys.batch(7) }),
      );
    });
    expect(recordOf(client, 7)).toBeNull();
    act(() => adoptNewerBatch(client, queryKey, { batchId: 7, version: 3 } as ImportBatchDetail));
    expect(client.getQueryData(queryKey)).toEqual({ batchId: 7, version: 3 });
    // 이전 직원이 보낸 요청의 늦은 응답은 지금 직원의 자료를 바꾸지 않고 새 자료도 남기지 않는다.
    const previousKey = [...migrationKeys.batch(7), "AGENT", 1, "previous-epoch"];
    act(() =>
      adoptNewerBatch(client, previousKey, { batchId: 7, version: 9 } as ImportBatchDetail),
    );
    expect(client.getQueryData(queryKey)).toEqual({ batchId: 7, version: 3 });
    expect(client.getQueryData(previousKey)).toBeUndefined();
    // 직원 화면의 자료를 대표용 고정 키에 남기지 않는다.
    expect(client.getQueryData(migrationKeys.batch(7))).toBeUndefined();
  });

  it("상태가 바뀌면 이전 기록을 지워, 나중에 같은 상태로 돌아와도 되살아나지 않는다", async () => {
    const { client, wrapper } = setup();
    let key = "a";
    const { result, rerender } = renderHook(() => useUncertainLock(9, key), { wrapper });
    act(() => result.current.markUncertain("가져오기 취소", "a"));
    await waitFor(() => expect(result.current.isHeld).toBe(true));
    key = "b";
    rerender();
    await waitFor(() => expect(recordOf(client, 9)).toBeNull());
    expect(result.current.isHeld).toBe(false);
    key = "a";
    rerender();
    expect(result.current.isHeld).toBe(false);
  });
});

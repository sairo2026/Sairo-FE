"use client";

import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { activeBatchKey } from "./migration-queries";

/** 처리 결과를 모르는 요청을 다시 보내도록 풀어 주기 전에 기다리는 시간. 그 사이 상태가 바뀌면 바로 풀린다. */
export const UNCERTAIN_HOLD_MS = 2 * 60_000;
const CLOCK_MS = 5_000;

type UncertainRecord = {
  action: string;
  stateKey: string;
  at: number;
  /**
   * pending은 요청을 보낸 뒤 응답을 기다리는 중, confirming은 성공 응답을 받았고 최신 배치 상태를 읽어 확인하는 중,
   * uncertain은 응답이나 최신 상태를 확인하지 못해 결과를 모르는 상태다.
   */
  phase: "pending" | "confirming" | "uncertain";
};

const uncertainKey = (batchId: number) => ["migration", "uncertain", batchId] as const;

/**
 * 가져오기 실행·취소·재처리 요청의 응답을 받지 못했을 때, 같은 요청을 다시 보내지 못하게 막는 표시를 탭 메모리에 둔다.
 * 조회 실패로 화면이 교체돼도 유지되도록 쿼리 캐시에 두며 저장소에는 쓰지 않는다(배치 번호와 작업 종류만 담긴다).
 * 요청을 보내는 순간(markPending)부터 막아, 응답을 기다리는 중에 조회 실패로 화면이 교체되고 같은 상태로 복구돼도
 * 같은 요청을 다시 보내지 못한다. 확정된 거절이면 clear로 풀고, 응답을 받지 못하면 markUncertain으로 이어서 막는다.
 * 성공 응답을 받아도 최신 배치 상태를 읽어 확인할 때까지(settle) 막아 두며, 그 조회가 실패하면 결과 미확정으로 잇는다.
 * 요청을 보낸 시점의 상태 표식(stateKey)과 지금 상태가 같은 동안만 막고, 상태가 바뀌었거나 일정 시간이 지나면 푼다.
 */
export function useUncertainLock(batchId: number, stateKey: string) {
  const queryClient = useQueryClient();
  const { data } = useQuery<UncertainRecord | null>({
    queryKey: uncertainKey(batchId),
    queryFn: skipToken,
    gcTime: Infinity,
  });
  const [clock, setClock] = useState(() => new Date().getTime());
  const active = data && data.stateKey === stateKey ? data : null;
  // 상태가 바뀌면 이전 상태의 기록은 지운다(나중에 같은 상태로 돌아와도 이전 잠금이 되살아나지 않게).
  useEffect(() => {
    if (data && data.stateKey !== stateKey) {
      queryClient.setQueryData<UncertainRecord | null>(uncertainKey(batchId), null);
    }
  }, [data, stateKey, batchId, queryClient]);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setClock(new Date().getTime()), CLOCK_MS);
    return () => window.clearInterval(timer);
  }, [active]);
  function write(phase: UncertainRecord["phase"], action: string, requestedStateKey: string) {
    const at = new Date().getTime();
    setClock(at);
    const record: UncertainRecord = { action, stateKey: requestedStateKey, at, phase };
    queryClient.setQueryData<UncertainRecord | null>(uncertainKey(batchId), () => record);
  }
  const remainingMs = active ? Math.max(0, active.at + UNCERTAIN_HOLD_MS - clock) : 0;
  return {
    isHeld: remainingMs > 0,
    /** 응답을 기다리는 중인지(결과를 모르는 것과 구분해 안내한다). */
    isPending: remainingMs > 0 && active?.phase === "pending",
    action: active?.action ?? null,
    secondsLeft: Math.ceil(remainingMs / 1000),
    /** stateKey는 요청을 보낸 시점의 값이어야 한다(응답을 기다리는 사이 바뀐 값이 아니라). */
    markUncertain: (action: string, requestedStateKey: string) =>
      write("uncertain", action, requestedStateKey),
    /** 요청을 보내는 순간 호출한다(onMutate). */
    markPending: (action: string, requestedStateKey: string) =>
      write("pending", action, requestedStateKey),
    /**
     * 성공 응답을 받은 뒤 호출한다. 최신 배치 상태를 읽는 동안(confirming) 같은 요청을 막고, 그 조회가 성공해 상태를
     * 확인했을 때만 푼다. 조회가 실패하면 결과 미확정으로 이어 "상태 다시 확인"으로 풀 수 있게 한다.
     */
    settle: async (action: string, requestedStateKey: string, reload: () => Promise<unknown>) => {
      write("confirming", action, requestedStateKey);
      const startedAt = new Date().getTime();
      try {
        await reload();
      } catch {
        // 조회 실패는 아래에서 확인한다.
      }
      const state = queryClient.getQueryState(activeBatchKey(queryClient, batchId));
      if (state?.status === "success" && state.dataUpdatedAt >= startedAt) {
        queryClient.setQueryData<UncertainRecord | null>(uncertainKey(batchId), null);
      } else {
        write("uncertain", action, requestedStateKey);
      }
    },
    /** 서버가 확정적으로 거절했을 때 잠금을 푼다. */
    clear: () => queryClient.setQueryData<UncertainRecord | null>(uncertainKey(batchId), null),
  };
}

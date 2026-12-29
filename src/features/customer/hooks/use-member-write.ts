"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { subscribeSessionChanges } from "@/shared/session/session-broadcast";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";

export type WriteResult<T> =
  | { status: "done"; value: T }
  | { status: "failed"; error: unknown }
  /** 이미 보내는 중이거나, 기다리는 사이 화면을 떠났거나 로그인한 계정이 바뀌었다. 화면을 바꾸지 않는다. */
  | { status: "ignored" };

/**
 * 한 번에 한 건만 보내는 저장. 다른 탭에서 로그인하거나 로그아웃하면 보내던 요청을 끊고 onSessionChange로
 * 적던 내용을 비우게 하며, 이전 계정의 응답은 돌려주지 않는다.
 */
export function useMemberWrite(onSessionChange: () => void) {
  const controller = useRef<AbortController | null>(null);
  const leave = useRef(() => {});
  const [isPending, setIsPending] = useState(false);

  useLayoutEffect(() => {
    leave.current = () => {
      controller.current?.abort();
      onSessionChange();
    };
  });
  useLayoutEffect(() => {
    const unsubscribe = subscribeSessionChanges(({ scope }) => {
      if (scope === "member") leave.current();
    });
    return () => {
      unsubscribe();
      controller.current?.abort();
    };
  }, []);

  const run = useCallback(
    async <T>(work: (signal: AbortSignal) => Promise<T>): Promise<WriteResult<T>> => {
      if (controller.current) return { status: "ignored" };
      const current = new AbortController();
      controller.current = current;
      setIsPending(true);
      const epoch = readTabPrincipalEpoch("member");
      const isStale = () => current.signal.aborted || readTabPrincipalEpoch("member") !== epoch;
      try {
        const value = await work(current.signal);
        return isStale() ? { status: "ignored" } : { status: "done", value };
      } catch (error) {
        return isStale() ? { status: "ignored" } : { status: "failed", error };
      } finally {
        controller.current = null;
        setIsPending(false);
      }
    },
    [],
  );

  return { run, isPending };
}

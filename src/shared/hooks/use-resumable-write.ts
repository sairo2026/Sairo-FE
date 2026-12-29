"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { ApiError, createRequestId } from "@/shared/api/client";
import { isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { subscribeSessionChanges } from "@/shared/session/session-broadcast";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";

type Pending<TBody> = { body: TBody; key: string };

/**
 * 결과를 모르는 요청을 같은 키로 다시 보냈을 때 '앞선 요청도 저장되지 않았다'고 볼 수 있는 응답.
 * 앞선 요청이 저장됐다면 서버는 거절 대신 처음 결과를 돌려준다. 권한·횟수 제한 거절은 저장 여부를 알려 주지 않는다.
 */
const SETTLES_UNKNOWN = [400, 409, 422];

/**
 * 멱등 키를 받는 저장. 결과를 모르면 내용을 잠그고 같은 내용과 같은 키로만 다시 보낸다.
 * 로그인한 계정이 바뀌면 진행 중인 요청과 남은 상태를 버린다.
 */
export function useResumableWrite<TBody, TResult>({
  send,
  onSaved,
  onFailed,
  onSessionChange,
}: {
  send: (body: TBody, idempotencyKey: string, signal: AbortSignal) => Promise<TResult>;
  onSaved: (result: TResult) => void;
  /** isUnknown이면 저장되었는지 모르는 상태다. 거절로 안내하지 않는다. */
  onFailed: (error: unknown, isUnknown: boolean) => void;
  onSessionChange?: () => void;
}) {
  const [unresolved, setUnresolved] = useState<Pending<TBody> | null>(null);
  const [isSending, setIsSending] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  const leaveSession = useRef(() => {});

  useLayoutEffect(() => {
    leaveSession.current = () => {
      inFlight.current?.abort();
      inFlight.current = null;
      setUnresolved(null);
      setIsSending(false);
      onSessionChange?.();
    };
  });
  useLayoutEffect(() => {
    const unsubscribe = subscribeSessionChanges(({ scope }) => {
      if (scope === "member") leaveSession.current();
    });
    return () => {
      unsubscribe();
      inFlight.current?.abort();
    };
  }, []);

  async function run(pending: Pending<TBody>) {
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setIsSending(true);
    const epoch = readTabPrincipalEpoch("member");
    const isCurrent = () => !controller.signal.aborted && readTabPrincipalEpoch("member") === epoch;
    try {
      const result = await send(pending.body, pending.key, controller.signal);
      if (!isCurrent()) return;
      setUnresolved(null);
      onSaved(result);
    } catch (error) {
      if (!isCurrent()) return;
      const isUnknown =
        isWriteOutcomeUnknown(error) ||
        (unresolved !== null &&
          !(error instanceof ApiError && SETTLES_UNKNOWN.includes(error.status)));
      setUnresolved(isUnknown ? pending : null);
      onFailed(error, isUnknown);
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        setIsSending(false);
      }
    }
  }

  return {
    isSending,
    isUnknown: unresolved !== null,
    /** 새 내용을 보낸다. 결과를 모르는 저장이 남아 있으면 보내지 않는다. */
    submit(body: TBody) {
      if (unresolved === null) void run({ body, key: createRequestId() });
    },
    /** 결과를 모르는 저장을 같은 내용과 같은 키로 다시 보내 결과를 확인한다. */
    recheck() {
      if (unresolved !== null) void run(unresolved);
    },
  };
}

"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { cancelCountJob, fetchCountJob, startCountJob } from "@/shared/api/count-jobs";
import type { CountJobKind } from "@/shared/api/count-jobs";
import { ExactCountJobController, IDLE_VIEW } from "@/shared/lib/exact-count-job";
import type { ExactCountFallbackResult, ExactCountView } from "@/shared/lib/exact-count-job";

export type ExactCountJob = {
  view: ExactCountView;
  request: () => void;
  cancel: () => void;
  recheck: () => void;
};

type Options<Criteria extends object> = {
  kind: CountJobKind;
  /** 건수를 세는 검색·필터 조건. 값이 바뀌면 진행 중인 작업을 취소하고 처음 상태로 돌아간다. */
  criteria: Criteria;
  /** 정확한 건수 작업이 없는 서버(404·405)에서 쓰는 기존 동기 건수 조회. 조건은 인자로 받으므로 화면 값을 붙잡지 않는다. */
  fallback: (criteria: Criteria, signal: AbortSignal) => Promise<ExactCountFallbackResult>;
};

/** 정확한 건수를 비동기 작업으로 요청해 끝날 때까지 확인한다. 조건이 바뀌거나 화면을 떠나면 작업을 취소한다. */
export function useExactCountJob<Criteria extends object>({
  kind,
  criteria,
  fallback,
}: Options<Criteria>): ExactCountJob {
  const key = useMemo(() => JSON.stringify({ kind, criteria }), [kind, criteria]);
  const [controller] = useState(
    () =>
      new ExactCountJobController({
        start: (body, signal) => startCountJob(kind, body, signal),
        poll: (jobId, signal) => fetchCountJob(kind, jobId, signal),
        cancel: (jobId, options) => cancelCountJob(kind, jobId, options),
        fallback: (body, signal) => fallback(body as Criteria, signal),
      }),
  );

  // 조건을 알려주기 전에 그려진 화면은 이전 조건의 결과를 보여주지 않는다(아래 snapshot.key 비교).
  useEffect(() => {
    controller.configure(key, criteria);
  }, [controller, key, criteria]);

  useEffect(() => {
    function onVisible() {
      if (!document.hidden) controller.resumeIfVisible();
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      controller.dispose();
    };
  }, [controller]);

  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const view = snapshot.key === key ? snapshot.view : IDLE_VIEW;

  return useMemo(
    () => ({
      view,
      request: () => controller.request(),
      cancel: () => void controller.cancel(),
      recheck: () => controller.recheck(),
    }),
    [controller, view],
  );
}

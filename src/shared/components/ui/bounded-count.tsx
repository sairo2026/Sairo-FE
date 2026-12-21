"use client";

import { useEffect, useState } from "react";
import type { ExactCountJob } from "@/shared/hooks/use-exact-count-job";
import { DEFAULT_COUNT_CAP, resolveCap } from "@/shared/lib/capped-count";
import { formatWait } from "@/shared/lib/error-copy";
import { formatCount, formatSeoulTime } from "@/shared/lib/format";
import { Button } from "./button";

/** 검색·필터 결과의 건수는 이 값까지만 세고, 넘으면 "이상"으로 보여준다. 서버가 cappedAt을 주면 그 값을 쓴다. */
export const SEARCH_COUNT_LIMIT = DEFAULT_COUNT_CAP;

export type CountResult = {
  totalElements: number;
  capped: boolean;
  cappedAt?: number;
  countedAt?: string;
};

/** 계산이 이만큼 길어지면 화면을 닫아도 된다고 알려준다. */
const LONG_RUNNING_MS = 5 * 60 * 1_000;

type CountQuery = {
  data?: CountResult;
  error: unknown;
  isPending: boolean;
  isFetching: boolean;
  isError: boolean;
  refetch: () => unknown;
};

/** 상한에 걸린 결과에서 화면에 보여줄 상한. 걸리지 않았으면 undefined. */
export function boundedCap(bounded: Pick<CountQuery, "data">): number | undefined {
  const data = bounded.data;
  if (!data) return undefined;
  return resolveCap({
    capped: data.capped,
    cappedAt: data.cappedAt,
    totalElements: data.totalElements,
    kind: "count",
    requestedLimit: SEARCH_COUNT_LIMIT,
  });
}

/** 표에 넘길 정확한 전체 건수. 상한에 걸린 건수는 정확하지 않으므로 넘기지 않는다. */
export function exactTotalCount(
  bounded: Pick<CountQuery, "data">,
  job: Pick<ExactCountJob, "view">,
): number | undefined {
  if (job.view.phase === "succeeded") return job.view.totalElements;
  if (bounded.data && boundedCap(bounded) === undefined) return bounded.data.totalElements;
  return undefined;
}

/** 정확한 건수와 쪽 번호는 센 시점의 값이다. 센 뒤의 등록·삭제는 반영되지 않아 마지막 쪽이 어긋날 수 있다. */
export const EXACT_COUNT_SNAPSHOT_NOTICE =
  "센 시점의 건수라 그 뒤 등록·삭제는 반영되지 않았을 수 있고, 쪽 번호와 마지막 쪽이 달라질 수 있습니다.";

/** 접수가 거절됐을 때 사유별 안내. 사유를 모르면(서버 밖 제한 포함) 어느 쪽이라고 단정하지 않는다. */
function limitMessage(reason: "busy" | "interval" | "budget" | undefined, seconds: number): string {
  switch (reason) {
    case "busy":
      return `다른 건수를 계산하고 있습니다. ${formatCount(seconds)}초 뒤 다시 눌러 주세요.`;
    case "interval":
      return `잠시 후 다시 요청해 주세요(${formatWait(seconds)}).`;
    case "budget":
      return `정확한 건수 요청 한도에 도달했습니다. ${formatCount(Math.max(1, Math.ceil(seconds / 60)))}분 뒤 다시 시도해 주세요.`;
    default:
      return `요청이 많아 지금은 계산할 수 없습니다. ${formatWait(seconds)} 뒤 다시 눌러 주세요.`;
  }
}

function ElapsedSeconds({ elapsedMs, receivedAt }: { elapsedMs: number; receivedAt: number }) {
  const [now, setNow] = useState(() => new Date().getTime());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date().getTime()), 1_000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((elapsedMs + now - receivedAt) / 1_000));
  return <>{formatCount(seconds)}초</>;
}

/**
 * 상한 건수 조회 결과에 맞춰 건수 안내와 정확한 건수 요청을 보여준다.
 * 건수를 세는 동안에도 목록·검색·등록은 막지 않는다.
 */
export function BoundedCountAction({
  bounded,
  job,
  unit,
  totalHidden = false,
}: {
  bounded: CountQuery;
  job: ExactCountJob;
  /** 목록이 총 건수를 숨긴 상태(끝으로 이동한 뒤)에서는 센 시점 안내가 가리킬 건수가 없어 숨긴다. */
  totalHidden?: boolean;
  unit: "명" | "건";
}) {
  if (bounded.isError && !bounded.data) {
    return (
      <Button
        size="sm"
        variant="ghost"
        disabled={bounded.isFetching}
        onClick={() => void bounded.refetch()}
      >
        {bounded.isFetching ? "전체 건수 조회 중" : "전체 건수 다시 확인"}
      </Button>
    );
  }
  const cap = boundedCap(bounded);
  if (cap === undefined) return null;

  const { view } = job;
  const capLabel = (
    <p>
      {formatCount(cap)}
      {unit} 이상
    </p>
  );
  const requestButton = (label: string, disabled = false) => (
    <Button size="sm" variant="ghost" disabled={disabled} onClick={job.request}>
      {label}
    </Button>
  );

  switch (view.phase) {
    case "idle":
      return (
        <>
          {capLabel}
          {requestButton("정확한 건수 보기")}
        </>
      );
    case "requesting":
      return (
        <>
          {capLabel}
          {requestButton("정확한 건수 요청 중", true)}
        </>
      );
    case "active":
      return (
        <>
          {capLabel}
          <p role="status">
            정확한 건수 계산 중 ·{" "}
            <ElapsedSeconds elapsedMs={view.elapsedMs} receivedAt={view.receivedAt} />
          </p>
          <Button size="sm" variant="ghost" onClick={job.cancel}>
            계산 취소
          </Button>
          {view.elapsedMs >= LONG_RUNNING_MS ? (
            <p role="status">오래 걸리고 있습니다. 이 화면을 닫아도 됩니다.</p>
          ) : null}
        </>
      );
    case "canceling":
      return (
        <>
          {capLabel}
          {requestButton("취소하는 중", true)}
        </>
      );
    case "succeeded":
      return (
        <>
          {totalHidden ? null : (
            <>
              {view.countedAt ? <p>{formatSeoulTime(view.countedAt)} 기준</p> : null}
              <p>{EXACT_COUNT_SNAPSHOT_NOTICE}</p>
            </>
          )}
          {requestButton("정확한 건수 다시 세기")}
          {!totalHidden && view.reused && view.countedAt ? (
            <p role="status">
              {`최근에 센 결과라 ${formatSeoulTime(view.countedAt)} 기준 건수를 그대로 보여줍니다. 잠시 뒤 다시 누르면 새로 셉니다.`}
            </p>
          ) : null}
        </>
      );
    case "limited":
      return (
        <>
          <p>
            {formatCount(view.cappedAt ?? cap)}
            {unit} 이상
          </p>
          <p role="status">
            지금은 정확한 건수를 셀 수 없습니다. 검색 조건을 좁히면 건수를 볼 수 있습니다.
          </p>
        </>
      );
    case "failed":
      return (
        <>
          {capLabel}
          <p role="status">
            {view.reason === "status"
              ? "계산 상태를 확인하지 못했습니다. 계산은 계속 진행 중일 수 있습니다."
              : view.reason === "job"
                ? "정확한 건수 계산에 실패했습니다."
                : "정확한 건수를 요청하지 못했습니다."}
          </p>
          {view.reason === "status" ? (
            <Button size="sm" variant="ghost" onClick={job.recheck}>
              상태 다시 확인
            </Button>
          ) : (
            requestButton("정확한 건수 다시 확인")
          )}
        </>
      );
    case "canceled":
      return (
        <>
          {capLabel}
          <p role="status">취소되었습니다. 다시 요청할 수 있습니다.</p>
          {requestButton("정확한 건수 보기")}
        </>
      );
    case "expired":
      return (
        <>
          {capLabel}
          <p role="status">센 결과가 만료되었습니다. 다시 세어 주세요.</p>
          {requestButton("정확한 건수 다시 세기")}
        </>
      );
    case "busy":
      return (
        <>
          {capLabel}
          <p role="status">{limitMessage(view.reason, view.retryAfterSeconds)}</p>
          {requestButton("정확한 건수 보기")}
        </>
      );
  }
}

"use client";

import { ApiError } from "@/shared/api/api-error";
import { formatCount } from "@/shared/lib/format";
import { Button } from "./button";

/** 검색·필터 결과의 건수는 이 값까지만 세고, 넘으면 "이상"으로 보여준다. 정확한 건수는 사용자가 따로 요청한다. */
export const SEARCH_COUNT_LIMIT = 10_000;

export type CountResult = { totalElements: number; capped: boolean };

/** 정확한 건수 계산이 몰려 거절되면(429) 서버가 알려준 시간만큼 기다렸다가 두 번까지만 다시 요청한다. */
const EXACT_COUNT_RATE_LIMIT_RETRIES = 2;
const EXACT_COUNT_RETRY_DELAY_CAP_MS = 10_000;

function isRateLimited(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 429;
}

export const EXACT_COUNT_RETRY_OPTIONS = {
  retry: (failureCount: number, error: unknown) =>
    failureCount < EXACT_COUNT_RATE_LIMIT_RETRIES && isRateLimited(error),
  retryDelay: (_failureCount: number, error: unknown) =>
    Math.min(
      ((isRateLimited(error) ? error.retryAfterSeconds : undefined) ?? 5) * 1_000,
      EXACT_COUNT_RETRY_DELAY_CAP_MS,
    ),
} as const;

type CountQuery = {
  data?: CountResult;
  error: unknown;
  isPending: boolean;
  isFetching: boolean;
  isError: boolean;
  refetch: () => unknown;
};

/** 표에 넘길 정확한 전체 건수. 상한에 걸린 건수는 정확하지 않으므로 넘기지 않는다. */
export function exactTotalCount(
  bounded: CountQuery,
  exact: CountQuery,
  exactRequested: boolean,
): number | undefined {
  if (exactRequested && exact.data) return exact.data.totalElements;
  if (bounded.data && !bounded.data.capped) return bounded.data.totalElements;
  return undefined;
}

/**
 * 상한 건수 조회 결과에 맞춰 건수 안내와 정확한 건수 요청 버튼을 보여준다.
 * 건수를 세는 동안에도 목록·검색·등록은 막지 않는다.
 */
export function BoundedCountAction({
  bounded,
  exact,
  exactRequested,
  unit,
  onRequestExact,
}: {
  bounded: CountQuery;
  exact: CountQuery;
  exactRequested: boolean;
  unit: "명" | "건";
  onRequestExact: () => void;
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
  if (!bounded.data?.capped) return null;

  const busy = exactRequested && exact.isFetching;
  const failed = exactRequested && exact.isError && !busy;
  const rateLimited =
    failed && isRateLimited(exact.error) ? (exact.error.retryAfterSeconds ?? 5) : undefined;

  return (
    <>
      <p>
        {formatCount(SEARCH_COUNT_LIMIT)}
        {unit} 이상
      </p>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => {
          if (exactRequested) void exact.refetch();
          else onRequestExact();
        }}
      >
        {busy ? "정확한 건수 계산 중" : failed ? "정확한 건수 다시 확인" : "정확한 건수 보기"}
      </Button>
      {rateLimited !== undefined ? (
        <p role="status">
          건수 계산 요청이 많습니다. {formatCount(rateLimited)}초 뒤 다시 눌러 주세요.
        </p>
      ) : null}
    </>
  );
}

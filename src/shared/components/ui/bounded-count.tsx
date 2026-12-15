"use client";

import { useState } from "react";
import { ApiError } from "@/shared/api/api-error";
import { formatCount, formatSeoulTime } from "@/shared/lib/format";
import { Button } from "./button";

/** 검색·필터 결과의 건수는 이 값까지만 세고, 넘으면 "이상"으로 보여준다. 정확한 건수는 사용자가 따로 요청한다. */
export const SEARCH_COUNT_LIMIT = 10_000;

export type CountResult = { totalElements: number; capped: boolean; countedAt?: string };

/**
 * 정확한 건수 계산이 몰려 거절되면(429) 서버가 알려준 시간만큼 기다렸다가 두 번까지만 다시 요청한다.
 * 계산 시간 초과로 긴 대기(10초 초과)를 알려주면 같은 조건은 다시 해도 실패할 가능성이 커서 자동으로 다시 하지 않는다.
 */
const EXACT_COUNT_RATE_LIMIT_RETRIES = 2;
const EXACT_COUNT_AUTO_RETRY_MAX_SECONDS = 10;
const DEFAULT_RETRY_AFTER_SECONDS = 5;

function isRateLimited(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 429;
}

function retryAfterSeconds(error: ApiError): number {
  return error.retryAfterSeconds ?? DEFAULT_RETRY_AFTER_SECONDS;
}

export const EXACT_COUNT_RETRY_OPTIONS = {
  retry: (failureCount: number, error: unknown) =>
    failureCount < EXACT_COUNT_RATE_LIMIT_RETRIES &&
    isRateLimited(error) &&
    retryAfterSeconds(error) <= EXACT_COUNT_AUTO_RETRY_MAX_SECONDS,
  retryDelay: (_failureCount: number, error: unknown) =>
    (isRateLimited(error) ? retryAfterSeconds(error) : DEFAULT_RETRY_AFTER_SECONDS) * 1_000,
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
  // 다시 세기를 누를 때의 기준 시각. 서버가 최근(약 30초 안)에 센 결과를 다시 돌려주면 같은 시각이 온다.
  const [recountFrom, setRecountFrom] = useState<string>();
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
    failed && isRateLimited(exact.error) ? retryAfterSeconds(exact.error) : undefined;
  const timedOut = rateLimited !== undefined && rateLimited > EXACT_COUNT_AUTO_RETRY_MAX_SECONDS;
  // 정확한 건수는 서버가 잠시 다시 쓸 수 있어, 지금 값처럼 보이지 않게 센 시각을 함께 보여준다.
  const exactCount = exactRequested && !busy ? exact.data : undefined;
  // 다시 세기가 실패하면 직전 결과가 남아 있어도 "최근 결과" 안내를 하지 않는다(오류 안내와 어긋나지 않게).
  const reused =
    !failed &&
    recountFrom !== undefined &&
    exactCount?.countedAt !== undefined &&
    exactCount.countedAt === recountFrom;

  return (
    <>
      {exactCount ? (
        exactCount.countedAt ? (
          <p>{formatSeoulTime(exactCount.countedAt)} 기준</p>
        ) : null
      ) : (
        <p>
          {formatCount(SEARCH_COUNT_LIMIT)}
          {unit} 이상
        </p>
      )}
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => {
          setRecountFrom(exactCount?.countedAt);
          if (exactRequested) void exact.refetch();
          else onRequestExact();
        }}
      >
        {busy
          ? "정확한 건수 계산 중"
          : failed
            ? "정확한 건수 다시 확인"
            : exactCount
              ? "정확한 건수 다시 세기"
              : "정확한 건수 보기"}
      </Button>
      {reused && exactCount?.countedAt ? (
        <p role="status">
          {`최근에 센 결과라 ${formatSeoulTime(exactCount.countedAt)} 기준 건수를 그대로 보여줍니다. 잠시 뒤 다시 누르면 새로 셉니다.`}
        </p>
      ) : null}
      {rateLimited !== undefined ? (
        <p role="status">
          {timedOut
            ? `정확한 건수 계산이 오래 걸려 멈췄습니다. 검색 조건을 좁히거나 ${formatCount(rateLimited)}초 뒤 다시 눌러 주세요.`
            : `건수 계산 요청이 많습니다. ${formatCount(rateLimited)}초 뒤 다시 눌러 주세요.`}
        </p>
      ) : null}
    </>
  );
}

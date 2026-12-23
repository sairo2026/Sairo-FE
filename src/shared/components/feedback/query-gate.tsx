"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { errorInstanceId, isTemporaryFailure, toErrorScreenKind } from "@/shared/api/error-kind";
import { ApiError, ApiNetworkError } from "@/shared/api/api-error";
import { ErrorScreen } from "./error-screen";
import { PageSkeleton } from "./skeleton";
import { WaitButton } from "./wait-button";

export type QueryGateProps<T> = {
  query: UseQueryResult<T, unknown>;
  loadingLabel: string;
  children: (data: T) => ReactNode;
};

export function QueryGate<T>({ query, loadingLabel, children }: QueryGateProps<T>) {
  if (query.isPending) return <PageSkeleton label={loadingLabel} />;
  // 이미 불러온 내용이 있으면 연결이 끊기거나 서버가 잠시 응답하지 못해 다시 불러오기에 실패해도 화면을 바꾸지 않는다.
  // 권한 회수(401/403)나 삭제(404)처럼 내용이 더는 맞지 않을 수 있는 오류는 그대로 오류 화면으로 바꾼다.
  // 안내 유무와 관계없이 자식의 위치를 같게 둬야 입력 중인 폼이 다시 만들어지지 않는다.
  if (query.isError && query.data !== undefined && isTemporaryFailure(query.error)) {
    return (
      <>
        <RefreshFailedNotice
          error={query.error}
          refreshing={query.isFetching}
          onRetry={() => void query.refetch()}
        />
        {children(query.data)}
      </>
    );
  }
  if (query.isError) {
    const error = query.error;
    return (
      <ErrorScreen
        kind={toErrorScreenKind(error)}
        error={error}
        onRetry={() => void query.refetch()}
      />
    );
  }
  return (
    <>
      {null}
      {children(query.data)}
    </>
  );
}

/** 화면에 이미 있는 내용을 최신으로 바꾸지 못했을 때의 안내. 원인을 알 수 없으면 단정하지 않는다. */
function RefreshFailedNotice({
  error,
  refreshing,
  onRetry,
}: {
  error: unknown;
  refreshing: boolean;
  onRetry: () => void;
}) {
  const waitSeconds =
    error instanceof ApiError && (error.status === 429 || error.status === 503)
      ? (error.retryAfterSeconds ?? 0)
      : 0;
  const cause =
    error instanceof ApiNetworkError
      ? "서버와 연결하지 못해"
      : error instanceof ApiError && error.status === 429
        ? "요청이 많아"
        : "";
  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-control border border-line bg-surface px-4 py-3 text-caption text-ink"
    >
      <p>
        {cause ? `${cause} ` : ""}최신 내용을 불러오지 못했습니다. 지금 보이는 내용은 마지막으로
        불러온 것이며, 이 화면의 입력은 유지됩니다.
      </p>
      {error instanceof ApiError && error.retryable === false ? null : (
        <WaitButton
          key={`${waitSeconds}:${errorInstanceId(error)}`}
          waitSeconds={waitSeconds}
          busy={refreshing}
          label="다시 불러오기"
          busyLabel="불러오는 중"
          onClick={onRetry}
        />
      )}
    </div>
  );
}

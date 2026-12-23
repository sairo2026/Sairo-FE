"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { ErrorScreen } from "./error-screen";
import { PageSkeleton } from "./skeleton";

export type QueryGateProps<T> = {
  query: UseQueryResult<T, unknown>;
  loadingLabel: string;
  children: (data: T) => ReactNode;
};

export function QueryGate<T>({ query, loadingLabel, children }: QueryGateProps<T>) {
  if (query.isPending) return <PageSkeleton label={loadingLabel} />;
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
  return <>{children(query.data)}</>;
}

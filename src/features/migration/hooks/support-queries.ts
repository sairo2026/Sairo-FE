"use client";

import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@/shared/api/client";
import { fetchAllowedExportTables, fetchExport, listExports } from "../api/export.api";

export const exportKeys = {
  all: ["migration", "exports"] as const,
  lists: ["migration", "exports", "list"] as const,
  list: (params: object) => ["migration", "exports", "list", params] as const,
  detail: (exportId: number) => ["migration", "exports", "detail", exportId] as const,
  allowedTables: ["migration", "exports", "allowed-tables"] as const,
  summary: ["migration", "exports", "summary"] as const,
  schedule: ["migration", "exports", "schedule"] as const,
  events: (exportId: number) => ["migration", "exports", "events", exportId] as const,
};

export function useExports(params: { page: number; size: number }) {
  return useQuery({ queryKey: exportKeys.list(params), queryFn: () => listExports(params) });
}

export function useAllowedExportTables() {
  return useQuery({ queryKey: exportKeys.allowedTables, queryFn: fetchAllowedExportTables });
}

const POLL_INTERVAL_MS = 2000;

export function useExportStatus(exportId: number | null, pollIntervalMs = POLL_INTERVAL_MS) {
  return useQuery({
    queryKey: exportKeys.detail(exportId ?? 0),
    queryFn: () => fetchExport(exportId ?? 0),
    enabled: exportId !== null,
    refetchInterval: (query) =>
      // 본인 확인이 필요하다는 답은 다시 물어도 바뀌지 않는다.
      !(query.state.error instanceof ApiError && query.state.error.isStepUpRequired) &&
      (query.state.data?.status === "PENDING" || query.state.data?.status === "PROCESSING")
        ? pollIntervalMs
        : false,
  });
}

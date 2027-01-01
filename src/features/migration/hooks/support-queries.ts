"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchAllowedExportTables, fetchExport, listExports } from "../api/export.api";
import type { ExportDetailWire } from "../api/export-options.api";

import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";

export function useExportScope() {
  const { context, role } = useOfficeAccess();
  return [context.officeId, role, readTabPrincipalEpoch("member")] as const;
}

const fresh = { gcTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always" } as const;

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
  return useQuery({
    ...fresh,
    queryKey: [...exportKeys.list(params), ...useExportScope()],
    queryFn: () => listExports(params),
  });
}

export function useAllowedExportTables() {
  return useQuery({
    ...fresh,
    queryKey: [...exportKeys.allowedTables, ...useExportScope()],
    queryFn: fetchAllowedExportTables,
  });
}

const POLL_INTERVAL_MS = 2000;

/** 임시 주소는 조회 캐시나 화면에 보관하지 않는다. */
export function exportStatusOf(result: ExportDetailWire) {
  return {
    exportId: result.exportId,
    status: result.status,
    fileExpiresAt: result.fileExpiresAt,
    failureReason: result.failureReason,
    tables: result.tables,
    from: result.from,
    to: result.to,
    cancellable: result.cancellable,
    retryable: result.retryable,
  };
}
export type ExportStatus = ReturnType<typeof exportStatusOf>;

export function useExportStatus(exportId: number | null, pollIntervalMs = POLL_INTERVAL_MS) {
  return useQuery({
    ...fresh,
    queryKey: [...exportKeys.detail(exportId ?? 0), ...useExportScope()],
    queryFn: async ({ signal }) => {
      const result = await fetchExport(exportId ?? 0, { signal });
      if (result.exportId !== exportId) throw new Error("내보내기 번호가 다릅니다.");
      return exportStatusOf(result);
    },
    enabled: exportId !== null,
    refetchInterval: (query) =>
      query.state.status === "success" &&
      (query.state.data?.status === "PENDING" || query.state.data?.status === "PROCESSING")
        ? pollIntervalMs
        : false,
  });
}

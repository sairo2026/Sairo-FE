"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchAllowedExportTables, fetchExport, listExports } from "../api/export.api";

import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";

function useExportScope() {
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

export function useExportStatus(exportId: number | null) {
  return useQuery({
    ...fresh,
    queryKey: [...exportKeys.detail(exportId ?? 0), ...useExportScope()],
    queryFn: async ({ signal }) => {
      const result = await fetchExport(exportId ?? 0, signal);
      if (result.exportId !== exportId) throw new Error("내보내기 번호가 다릅니다.");
      // 임시 주소는 조회 캐시나 화면에 보관하지 않는다.
      return {
        status: result.status,
        fileExpiresAt: result.fileExpiresAt,
        failureReason: result.failureReason,
      };
    },
    enabled: exportId !== null,
    refetchInterval: (query) =>
      query.state.status === "success" &&
      (query.state.data?.status === "PENDING" || query.state.data?.status === "PROCESSING")
        ? POLL_INTERVAL_MS
        : false,
  });
}

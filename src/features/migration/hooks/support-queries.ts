"use client";

import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { ApiError } from "@/shared/api/client";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import {
  readTabPrincipalEpoch,
  subscribeTabPrincipalEpoch,
} from "@/shared/session/session-principal";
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

const subscribeMemberEpoch = (listener: () => void) =>
  subscribeTabPrincipalEpoch("member", listener);
const readMemberEpoch = () => readTabPrincipalEpoch("member");

/**
 * 내보내기 조회의 열쇠 뒤에 붙이는 범위. 내려받기 주소가 들어 있어 사무소·역할·계정 확인이 바뀌면
 * 앞서 받은 결과를 쓰지 않는다.
 */
export function useExportScope() {
  const { context, role } = useOfficeAccess();
  const epoch = useSyncExternalStore(subscribeMemberEpoch, readMemberEpoch, () => 0);
  return [context.officeId ?? null, role, epoch] as const;
}

export function useExports(params: { page: number; size: number }) {
  const scope = useExportScope();
  return useQuery({
    queryKey: [...exportKeys.list(params), ...scope],
    queryFn: () => listExports(params),
  });
}

export function useAllowedExportTables() {
  const scope = useExportScope();
  return useQuery({
    queryKey: [...exportKeys.allowedTables, ...scope],
    queryFn: fetchAllowedExportTables,
  });
}

const POLL_INTERVAL_MS = 2000;

export function useExportStatus(exportId: number | null, pollIntervalMs = POLL_INTERVAL_MS) {
  const scope = useExportScope();
  return useQuery({
    queryKey: [...exportKeys.detail(exportId ?? 0), ...scope],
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

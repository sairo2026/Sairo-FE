"use client";

import { useQuery } from "@tanstack/react-query";
import { ExportAllowedTablesResponseSchema } from "@/lib/api/contracts/migration.schema";
import { ApiError, apiFetch } from "@/shared/api/client";
import { useOptionalOfficeAccess } from "./office-access-context";
import { readTabPrincipalEpoch } from "./session-principal";
import { useWorkFeature } from "./work-features";

export const RECORD_SCOPE_RESTRICTED = "RECORD_SCOPE_RESTRICTED";

export const recordScopeKey = ["office", "record-scope"] as const;

const FRESH_MS = 60_000;

export function isRecordScopeRestricted(error: unknown): boolean {
  return error instanceof ApiError && error.code === RECORD_SCOPE_RESTRICTED;
}

/**
 * 본인 범위가 없는 구버전의 중개사만 이전 조회로 확인한다. 일반 오류로는 권한을 확정하지 않는다.
 */
async function fetchIsNarrowed(signal: AbortSignal): Promise<boolean> {
  try {
    await apiFetch("/api/exports/allowed-tables", {
      schema: ExportAllowedTablesResponseSchema,
      signal,
      retry: false,
      skipAuthEvents: true,
      skipStepUp: true,
    });
    return false;
  } catch (error) {
    if (isRecordScopeRestricted(error)) return true;
    throw error;
  }
}

/**
 * 기록 범위 설정 기능과 현재 로그인한 직원에게 적용되는 범위는 별개다.
 * 직원의 범위를 확인하는 동안과 조회 실패를 구분한다. 실제 권한은 서버가 요청마다 판단한다.
 */
export function useRecordScope(): {
  isNarrowed: boolean;
  /** 기능이 켜진 사무소의 중개사인데 범위가 좁혀졌는지 아직 모르는 동안. */
  isChecking: boolean;
  isSettled: boolean;
  failed: boolean;
  retry: () => void;
} {
  const access = useOptionalOfficeAccess();
  const feature = useWorkFeature("recordScope");
  const staff = access?.role === "AGENT" || access?.role === "DEPUTY";
  // 서버가 범위 제한 기능 자체가 없다고 답했으면 좁혀질 수 없다. 그 뒤의 재조회나 재조회 실패로 저장을 막지 않는다.
  const unlimited =
    feature.status === "off" &&
    (feature.myRecordScope === undefined || feature.myRecordScope === "ALL");
  const supplied = feature.myRecordScope;
  const enabled = feature.status === "on" && access?.role === "AGENT" && supplied === undefined;
  const query = useQuery({
    queryKey: [
      ...recordScopeKey,
      "narrowed",
      access?.context.officeId ?? null,
      readTabPrincipalEpoch("member"),
    ],
    queryFn: ({ signal }) => fetchIsNarrowed(signal),
    enabled,
    staleTime: FRESH_MS,
  });
  const isChecking =
    (staff && !unlimited && (feature.status === "checking" || feature.refreshing)) ||
    (enabled && (query.isPending || query.isFetching));
  const unavailable =
    staff &&
    !unlimited &&
    (feature.status === "failed" || Boolean(feature.error) || supplied === "UNKNOWN");
  const failed = !isChecking && (unavailable || (enabled && query.isError));
  return {
    isNarrowed: (staff && supplied === "ASSIGNED_AND_SHARED") || (enabled && query.data === true),
    isChecking,
    failed,
    retry: unavailable ? feature.retry : () => void query.refetch(),
    isSettled: !isChecking,
  };
}

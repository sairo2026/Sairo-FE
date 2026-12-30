"use client";

import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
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
 * 직원의 업무 범위가 담당·공유 기록으로 좁혀졌는지 확인한다.
 * 범위 값을 직접 알려 주는 응답이 없어, 좁힌 사무소에서 막히는 조회가 그 이유로 거절되는지로 판단한다.
 */
async function fetchIsNarrowed(signal: AbortSignal): Promise<boolean> {
  try {
    await apiFetch("/api/exports/allowed-tables", {
      schema: z.unknown(),
      signal,
      retry: false,
      skipAuthEvents: true,
      skipStepUp: true,
    });
    return false;
  } catch (error) {
    if (isRecordScopeRestricted(error)) return true;
    if (error instanceof ApiError && error.status === 403) return false;
    throw error;
  }
}

/**
 * 업무 범위 상태. 기능이 없는 서버와 대표·중개보조원에게는 언제나 좁혀지지 않은 것으로 답해 지금 화면을 그대로 둔다.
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
  const agent = access?.role === "AGENT";
  const enabled = feature.status === "on" && agent;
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
    (agent && feature.status === "checking") ||
    (enabled && (query.isPending || (query.isFetching && query.isError)));
  const failed =
    (agent && feature.status === "failed") || (enabled && query.isError && !query.isFetching);
  return {
    isNarrowed: enabled && query.data === true,
    isChecking,
    failed,
    retry: feature.status === "failed" ? feature.retry : () => void query.refetch(),
    isSettled: !isChecking,
  };
}

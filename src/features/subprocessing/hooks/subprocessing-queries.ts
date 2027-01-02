"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  readTabPrincipalEpoch,
  readConfirmedSessionPrincipal,
} from "@/shared/session/session-principal";
import { ApiError } from "@/shared/api/client";
import {
  fetchSubprocessingEvents,
  fetchSubprocessingStatus,
  recordSubprocessingConsent,
  withdrawSubprocessingConsent,
} from "../api/subprocessing-consent.api";
import type { ConsentRequest, SubprocessingChange } from "../api/subprocessing-consent.api";

export const subprocessingKeys = {
  status: ["subprocessing-consent", "status"] as const,
  events: ["subprocessing-consent", "events"] as const,
};

/** 서버에 기능이 없거나(404) 이 계정에 열려 있지 않으면(403) 화면을 조용히 숨긴다. */
export function isUnavailableError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 403);
}

/**
 * 재위탁 동의 상태. 진입 배너와 링크는 조회가 실패해도 오류를 보이지 않고 숨기므로 다시 시도하지 않는다.
 * isEnabled가 false면 요청 자체를 보내지 않는다(비대표 등).
 */
export function useSubprocessingStatus(isEnabled = true, { isFresh = false } = {}) {
  return useQuery({
    queryKey: subprocessingKeys.status,
    queryFn: fetchSubprocessingStatus,
    enabled: isEnabled,
    retry: false,
    // 동의 화면은 열 때마다 서버의 현재 문서 버전을 다시 받아 버전 충돌을 줄인다.
    refetchOnMount: isFresh ? "always" : true,
  });
}

export function useSubprocessingEvents(isEnabled: boolean) {
  return useQuery({
    queryKey: subprocessingKeys.events,
    queryFn: fetchSubprocessingEvents,
    enabled: isEnabled,
    retry: false,
  });
}

function useConsentChange<T>(mutationFn: (value: T) => Promise<SubprocessingChange>) {
  const queryClient = useQueryClient();
  const currentStatus = () =>
    queryClient.getQueryCache().find({ queryKey: subprocessingKeys.status, exact: true });
  return useMutation({
    mutationFn,
    onMutate: () => {
      const original = currentStatus();
      const epoch = readTabPrincipalEpoch("member");
      const principal = readConfirmedSessionPrincipal("member");
      // 화면이 바뀌면 새 사무소의 조회를 취소하거나 이전 사무소 상태를 캐시에 쓰지 않는다.
      return () => {
        if (!original || currentStatus() !== original || readTabPrincipalEpoch("member") !== epoch)
          return "changed";
        const now = readConfirmedSessionPrincipal("member");
        if (principal && !now) return "checking";
        if (principal && (principal.userId !== now?.userId || principal.officeId !== now?.officeId))
          return "changed";
        return "same";
      };
    },
    onSuccess: async (change, _value, check) => {
      if (!check) return;
      const refreshIfChecking = async () => {
        // 같은 조회·세대에서 주체만 재확인 중이면 POST 본문을 쓰지 않고 현재 세션으로 두 상태를 다시 읽는다.
        await queryClient.invalidateQueries({ queryKey: ["subprocessing-consent"] });
      };
      const before = check();
      if (before === "changed") return;
      if (before === "checking") return refreshIfChecking();
      await queryClient.cancelQueries({ queryKey: subprocessingKeys.status, exact: true });
      const after = check();
      if (after === "changed") return;
      if (after === "checking") return refreshIfChecking();
      queryClient.setQueryData(subprocessingKeys.status, change.status);
      await queryClient.invalidateQueries({ queryKey: subprocessingKeys.events });
    },
  });
}

export function useRecordConsent() {
  return useConsentChange<ConsentRequest>((request) => recordSubprocessingConsent(request));
}

export function useWithdrawConsent() {
  return useConsentChange<string[]>((purposeCodes) => withdrawSubprocessingConsent(purposeCodes));
}

/** 상태를 다시 받는다. 버전 충돌이나 기능 닫힘 뒤에 화면을 서버 값에 맞춘다. */
export function useRefreshSubprocessingStatus() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: subprocessingKeys.status });
}

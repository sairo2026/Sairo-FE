"use client";

import { useQuery } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import type { GuestConsentPurposeCode, GuestConsentStatus } from "@/lib/api/contracts/visit.schema";
import { fetchGuestConsents } from "../api/guest-privacy.api";
import { rememberGuestConsentStatus } from "../model/guest-consent-memory";

export const guestConsentKeys = {
  status: (token: string) => ["visit", "guest-consent", token] as const,
};

/**
 * 동의 상태는 서버가 진실이다. 다른 탭에서 바꿨거나 새로 고친 뒤에도 같도록 마운트와 창 복귀 때마다 다시 조회한다.
 * 링크 토큰은 경로에만 쓰고 쿼리 키 밖의 어디에도 남기지 않는다.
 */
export function useGuestConsentStatus(token: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: guestConsentKeys.status(token ?? ""),
    queryFn: async ({ signal }) => {
      const status = await fetchGuestConsents(token ?? "", signal);
      rememberGuestConsentStatus(status);
      return status;
    },
    enabled: enabled && Boolean(token),
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
}

export function findPurpose(status: GuestConsentStatus | undefined, code: GuestConsentPurposeCode) {
  return status?.purposes.find((purpose) => purpose.purposeCode === code);
}

/** 동의 기능이 켜져 있고 이메일 인증 동의가 지금 유효하지 않으면 인증번호를 요청하지 못하게 한다. */
export function isEmailConsentBlocking(status: GuestConsentStatus | undefined): boolean {
  if (!status?.enabled) return false;
  return findPurpose(status, "CUSTOMER_EMAIL_VERIFICATION")?.effective !== true;
}

/** 동의·철회 응답의 최신 상태를 캐시에 넣고 선호 동의 문구 기억도 맞춘다. */
export function setGuestConsentStatus(
  queryClient: QueryClient,
  token: string,
  status: GuestConsentStatus,
): void {
  rememberGuestConsentStatus(status);
  queryClient.setQueryData(guestConsentKeys.status(token), status);
}

const SESSION_KEYS = [
  ["customer-visit-portal"],
  ["customer-visit-portal-index"],
  ["customer-portal-request"],
  ["customer-visit-preference"],
] as const;

/** 이메일 인증 세션에서 온 화면 데이터를 모두 비운다. 보이는 쿼리는 서버에서 다시 받는다. */
export function resetVerifiedSessionCaches(queryClient: QueryClient): Promise<unknown> {
  return Promise.all(SESSION_KEYS.map((queryKey) => queryClient.resetQueries({ queryKey })));
}

/** 저장해 둔 기본 방문 선호 데이터만 비운다. */
export function resetPreferenceCaches(queryClient: QueryClient): Promise<unknown> {
  return queryClient.resetQueries({ queryKey: ["customer-visit-preference"] });
}

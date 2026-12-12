"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import type { QueryClient } from "@tanstack/react-query";
import type { GuestConsentPurposeCode, GuestConsentStatus } from "@/lib/api/contracts/visit.schema";
import { fetchGuestConsents } from "../api/guest-privacy.api";
import { rememberGuestConsentStatus } from "../model/guest-consent-memory";

/**
 * 링크 토큰은 쿼리 키에 넣지 않고 queryFn 클로저로만 쓴다. 키가 하나라서 다른 링크의 상태가 남지 않도록
 * 화면을 떠나면(관찰자가 없어지면) 바로 캐시에서 지운다.
 */
export const GUEST_CONSENT_QUERY_KEY = ["visit", "guest-consent"] as const;

/**
 * 동의 상태는 서버가 진실이다. 다른 탭에서 바꿨거나 새로 고친 뒤에도 같도록 마운트와 창 복귀 때마다 다시 조회한다.
 * 링크 토큰은 경로에만 쓰고 쿼리 키 밖의 어디에도 남기지 않는다.
 */
export function useGuestConsentStatus(token: string | null | undefined, enabled = true) {
  const queryClient = useQueryClient();
  const lastToken = useRef(token);
  useEffect(() => {
    // 같은 화면이 다른 링크로 바뀌면 이전 링크의 상태가 남지 않게 비우고 다시 받는다.
    if (lastToken.current === token) return;
    lastToken.current = token;
    void queryClient.resetQueries({ queryKey: GUEST_CONSENT_QUERY_KEY });
  }, [queryClient, token]);
  return useQuery({
    queryKey: GUEST_CONSENT_QUERY_KEY,
    queryFn: async ({ signal }) => {
      const status = await fetchGuestConsents(token ?? "", signal);
      rememberGuestConsentStatus(status);
      return status;
    },
    enabled: enabled && Boolean(token),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
}

export function findPurpose(status: GuestConsentStatus | undefined, code: GuestConsentPurposeCode) {
  return status?.purposes.find((purpose) => purpose.purposeCode === code);
}

/**
 * 동의 기능이 켜져 있고 이메일 인증 동의가 지금 유효하지 않으면 인증번호를 요청하지 못하게 한다.
 * 정책: 서버의 동의 상태가 기준이다. `customerEmailGateEnforced`(서버 발송 게이트 플래그)가 꺼져 있어도
 * 대표 지시에 따라 동의가 유효하지 않은 동안은 화면에서 요청을 막는다.
 */
export function isEmailConsentBlocking(status: GuestConsentStatus | undefined): boolean {
  if (!status?.enabled) return false;
  return findPurpose(status, "CUSTOMER_EMAIL_VERIFICATION")?.effective !== true;
}

/** 동의·철회 응답의 최신 상태를 캐시에 넣고 선호 동의 문구 기억도 맞춘다. */
export function setGuestConsentStatus(queryClient: QueryClient, status: GuestConsentStatus): void {
  rememberGuestConsentStatus(status);
  queryClient.setQueryData(GUEST_CONSENT_QUERY_KEY, status);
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

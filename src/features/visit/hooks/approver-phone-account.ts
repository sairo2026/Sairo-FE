"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchSignupTerms } from "@/features/auth/api/account.api";

export type ApproverPhoneAccountAvailability = "available" | "unavailable" | "unknown";

/**
 * 번호 인증 계정(승인자 OTP)은 가입의 휴대폰 인증과 같은 서버 설정을 쓴다.
 * 서버가 휴대폰 인증을 쓰지 않으면(`phoneVerificationRequired=false`) 문자가 발송되지 않아 계정을 만들거나 로그인할 수 없다.
 * - available: 서버가 휴대폰 인증을 쓴다고 확인됨
 * - unavailable: 서버가 휴대폰 인증을 쓰지 않는다고 확인됨
 * - unknown: 조회 중이거나 조회에 실패해 아직 확인되지 않음(확인되기 전에는 계정을 광고하지 않는다)
 */
export function useApproverPhoneAccountAvailability(
  enabled = true,
): ApproverPhoneAccountAvailability {
  const terms = useQuery({
    // 가입 화면과 같은 조회·캐시를 쓴다.
    queryKey: ["auth", "terms", "SIGNUP"],
    queryFn: fetchSignupTerms,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    enabled,
  });
  if (terms.data === undefined) return "unknown";
  return terms.data.phoneVerificationRequired ? "available" : "unavailable";
}

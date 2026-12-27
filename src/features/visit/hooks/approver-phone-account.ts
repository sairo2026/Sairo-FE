"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchSignupTerms } from "@/features/auth/api/account.api";

/** 가입 화면의 terms 캐시(staleTime 무한)와 섞이지 않도록 승인자 화면 전용 키를 쓴다. */
export const APPROVER_PHONE_ACCOUNT_QUERY_KEY = ["visit", "approver", "phone-account"] as const;

export type ApproverPhoneAccountAvailability = "available" | "unavailable" | "unknown";

/**
 * 번호 인증 계정(승인자 OTP)은 가입의 휴대폰 인증과 같은 서버 설정(`phoneVerificationRequired`)을 쓴다.
 * 서버가 휴대폰 인증을 쓰지 않으면 문자가 발송되지 않아 계정을 만들거나 로그인할 수 없다.
 *
 * 값은 이 화면이 열릴 때 새로 성공한 조회로만 인정한다. 이전에 받은 캐시 값은 화면에 쓰지 않는다.
 * - available / unavailable: 지금 막 성공한 조회에서 서버가 알려 준 값
 * - unknown: 조회 중이거나 조회에 실패했거나 캐시 값만 있음(확인되기 전에는 계정을 광고하지 않는다)
 */
export function useApproverPhoneAccountAvailability(
  enabled = true,
): ApproverPhoneAccountAvailability {
  const terms = useQuery({
    queryKey: APPROVER_PHONE_ACCOUNT_QUERY_KEY,
    queryFn: fetchSignupTerms,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    enabled,
  });
  // 재조회가 실패하면 status가 error가 되므로 이전 데이터가 남아 있어도 쓰지 않는다.
  if (!terms.isSuccess || terms.isFetching || terms.isPlaceholderData) return "unknown";
  return terms.data.phoneVerificationRequired ? "available" : "unavailable";
}

"use client";

import { useApproverPhoneAccountAvailability } from "../hooks/approver-phone-account";

/**
 * 평가 안내 끝에 붙는 번호 인증 계정 문장. 서버가 휴대폰 인증을 쓴다고 새로 확인된 때만 보인다.
 * 조회 중·조회 실패·꺼진 환경에서는 계정을 만들 수 없으므로 이 문장 없이 나머지 안내만 보인다.
 */
export function ApproverReviewAccountHint() {
  const availability = useApproverPhoneAccountAvailability();
  if (availability !== "available") return null;
  return <> 링크가 만료되어도 번호 인증 계정으로 같은 평가를 입력할 수 있습니다.</>;
}

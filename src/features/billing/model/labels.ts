import type { BadgeTone } from "@/shared/components/ui/badge";

type Labeled = { label: string; tone: BadgeTone };

export const SUBSCRIPTION_STATUS: Record<string, Labeled> = {
  PRE_PAYMENT: { label: "결제 전", tone: "amber" },
  TRIAL: { label: "무료 이용 중", tone: "teal" },
  ACTIVE: { label: "구독 중", tone: "green" },
  PAST_DUE_GRACE: { label: "미납 유예", tone: "amber" },
  PAST_DUE_RESTRICTED: { label: "미납 제한", tone: "red" },
  SUSPENDED: { label: "인증 중단", tone: "red" },
  ENDED: { label: "종료", tone: "gray" },
};

export const INVOICE_STATUS: Record<string, Labeled> = {
  UNBILLED: { label: "미청구", tone: "gray" },
  PROCESSING: { label: "처리 중", tone: "blue" },
  VERIFYING: { label: "확인 중", tone: "amber" },
  PAID: { label: "성공", tone: "green" },
  FAILED: { label: "실패", tone: "red" },
  PARTIALLY_REFUNDED: { label: "일부 환불", tone: "teal" },
  FULLY_REFUNDED: { label: "전액 환불", tone: "teal" },
  CANCELLED: { label: "취소", tone: "gray" },
};

export const REFUND_STATUS: Record<string, Labeled> = {
  RECEIVED: { label: "접수", tone: "blue" },
  REVIEWING: { label: "검토 중", tone: "blue" },
  PROCESSING: { label: "카드 취소 요청 중", tone: "blue" },
  APPROVED: { label: "검토 승인(카드 취소 전)", tone: "teal" },
  REJECTED: { label: "거절", tone: "red" },
  VERIFYING: { label: "카드 취소 결과 확인 중", tone: "amber" },
  COMPLETED: { label: "환불 완료", tone: "green" },
  FAILED: { label: "환불 실패", tone: "red" },
};

export const REFUND_REASONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "CANCELLATION", label: "해지" },
  { value: "AUTH_SUSPENSION", label: "인증 중단" },
  { value: "DUPLICATE_CHARGE", label: "중복 청구" },
  { value: "INCORRECT_CHARGE", label: "잘못된 청구" },
  { value: "SERVICE_FAILURE", label: "서비스 장애" },
  { value: "LATE_APPROVAL", label: "승인 지연" },
  { value: "POLICY_COMPENSATION", label: "정책 보상" },
  { value: "WITHDRAWAL_REQUEST", label: "이용 취소·청약철회 요청" },
  { value: "LEGAL_WITHDRAWAL", label: "법령에 따른 청약철회·환불" },
  { value: "FIRST_PAYMENT_FULL_REFUND", label: "첫 결제 전액 환불" },
  { value: "OTHER", label: "기타" },
];

/** 사용자가 환불을 신청할 때 고를 수 있는 사유. 나머지 사유는 시스템이 정한다. */
export const REFUND_REQUEST_REASONS: ReadonlyArray<{ value: string; label: string }> =
  REFUND_REASONS.filter(
    (item) => item.value === "DUPLICATE_CHARGE" || item.value === "INCORRECT_CHARGE",
  );

export const ATTEMPT_RESULT: Record<string, string> = {
  PROCESSING: "처리 중",
  VERIFYING: "확인 중",
  SUCCESS: "성공",
  FAILED: "실패",
};

export const FAILURE_CATEGORY: Record<string, string> = {
  INSUFFICIENT_FUNDS: "한도 초과",
  CARD_UNUSABLE: "카드 정지·만료",
  TIMEOUT: "기타",
  OTHER: "기타",
};

export const TAX_TYPES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "GENERAL", label: "일반" },
  { value: "SIMPLIFIED", label: "간이" },
  { value: "EXEMPT", label: "면세" },
  { value: "UNKNOWN", label: "모름" },
];

export const TAX_DOCUMENT_STATUS: Record<string, string> = {
  NOT_REQUIRED: "발급 대상 아님",
  PENDING: "발급 대기",
  ISSUED: "발급됨",
  ISSUE_FAILED: "발급 실패",
  AMENDED: "수정 발급",
  CANCELLED: "취소",
};

export const NOTICE_DECISION: Record<string, string> = {
  PENDING: "응답 대기",
  AGREED: "동의함",
  DECLINED: "거절함",
  NOT_REQUIRED: "응답 불필요",
  ENDED_NO_CONSENT: "미동의로 종료",
};

/** 구독 동의 화면에서 약관의 "1인 구간", "다인 구간"과 같은 말로 적는다. */
export const MEMBER_BAND_LABEL: Record<string, string> = {
  SOLO: "1인",
  TEAM: "다인",
};

/** SOLO와 TEAM은 서버의 인원 구간이다. 프로와 비즈니스가 모두 TEAM이라 하나로 정해 적지 않는다. */
export const PLAN_LABEL: Record<string, string> = {
  SOLO: "개인",
  TEAM: "프로 또는 비즈니스",
  ENTERPRISE: "기업",
  PERSONAL: "개인",
  PRO: "프로",
  BUSINESS: "비즈니스",
  BUSINESS_MAX: "비즈니스 맥스",
};

export function labelOf<T extends Record<string, unknown>>(map: T, key: string | null | undefined) {
  return key && key in map ? (map[key] as T[string]) : undefined;
}

export function isMissing(value: unknown): value is null | undefined {
  return value === null || value === undefined;
}

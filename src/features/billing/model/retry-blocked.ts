import type { SubscriptionCurrent } from "../api/wire";

const REASONS = [
  "NEW_CONSENT_REQUIRED",
  "BILLING_DAY_CHANGED",
  "CONSENT_NOT_RENEWABLE",
  "SEAT_LIMIT_EXCEEDED",
] as const;
export type RetryBlockedReason = (typeof REASONS)[number];

/** 미납 뒤 다시 결제할 수 없는 까닭. 값이 없거나 모르는 값이면 null이고 기존 안내를 쓴다. */
export function retryBlockedReasonOf(subscription: SubscriptionCurrent): RetryBlockedReason | null {
  const canPayAgain =
    subscription.status === "PAST_DUE_GRACE" ||
    subscription.status === "PAST_DUE_RESTRICTED" ||
    (subscription.status === "ENDED" && subscription.isInReturnPeriod);
  if (!canPayAgain) return null;
  return REASONS.find((reason) => reason === subscription.readiness.retryBlockedReason) ?? null;
}

/** 서버가 지금은 새 동의를 받을 수 없다고 알린 상태. 눌러도 거절될 동의 단추를 보이지 않는다. */
export function isNewConsentClosed(reason: RetryBlockedReason | null): boolean {
  return reason === "BILLING_DAY_CHANGED" || reason === "CONSENT_NOT_RENEWABLE";
}

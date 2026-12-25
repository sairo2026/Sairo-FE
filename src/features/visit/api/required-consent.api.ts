import { ApiError } from "@/shared/api/client";
import { GuestConsentStatusSchema } from "@/lib/api/contracts/visit.schema";
import type {
  GuestConsentPurposeState,
  GuestConsentStatus,
} from "@/lib/api/contracts/visit.schema";
import { approverAccessFetch } from "./guest-link.api";
import type { ApproverAccess } from "./guest-link.api";
import { fetchGuestConsents, withdrawGuestConsents } from "./guest-privacy.api";

/**
 * 필수 동의(방문 조율 개인정보 수집·이용)의 BE 계약을 이 모듈 하나에 가둔다.
 *
 * 가정(BE 스키마 확정 전): 아래 "가정" 표시는 BE가 보낼 확정 스키마로 바꿀 자리다. 화면과 훅은 이 모듈의
 * 반환 형태(RequiredConsentView, submitFields)만 쓰므로 계약이 정해지면 여기만 고친다.
 * 서버가 필수 동의 목적을 내려 주지 않으면(absent) 화면은 아무것도 그리지 않고 제출 본문도 바뀌지 않아
 * 지금의 고지만 있는 흐름과 같다.
 */
export type RequiredConsentRole = "customer" | "approver";

/** 가정: 목적 코드 이름은 BE 제안값이며 확정 전이다. */
export const REQUIRED_CONSENT_PURPOSE: Record<RequiredConsentRole, string> = {
  customer: "CUSTOMER_VISIT_COORDINATION",
  approver: "APPROVER_VISIT_COORDINATION",
};

export type RequiredConsentTarget =
  { role: "customer"; token: string } | { role: "approver"; access: ApproverAccess };

export type RequiredConsentView =
  | { offered: false }
  | {
      offered: true;
      purposeCode: string;
      state: GuestConsentPurposeState["state"];
      /** 지금 이 동의로 제출할 수 있는지. 서버가 CONSENTED로 판단한 경우만 true다. */
      effective: boolean;
      copy: GuestConsentPurposeState["copy"];
      noticeVersion: string;
      recordedAt: string | null;
    };

export function toRequiredConsentView(
  role: RequiredConsentRole,
  status: GuestConsentStatus | undefined,
): RequiredConsentView {
  const purpose = status?.purposes.find(
    (item) => item.purposeCode === REQUIRED_CONSENT_PURPOSE[role],
  );
  if (!status || !purpose) return { offered: false };
  return {
    offered: true,
    purposeCode: purpose.purposeCode,
    state: purpose.state,
    effective: purpose.effective,
    copy: purpose.copy,
    noticeVersion: status.noticeVersion,
    recordedAt: purpose.recordedAt ?? null,
  };
}

/**
 * 승인자 링크의 필수 동의 상태 조회. 가정: 승인자 링크·계정 화면 아래 `/consents`가 고객 링크와 같은 모양을 준다.
 * 이 주소가 아직 없으면(404) 필수 동의를 받지 않는 서버로 본다. 링크 자체가 무효면 화면의 다른 조회가 먼저 막는다.
 */
export async function fetchApproverConsentStatus(
  access: ApproverAccess,
  signal?: AbortSignal,
): Promise<GuestConsentStatus | null> {
  try {
    return await approverAccessFetch(access, "/consents", {
      skipAuthEvents: true,
      skipStepUp: true,
      retry: false,
      signal,
      schema: GuestConsentStatusSchema,
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export function fetchRequiredConsentStatus(target: RequiredConsentTarget, signal?: AbortSignal) {
  return target.role === "customer"
    ? fetchGuestConsents(target.token, signal)
    : fetchApproverConsentStatus(target.access, signal);
}

/**
 * 철회. 가정: 고객은 기존 철회 경로에 필수 목적 코드를 보내고, 승인자 철회 경로는 BE 확정 전이라
 * 승인자 링크에서는 철회 진입을 숨긴다(supportsWithdraw=false).
 */
export const SUPPORTS_REQUIRED_WITHDRAW: Record<RequiredConsentRole, boolean> = {
  customer: true,
  approver: false,
};

export function withdrawRequiredConsent(target: RequiredConsentTarget) {
  if (target.role !== "customer") {
    return Promise.reject(new Error("승인자 필수 동의 철회 계약이 아직 없습니다."));
  }
  return withdrawGuestConsents({
    token: target.token,
    purposeCodes: [REQUIRED_CONSENT_PURPOSE.customer],
  });
}

/**
 * 제출 본문에 붙일 필수 동의 필드. 가정: 필드 이름은 BE 확정 전이다.
 * 서버가 필수 동의를 내려 주지 않으면 빈 객체라 본문이 그대로다.
 */
export function requiredConsentSubmitFields(view: RequiredConsentView): Record<string, string> {
  if (!view.offered) return {};
  return { requiredConsentCopyVersion: view.copy.version };
}

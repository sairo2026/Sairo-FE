import {
  GuestConsentChangeSchema,
  GuestConsentStatusSchema,
  GuestPrivacyIntakeResponseSchema,
  GuestPrivacyIntakeStatusSchema,
} from "@/lib/api/contracts/visit.schema";
import type { GuestConsentPurposeCode } from "@/lib/api/contracts/visit.schema";
import { apiFetch } from "@/shared/api/client";

export type GuestRightsTarget =
  | { kind: "CUSTOMER" | "APPROVER_PROPERTY"; token: string; noticeVersion: string }
  | { kind: "APPROVER_PORTAL"; approvalId: number; noticeVersion: string };

export type GuestRightsInput = {
  requestType: string;
  requesterRole: string;
  contactChannel: string;
  contact: string;
  requestNote: string | null;
};

export function submitGuestPrivacyIntake(request: {
  target: GuestRightsTarget;
  input: GuestRightsInput;
}) {
  const { target, input } = request;
  const common = {
    ...input,
    acknowledgedNoticeVersion: target.noticeVersion,
  };
  if (target.kind === "APPROVER_PORTAL") {
    return apiFetch("/api/approver-portal/privacy-intakes", {
      method: "POST",
      body: { approvalId: target.approvalId, ...common },
      schema: GuestPrivacyIntakeResponseSchema,
      skipAuthEvents: true,
      skipStepUp: true,
    });
  }
  return apiFetch("/api/public/privacy-intakes", {
    method: "POST",
    body: { linkKind: target.kind, token: target.token, ...common },
    schema: GuestPrivacyIntakeResponseSchema,
    skipAuthEvents: true,
    skipStepUp: true,
  });
}

/** 링크 토큰은 경로에만 둔다. 로그인·CSRF 없이 호출하며 인증 이벤트와 단계 인증을 건드리지 않는다. */
const GUEST = { retry: false, skipAuthEvents: true, skipStepUp: true } as const;

function consentBase(token: string) {
  return `/api/public/customer-visit-links/${encodeURIComponent(token)}/consents`;
}

export function fetchGuestConsents(token: string, signal?: AbortSignal) {
  return apiFetch(consentBase(token), { ...GUEST, signal, schema: GuestConsentStatusSchema });
}

export function recordGuestConsent(request: {
  token: string;
  noticeVersion: string;
  copyVersion: string;
  purposeCodes: GuestConsentPurposeCode[];
}) {
  const { token, ...body } = request;
  return apiFetch(consentBase(token), {
    ...GUEST,
    method: "POST",
    body,
    schema: GuestConsentChangeSchema,
  });
}

export function withdrawGuestConsents(request: {
  token: string;
  purposeCodes: GuestConsentPurposeCode[];
}) {
  return apiFetch(`${consentBase(request.token)}/withdrawals`, {
    ...GUEST,
    method: "POST",
    body: { purposeCodes: request.purposeCodes },
    schema: GuestConsentChangeSchema,
  });
}

/** 접수 확인 코드는 본문에만 담는다. 주소나 쿼리에 두지 않는다. */
export function fetchGuestPrivacyIntakeStatus(receiptCode: string) {
  return apiFetch("/api/public/privacy-intakes/status", {
    ...GUEST,
    method: "POST",
    body: { receiptCode },
    schema: GuestPrivacyIntakeStatusSchema,
  });
}

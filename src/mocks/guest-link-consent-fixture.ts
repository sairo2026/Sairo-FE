import {
  GUEST_LINK_CONSENT_APPROVER_1_0,
  GUEST_LINK_CONSENT_APPROVER_1_0_SHA256,
  GUEST_LINK_CONSENT_CUSTOMER_1_0,
  GUEST_LINK_CONSENT_CUSTOMER_1_0_SHA256,
} from "@/shared/legal/documents/notices";
import type {
  GuestLinkConsent,
  GuestLinkConsentAudience,
} from "@/features/visit/model/guest-link-consent";

const ITEM_CODES = ["COLLECTED_ITEMS", "PURPOSE", "RETENTION", "CONTROLLER", "REFUSAL"] as const;

/**
 * BE가 링크 응답의 privacyNotice.consent로 내려 주는 모양을 FE 게시 원문에서 만든다(시험·데모용).
 * 고객 응답은 서버가 사무소 값을 채우고, 승인자 응답은 사무소명·업무 연락처가 자리 표시로 남는다.
 */
export function buildMockGuestLinkConsent(
  audience: GuestLinkConsentAudience,
  overrides: Partial<GuestLinkConsent> = {},
): GuestLinkConsent {
  const customer = audience === "customer";
  const sourceText = customer ? GUEST_LINK_CONSENT_CUSTOMER_1_0 : GUEST_LINK_CONSENT_APPROVER_1_0;
  const values: Record<string, string> = {
    "보관 일수": "90",
    "운영사 상호": "주식회사 사이로",
    ...(customer ? { 사무소명: "새봄공인중개사사무소", "사무소 업무 연락처": "02-1234-5678" } : {}),
  };
  const fill = (text: string) =>
    text.replace(/\{([^}]+)\}/g, (placeholder, name: string) => values[name] ?? placeholder);
  const [checkText = "", ...lines] = sourceText.split("\n");
  const items = lines.map((line, index) => {
    const separator = line.indexOf(": ");
    return {
      code: ITEM_CODES[index] ?? `ITEM_${index}`,
      label: line.slice(0, separator),
      text: fill(line.slice(separator + 2)),
    };
  });
  return {
    purposeCode: customer ? "GUEST_LINK_CONSENT_CUSTOMER" : "GUEST_LINK_CONSENT_APPROVER",
    copyVersion: "1.0",
    checkText,
    items,
    retentionDays: 90,
    unresolvedVariables: customer ? [] : ["사무소명"],
    sourceText,
    contentHash: customer
      ? GUEST_LINK_CONSENT_CUSTOMER_1_0_SHA256
      : GUEST_LINK_CONSENT_APPROVER_1_0_SHA256,
    ...overrides,
  };
}

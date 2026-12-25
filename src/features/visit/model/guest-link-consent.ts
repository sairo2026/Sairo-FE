import { z } from "zod";
import {
  GUEST_LINK_CONSENT_APPROVER_1_0,
  GUEST_LINK_CONSENT_APPROVER_1_0_SHA256,
  GUEST_LINK_CONSENT_CUSTOMER_1_0,
  GUEST_LINK_CONSENT_CUSTOMER_1_0_SHA256,
} from "@/shared/legal/documents/notices";

/**
 * 비회원 링크 필수 동의(BE PR 803 계약)의 응답 모양과 문구 대조·본문 필드를 한 곳에 둔다.
 * 링크·승인자 조회 응답의 `privacyNotice.consent`가 없으면(구 서버) 동의 박스도 제출 필드도 없다.
 */
export const GuestLinkConsentSchema = z.object({
  purposeCode: z.string(),
  copyVersion: z.string(),
  checkText: z.string(),
  items: z.array(z.object({ code: z.string(), label: z.string(), text: z.string() })),
  retentionDays: z.number(),
  unresolvedVariables: z.array(z.string()),
  sourceText: z.string(),
  contentHash: z.string(),
});
export type GuestLinkConsent = z.infer<typeof GuestLinkConsentSchema>;

/** 링크 응답의 privacyNotice에 동의 객체를 더한 모양. 생성 계약에 아직 없는 필드라 여기서 확장한다. */
export const consentField = { consent: GuestLinkConsentSchema.nullish() } as const;

export type GuestLinkConsentAudience = "customer" | "approver";

const PURPOSE_CODE: Record<GuestLinkConsentAudience, string> = {
  customer: "GUEST_LINK_CONSENT_CUSTOMER",
  approver: "GUEST_LINK_CONSENT_APPROVER",
};

const PUBLISHED: Record<GuestLinkConsentAudience, { source: string; sha256: string }> = {
  customer: {
    source: GUEST_LINK_CONSENT_CUSTOMER_1_0,
    sha256: GUEST_LINK_CONSENT_CUSTOMER_1_0_SHA256,
  },
  approver: {
    source: GUEST_LINK_CONSENT_APPROVER_1_0,
    sha256: GUEST_LINK_CONSENT_APPROVER_1_0_SHA256,
  },
};

/**
 * 서버가 채우지 못한 변수를 FE가 채울 값. 승인자 응답에는 사무소가 하나로 정해지지 않아 사무소명이 자리 표시로 남는다(연락처 변수는 승인자 문구에서 빠졌다).
 * 값이 없으면 중립 표현으로 채운다: 사무소명은 "이 링크를 보낸 사무소"(DOCS 확정), 연락처는 "사무소".
 */
export type ConsentVariables = { officeName?: string | null; officeContactPhone?: string | null };

export type ConsentBlockReason = "MISMATCH" | "UNRESOLVED";

export type ConsentView =
  | {
      ok: true;
      copyVersion: string;
      checkText: string;
      items: { code: string; label: string; text: string }[];
    }
  | { ok: false; reason: ConsentBlockReason };

/** FE가 서버 대신 채워도 되는 변수(승인된 규칙). 고객 응답은 서버가 모두 채우므로 남은 변수가 있으면 막는다. */
const FE_RESOLVABLE: Record<GuestLinkConsentAudience, readonly string[]> = {
  customer: [],
  approver: ["사무소명"],
};

// 대체 표현: 사무소명은 DOCS 확정 문구. 승인자 사무소가 여럿이면 호출부가 쉼표로 모두 나열해 넘긴다(줄임 표기 없음).
const VARIABLE_VALUE: Record<string, { key: keyof ConsentVariables; fallback: string }> = {
  사무소명: { key: "officeName", fallback: "이 링크를 보낸 사무소" },
  "사무소 업무 연락처": { key: "officeContactPhone", fallback: "사무소" },
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 원문 한 줄의 {변수} 자리를 아무 글자로 보고 서버가 채운 문장이 그 줄과 같은 모양인지 본다. */
function lineMatches(template: string, filled: string): boolean {
  const pattern = template
    .split(/(\{[^}]+\})/)
    .map((part) => (/^\{[^}]+\}$/.test(part) ? "(.+?)" : escapeRegExp(part)))
    .join("");
  return new RegExp(`^${pattern}$`).test(filled);
}

function fillRemaining(text: string, variables: ConsentVariables): string {
  return text.replace(/\{([^}]+)\}/g, (placeholder, name: string) => {
    const rule = VARIABLE_VALUE[name];
    if (!rule) return placeholder;
    const value = variables[rule.key];
    return value && value.trim() !== "" ? value.trim() : rule.fallback;
  });
}

/**
 * 서버가 준 동의 문구를 화면에 쓸 수 있는지 대조한다.
 * 1) 서버 원문·해시가 FE가 게시한 원문·해시와 같고 2) 서버가 채운 체크 문구와 항목이 그 원문의 줄과 같은 모양이며
 * 3) 모르는 변수가 남지 않았을 때만 화면에 보인다. 어느 하나라도 어긋나면 체크와 제출을 막는다.
 */
export function buildConsentView(
  audience: GuestLinkConsentAudience,
  consent: GuestLinkConsent,
  variables: ConsentVariables = {},
): ConsentView {
  const published = PUBLISHED[audience];
  if (
    consent.purposeCode !== PURPOSE_CODE[audience] ||
    consent.sourceText !== published.source ||
    consent.contentHash !== published.sha256
  ) {
    return { ok: false, reason: "MISMATCH" };
  }
  const [checkLine, ...itemLines] = published.source.split("\n");
  if (consent.checkText !== checkLine || consent.items.length !== itemLines.length) {
    return { ok: false, reason: "MISMATCH" };
  }
  const items: { code: string; label: string; text: string }[] = [];
  for (const [index, line] of itemLines.entries()) {
    const item = consent.items[index];
    const separator = line.indexOf(": ");
    const label = line.slice(0, separator);
    const template = line.slice(separator + 2);
    if (!item || item.label !== label || !lineMatches(template, item.text)) {
      return { ok: false, reason: "MISMATCH" };
    }
    items.push({ code: item.code, label, text: fillRemaining(item.text, variables) });
  }
  // 서버가 자리 표시로 남겼다고 알린 변수 중 FE가 승인된 규칙으로 채우지 않는 것이 있으면 화면 문장에 티가 없어도 막는다.
  const allowed = FE_RESOLVABLE[audience];
  const unresolved =
    items.some((item) => /\{[^}]+\}/.test(item.text)) ||
    (consent.unresolvedVariables ?? []).some((name) => !allowed.includes(name));
  if (unresolved) return { ok: false, reason: "UNRESOLVED" };
  return { ok: true, copyVersion: consent.copyVersion, checkText: consent.checkText, items };
}

/** 필수 동의를 받는 저장·제출 본문에 합치는 필드. 동의 객체가 없으면 빈 객체다. */
export function privacyConsentFields(
  view: ConsentView | null,
): { privacyConsent: { copyVersion: string; accepted: true } } | Record<string, never> {
  return view?.ok ? { privacyConsent: { copyVersion: view.copyVersion, accepted: true } } : {};
}

export const GUEST_LINK_CONSENT_DOCUMENT_PATH: Record<GuestLinkConsentAudience, string> = {
  customer: "/legal/link-consent/customer",
  approver: "/legal/link-consent/approver",
};

export const GUEST_LINK_CONSENT_SOURCE: Record<GuestLinkConsentAudience, string> = {
  customer: GUEST_LINK_CONSENT_CUSTOMER_1_0,
  approver: GUEST_LINK_CONSENT_APPROVER_1_0,
};

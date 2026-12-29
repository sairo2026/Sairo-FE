import { MARKETING_BODY } from "./documents/marketing";
import { PRIVACY_BODY } from "./documents/privacy";
import { PRIVACY_BODY_1_1_3 } from "./documents/privacy-1-1-3";
import { PRIVACY_BODY_1_2 } from "./documents/privacy-1-2";
import { PRIVACY_BODY_1_2_1 } from "./documents/privacy-1-2-1";
import { PROCESSING_OUTSOURCING_BODY } from "./documents/processing-outsourcing";
import { REFUND_BODY } from "./documents/refund";
import { SUBSCRIPTION_TERMS_BODY } from "./documents/subscription-terms";
import { PRIVACY_BODY_1_0 } from "./documents/previous/privacy-1-0";
import { PROCESSING_OUTSOURCING_BODY_1_0 } from "./documents/previous/processing-outsourcing-1-0";
import { PRIVACY_BODY_1_1 } from "./documents/previous/privacy-1-1";
import { PRIVACY_BODY_1_1_1 } from "./documents/previous/privacy-1-1-1";
import { REFUND_BODY_1_0 } from "./documents/previous/refund-1-0";
import { SUBSCRIPTION_TERMS_BODY_1_0 } from "./documents/previous/subscription-terms-1-0";
import { TERMS_BODY_1_0 } from "./documents/previous/terms-1-0";
import { TERMS_BODY } from "./documents/terms";
import { TERMS_BODY_1_2 } from "./documents/terms-1-2";

export type LegalDocumentSlug =
  | "terms"
  | "privacy"
  | "refund-policy"
  | "subscription-terms"
  | "processing-outsourcing"
  | "marketing";

type LegalVersionTiming = {
  publishedAt?: string;
  effectiveAt?: string;
  effectiveOnPublication?: boolean;
  /** 예정했던 시행을 연기했다. 새 시행 일정을 정할 때까지 이 버전은 시행되지 않고 시행일도 표시하지 않는다. */
  postponed?: boolean;
};

export type LegalVersionRecord = LegalVersionTiming & {
  version: string;
  body: string;
  effectiveDate: string;
};

export type LegalDocument = LegalVersionTiming & {
  slug: LegalDocumentSlug;
  title: string;
  summary: string;
  version: string;
  body: string;
  /** 화면에 표시하는 시행일이다. 서버 약관 카탈로그의 효력 시각과 같은 날짜를 적는다. */
  effectiveDate?: string;
  /** 직전 시행 버전의 본문과 시행일이다. 시행 버전이 바뀐 문서만 가진다. */
  previous?: LegalVersionRecord;
  /** previous보다 앞선 시행 버전이다. 이전 판은 고치지 않고 그대로 열람할 수 있게 둔다. */
  olderVersions?: readonly LegalVersionRecord[];
  /**
   * 화면에 보이는 본문과 시행 시각이 현재 판과 같고 표기만 다른 예전 버전이다. 이미 안내한 주소와 원문 바이트를 지키려고 남긴다.
   * 따로 시행한 판이 아니므로 이전 판 목록과 적용 기간에는 넣지 않는다.
   */
  formerLabels?: readonly { version: string; body: string }[];
  termsCode?: string;
  policyKind?: string;
  /** postponed인 개정판의 연기 안내 문구다. */
  postponementNotice?: string;
};

export const LEGAL_DOCUMENT_VERSION = "1.0";

/** 시행을 연기한 개정판 본문의 시행일 자리에 넣는 말이다. */
export const POSTPONED_EFFECTIVE_DATE_TEXT = "추후 안내할 날";

/** 본문과 화면에 표시할 시행일이다. 시행을 연기한 개정판은 날짜를 단정하지 않는다. */
export function displayedEffectiveDate(document: LegalDocument): string | undefined {
  return document.postponed ? POSTPONED_EFFECTIVE_DATE_TEXT : document.effectiveDate;
}

/**
 * 개인정보처리방침 1.2와 처리위탁 안내·수탁사 목록 1.1의 게시 시각(게시한 시각부터 시행, 소급 없음)이다.
 * 서버(OPS)에 1.2를 등록하는 공지·시행 시각과 같은 값(2026-12-22T00:00+09:00)으로 맞춘다. 서버는 과거 시각 등록을 허용한다.
 */
export const LEGAL_1_2_PUBLISHED_AT = "2026-12-22T00:00:00+09:00";

export const LEGAL_DOCUMENTS: readonly LegalDocument[] = [
  {
    slug: "terms",
    title: "이용약관",
    summary: "사무소가 사이로를 이용하는 조건과 회사와 사무소의 권리와 의무입니다.",
    version: "1.2",
    body: TERMS_BODY_1_2,
    effectiveDate: "2026년 12월 15일",
    publishedAt: "2026-12-13T18:00:00+09:00",
    effectiveAt: "2026-12-15T19:00:00+09:00",
    // 2026-12-15 예정 시행은 필요한 확인을 마치지 못해 연기했다. 새 일정은 확인 뒤 다시 정한다.
    postponed: true,
    postponementNotice:
      "이용약관 1.2의 시행을 연기합니다. 시행 일정은 필요한 확인을 마친 뒤 다시 안내하며, 그때까지 현행 이용약관 1.1이 계속 적용됩니다.",
    previous: { version: "1.1", body: TERMS_BODY, effectiveDate: "2026년 12월 1일" },
    olderVersions: [{ version: "1.0", body: TERMS_BODY_1_0, effectiveDate: "2026년 11월 10일" }],
    termsCode: "TOS",
    policyKind: "TERMS",
  },
  {
    slug: "privacy",
    title: "개인정보처리방침",
    summary: "사이로가 처리하는 개인정보의 항목, 목적, 보유 기간과 정보주체의 권리입니다.",
    // 서버에 게시한 표기가 1.2.1이다. 먼저 안내한 1.2 주소와 원문도 그대로 열린다.
    version: "1.2.1",
    body: PRIVACY_BODY_1_2_1,
    formerLabels: [{ version: "1.2", body: PRIVACY_BODY_1_2 }],
    publishedAt: LEGAL_1_2_PUBLISHED_AT,
    effectiveAt: LEGAL_1_2_PUBLISHED_AT,
    effectiveDate: "2026년 12월 22일",
    previous: {
      version: "1.1.3",
      body: PRIVACY_BODY_1_1_3,
      publishedAt: "2026-12-13T17:00:00+09:00",
      effectiveAt: "2026-12-13T17:00:00+09:00",
      effectiveDate: "2026년 12월 13일",
    },
    olderVersions: [
      {
        version: "1.1.2",
        body: PRIVACY_BODY,
        publishedAt: "2026-12-12T16:28:20.479+09:00",
        effectiveAt: "2026-12-12T16:28:20.479+09:00",
        effectiveDate: "2026년 12월 12일",
      },
      {
        version: "1.1.1",
        body: PRIVACY_BODY_1_1_1,
        effectiveDate: "2026년 12월 12일",
        effectiveOnPublication: true,
      },
      { version: "1.1", body: PRIVACY_BODY_1_1, effectiveDate: "2026년 12월 1일" },
      { version: "1.0", body: PRIVACY_BODY_1_0, effectiveDate: "2026년 11월 10일" },
    ],
    termsCode: "PRIVACY",
    policyKind: "PRIVACY",
  },
  {
    slug: "refund-policy",
    title: "환불정책",
    summary: "해지와 환불의 대상, 금액 계산, 신청과 처리 방법입니다.",
    version: "1.1",
    body: REFUND_BODY,
    effectiveDate: "2026년 11월 23일",
    previous: { version: "1.0", body: REFUND_BODY_1_0, effectiveDate: "2026년 11월 10일" },
    termsCode: "REFUND_POLICY",
    policyKind: "REFUND",
  },
  {
    slug: "subscription-terms",
    title: "구독·결제 약관",
    summary: "월 선불 자동결제 구독의 요금, 결제, 해지와 가격 변경 조건입니다.",
    version: "1.1",
    body: SUBSCRIPTION_TERMS_BODY,
    effectiveDate: "2026년 12월 1일",
    previous: {
      version: "1.0",
      body: SUBSCRIPTION_TERMS_BODY_1_0,
      effectiveDate: "2026년 11월 10일",
    },
    termsCode: "SUBSCRIPTION_PURCHASE",
  },
  {
    slug: "processing-outsourcing",
    title: "개인정보 처리위탁 안내",
    summary: "사무소가 입력한 정보의 처리위탁 조건과 수탁사 목록입니다.",
    version: "1.1",
    body: PROCESSING_OUTSOURCING_BODY,
    publishedAt: LEGAL_1_2_PUBLISHED_AT,
    effectiveAt: LEGAL_1_2_PUBLISHED_AT,
    effectiveDate: "2026년 12월 22일",
    previous: {
      version: "1.0",
      body: PROCESSING_OUTSOURCING_BODY_1_0,
      effectiveDate: "2026년 11월 10일",
    },
    policyKind: "PROCESSING_OUTSOURCING",
  },
  {
    slug: "marketing",
    title: "이메일 공지·혜택 안내 수신 동의",
    summary: "선택 동의의 수집 항목, 보유 기간, 철회 방법입니다.",
    version: LEGAL_DOCUMENT_VERSION,
    body: MARKETING_BODY,
    termsCode: "MARKETING",
  },
];

export function findLegalDocument(slug: string): LegalDocument | undefined {
  return LEGAL_DOCUMENTS.find((document) => document.slug === slug);
}

export function findLegalDocumentByTermsCode(termsCode: string): LegalDocument | undefined {
  return LEGAL_DOCUMENTS.find((document) => document.termsCode === termsCode);
}

export function findLegalDocumentByTermsCodeAndVersion(
  termsCode: string,
  version: string,
): LegalDocument | undefined {
  const current = findLegalDocumentByTermsCode(termsCode);
  if (!current || !isPublishedLegalVersion(current, version)) return undefined;
  return findCatalogLegalDocument(termsCode, version);
}

/** 동의 카탈로그의 버전은 서버가 확정한다. 가입 기기의 시계는 효력 판단에 쓰지 않는다. */
export function findCatalogLegalDocument(
  termsCode: string,
  version: string,
): LegalDocument | undefined {
  const current = findLegalDocumentByTermsCode(termsCode);
  if (!current || current.version === version) return current;
  return (
    findPreviousLegalDocument(current.slug, version) ??
    findFormerLabelLegalDocument(current.slug, version)
  );
}

const POLICY_KIND_ALIASES: Readonly<Record<string, LegalDocumentSlug>> = {
  SUBPROCESSORS: "processing-outsourcing",
};

export function findLegalDocumentByPolicyKind(kind: string): LegalDocument | undefined {
  const normalized = kind.toUpperCase();
  const alias = POLICY_KIND_ALIASES[normalized];
  if (alias) return findLegalDocument(alias);
  return LEGAL_DOCUMENTS.find((document) => document.policyKind === normalized);
}

export function legalDocumentPath(slug: LegalDocumentSlug): string {
  return `/legal/${slug}`;
}

/** 공개 약관 화면이 기본 버전을 고르는 요청 시각이다. 요청 시점 렌더링에서만 부른다. */
export function legalRequestTime(): number {
  return Date.now();
}

function legalVersionTimeline(document: LegalDocument): readonly LegalVersionRecord[] {
  if (!document.effectiveDate) return [];
  const {
    version,
    body,
    effectiveDate,
    effectiveAt,
    publishedAt,
    effectiveOnPublication,
    postponed,
  } = document;
  return [
    { version, body, effectiveDate, effectiveAt, publishedAt, effectiveOnPublication, postponed },
    ...legalPreviousVersions(document),
  ];
}

function startOfLegalVersion(record: LegalVersionTiming & { effectiveDate: string }): number {
  if (record.postponed) return Number.POSITIVE_INFINITY;
  const effective = record.effectiveAt
    ? Date.parse(record.effectiveAt)
    : parseKoreanDate(record.effectiveDate) - KST_OFFSET_MS;
  return record.publishedAt ? Math.max(effective, Date.parse(record.publishedAt)) : effective;
}

export function effectiveLegalVersion(document: LegalDocument, asOf: number): string {
  if (!document.previous) return document.version;
  const chain = legalVersionTimeline(document);
  return (
    chain.find((record) => asOf >= startOfLegalVersion(record))?.version ??
    chain.at(-1)?.version ??
    document.version
  );
}

export function publishedLegalVersionPath(slug: LegalDocumentSlug, version: string): string {
  return legalDocumentPath(slug) + "?version=" + encodeURIComponent(version);
}

export function previousLegalDocumentPath(slug: LegalDocumentSlug, version: string): string {
  return `/legal/previous/${slug}/${version}`;
}

/** 직전 시행 버전을 현재 문서와 같은 형태로 돌려준다. */
export function findPreviousLegalDocument(
  slug: string,
  version: string,
): LegalDocument | undefined {
  const current = findLegalDocument(slug);
  const record = current && legalPreviousVersions(current).find((item) => item.version === version);
  if (!current || !record) return undefined;
  return {
    ...current,
    title: `${current.title} (시행 버전 ${version})`,
    version: record.version,
    body: record.body,
    effectiveDate: record.effectiveDate,
    effectiveAt: record.effectiveAt,
    publishedAt: record.publishedAt,
    effectiveOnPublication: record.effectiveOnPublication,
    // 연기는 현재 개정판에만 적용한다. 이미 시행한 이전 판은 원래 시행일을 그대로 보여준다.
    postponed: record.postponed,
    postponementNotice: undefined,
    previous: undefined,
    olderVersions: undefined,
    formerLabels: undefined,
  };
}

/** 현재 판의 예전 표기로 연 문서를 그 표기와 원문 그대로 돌려준다. */
export function findFormerLabelLegalDocument(
  slug: string,
  version: string,
): LegalDocument | undefined {
  const current = findLegalDocument(slug);
  const label = current?.formerLabels?.find((item) => item.version === version);
  if (!current || !label) return undefined;
  return {
    ...current,
    title: `${current.title} (시행 버전 ${version})`,
    version: label.version,
    body: label.body,
    previous: undefined,
    olderVersions: undefined,
    formerLabels: undefined,
  };
}

/** 현재 판보다 앞선 시행 버전을 최신 순으로 돌려준다. */
export function legalPreviousVersions(document: LegalDocument): readonly LegalVersionRecord[] {
  return [...(document.previous ? [document.previous] : []), ...(document.olderVersions ?? [])];
}

/** 게시된 버전(현재 판과 그 예전 표기, 이전 판)인지 확인한다. */
export function isPublishedLegalVersion(
  document: LegalDocument,
  version: string,
  asOf = legalRequestTime(),
): boolean {
  const record =
    version === document.version || document.formerLabels?.some((item) => item.version === version)
      ? document
      : legalPreviousVersions(document).find((item) => item.version === version);
  return Boolean(record && (!record.publishedAt || asOf >= Date.parse(record.publishedAt)));
}

export type LegalVersionPeriod = {
  version: string;
  effectiveDate: string;
  /** 적용 기간을 문장으로 적은 값이다. 현재 판은 시행일부터 계속 적용한다. */
  period: string;
  isCurrent: boolean;
  isUpcoming: boolean;
};

const KOREAN_DATE = /^(\d{4})년 (\d{1,2})월 (\d{1,2})일$/;

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

function parseKoreanDate(value: string): number {
  const match = KOREAN_DATE.exec(value);
  if (!match) throw new Error("지원하지 않는 약관 시행일 형식입니다.");
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function dayBefore(value: string): string {
  const date = new Date(parseKoreanDate(value) - 24 * 60 * 60 * 1000);
  return `${date.getUTCFullYear()}년 ${date.getUTCMonth() + 1}월 ${date.getUTCDate()}일`;
}

export function legalVersionEffectiveLabel(
  record: LegalVersionTiming & { effectiveDate?: string },
) {
  if (!record.effectiveDate || record.postponed) return undefined;
  if (!record.effectiveAt && !record.publishedAt) {
    return record.effectiveOnPublication
      ? `${record.effectiveDate} 정정본 게시 시점`
      : record.effectiveDate;
  }
  const stamp = startOfLegalVersion({ ...record, effectiveDate: record.effectiveDate });
  const date = new Date(stamp + KST_OFFSET_MS);
  const pad = (value: number) => String(value).padStart(2, "0");
  const milliseconds = date.getUTCMilliseconds();
  const fraction = milliseconds ? `.${String(milliseconds).padStart(3, "0")}` : "";
  const clock = `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}${fraction}`;
  return `${date.getUTCFullYear()}년 ${date.getUTCMonth() + 1}월 ${date.getUTCDate()}일 ${clock} (한국시간)`;
}

/** 공개된 버전의 현재 상태와 적용 기간이다. 정확한 전환 시각이 있으면 그 시각을 사용한다. */
export function legalVersionPeriods(
  document: LegalDocument,
  asOf = legalRequestTime(),
  activeVersion = effectiveLegalVersion(document, asOf),
): readonly LegalVersionPeriod[] {
  const deferred = activeVersion !== effectiveLegalVersion(document, asOf);
  const chain = legalVersionTimeline(document).filter((item) =>
    isPublishedLegalVersion(document, item.version, asOf),
  );
  return chain.map((item, index) => {
    const next = chain[index - 1];
    const begins = legalVersionEffectiveLabel(item);
    const awaiting = deferred && item.version === document.version;
    const upcoming = awaiting || startOfLegalVersion(item) > asOf;
    const nextBegins = next ? legalVersionEffectiveLabel(next) : undefined;
    const endedSameDay =
      next && parseKoreanDate(next.effectiveDate) <= parseKoreanDate(item.effectiveDate);
    return {
      version: item.version,
      effectiveDate: item.effectiveDate,
      period: item.postponed
        ? "시행 연기"
        : awaiting
          ? "시행 확인 대기"
          : upcoming
            ? `${begins} 시행 예정`
            : !next || next.postponed || (deferred && next.version === document.version)
              ? `${begins}부터`
              : next.effectiveAt || next.publishedAt || next.effectiveOnPublication
                ? `${begins}부터 ${nextBegins} 직전까지`
                : endedSameDay
                  ? `${begins}부터 같은 날 다음 정정본이 게시되기 전까지`
                  : `${begins}부터 ${dayBefore(next.effectiveDate)}까지`,
      isCurrent: item.version === activeVersion,
      isUpcoming: upcoming,
    };
  });
}

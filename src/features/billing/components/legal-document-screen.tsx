"use client";

import Link from "next/link";
import { CONSENT_HISTORY_COPY } from "@/shared/consent/consent-copy";
import type { LegalCompanyInfo } from "@/shared/legal/use-legal-values";
import { PageHeader } from "@/shared/components/ui/page-header";
import { LegalDocumentView } from "@/shared/legal/legal-document-view";
import { SubprocessingSummary } from "@/shared/legal/subprocessing-summary";
import {
  LEGAL_DOCUMENTS,
  findFormerLabelLegalDocument,
  findLegalDocument,
  findPreviousLegalDocument,
  legalDocumentPath,
  previousLegalDocumentPath,
  effectiveLegalVersion,
  isPublishedLegalVersion,
  legalVersionEffectiveLabel,
  legalVersionPeriods,
  publishedLegalVersionPath,
} from "@/shared/legal/registry";
import type { LegalDocumentSlug } from "@/shared/legal/registry";

function LegalVersionHistory({
  slug,
  shownVersion,
  asOf,
  activeVersion,
}: {
  slug: LegalDocumentSlug;
  shownVersion: string;
  asOf?: number;
  activeVersion?: string;
}) {
  const current = findLegalDocument(slug);
  const periods = current ? legalVersionPeriods(current, asOf, activeVersion) : [];
  if (!current || periods.length < 2) return null;
  return (
    <section
      aria-label={`${current.title} 시행 버전과 적용 기간`}
      className="mb-4 rounded-card-flat border border-line bg-white px-6 py-4"
    >
      <p className="mb-2 text-body font-semibold text-ink">시행 버전과 적용 기간</p>
      <ul className="flex flex-col gap-1 text-body text-ink-2">
        {periods.map((item) => (
          <li key={item.version}>
            {item.version === shownVersion ? (
              <span className="font-semibold text-ink">
                버전 {item.version} · {item.period}
                {item.isCurrent ? " · 현재 시행 중" : ""} · 지금 보는 문서
              </span>
            ) : (
              <>
                <Link
                  href={
                    item.isCurrent || item.isUpcoming
                      ? publishedLegalVersionPath(slug, item.version)
                      : previousLegalDocumentPath(slug, item.version)
                  }
                  className="text-primary underline"
                >
                  버전 {item.version}
                </Link>{" "}
                · {item.period}
                {item.isCurrent ? " · 현재 시행 중" : ""}
              </>
            )}
          </li>
        ))}
      </ul>
      {slug === "privacy" ? (
        <p className="mt-2 text-body">
          <Link href="/legal/notices/privacy-correction" className="text-primary underline">
            처리방침 정정 안내(변경 전후 비교) 보기
          </Link>
        </p>
      ) : null}
    </section>
  );
}

export function LegalDocumentScreen({
  slug,
  previousVersion,
  upcomingDate,
  asOf,
  activeVersion,
  initialCompanyInfo,
}: {
  slug: LegalDocumentSlug;
  previousVersion?: string;
  upcomingDate?: string;
  asOf?: number;
  activeVersion?: string;
  initialCompanyInfo?: LegalCompanyInfo;
}) {
  const current = findLegalDocument(slug);
  const formerLabel = previousVersion
    ? findFormerLabelLegalDocument(slug, previousVersion)
    : undefined;
  const document = previousVersion
    ? (formerLabel ?? findPreviousLegalDocument(slug, previousVersion))
    : current;
  if (!current || !document) return null;
  const latestIsPublished = isPublishedLegalVersion(current, current.version, asOf);
  const awaitingActivation =
    asOf !== undefined &&
    activeVersion !== undefined &&
    activeVersion !== effectiveLegalVersion(current, asOf);
  return (
    <div className="flex flex-col gap-10">
      <div>
        {previousVersion ? (
          <p className="mb-4 rounded-card-flat border border-line bg-surface px-6 py-4 text-body text-ink-2">
            {current.postponed && current.postponementNotice && previousVersion === activeVersion
              ? `이 문서는 현재 시행 중인 버전 ${previousVersion}입니다. ${current.postponementNotice}`
              : upcomingDate
                ? `이 문서는 현재 시행 중인 버전 ${previousVersion}입니다. 개정 버전 ${current.version}은 ${upcomingDate}부터 시행합니다.`
                : formerLabel
                  ? `이 문서는 시행 버전 ${previousVersion}입니다. 버전 ${current.version}과 내용이 같고 버전 표기만 다릅니다.`
                  : `이 문서는 시행 버전 ${previousVersion}입니다.`}{" "}
            {latestIsPublished ? (
              <Link
                href={publishedLegalVersionPath(slug, current.version)}
                className="text-primary underline"
              >
                {upcomingDate || (current.postponed && previousVersion === activeVersion)
                  ? `개정 버전 ${current.version} 보기`
                  : `다른 버전 ${current.version} 보기`}
              </Link>
            ) : null}
          </p>
        ) : current.previous ? (
          <p className="mb-4 rounded-card-flat border border-line bg-surface px-6 py-4 text-body text-ink-2">
            {current.postponed && current.postponementNotice
              ? `이 문서는 아직 시행하지 않은 개정 버전 ${current.version}입니다. ${current.postponementNotice}`
              : upcomingDate
                ? `이 문서는 ${upcomingDate}부터 시행하는 개정 버전 ${current.version}입니다.`
                : awaitingActivation
                  ? `개정 버전 ${current.version}은 시행 확인을 기다리고 있습니다.`
                  : `시행 버전 ${current.version}은 ${legalVersionEffectiveLabel(current)}부터 시행합니다.`}{" "}
            <Link
              href={
                upcomingDate || current.postponed
                  ? publishedLegalVersionPath(slug, current.previous.version)
                  : previousLegalDocumentPath(slug, current.previous.version)
              }
              className="text-primary underline"
            >
              {upcomingDate || current.postponed
                ? `현재 시행 버전 ${current.previous.version} 보기`
                : `다른 버전 ${current.previous.version} 보기`}
            </Link>
          </p>
        ) : null}
        <LegalVersionHistory
          slug={slug}
          shownVersion={document.version}
          asOf={asOf}
          activeVersion={activeVersion}
        />
        {slug === "terms" && isPublishedLegalVersion(current, "1.2", asOf) ? (
          <p className="mb-4 text-body">
            <Link href="/legal/notices/terms-1-2" className="text-primary underline">
              이용약관 1.2 개정 안내 보기
            </Link>
          </p>
        ) : null}
        {slug === "marketing" ? (
          <p className="mb-4 text-body text-ink-2">
            이메일 수신 설정은{" "}
            <Link href="/account" className="text-primary underline">
              내 정보
            </Link>
            의 ‘{CONSENT_HISTORY_COPY.marketingToggle.label}’에서 변경할 수 있습니다.
          </p>
        ) : null}
        {/* 동의 절차는 1.1에서 생겼으므로 이전 판에는 요약을 붙이지 않는다. */}
        {slug === "processing-outsourcing" && !previousVersion ? (
          <SubprocessingSummary className="mb-6" />
        ) : null}
        <LegalDocumentView document={document} initialCompanyInfo={initialCompanyInfo} />
      </div>
      <nav aria-label="다른 약관과 정책" className="border-t border-line pt-6">
        <p className="mb-3 text-caption font-semibold text-ink">다른 약관과 정책</p>
        <ul className="flex flex-wrap gap-x-5 gap-y-2 text-caption text-ink-2">
          {LEGAL_DOCUMENTS.filter((item) => item.slug !== slug).map((item) => (
            <li key={item.slug}>
              <Link href={legalDocumentPath(item.slug)} className="hover:text-primary">
                {item.title}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

export function LegalIndexScreen({
  asOf,
  confirmedTermsVersion,
}: {
  asOf: number;
  confirmedTermsVersion?: string;
}) {
  return (
    <div>
      <PageHeader
        title="약관과 정책"
        description="사이로 서비스 이용과 개인정보 처리, 구독과 환불에 관한 약관과 정책입니다."
      />
      <ul className="mt-2 flex flex-col gap-3">
        {LEGAL_DOCUMENTS.map((item) => (
          <li key={item.slug}>
            <Link
              href={legalDocumentPath(item.slug)}
              className="block rounded-card-flat border border-line bg-white px-6 py-5 hover:border-primary"
            >
              <span className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-h3 font-semibold text-ink">{item.title}</span>
                <span className="text-caption text-ink-2">
                  시행 버전{" "}
                  {item.slug === "terms" && confirmedTermsVersion
                    ? confirmedTermsVersion
                    : effectiveLegalVersion(item, asOf)}
                </span>
              </span>
              <span className="mt-1 block text-body text-ink-2">{item.summary}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

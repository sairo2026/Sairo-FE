"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { PageHeader } from "@/shared/components/ui/page-header";
import { LegalMarkdown, legalTocEntries, prepareLegalBlocks } from "./legal-markdown";
import {
  displayedEffectiveDate,
  findLegalDocument,
  publishedLegalVersionPath,
  previousLegalDocumentPath,
} from "./registry";
import type { LegalDocument } from "./registry";
import { buildLegalValues, isMissingCompanyValue, useLegalCompanyInfo } from "./use-legal-values";
import type { LegalCompanyInfo } from "./use-legal-values";

function useDocumentBlocks(
  document: LegalDocument,
  effectiveDate?: string,
  initialCompanyInfo?: LegalCompanyInfo,
) {
  const company = useLegalCompanyInfo(initialCompanyInfo);
  const blocks = useMemo(
    () =>
      prepareLegalBlocks(
        document.body,
        buildLegalValues(
          document.version,
          company.data,
          effectiveDate ?? displayedEffectiveDate(document),
        ),
      ),
    [document, company.data, effectiveDate],
  );
  const isIncomplete = isMissingCompanyValue(document.body, company.data);
  return { blocks, isIncomplete, company };
}

/** 회사 정보를 받지 못해 본문의 연락처 같은 값이 빠졌다는 안내. 빠진 채로 온전한 문서처럼 보이지 않게 한다. */
function IncompleteNotice({ company }: { company: ReturnType<typeof useLegalCompanyInfo> }) {
  if (company.isFetching) {
    return (
      <p role="status" className="mb-4 text-caption text-ink-2">
        회사 정보를 불러오는 중입니다. 상호와 연락처가 잠시 비어 있을 수 있습니다.
      </p>
    );
  }
  return (
    <div role="alert" className="mb-4 flex flex-col items-start gap-2 text-caption text-danger">
      <p>
        {company.data === undefined
          ? "회사 정보를 불러오지 못해 상호나 연락처가 일부 표시되지 않습니다."
          : "회사 정보에 비어 있는 값이 있어 상호나 연락처가 일부 표시되지 않습니다."}
      </p>
      <Button variant="outlined" size="sm" onClick={() => void company.refetch()}>
        회사 정보 다시 불러오기
      </Button>
    </div>
  );
}

export function LegalDocumentView({
  document,
  effectiveDate,
  initialCompanyInfo,
}: {
  document: LegalDocument;
  effectiveDate?: string;
  initialCompanyInfo?: LegalCompanyInfo;
}) {
  const { blocks, isIncomplete, company } = useDocumentBlocks(
    document,
    effectiveDate,
    initialCompanyInfo,
  );
  const toc = legalTocEntries(blocks);
  return (
    <article>
      <PageHeader title={document.title} description={document.summary} />
      {toc.length > 1 ? (
        <nav
          aria-label={`${document.title} 목차`}
          className="mt-2 rounded-card-flat border border-line bg-surface px-6 py-5"
        >
          <p className="mb-3 text-body font-semibold text-ink">목차</p>
          <ol className="grid grid-cols-1 gap-x-8 gap-y-1 text-body sm:grid-cols-2">
            {toc.map((entry) => (
              <li key={entry.id}>
                <a href={`#${entry.id}`} className="text-ink-2 hover:text-primary hover:underline">
                  {entry.text}
                </a>
              </li>
            ))}
          </ol>
        </nav>
      ) : null}
      <div className="mt-6">
        {isIncomplete ? <IncompleteNotice company={company} /> : null}
        <LegalMarkdown blocks={blocks} />
      </div>
    </article>
  );
}

export function LegalDocumentModal({
  document,
  isOpen,
  onClose,
  effectiveDate,
  title,
}: {
  document: LegalDocument;
  isOpen: boolean;
  onClose: () => void;
  effectiveDate?: string;
  title?: string;
}) {
  const { blocks, isIncomplete, company } = useDocumentBlocks(document, effectiveDate);
  // 본문 첫머리에 시행 버전과 시행일이 있는 문서는 머리 줄에서 같은 정보를 반복하지 않는다.
  const bodyShowsVersion = document.body.includes("시행 버전 {버전}");
  const current = findLegalDocument(document.slug);
  const fullPath =
    current?.version === document.version
      ? publishedLegalVersionPath(document.slug, document.version)
      : previousLegalDocumentPath(document.slug, document.version);
  return (
    <Modal
      isOpen={isOpen}
      title={title ?? document.title}
      onClose={onClose}
      size="terms"
      footer={<Button onClick={onClose}>닫기</Button>}
    >
      <p className="mb-4 text-caption text-ink-2">
        {bodyShowsVersion ? null : (
          <>
            시행 버전 {document.version}
            {(effectiveDate ?? displayedEffectiveDate(document))
              ? ` · 시행일 ${effectiveDate ?? displayedEffectiveDate(document)}`
              : ""}
            {" · "}
          </>
        )}
        <Link href={fullPath} target="_blank" rel="noreferrer" className="text-primary underline">
          전문 페이지 열기
        </Link>
      </p>
      {isIncomplete ? <IncompleteNotice company={company} /> : null}
      <LegalMarkdown blocks={blocks} isCompact />
    </Modal>
  );
}

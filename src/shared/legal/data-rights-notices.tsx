import type { ReactNode } from "react";
import {
  DATA_EXPORT_COPY,
  DATA_MIGRATION_COPY,
  PRIVACY_RIGHTS_COPY,
  SUPPORT_INQUIRY_COPY,
} from "./data-rights-copy";

function NoticeBlock({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1 rounded-control bg-primary-soft px-4 py-3">
      {title ? <h2 className="text-body font-semibold text-ink">{title}</h2> : null}
      <div className="flex flex-col gap-2 text-caption text-ink-2">{children}</div>
    </section>
  );
}

export function DataMigrationUploadNotice({ hasMonthlyLimit }: { hasMonthlyLimit: boolean }) {
  return (
    <NoticeBlock title={DATA_MIGRATION_COPY.uploadTitle}>
      <p className="font-semibold text-ink">{DATA_MIGRATION_COPY.required}</p>
      <p>{DATA_MIGRATION_COPY.retention}</p>
      <details>
        <summary className="w-fit cursor-pointer rounded-sm font-semibold text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          자료 처리와 실행 방법 자세히 보기
        </summary>
        <div className="mt-2 flex flex-col gap-2">
          <p>{DATA_MIGRATION_COPY.upload}</p>
          <p>
            {hasMonthlyLimit ? `${DATA_MIGRATION_COPY.quota} ` : null}
            {DATA_MIGRATION_COPY.run}
          </p>
        </div>
      </details>
    </NoticeBlock>
  );
}

export function DataExportNotice() {
  return (
    <NoticeBlock>
      <p>{DATA_EXPORT_COPY.guide}</p>
      <p className="font-semibold text-ink">{DATA_EXPORT_COPY.caution}</p>
      <p>{DATA_EXPORT_COPY.withdrawnMember}</p>
    </NoticeBlock>
  );
}

export function PrivacyRightsNotice({ isOwner = false }: { isOwner?: boolean }) {
  return (
    <NoticeBlock title={PRIVACY_RIGHTS_COPY.title}>
      <p>{PRIVACY_RIGHTS_COPY.guide}</p>
      <p>{PRIVACY_RIGHTS_COPY.officeCustomer}</p>
      <p>{PRIVACY_RIGHTS_COPY.nameDeletion}</p>
      {isOwner ? <p>{PRIVACY_RIGHTS_COPY.ownerGuide}</p> : null}
    </NoticeBlock>
  );
}

export function SupportInquiryNotice({ isOwner = false }: { isOwner?: boolean }) {
  return (
    <NoticeBlock>
      <p>{SUPPORT_INQUIRY_COPY.attachment}</p>
      {isOwner ? <p>{SUPPORT_INQUIRY_COPY.outsourcingOwner}</p> : null}
    </NoticeBlock>
  );
}

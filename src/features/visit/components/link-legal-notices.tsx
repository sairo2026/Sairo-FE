"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { useLegalCompanyInfo } from "@/shared/legal/use-legal-values";
import {
  ACCESS_LOG_NOTICE,
  APPROVER_VISIBLE_INFO_NOTICE,
  LINK_COMMON_COPY,
  LINK_ISSUE_COPY,
  approverNoticeLines,
  approverPreRegisteredNotice,
  customerNoticeLines,
  linkRightsFooter,
} from "../model/legal-copy";
import type { LinkNoticeContext } from "../model/legal-copy";
import type { GuestRightsTarget } from "../api/guest-privacy.api";
import { GuestRightsRequestButton } from "./guest-rights-request";

export type LinkNoticeInput = {
  officeName?: string | null;
  officeContactPhone?: string | null;
  retentionDays?: number | null;
  /** 링크 응답의 privacyNotice.noticeVersion. 고지 문구 버전을 고른다. */
  noticeVersion?: string | null;
};

export function useLinkNoticeContext(input: LinkNoticeInput): LinkNoticeContext {
  const company = useLegalCompanyInfo();
  return {
    officeName: input.officeName ?? null,
    officeContactPhone: input.officeContactPhone ?? null,
    retentionDays: input.retentionDays ?? null,
    noticeVersion: input.noticeVersion ?? null,
    operatorName: company.data?.businessName ?? null,
    privacyContact: company.data?.privacyContact ?? null,
  };
}

function NoticeList({ lines, label }: { lines: string[]; label: string }) {
  const [lead, ...items] = lines;
  return (
    <section
      aria-label={label}
      className="flex flex-col gap-2 rounded-card-flat border border-line bg-white px-5 py-4 text-caption text-ink-2"
    >
      <h2 className="text-body font-semibold text-ink">{label}</h2>
      <p>{lead}</p>
      {items.length > 0 ? (
        <details>
          <summary className="w-fit cursor-pointer rounded-sm font-semibold text-primary clickable-link focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            {label} 자세히 보기
          </summary>
          <ul className="mt-2 flex list-disc flex-col gap-1 pl-5">
            {items.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </details>
      ) : null}
      <a
        href="/legal/privacy"
        target="_blank"
        rel="noreferrer"
        className="w-fit rounded-sm font-semibold text-primary underline clickable-link focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        개인정보처리방침<span className="sr-only"> (새 탭)</span>
      </a>
    </section>
  );
}

export function ApproverLinkPrivacyNotice(props: LinkNoticeInput & { isPreRegistered?: boolean }) {
  const context = useLinkNoticeContext(props);
  return (
    <div className="flex flex-col gap-3">
      <NoticeList lines={approverNoticeLines(context)} label="개인정보 수집 안내" />
      {props.isPreRegistered ? (
        <p className="text-caption text-ink-2">{approverPreRegisteredNotice(context)}</p>
      ) : null}
      <p className="text-caption text-ink-2">{APPROVER_VISIBLE_INFO_NOTICE}</p>
    </div>
  );
}

export function CustomerLinkPrivacyNotice(props: LinkNoticeInput) {
  const context = useLinkNoticeContext(props);
  return <NoticeList lines={customerNoticeLines(context)} label="개인정보 수집 안내" />;
}

export function PublicPrivacyContactLink() {
  return (
    <Link href="/legal/privacy" className="font-semibold text-primary underline clickable-link">
      개인정보 관련 문의 안내
    </Link>
  );
}

/** 개인정보 요청(내 정보 요청하기) 접수 경로. 링크 하단 안내와 필수 동의 박스가 같은 경로를 쓴다. */
export function LinkRightsAction({
  rightsTarget,
  rightsFallback,
  ...input
}: LinkNoticeInput & { rightsTarget?: GuestRightsTarget; rightsFallback?: ReactNode }) {
  const context = useLinkNoticeContext(input);
  if (rightsTarget) return <GuestRightsRequestButton target={rightsTarget} context={context} />;
  if (rightsFallback) return <>{rightsFallback}</>;
  return <>[{LINK_COMMON_COPY.rightsRequestLabel}]</>;
}

export function LinkCommonNotices({
  audience,
  rightsTarget,
  rightsFallback,
  hideSubmitAck = false,
  ...input
}: LinkNoticeInput & {
  audience: "approver" | "customer";
  rightsTarget?: GuestRightsTarget;
  rightsFallback?: ReactNode;
  /** 필수 동의 체크가 있으면 "안내를 확인한 것으로 처리" 문구를 두지 않는다. */
  hideSubmitAck?: boolean;
}) {
  const context = useLinkNoticeContext(input);
  return (
    <section aria-label="링크 이용 안내" className="flex flex-col gap-2 text-caption text-ink-2">
      <p>{LINK_COMMON_COPY.sharing}</p>
      {audience === "approver" && !hideSubmitAck ? <p>{LINK_COMMON_COPY.aboveSubmit}</p> : null}
      {audience === "approver" ? <p>{LINK_COMMON_COPY.approvalWithdrawal}</p> : null}
      {audience === "approver" && rightsTarget ? (
        <p>이전에 제출한 평가의 확인이나 철회는 내 정보 요청하기에서 신청할 수 있습니다.</p>
      ) : null}
      <p>
        {linkRightsFooter(context)}{" "}
        {rightsTarget ? (
          <GuestRightsRequestButton target={rightsTarget} context={context} />
        ) : rightsFallback ? (
          rightsFallback
        ) : (
          <>[{LINK_COMMON_COPY.rightsRequestLabel}]</>
        )}
      </p>
      <p>{ACCESS_LOG_NOTICE}</p>
    </section>
  );
}

export function LinkIssueGuidance() {
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5 text-caption text-ink-2">
      {LINK_ISSUE_COPY.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

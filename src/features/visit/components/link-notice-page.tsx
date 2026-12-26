"use client";

import { PageHeader } from "@/shared/components/ui/page-header";
import {
  ApproverLinkPrivacyNotice,
  CustomerLinkPrivacyNotice,
  LinkCommonNotices,
} from "./link-legal-notices";

/** 이 문서 페이지는 현재 게시본(고지 1.1)을 보여 준다. */
const LINK_NOTICE_PAGE_VERSION = "1.1";

export function LinkNoticePage({ audience }: { audience: "approver" | "customer" }) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={audience === "approver" ? "승인자 링크 개인정보 안내" : "고객 링크 개인정보 안내"}
        description="방문 조율 링크 화면에 표시되는 개인정보 수집 안내입니다."
      />
      {audience === "approver" ? (
        <ApproverLinkPrivacyNotice isPreRegistered noticeVersion={LINK_NOTICE_PAGE_VERSION} />
      ) : (
        <CustomerLinkPrivacyNotice noticeVersion={LINK_NOTICE_PAGE_VERSION} />
      )}
      {/* 1.1 고지부터 "제출하면 위 안내를 확인한 것으로 처리됩니다" 문구는 두지 않는다. */}
      <LinkCommonNotices audience={audience} hideSubmitAck />
    </div>
  );
}

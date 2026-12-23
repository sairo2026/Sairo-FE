import type { Metadata } from "next";
import { connection } from "next/server";
import Link from "next/link";
import { PublicBusinessFooterServer } from "@/features/billing/components/public-business-footer.server";
import { PageHeader } from "@/shared/components/ui/page-header";
import { PublicSiteLayout } from "@/shared/layouts/layouts";
import { PRIVACY_CORRECTION_NOTICE_BODY } from "@/shared/legal/documents/privacy-correction-notice";
import { LegalMarkdown, prepareLegalBlocks } from "@/shared/legal/legal-markdown";
import { INDEXABLE_ROBOTS, publicPageSocialMetadata } from "@/shared/lib/site-metadata";

import {
  findLegalDocument,
  findPreviousLegalDocument,
  isPublishedLegalVersion,
  legalRequestTime,
  legalVersionEffectiveLabel,
} from "@/shared/legal/registry";

const TITLE = "처리방침 정정 안내";
const DESCRIPTION = "개인정보처리방침의 정정 사유와 변경 전후를 안내합니다.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: INDEXABLE_ROBOTS,
  ...publicPageSocialMetadata(TITLE, DESCRIPTION, "/legal/notices/privacy-correction"),
};

export default async function Page() {
  await connection();
  const privacy = findLegalDocument("privacy");
  // 1.1.3은 1.2 게시 뒤에도 이전 판으로 남아 있으므로 현재 판이 아니어도 정정 범위를 보여준다.
  const record =
    privacy?.version === "1.1.3" ? privacy : findPreviousLegalDocument("privacy", "1.1.3");
  const current =
    privacy && record && isPublishedLegalVersion(privacy, "1.1.3", legalRequestTime())
      ? record
      : undefined;
  const blocks = prepareLegalBlocks(PRIVACY_CORRECTION_NOTICE_BODY, {}, false);
  return (
    <PublicSiteLayout footer={<PublicBusinessFooterServer />}>
      <article>
        <PageHeader title={TITLE} description={DESCRIPTION} />
        {current ? (
          <section aria-label="정정본 1.1.3 변경 전후" className="mt-6 space-y-3">
            <h2 className="text-h3 font-semibold text-ink">정정본 1.1.3</h2>
            <p className="text-body text-ink-2">시행 {legalVersionEffectiveLabel(current)}</p>
            <dl className="space-y-2 text-body text-ink">
              <div>
                <dt className="font-semibold">정정 전</dt>
                <dd>웹 화면과 도메인·보안 서비스의 위탁 업무를 안내했습니다.</dd>
              </div>
              <div>
                <dt className="font-semibold">정정 후</dt>
                <dd>
                  제7조와 제8조에 실제 API 요청·응답 전달 경로, 전달할 수 있는 항목 및 공급자 처리
                  지역을 보완했습니다. Cloudflare의 보안 이벤트와 HTTP 요청 표본 분석 조회 가능
                  기간은 최근 31일입니다.
                </dd>
              </div>
            </dl>
            <Link href="/legal/privacy?version=1.1.3" className="text-body text-primary underline">
              정정본 1.1.3 보기
            </Link>
          </section>
        ) : null}
        <div className="mt-6">
          <LegalMarkdown blocks={blocks} />
        </div>
        <p className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-body">
          <Link href="/legal/privacy?version=1.1.2" className="text-primary underline">
            정정본 1.1.2 보기
          </Link>
          <Link href="/legal/previous/privacy/1.1.1" className="text-primary underline">
            이전 판 1.1.1 보기
          </Link>
          <Link href="/legal/previous/privacy/1.1" className="text-primary underline">
            이전 판 1.1 보기
          </Link>
        </p>
      </article>
    </PublicSiteLayout>
  );
}

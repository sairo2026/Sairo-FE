import type { Metadata } from "next";
import Link from "next/link";
import { PublicBusinessFooterServer } from "@/features/billing/components/public-business-footer.server";
import { PageHeader } from "@/shared/components/ui/page-header";
import { PublicSiteLayout } from "@/shared/layouts/layouts";
import { PRIVACY_CORRECTION_NOTICE_BODY } from "@/shared/legal/documents/privacy-correction-notice";
import { LegalMarkdown, prepareLegalBlocks } from "@/shared/legal/legal-markdown";
import { INDEXABLE_ROBOTS, publicPageSocialMetadata } from "@/shared/lib/site-metadata";

const TITLE = "처리방침 정정 안내";
const DESCRIPTION = "개인정보처리방침 정정본 1.1.1과 1.1.2의 정정 사유와 변경 전후를 안내합니다.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: INDEXABLE_ROBOTS,
  ...publicPageSocialMetadata(TITLE, DESCRIPTION, "/legal/notices/privacy-correction"),
};

export default function Page() {
  const blocks = prepareLegalBlocks(PRIVACY_CORRECTION_NOTICE_BODY, {}, false);
  return (
    <PublicSiteLayout footer={<PublicBusinessFooterServer />}>
      <article>
        <PageHeader title={TITLE} description={DESCRIPTION} />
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

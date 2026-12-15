import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { PublicBusinessFooterServer } from "@/features/billing/components/public-business-footer.server";
import { PageHeader } from "@/shared/components/ui/page-header";
import {
  effectiveLegalVersion,
  findLegalDocument,
  findPreviousLegalDocument,
  isPublishedLegalVersion,
  legalRequestTime,
  legalVersionEffectiveLabel,
  publishedLegalVersionPath,
} from "@/shared/legal/registry";
import { PublicSiteLayout } from "@/shared/layouts/layouts";

import { confirmedPublicLegalVersion } from "@/shared/lib/server-public-data";

export const metadata: Metadata = { title: "이용약관 1.2 개정 안내" };

export default async function Page() {
  await connection();
  const asOf = legalRequestTime();
  const terms = findLegalDocument("terms");
  if (!terms || !isPublishedLegalVersion(terms, "1.2", asOf)) notFound();
  const revision = terms.version === "1.2" ? terms : findPreviousLegalDocument("terms", "1.2");
  if (!revision) notFound();
  const active = await confirmedPublicLegalVersion(terms, asOf);
  const awaiting = terms.version === "1.2" && effectiveLegalVersion(terms, asOf) !== active;
  const label = awaiting ? "시행 확인 대기" : active === "1.1" ? "시행 예정" : "시행";
  // 시행을 연기한 동안에는 날짜나 확인 대기 표시 없이 연기 안내만 보여준다.
  const description =
    revision.postponed && revision.postponementNotice
      ? revision.postponementNotice
      : awaiting
        ? label
        : `${label} ${legalVersionEffectiveLabel(revision)}`;
  return (
    <PublicSiteLayout footer={<PublicBusinessFooterServer />}>
      <article>
        <PageHeader title="이용약관 1.2 개정 안내" description={description} />
        <ul className="mt-6 list-disc space-y-2 pl-5 text-body text-ink">
          <li>
            제4조에 서비스에 적용되는 문서와 사무소 대표의 별도 재위탁 동의 절차를 명확히
            적었습니다.
          </li>
          <li>제16조와 제19조에 개인정보 처리의 위탁에 관한 회사의 책임을 명확히 적었습니다.</li>
          <li>이용약관의 이전 동의 기록은 유지됩니다.</li>
        </ul>
        <p className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-body">
          <Link href={publishedLegalVersionPath("terms", "1.2")} className="text-primary underline">
            개정판 1.2 보기
          </Link>
          <Link href={publishedLegalVersionPath("terms", "1.1")} className="text-primary underline">
            이전 판 1.1 보기
          </Link>
        </p>
      </article>
    </PublicSiteLayout>
  );
}

import type { Metadata } from "next";
import { PublicBusinessFooterServer } from "@/features/billing/components/public-business-footer.server";
import { LinkConsentPage } from "@/features/visit/components/link-consent-page";
import { PublicSiteLayout } from "@/shared/layouts/layouts";

export const metadata: Metadata = { title: "고객 링크 개인정보 수집·이용 동의" };

export default function Page() {
  return (
    <PublicSiteLayout footer={<PublicBusinessFooterServer />}>
      <LinkConsentPage audience="customer" />
    </PublicSiteLayout>
  );
}

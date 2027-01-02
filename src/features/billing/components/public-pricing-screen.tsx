"use client";

import Link from "next/link";
import { ApiError } from "@/shared/api/client";
import { EnterpriseInquiryForm } from "@/features/support/components/enterprise-inquiry-form";
import { EnterpriseQuoteLookup } from "@/features/support/components/enterprise-quote-lookup";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { SignupEntryLink } from "@/shared/components/feedback/signup-entry-link";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { PageHeader } from "@/shared/components/ui/page-header";
import { PRICING_COPY } from "../model/legal-copy";
import { describeBillingError, COPY } from "../model/messages";
import { CommerceNotice } from "./commerce-notice";
import { LaunchPromotionPreview } from "./launch-promotion-preview";
import { LaunchOfferCatalog } from "./launch-offer-catalog";
import { isPaidPromotionFull } from "./paid-promotion-summary";
import type { PublicLaunchOffer } from "@/lib/api/contracts/billing.schema";
import { usePublicLaunchOffer } from "../hooks/billing-queries";
import { useIsNativeApp } from "@/shared/lib/native-app";
import { breakSentences } from "@/shared/lib/sentences";
import type { LegalCompanyInfo } from "@/shared/legal/use-legal-values";

type PublicPricingProps = {
  initialCompanyInfo?: LegalCompanyInfo;
  initialOffer?: PublicLaunchOffer;
  /** 서버가 요청에서 사이로 앱을 알아봤는지. */
  openedInApp?: boolean;
};

/** 앱 안에서는 새 구독을 팔지 않는다. 주소로 직접 열어도 금액과 가입 단추 대신 이용 중인 구독 안내만 보인다. */
export function PublicPricingScreen({ openedInApp = false, ...props }: PublicPricingProps) {
  const isNativeApp = useIsNativeApp();
  return openedInApp || isNativeApp ? (
    <AppPricingNotice initialCompanyInfo={props.initialCompanyInfo} />
  ) : (
    <PricingContent {...props} />
  );
}

function AppPricingNotice({ initialCompanyInfo }: Pick<PublicPricingProps, "initialCompanyInfo">) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="구독 안내"
        descriptionSize="caption"
        description="앱에서는 새 구독을 신청할 수 없습니다."
      />
      <Card title="이용 중인 구독" tone="panel">
        <p className="text-body text-ink">
          사무소 대표는 로그인한 뒤 구독·결제 화면에서 구독 상태와 결제 내역을 확인하고 해지와
          환불을 신청할 수 있습니다.
        </p>
        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
          <Link href="/billing" className="font-semibold text-primary underline clickable-link">
            구독·결제 화면으로 이동
          </Link>
          <Link
            href="/legal/refund-policy"
            className="font-semibold text-primary underline clickable-link"
          >
            {COPY.pricingRefundLink}
          </Link>
        </p>
      </Card>
      <CommerceNotice initialData={initialCompanyInfo} />
    </div>
  );
}

function PricingContent({ initialCompanyInfo, initialOffer }: PublicPricingProps) {
  const launchOffer = usePublicLaunchOffer(initialOffer);
  const offer = launchOffer.isSuccess && launchOffer.data?.published ? launchOffer.data : null;
  const paymentNoticeShown = Boolean(
    offer?.launchPaidPromotion && !isPaidPromotionFull(offer.launchPaidPromotion),
  );

  if (!offer && launchOffer.isPending) {
    return <PageSkeleton label="요금표를 불러오는 중입니다." />;
  }
  if (launchOffer.isError && launchOffer.data === undefined) {
    const detail = describeBillingError(launchOffer.error, COPY.pricingLoadError);
    return (
      <section
        role="alert"
        className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center"
      >
        <h1 className="text-h1 font-bold text-ink">요금 안내</h1>
        <p className="text-body text-ink-2">
          {launchOffer.error instanceof ApiError && launchOffer.error.status === 429
            ? detail
            : COPY.pricingLoadError}
        </p>
        <Button onClick={() => void launchOffer.refetch()}>다시 시도</Button>
      </section>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={COPY.pricingTitle}
        descriptionSize="caption"
        description={
          offer
            ? "대표와 직원을 포함한 전체 사용자 수를 기준으로 합니다."
            : "사무소 전체 사용자 수를 기준으로 한 월 정액 요금제입니다."
        }
      />

      {offer ? (
        <LaunchOfferCatalog offer={offer} />
      ) : (
        <>
          <Card title="새 요금제 안내" tone="panel">
            <p className="text-body text-ink">
              사무소 전체 사용자 수를 기준으로 한 새 정액 요금제를 준비하고 있습니다. 확정된 금액과
              이용 인원은 이 화면에서 가장 먼저 안내합니다.
            </p>
            <p className="mt-3 flex flex-wrap items-center gap-2 text-body text-ink">
              <Badge tone="amber">{PRICING_COPY.preChargeBadge}</Badge>
              {PRICING_COPY.provisional}
            </p>
          </Card>
          <LaunchPromotionPreview />
        </>
      )}

      <Card title={PRICING_COPY.paymentTitle} tone="panel">
        <p className="text-body text-ink">{PRICING_COPY.payment}</p>
        <p className="mt-3 whitespace-pre-line text-body text-ink">
          {breakSentences(COPY.pricingRefundSummary)}{" "}
          <Link
            href="/legal/refund-policy"
            className="font-semibold text-primary underline clickable-link"
          >
            {COPY.pricingRefundLink}
          </Link>
        </p>
        <p className="mt-3 flex flex-wrap gap-x-2 text-caption text-ink-2">
          {PRICING_COPY.links.map((item, index) => (
            <span key={item.href}>
              {index > 0 ? <span aria-hidden>· </span> : null}
              <Link href={item.href} className="underline clickable-link">
                {item.label}
              </Link>
            </span>
          ))}
        </p>
      </Card>

      <div id="pricing-contact" className="flex scroll-mt-4 flex-col gap-4">
        {offer?.businessMaxAvailableForInquiry ? <EnterpriseInquiryForm /> : null}
        <EnterpriseQuoteLookup />
        <CommerceNotice initialData={initialCompanyInfo} />
      </div>

      <div className="flex flex-col items-start gap-2">
        <SignupEntryLink className="inline-flex h-12 items-center rounded-control bg-primary px-4 text-body font-semibold text-white hover:bg-primary-hover" />
        <p className="text-caption text-ink-2">
          {/* 프로모션 요약이 이미 '신청·동의만으로는 결제되지 않는다'고 알리면 같은 말을 반복하지 않는다. */}
          {paymentNoticeShown ? COPY.pricingEntryNoteShort : COPY.pricingEntryNote}
        </p>
      </div>
    </div>
  );
}

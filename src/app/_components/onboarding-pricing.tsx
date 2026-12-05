"use client";

import { LaunchOfferCatalog } from "@/features/billing/components/launch-offer-catalog";
import { LaunchPromotionPreview } from "@/features/billing/components/launch-promotion-preview";
import { usePublicLaunchOffer } from "@/features/billing/hooks/billing-queries";
import { TextLink } from "@/shared/components/feedback/page-parts";
import { Card } from "@/shared/components/ui/card";

export function LaunchOnboardingPricing({ showPlans = false }: { showPlans?: boolean }) {
  const query = usePublicLaunchOffer();
  const offer = query.isSuccess && query.data?.published ? query.data : null;
  const hasPlans = offer && (offer.plans.length > 0 || offer.businessMaxAvailableForInquiry);

  return (
    <Card
      title="사무소 요금과 출시 혜택"
      description="요금제는 대표, 소속공인중개사, 중개보조원을 포함한 사무소 전체 사용자 수를 기준으로 합니다."
      tone="panel"
      className="w-full break-keep text-left"
    >
      <div className="flex flex-col items-start gap-4">
        {showPlans && hasPlans ? (
          <details className="w-full rounded-xl bg-surface p-4">
            <summary className="min-h-8 cursor-pointer text-caption leading-8 font-semibold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              월 요금과 요금제별 이용 인원 보기
            </summary>
            <div className="mt-4">
              <LaunchOfferCatalog offer={offer} compact />
            </div>
          </details>
        ) : null}
        {showPlans && !hasPlans ? (
          <p className="text-caption text-ink-2">
            {query.isPending
              ? "요금제를 불러오는 중입니다."
              : query.isError
                ? "요금제를 불러오지 못했습니다. 요금 안내에서 다시 확인해 주세요."
                : "새 월 요금제는 공개되는 대로 요금 안내에서 확인할 수 있습니다."}
          </p>
        ) : null}
        {!(showPlans && hasPlans && offer.plannedGeneralPromotion) ? (
          <LaunchPromotionPreview policy={offer?.plannedGeneralPromotion ?? undefined} />
        ) : null}
        <TextLink href="/pricing" className="inline-flex min-h-8 items-center clickable-link">
          요금 자세히 보기
        </TextLink>
      </div>
    </Card>
  );
}

export function SignupPricingNote() {
  return (
    <p className="mb-4 break-keep text-caption text-ink-2">
      가입 후 새 사무소를 등록하거나 기존 사무소에 참여할 수 있습니다.{" "}
      <TextLink href="/pricing" className="inline-flex min-h-8 items-center clickable-link">
        사무소 요금과 출시 혜택 보기
      </TextLink>
    </p>
  );
}

export function OfficeJoinPricingNote() {
  return (
    <p className="break-keep text-caption text-ink-2">
      대표가 승인하면 참여하는 사무소의 전체 이용 인원에 포함됩니다. 적용 요금제는 사무소 대표에게
      확인해 주세요.{" "}
      <TextLink href="/pricing" className="inline-flex min-h-8 items-center clickable-link">
        요금 자세히 보기
      </TextLink>
    </p>
  );
}

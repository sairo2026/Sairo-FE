"use client";

import {
  LaunchOfferCatalog,
  approvedOfficesOnly,
} from "@/features/billing/components/launch-offer-catalog";
import { LaunchPromotionPreview } from "@/features/billing/components/launch-promotion-preview";
import { usePublicLaunchOffer } from "@/features/billing/hooks/billing-queries";
import { TextLink } from "@/shared/components/feedback/page-parts";
import { Card } from "@/shared/components/ui/card";
import { BrowserOnly } from "@/shared/lib/native-app";

type OnboardingPricingProps = { officeAdmission?: boolean; showPlans?: boolean };

export function LaunchOnboardingPricing(props: OnboardingPricingProps) {
  return (
    <BrowserOnly>
      <OnboardingPricingCard {...props} />
    </BrowserOnly>
  );
}

function OnboardingPricingCard({ officeAdmission, showPlans = false }: OnboardingPricingProps) {
  const query = usePublicLaunchOffer();
  const offer = query.isSuccess && query.data?.published ? query.data : null;
  const hasPlans = offer && (offer.plans.length > 0 || offer.businessMaxAvailableForInquiry);
  // 승인된 사무소만 이용하는 초기 도입 상태면 '접수 준비 중' 대신 그 상태를 알린다.
  const limitedIntroduction = offer ? approvedOfficesOnly(offer) : false;

  return (
    <Card
      title="사무소 요금과 출시 혜택"
      description="요금제는 대표와 직원을 포함한 사무소 전체 사용자 수를 기준으로 합니다."
      tone="panel"
      className="w-full break-keep text-left"
    >
      <div className="flex flex-col items-start gap-4">
        {showPlans && hasPlans ? (
          <details className="w-full">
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
        {!(showPlans && hasPlans) ? (
          // 이 카드는 가입·사무소 접수가 닫혔거나 확인하지 못한 화면에서만 나온다. 정책이 열려 있어도 이 화면에서 '신청 가능'으로 보이지 않는다.
          <LaunchPromotionPreview
            officeAdmission={officeAdmission}
            entryClosed
            limitedIntroduction={limitedIntroduction}
          />
        ) : null}
        <TextLink href="/pricing" className="inline-flex min-h-8 items-center clickable-link">
          요금 자세히 보기
        </TextLink>
      </div>
    </Card>
  );
}

/** 앱 안에서는 새 구독을 팔지 않으므로 요금 안내로 연결하지 않는다. */
function PricingLink() {
  return (
    <BrowserOnly>
      <TextLink href="/pricing" className="inline-flex min-h-8 items-center clickable-link">
        요금 안내
      </TextLink>
    </BrowserOnly>
  );
}

/** 가입 화면에는 요금·프로모션 상세를 싣지 않고 한 줄 링크만 둔다. 상세는 요금 페이지와 대표의 구독·결제 화면에서 본다. */
export function SignupPricingNote() {
  return (
    <p className="mb-4 break-keep text-caption text-ink-2">
      가입 후 새 사무소를 등록하거나 기존 사무소에 참여할 수 있습니다. <PricingLink />
    </p>
  );
}

/** 사무소 등록·시작 화면의 요금 안내. 요금제 목록과 프로모션 조건은 싣지 않고 요금 페이지로 연결한다. */
export function OfficeSetupPricingNote() {
  return (
    <BrowserOnly>
      <p className="break-keep text-caption text-ink-2">
        요금과 출시 혜택의 신청 가능 여부는 사무소 등록 후 구독·결제 화면에서 확인할 수 있습니다.{" "}
        <PricingLink />
      </p>
    </BrowserOnly>
  );
}

/** 직원은 결제 주체가 아니므로 요금제와 프로모션을 안내하지 않는다. */
export function OfficeJoinPricingNote() {
  return (
    <p className="break-keep text-caption text-ink-2">
      대표가 승인하면 사무소에 참여합니다. 구독과 결제는 사무소 대표가 관리합니다.
    </p>
  );
}

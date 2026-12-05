"use client";

import Link from "next/link";
import { ApiError } from "@/shared/api/client";
import { Skeleton } from "@/shared/components/feedback/skeleton";
import { Button } from "@/shared/components/ui/button";
import type { PublicLaunchOffer } from "@/lib/api/contracts/billing.schema";
import type { PublicPricing } from "../api/wire";
import { usePublicLaunchOffer, usePublicPricing } from "../hooks/billing-queries";
import { COPY, describeBillingError } from "../model/messages";
import { LaunchOfferCatalog } from "./launch-offer-catalog";
import { LaunchPromotionPreview } from "./launch-promotion-preview";

const DETAIL_LINK_CLASS =
  "inline-flex min-h-12 items-center rounded-control border border-primary bg-primary-soft px-6 text-body font-semibold text-primary hover:bg-primary-line hover:shadow-[0_2px_8px_rgb(51_53_166/0.18)] active:bg-primary-line active:shadow-none";

export function PricingSummary({
  initialData,
  initialOffer,
}: {
  initialData?: PublicPricing;
  initialOffer?: PublicLaunchOffer;
}) {
  const query = usePublicPricing(initialData);
  const launchOffer = usePublicLaunchOffer(initialOffer);
  const offer = launchOffer.isSuccess && launchOffer.data?.published ? launchOffer.data : null;

  if (!offer && query.isPending) {
    return (
      <div role="status" aria-busy="true" className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <span className="sr-only">요금표를 불러오는 중입니다.</span>
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  if (!offer && query.isError) {
    const isRateLimited = query.error instanceof ApiError && query.error.status === 429;
    return (
      <div
        role="alert"
        className="flex flex-col items-start gap-4 rounded-card-flat border border-line bg-white px-6 py-5"
      >
        <p className="text-body text-ink">
          {isRateLimited
            ? describeBillingError(query.error, COPY.pricingLoadError)
            : COPY.pricingLoadError}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outlined" onClick={() => void query.refetch()}>
            다시 시도
          </Button>
          <Link
            href="/pricing"
            className="text-body font-semibold text-primary underline clickable-link"
          >
            요금 안내로 이동
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {offer ? (
        <LaunchOfferCatalog offer={offer} />
      ) : (
        <>
          <p className="text-body text-ink-2">
            전체 사용자 정원을 기준으로 한 사무소 단위 월 요금제를 준비하고 있습니다. 기존 사무소는
            구독 화면에서 현재 조건을 확인할 수 있습니다.
          </p>
          <LaunchPromotionPreview />
        </>
      )}
      <div>
        <Link href="/pricing" className={DETAIL_LINK_CLASS}>
          요금 자세히 보기
        </Link>
      </div>
    </div>
  );
}

import Link from "next/link";
import type { PublicLaunchOffer } from "@/lib/api/contracts/billing.schema";
import { cn } from "@/shared/lib/cn";
import { formatKrw } from "@/shared/lib/format";
import { isGeneralPurchaseOpen, isPromotionApplicationOpen } from "../model/launch-offer-state";
import { resolveAmountSplit, splitText } from "../model/amount-breakdown";
import { LaunchPromotionPreview } from "./launch-promotion-preview";

/** 승인된 사무소만 이용하는 초기 도입 상태. 모드가 알려진 값일 때만 그 안내를 한다. */
export function approvedOfficesOnly(offer: PublicLaunchOffer) {
  return (
    offer.limitedIntroduction?.active === true &&
    offer.limitedIntroduction.mode === "APPROVED_OFFICES_ONLY"
  );
}

export function LaunchOfferCatalog({
  offer,
  compact = false,
}: {
  offer: PublicLaunchOffer;
  compact?: boolean;
}) {
  const planClass = compact
    ? "rounded-xl bg-surface p-4"
    : "rounded-card-flat border border-line bg-white p-6";
  const titleClass = compact ? "text-body font-bold text-ink" : "text-h3 font-semibold text-ink";

  return (
    <div className="flex flex-col gap-6">
      <ul
        aria-label="정액 요금제"
        className={cn("grid gap-4 sm:grid-cols-2", !compact && "xl:grid-cols-4")}
      >
        {offer.plans.map((plan) => {
          // 서버 분해가 믿을 수 있을 때만 그 값을, 아니면 승인된 금액의 대비 값을 쓴다. 표에 없는 금액은 합계만 보인다.
          const split = plan.vatIncluded
            ? resolveAmountSplit(plan.monthlyAmountWon, plan.amountBreakdown)
            : null;
          return (
            <li key={plan.planCode} className={planClass}>
              <h3 className={titleClass}>{plan.displayName}</h3>
              <p className="mt-1 text-caption text-ink-2">전체 사용자 {plan.memberLimit}명까지</p>
              <div className="mt-4 flex flex-col gap-1">
                <p className="text-body font-semibold text-ink">
                  월 {formatKrw(plan.monthlyAmountWon)}
                </p>
                <p className="text-caption text-ink-2">
                  {plan.vatIncluded ? "부가세 포함" : "부가세 별도"}
                </p>
                {split ? <p className="text-caption text-ink-2">{splitText(split)}</p> : null}
              </div>
            </li>
          );
        })}
        {offer.businessMaxAvailableForInquiry ? (
          <li className={planClass}>
            <h3 className={titleClass}>비즈니스 맥스</h3>
            <p className="mt-1 text-caption text-ink-2">본사와 별도 협의</p>
            <Link
              href="/pricing#pricing-contact"
              className="mt-4 flex min-h-10 items-center justify-between gap-2 border-t border-line text-caption font-semibold text-primary clickable-row"
            >
              도입 문의 연락처
              <span aria-hidden="true">›</span>
            </Link>
          </li>
        ) : null}
      </ul>
      {!isGeneralPurchaseOpen(offer) ? (
        <p className="text-caption text-ink-2">
          {/* 정상가 게시와 실제 결제 가능 여부는 다르다. 접수가 열린 프로모션이 있을 때만 그 경로로 시작할 수 있다고 알린다. */}
          {isPromotionApplicationOpen(offer)
            ? "정상 요금제 단독 구매는 아직 열리지 않았습니다. 지금은 아래 출시 프로모션으로 시작할 수 있습니다."
            : approvedOfficesOnly(offer)
              ? "일반 신규 구매는 아직 열리지 않았습니다."
              : "신규 요금제 구매를 준비 중입니다."}
        </p>
      ) : null}
      {/* 서버의 옛 일반 무료(가입일 기준 개월) 필드는 대표 최종 정책(2026-12-06)으로 대체돼 공개 화면에 약속하지 않는다. 출시 유료 프로모션은 응답에 실렸을 때만 보인다. */}
      <LaunchPromotionPreview
        paidPromotion={offer.launchPaidPromotion ?? null}
        limitedIntroduction={approvedOfficesOnly(offer)}
      />
    </div>
  );
}

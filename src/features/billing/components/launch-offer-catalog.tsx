import Link from "next/link";
import type { PublicLaunchOffer } from "@/lib/api/contracts/billing.schema";
import { formatKrw } from "@/shared/lib/format";
import { LaunchPromotionPreview } from "./launch-promotion-preview";

export function LaunchOfferCatalog({ offer }: { offer: PublicLaunchOffer }) {
  return (
    <div className="flex flex-col gap-6">
      <ul aria-label="정액 요금제" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {offer.plans.map((plan) => (
          <li key={plan.planCode} className="rounded-card-flat border border-line bg-white p-6">
            <h3 className="text-h3 font-semibold text-ink">{plan.displayName}</h3>
            <p className="mt-1 text-caption text-ink-2">전체 사용자 {plan.memberLimit}명까지</p>
            <p className="mt-3 text-body font-semibold text-ink">
              월 {formatKrw(plan.monthlyAmountWon)}
            </p>
            <p className="text-caption text-ink-2">
              {plan.vatIncluded ? "부가세 포함" : "부가세 별도"}
            </p>
          </li>
        ))}
        {offer.businessMaxAvailableForInquiry ? (
          <li className="rounded-card-flat border border-line bg-white p-6">
            <h3 className="text-h3 font-semibold text-ink">비즈니스 맥스</h3>
            <p className="mt-1 text-caption text-ink-2">본사와 별도 협의</p>
            <Link
              href="/pricing#pricing-contact"
              className="mt-2 inline-flex min-h-8 items-center font-semibold text-primary clickable-link"
            >
              도입 문의 연락처
            </Link>
          </li>
        ) : null}
      </ul>
      {!offer.purchaseEnabled ? (
        <p className="text-caption text-ink-2">신규 요금제 구매를 준비 중입니다.</p>
      ) : null}
      {offer.plannedGeneralPromotion ? (
        <LaunchPromotionPreview policy={offer.plannedGeneralPromotion} />
      ) : null}
    </div>
  );
}

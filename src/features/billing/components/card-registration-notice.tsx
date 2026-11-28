"use client";

import { MutedNote } from "@/shared/components/feedback/page-parts";
import { usePublicPricing } from "../hooks/billing-queries";
import { billingWidgetMode } from "../lib/payment-widget";
import { PRICING_COPY } from "../model/legal-copy";

export function CardRegistrationNotice() {
  const pricing = usePublicPricing();
  const mode = billingWidgetMode();

  if (pricing.data?.provisionalPrice === false && mode !== "test") return null;

  return (
    <div className="mb-4 space-y-2">
      {mode === "test" && (
        <MutedNote>
          현재 카드 등록창은 테스트용입니다. 테스트로 등록한 카드는 실결제에 사용할 수 없습니다.
        </MutedNote>
      )}
      {pricing.data?.provisionalPrice === true && (
        <>
          <MutedNote>{PRICING_COPY.provisional}</MutedNote>
          <MutedNote>
            2026년 11월 29일 확인 당시 하나·신한·현대·롯데·농협·우리카드는 심사를 마쳤고,
            국민·BC·삼성카드는 심사 중이었습니다. 심사 중인 카드사는 실결제가 제한되며, 카드사
            승인은 개별 거래의 승인을 보장하지 않습니다.
          </MutedNote>
        </>
      )}
      {pricing.data?.provisionalPrice === undefined && (
        <MutedNote>
          {pricing.isError
            ? "실청구 시작 여부를 불러오지 못했습니다."
            : "실청구 시작 여부를 확인하는 중입니다."}{" "}
          카드 등록 시점에는 청구되지 않습니다.
        </MutedNote>
      )}
    </div>
  );
}

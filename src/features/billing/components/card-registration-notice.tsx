"use client";

import { MutedNote } from "@/shared/components/feedback/page-parts";
import { usePublicPricing } from "../hooks/billing-queries";
import { billingWidgetMode } from "../lib/payment-widget";
import { PRICING_COPY } from "../model/legal-copy";

/** 카드 등록 안내. 카드사 심사 상태를 오래된 정적 문구로 단정하지 않는다. */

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
      {pricing.data?.provisionalPrice === true && <MutedNote>{PRICING_COPY.provisional}</MutedNote>}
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

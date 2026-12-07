"use client";

import { MutedNote } from "@/shared/components/feedback/page-parts";
import { usePublicPricing } from "../hooks/billing-queries";
import { billingWidgetMode } from "../lib/payment-widget";
import { PRICING_COPY } from "../model/legal-copy";

/**
 * 삼성카드 심사가 끝날 때까지 등록·결제에 쓸 수 없다는 안내. 카드 번호로 판정하지 않고 모든 카드 등록 화면에 같은 문구를 보여 준다.
 * 서버(BE)의 차단 카드사 설정과 수동으로 맞춘다. 삼성카드 심사가 끝나 BE 차단이 풀리면 이 문구를 같은 릴리스에서 제거한다.
 */
const SAMSUNG_CARD_UNAVAILABLE = "삼성카드는 현재 사용할 수 없습니다. 다른 카드를 등록해 주세요.";

export function CardRegistrationNotice() {
  const pricing = usePublicPricing();
  const mode = billingWidgetMode();

  if (pricing.data?.provisionalPrice === false && mode !== "test") {
    return (
      <div className="mb-4 space-y-2">
        <MutedNote>{SAMSUNG_CARD_UNAVAILABLE}</MutedNote>
      </div>
    );
  }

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
            2026년 12월 5일 기준 국민·하나·BC·신한·현대·롯데·농협·우리카드는 심사를 마쳤고,
            삼성카드는 심사 중입니다.
          </MutedNote>
          <MutedNote>{SAMSUNG_CARD_UNAVAILABLE}</MutedNote>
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

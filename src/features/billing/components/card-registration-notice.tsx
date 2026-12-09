"use client";

import { MutedNote } from "@/shared/components/feedback/page-parts";
import { usePublicLaunchOffer } from "../hooks/billing-queries";
import { billingWidgetMode } from "../lib/payment-widget";

/**
 * 카드 등록 화면 상단 안내. 삼성카드 사용 불가 안내는 서버(BE)의 차단 카드사 목록이 비워져 제거했다.
 * 카드사 차단이 다시 생기면 서버 설정과 같은 릴리스에서 안내를 되살린다.
 */
export function CardRegistrationNotice() {
  const launchOffer = usePublicLaunchOffer();
  const purchaseOpen =
    launchOffer.isSuccess && launchOffer.data?.published && launchOffer.data.purchaseEnabled;
  const mode = billingWidgetMode();
  if (
    process.env.NEXT_PUBLIC_API_MOCKING === "enabled" &&
    process.env.NEXT_PUBLIC_DEMO_MODE === "enabled"
  ) {
    return (
      <MutedNote>시연용 카드가 등록됩니다. 카드 정보를 입력하거나 결제하지 않습니다.</MutedNote>
    );
  }

  return (
    <div className="mb-4 space-y-2">
      {mode === "test" && (
        <MutedNote>
          현재 카드 등록창은 테스트용입니다. 테스트로 등록한 카드는 실결제에 사용할 수 없습니다.
        </MutedNote>
      )}
      {!purchaseOpen && (
        <MutedNote>
          {launchOffer.isPending
            ? "일반 신규 구매 가능 여부를 확인하는 중입니다."
            : launchOffer.isError || !launchOffer.data
              ? "일반 신규 구매 가능 여부를 불러오지 못했습니다."
              : "일반 신규 유료 구매는 아직 열리지 않았습니다."}{" "}
          카드 등록 시점에는 청구되지 않습니다.
        </MutedNote>
      )}
    </div>
  );
}

"use client";

import { MutedNote } from "@/shared/components/feedback/page-parts";
import { usePublicLaunchOffer } from "../hooks/billing-queries";
import { useAcceptedQuoteId } from "../hooks/use-accepted-quote";
import { useFlatRateContract } from "../hooks/use-flat-rate-contract";
import { billingWidgetMode } from "../lib/payment-widget";
import { isGeneralPurchaseOpen, isPromotionApplicationOpen } from "../model/launch-offer-state";
import { isPromotionPreFirstPayment, useLaunchPaidPromotion } from "./launch-paid-promotion-card";

/**
 * 카드 등록 화면 상단 안내. 삼성카드 사용 불가 안내는 서버(BE)의 차단 카드사 목록이 비워져 제거했다.
 * 카드사 차단이 다시 생기면 서버 설정과 같은 릴리스에서 안내를 되살린다.
 */
export function CardRegistrationNotice() {
  const launchOffer = usePublicLaunchOffer();
  const officePromotion = useLaunchPaidPromotion(null);
  // purchaseEnabled는 서버가 항상 false로 두는 값이라 쓰지 않는다. 공개 응답의 정상 구매·프로모션 접수 필드와
  // 첫 결제 전 단계의 사무소 단위 프로모션·정상 요금 응답 중 하나라도 열려 있으면 닫힘 문구를 보이지 않는다. 첫 결제를 마친 이용 단계는 신규 구매 개방과 무관하다.
  const offer = launchOffer.isSuccess ? launchOffer.data : null;
  const openWithoutContract =
    (offer ? isGeneralPurchaseOpen(offer) || isPromotionApplicationOpen(offer) : false) ||
    isPromotionPreFirstPayment(officePromotion.data);
  // 정상 요금 계약은 앞의 두 응답으로 열림을 확인하지 못했을 때만 읽는다. 프로모션을 신청할 수 있는 사무소에는 필요 없는 조회다.
  const contract = useFlatRateContract(
    useAcceptedQuoteId(),
    !launchOffer.isLoading && !officePromotion.isLoading && !openWithoutContract,
  );
  const purchaseOpen = openWithoutContract || contract.data?.generalFirstPaid?.available === true;
  const mode = billingWidgetMode();

  return (
    <div className="mb-4 space-y-2">
      {mode === "test" && (
        <MutedNote>
          현재 카드 등록창은 테스트용입니다. 테스트로 등록한 카드는 실결제에 사용할 수 없습니다.
        </MutedNote>
      )}
      {!purchaseOpen && (
        <MutedNote>
          {launchOffer.isPending || contract.isPending
            ? "일반 신규 구매 가능 여부를 확인하는 중입니다."
            : launchOffer.isError || !launchOffer.data || contract.isError
              ? "일반 신규 구매 가능 여부를 불러오지 못했습니다."
              : "일반 신규 유료 구매는 아직 열리지 않았습니다."}{" "}
          카드 등록 시점에는 청구되지 않습니다.
        </MutedNote>
      )}
    </div>
  );
}

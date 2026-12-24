import type { PublicLaunchOffer } from "@/lib/api/contracts/billing.schema";

/**
 * 공개 요금 응답의 열림 판단. purchaseEnabled는 서버가 도입 때부터 false로 고정한 값이라 열림 판단에 쓰지 않는다.
 * 정상 요금제 구매는 quoteAcceptanceEnabled, 출시 프로모션 신청은 applicationOpen만 따른다.
 */
export function isGeneralPurchaseOpen(offer: PublicLaunchOffer): boolean {
  return offer.published && offer.quoteAcceptanceEnabled;
}

/** 서버가 출시 프로모션 접수를 열었는지. 정책 상태가 진행 중이고 applicationOpen이 true일 때만 참이다. */
export function isPromotionApplicationOpen(offer: PublicLaunchOffer): boolean {
  const promotion = offer.launchPaidPromotion;
  return Boolean(
    offer.published && promotion && promotion.status === "OPEN" && promotion.applicationOpen,
  );
}

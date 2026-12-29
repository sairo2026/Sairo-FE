import type { PublicLaunchOffer } from "@/lib/api/contracts/billing.schema";

/**
 * 공개 요금 응답의 열림 판단. purchaseEnabled는 서버가 도입 때부터 false로 고정한 값이라 열림 판단에 쓰지 않는다.
 * 정상 요금제 구매는 quoteAcceptanceEnabled, 출시 프로모션 신청은 applicationOpen만 따른다.
 */
export function isGeneralPurchaseOpen(offer: PublicLaunchOffer): boolean {
  return offer.published && offer.quoteAcceptanceEnabled;
}

const BOUNDARY_POLL_MS = 30_000;
/** 서버 시계가 이 기기보다 늦어도 바뀐 상태를 받도록 경계가 지난 뒤 이만큼은 되풀이해 읽는다. */
const BOUNDARY_GRACE_MS = 10 * 60_000;
/** setTimeout이 다룰 수 있는 가장 긴 대기 시간. 넘으면 곧바로 실행된다. */
const MAX_DELAY_MS = 2 ** 31 - 1;

/**
 * 신청 시작·마감이나 첫 결제 기한이 지나면 열어 둔 화면도 서버의 새 상태로 바뀌도록 다음에 읽을 때까지의 시간을 준다.
 * 열림·마감은 화면이 판단하지 않는다. 다시 읽을 시각만 정하고 상태는 서버 응답을 따른다.
 */
export function promotionBoundaryDelay(
  boundaries: readonly (string | null | undefined)[],
  nowMs: number,
): number | false {
  const times = boundaries.map((at) => Date.parse(at ?? "")).filter(Number.isFinite);
  if (times.some((at) => at <= nowMs && nowMs - at < BOUNDARY_GRACE_MS)) return BOUNDARY_POLL_MS;
  const next = Math.min(...times.filter((at) => at > nowMs));
  return Number.isFinite(next) ? Math.min(next - nowMs + 1_000, MAX_DELAY_MS) : false;
}

/**
 * 화면이 가려진 동안에는 주기 조회를 건너뛴다. 돌아왔을 때 마지막으로 읽은 뒤 경계가 지났으면 곧바로 다시 읽는다.
 * 경계와 상관없이 매번 읽으면 결제창을 다녀올 때마다 보고 있던 조건이 사라졌다 다시 나온다.
 */
export function refetchAfterBoundary(
  boundaries: readonly (string | null | undefined)[],
  readAtMs: number,
  nowMs: number,
): "always" | false {
  const crossed = boundaries
    .map((at) => Date.parse(at ?? ""))
    .some((at) => at > readAtMs && at <= nowMs);
  return crossed ? "always" : false;
}

/** 서버가 출시 프로모션 접수를 열었는지. 정책 상태가 진행 중이고 applicationOpen이 true일 때만 참이다. */
export function isPromotionApplicationOpen(offer: PublicLaunchOffer): boolean {
  const promotion = offer.launchPaidPromotion;
  return Boolean(
    offer.published && promotion && promotion.status === "OPEN" && promotion.applicationOpen,
  );
}

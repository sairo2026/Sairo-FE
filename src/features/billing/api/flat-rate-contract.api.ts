import { z } from "zod";
import { OptionalAmountBreakdownSchema } from "@/lib/api/contracts/billing.schema";
import { apiFetch } from "@/shared/api/client";
import { FlatRateCheckItemsSchema, type FlatRateAcknowledgement } from "./flat-rate-check-items";

const path = "/api/subscriptions/flat-rate-contract";
const kind = z.enum(["LAUNCH_TRIAL_CONTINUATION", "GENERAL_FIRST_PAID"]);
const planCode = z.enum(["PERSONAL", "PRO", "BUSINESS", "BUSINESS_MAX"]);
const won = z.number().int().nonnegative();
// 확정 요청은 서버가 준 시각을 그대로 되돌려 보내므로 문자열 그대로 둔다.
const instant = z.string();

/** 서버가 확정 화면에 보여 주라고 준 내용. 확정 요청에는 이 값을 그대로 되돌려 보낸다. */
const OfferSchema = z.object({
  kind,
  status: z.string(),
  quoteId: z.uuid(),
  planCode,
  planName: z.string(),
  priceRevision: z.number().int().positive(),
  memberLimit: z.number().int().positive(),
  occupiedSeats: z.number().int().nonnegative(),
  monthlyAmountWon: won,
  vatAmountWon: won,
  // monthlyAmountWon의 공급가액·부가세 분해. 서버가 주지 않으면 없다.
  amountBreakdown: OptionalAmountBreakdownSchema,
  vatIncluded: z.boolean(),
  termsVersion: z.string(),
  termsContentHash: z.string(),
  termsUrl: z.string(),
  firstChargeEligibleAt: instant.nullish(),
  statementVersion: z.string(),
  statement: z.string(),
  statementHash: z.string(),
  checkItems: FlatRateCheckItemsSchema,
  // 가격·약관 개정 뒤 현재 가격표로 새로 낸 견적인지, 무료 기간이 이미 끝났는지, 예전에 안내한 월 이용료. 서버가 주지 않으면 보이지 않는다.
  currentPriceRequote: z.boolean().nullish(),
  freePeriodEnded: z.boolean().nullish(),
  trialQuoteMonthlyAmountWon: won.nullish(),
});

const ContractSchema = z.object({
  contractId: z.uuid(),
  kind,
  quoteId: z.uuid(),
  planCode,
  priceRevision: z.number().int().positive(),
  memberLimit: z.number().int().positive(),
  occupiedSeats: z.number().int().nonnegative(),
  monthlyAmountWon: won,
  vatAmountWon: won,
  amountBreakdown: OptionalAmountBreakdownSchema,
  vatIncluded: z.boolean(),
  termsVersion: z.string(),
  termsContentHash: z.string(),
  statementVersion: z.string(),
  statement: z.string(),
  statementHash: z.string(),
  confirmedAt: instant,
  firstChargeEligibleAt: instant.nullish(),
  status: z.string(),
  chargeEnabled: z.boolean(),
});

/** 정상 요금 첫 결제가 이 사무소에 열렸는지와 다음 단계. 이유와 할 일은 서버가 늘릴 수 있어 문자열로 받는다. */
const GeneralFirstPaidSchema = z.object({
  available: z.boolean(),
  firstPaymentReady: z.boolean(),
  reason: z.string().nullish(),
  nextAction: z.string().nullish(),
});

const StatusSchema = z.object({
  enabled: z.boolean(),
  contract: ContractSchema.nullish(),
  offer: OfferSchema.nullish(),
  chargeEnabled: z.boolean(),
  // 확정할 내용은 없지만 가격·약관 개정으로 예전 견적이 낡아 새 견적이 필요한 상태.
  newQuoteRequired: z.boolean().nullish(),
  // 이전 서버는 주지 않는다. 없으면 화면은 기존 안내를 그대로 쓴다.
  generalFirstPaid: GeneralFirstPaidSchema.nullish(),
});

export type GeneralFirstPaid = z.infer<typeof GeneralFirstPaidSchema>;
export type FlatRateContractStatus = z.infer<typeof StatusSchema>;
export type FlatRateContractOffer = z.infer<typeof OfferSchema>;
export type FlatRateContract = z.infer<typeof ContractSchema>;

export const flatRateContractKey = ["billing", "flat-rate-contract"] as const;

/**
 * 수락한 견적 번호를 이 탭에 잠시 기억한다. 일반 사무소의 첫 유료 후보는 이 번호가 있어야 확정할 내용을 읽을 수 있어
 * 새로고침해도 카드가 사라지지 않게 하려는 용도이며, 비밀값이 아니고 서버가 소유자와 사무소를 다시 검증한다.
 */
const ACCEPTED_QUOTE_KEY = "sairo:accepted-flat-rate-quote";
const QUOTE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readAcceptedQuoteId(): string | undefined {
  try {
    const value = window.sessionStorage.getItem(ACCEPTED_QUOTE_KEY);
    return value !== null && QUOTE_ID.test(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export function writeAcceptedQuoteId(quoteId: string): void {
  try {
    if (QUOTE_ID.test(quoteId)) window.sessionStorage.setItem(ACCEPTED_QUOTE_KEY, quoteId);
  } catch {
    // 저장소를 쓸 수 없으면 새로고침 뒤에 견적을 다시 수락해야 할 뿐 확정 흐름은 그대로 동작한다.
  }
}

/** 일반 사무소의 첫 유료 후보는 수락한 견적 번호가 있어야 확정할 내용을 돌려주므로, 견적을 수락한 뒤에는 번호를 함께 보낸다. */
export function readFlatRateContract(quoteId?: string) {
  const query = quoteId ? `?quoteId=${encodeURIComponent(quoteId)}` : "";
  return apiFetch(`${path}${query}`, { schema: StatusSchema, cache: "no-store", retry: false });
}

/** 견적 수락과 별도로, 화면에 보인 금액·정원·약관·첫 청구 가능일·확정 문구를 그대로 다시 확인해 기록한다. 결제는 시작하지 않는다. */
export function confirmFlatRateContract(
  offer: FlatRateContractOffer,
  acknowledgement: FlatRateAcknowledgement,
  idempotencyKey: string,
) {
  return apiFetch(path, {
    method: "POST",
    idempotencyKey,
    body: {
      quoteId: offer.quoteId,
      termsVersion: offer.termsVersion,
      termsContentHash: offer.termsContentHash,
      monthlyAmountWon: offer.monthlyAmountWon,
      vatAmountWon: offer.vatAmountWon,
      memberLimit: offer.memberLimit,
      firstChargeEligibleAt: offer.firstChargeEligibleAt ?? null,
      statementHash: offer.statementHash,
      ...acknowledgement,
    },
    schema: ContractSchema,
  });
}

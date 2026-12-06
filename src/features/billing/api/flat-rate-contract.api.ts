import { z } from "zod";
import { apiFetch } from "@/shared/api/client";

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
  vatIncluded: z.boolean(),
  termsVersion: z.string(),
  termsContentHash: z.string(),
  termsUrl: z.string(),
  firstChargeEligibleAt: instant.nullish(),
  statementVersion: z.string(),
  statement: z.string(),
  statementHash: z.string(),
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

const StatusSchema = z.object({
  enabled: z.boolean(),
  contract: ContractSchema.nullish(),
  offer: OfferSchema.nullish(),
  chargeEnabled: z.boolean(),
});

export type FlatRateContractStatus = z.infer<typeof StatusSchema>;
export type FlatRateContractOffer = z.infer<typeof OfferSchema>;
export type FlatRateContract = z.infer<typeof ContractSchema>;

export const flatRateContractKey = ["billing", "flat-rate-contract"] as const;

/** 일반 사무소의 첫 유료 후보는 수락한 견적 번호가 있어야 확정할 내용을 돌려주므로, 견적을 수락한 뒤에는 번호를 함께 보낸다. */
export function readFlatRateContract(quoteId?: string) {
  const query = quoteId ? `?quoteId=${encodeURIComponent(quoteId)}` : "";
  return apiFetch(`${path}${query}`, { schema: StatusSchema, cache: "no-store", retry: false });
}

/** 견적 수락과 별도로, 화면에 보인 금액·정원·약관·첫 청구 가능일·확정 문구를 그대로 다시 확인해 기록한다. 결제는 시작하지 않는다. */
export function confirmFlatRateContract(offer: FlatRateContractOffer, idempotencyKey: string) {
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
      confirmed: true,
    },
    schema: ContractSchema,
  });
}

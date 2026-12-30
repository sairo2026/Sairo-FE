import { z } from "zod";
import { OptionalAmountBreakdownSchema } from "@/lib/api/contracts/billing.schema";
import { ApiError, apiFetch } from "@/shared/api/client";

const path = "/api/subscriptions/launch-paid-promotion";
const won = z.number().int().nonnegative();
const count = z.number().int().nonnegative();
/** 회원 API의 시각은 +09:00 오프셋 문자열이다. 표시할 때만 서울 날짜로 바꾼다. */
const at = z.string();
const CheckItemSchema = z.object({ code: z.string().min(1), text: z.string().min(1) });
export type PromotionCheckItem = z.infer<typeof CheckItemSchema>;
export type PromotionAcknowledgements = { confirmed: boolean; refundTermsAcknowledged?: boolean };

export const PROMOTION_PLAN_CODES = ["PERSONAL", "PRO", "BUSINESS"] as const;
export type PromotionPlanCode = (typeof PROMOTION_PLAN_CODES)[number];
const planCode = z.enum(PROMOTION_PLAN_CODES);

/** 서버가 알려 준 단계만 다룬다. 모르는 단계가 오면 화면이 아무것도 약속하지 않도록 스키마에서 거절한다. */
export const PromotionStateSchema = z.enum([
  "NOT_AVAILABLE",
  "ELIGIBLE",
  "CARD_REQUIRED",
  "READY_FOR_CONSENT",
  "READY_FOR_FIRST_PAYMENT",
  "PAYMENT_VERIFYING",
  "PAID_PERIOD",
  "FREE_PERIOD",
  "NORMAL_BILLING",
]);
export type PromotionState = z.infer<typeof PromotionStateSchema>;

const PolicySchema = z.object({
  programCode: z.string(),
  policyRevisionId: z.number().int(),
  // 값이 늘어도 응답 전체가 거절되지 않도록 문자열로 받는다.
  status: z.string(),
  applicationStartsAt: at,
  applicationEndsAt: at,
  firstPaymentDeadlineAt: at.nullish(),
  discountPercent: count,
  freeMonths: count,
  eligiblePlanCodes: z.array(z.string()),
  remainingCapacity: count.nullish(),
  publicTitle: z.string().nullish(),
  publicDescription: z.string().nullish(),
});

const OfferSchema = z.object({
  policyRevisionId: z.number().int(),
  planCode,
  planName: z.string(),
  priceRevision: z.number().int(),
  memberLimit: count,
  occupiedSeats: count,
  monthlyAmountWon: won,
  vatAmountWon: won,
  vatIncluded: z.boolean(),
  discountPercent: count,
  firstPaymentAmountWon: won,
  firstPaymentVatAmountWon: won,
  // 정상 월 금액과 첫 결제 금액의 공급가액·부가세 분해. 서버가 주지 않으면 없다.
  amountBreakdown: OptionalAmountBreakdownSchema,
  firstPaymentBreakdown: OptionalAmountBreakdownSchema,
  discountAmountWon: won,
  freeMonths: count,
  freeBenefitAmountWon: won,
  termsVersion: z.string(),
  termsContentHash: z.string(),
  termsUrl: z.string().nullish(),
  statementVersion: z.string(),
  statement: z.string(),
  statementHash: z.string(),
  checkItems: z.array(CheckItemSchema).optional(),
});
export type PromotionOffer = z.infer<typeof OfferSchema>;

const ContractSchema = z.object({
  contractId: z.uuid(),
  policyRevisionId: z.number().int(),
  priceRevision: z.number().int().positive().nullish(),
  planCode,
  planName: z.string(),
  memberLimit: count,
  monthlyAmountWon: won,
  vatAmountWon: won,
  vatIncluded: z.boolean(),
  discountPercent: count,
  firstPaymentAmountWon: won,
  firstPaymentVatAmountWon: won,
  amountBreakdown: OptionalAmountBreakdownSchema,
  firstPaymentBreakdown: OptionalAmountBreakdownSchema,
  discountAmountWon: won,
  freeMonths: count,
  freeBenefitAmountWon: won,
  termsVersion: z.string(),
  statementVersion: z.string(),
  statement: z.string(),
  statementHash: z.string(),
  confirmedAt: at,
  firstPaymentDeadlineAt: at.nullish(),
  withdrawnAt: at.nullish(),
});
export type PromotionContract = z.infer<typeof ContractSchema>;

const ConsentSchema = z.object({
  termsVersion: z.string(),
  statementVersion: z.string(),
  statement: z.string().nullable(),
  statementHash: z.string().nullable(),
  consented: z.boolean(),
  consentedAt: at.nullish(),
  // 동의할 때 기준이 되는 카드의 등록 시각. 이전 서버나 카드가 없는 때에는 없다. 해석하지 않고 그대로 돌려보낸다.
  cardRegisteredAt: at.nullish(),
  checkItems: z.array(CheckItemSchema).optional(),
});
export type PromotionConsent = z.infer<typeof ConsentSchema>;

const ScheduleSchema = z.object({
  confirmed: z.boolean(),
  paidPeriodStartsAt: at,
  paidPeriodEndsAt: at,
  freePeriodEndsAt: at,
  normalBillingStartsAt: at,
  renewalConsentOpensAt: at.nullish(),
  renewalConsentExpiresAt: at.nullish(),
  renewalConsentRecorded: z.boolean().nullish(),
});
export type PromotionSchedule = z.infer<typeof ScheduleSchema>;

export const LaunchPaidPromotionSchema = z.object({
  enabled: z.boolean(),
  state: PromotionStateSchema,
  unavailableReason: z.string().nullish(),
  policy: PolicySchema.nullish(),
  offer: OfferSchema.nullish(),
  offerUnavailableReason: z.string().nullish(),
  contract: ContractSchema.nullish(),
  consent: ConsentSchema.nullish(),
  schedule: ScheduleSchema.nullish(),
  cardReady: z.boolean(),
  reconsentRequired: z.boolean(),
  firstPaymentRequiresExplicitAction: z.boolean(),
});
export type LaunchPaidPromotion = z.infer<typeof LaunchPaidPromotionSchema>;

export const launchPaidPromotionKeys = {
  all: ["billing", "launch-paid-promotion"] as const,
  status: (plan: PromotionPlanCode | null) =>
    ["billing", "launch-paid-promotion", plan ?? ""] as const,
};

/**
 * 대표 전용이다. 이전 서버(경로 없음 404)나 대표가 아닌 세션(403)에서는 null로 답해 화면이 아무것도 약속하지 않게 한다.
 * planCode를 주면 서버가 그 요금제의 계약 문구와 미리보기 일정을 함께 준다.
 */
export async function readLaunchPaidPromotion(plan: PromotionPlanCode | null) {
  const query = plan ? `?${new URLSearchParams({ planCode: plan })}` : "";
  try {
    return await apiFetch(`${path}${query}`, {
      schema: LaunchPaidPromotionSchema,
      cache: "no-store",
      retry: false,
    });
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 403)) return null;
    throw error;
  }
}

/** 계약 확정 요청 본문. GET ?planCode=의 offer 값을 그대로 되돌려 보낸다. 결제는 일어나지 않는다. */
export function contractBody(offer: PromotionOffer, acknowledgements: PromotionAcknowledgements) {
  return {
    planCode: offer.planCode,
    policyRevisionId: offer.policyRevisionId,
    monthlyAmountWon: offer.monthlyAmountWon,
    firstPaymentAmountWon: offer.firstPaymentAmountWon,
    discountPercent: offer.discountPercent,
    freeMonths: offer.freeMonths,
    memberLimit: offer.memberLimit,
    termsVersion: offer.termsVersion,
    termsContentHash: offer.termsContentHash,
    statementHash: offer.statementHash,
    ...acknowledgements,
  };
}

export function confirmLaunchPaidPromotionContract(
  body: ReturnType<typeof contractBody>,
  idempotencyKey: string,
) {
  return apiFetch(`${path}/contract`, {
    method: "POST",
    idempotencyKey,
    body,
    schema: LaunchPaidPromotionSchema,
  });
}

/** 동의 요청 본문. 계약과 동의 문구의 값을 그대로 복사한다. 동의는 결제가 아니다. */
export function consentBody(
  contract: PromotionContract,
  consent: PromotionConsent,
  acknowledgements: PromotionAcknowledgements,
) {
  return {
    contractId: contract.contractId,
    termsVersion: consent.termsVersion,
    monthlyAmountWon: contract.monthlyAmountWon,
    firstPaymentAmountWon: contract.firstPaymentAmountWon,
    statementHash: consent.statementHash,
    // 끝자리를 모르는 카드는 바뀌어도 문구가 같아, 서버가 이 값으로 화면에서 본 카드인지 확인한다.
    ...(consent.cardRegisteredAt ? { expectedCardRegisteredAt: consent.cardRegisteredAt } : {}),
    ...acknowledgements,
  };
}

export function consentLaunchPaidPromotion(
  body: ReturnType<typeof consentBody>,
  idempotencyKey: string,
) {
  return apiFetch(`${path}/consent`, {
    method: "POST",
    idempotencyKey,
    body,
    schema: LaunchPaidPromotionSchema,
  });
}

/** 첫 결제 승인 전에만 철회할 수 있다. 철회한 사무소는 같은 프로모션을 다시 신청할 수 없다. */
export function withdrawLaunchPaidPromotion(contractId: string, idempotencyKey: string) {
  return apiFetch(`${path}/withdraw`, {
    method: "POST",
    idempotencyKey,
    body: { contractId, confirmed: true as const },
    schema: LaunchPaidPromotionSchema,
  });
}

import { z } from "zod";
import { OptionalAmountBreakdownSchema } from "@/lib/api/contracts/billing.schema";
import { apiFetch } from "@/shared/api/client";
import { FlatRateCheckItemsSchema, type FlatRateAcknowledgement } from "./flat-rate-check-items";

const path = "/api/subscriptions/flat-rate-paid-conversion";
const won = z.number().int().nonnegative();

/** 서버가 알려 준 단계만 다룬다. 모르는 단계가 오면 화면이 아무것도 약속하지 않도록 스키마에서 거절한다. */
const StateSchema = z.enum([
  "NOT_AVAILABLE",
  "FREE_PERIOD",
  "CARD_REQUIRED",
  "READY_FOR_CONSENT",
  "CONSENTED",
  "PAID",
]);

const ConversionSchema = z.object({
  enabled: z.boolean(),
  state: StateSchema,
  contractId: z.uuid().nullish(),
  priceRevision: z.number().int().positive().nullish(),
  planCode: z.enum(["PERSONAL", "PRO", "BUSINESS", "BUSINESS_MAX"]).nullish(),
  planName: z.string().nullish(),
  memberLimit: z.number().int().nonnegative(),
  monthlyAmountWon: won,
  vatAmountWon: won,
  // monthlyAmountWon의 공급가액·부가세 분해. 서버가 주지 않으면 없다.
  amountBreakdown: OptionalAmountBreakdownSchema,
  vatIncluded: z.boolean(),
  termsVersion: z.string().nullish(),
  termsContentHash: z.string().nullish(),
  // 확정 요청에 쓰지 않으므로 문자열 그대로 두고 표시할 때만 해석한다.
  chargeNotBefore: z.string().nullish(),
  cardReady: z.boolean(),
  cardRegisteredAt: z.string().min(1).nullish(),
  statement: z.string().nullish(),
  statementHash: z.string().nullish(),
  statementVersion: z.string().nullish(),
  checkItems: FlatRateCheckItemsSchema,
  consentedAt: z.string().nullish(),
  firstPaymentAvailable: z.boolean(),
  firstPaymentRequiresExplicitAction: z.boolean(),
  // 계약 종류와, 지금 이어갈 수 없는 이유. 서버가 주지 않으면 기존처럼 동작한다.
  // 값이 늘어도 응답 전체가 거절되지 않도록 문자열로 받는다.
  contractKind: z.string().nullish(),
  unavailableReason: z.string().nullish(),
});

export type FlatRatePaidConversion = z.infer<typeof ConversionSchema>;
export type FlatRatePaidConversionState = z.infer<typeof StateSchema>;

export const flatRatePaidConversionKey = ["billing", "flat-rate-paid-conversion"] as const;

/** 대표 전용이다. 서버가 기능을 열지 않았거나 해당 사무소가 아니면 NOT_AVAILABLE로 답한다. */
export function readFlatRatePaidConversion() {
  return apiFetch(path, { schema: ConversionSchema, cache: "no-store", retry: false });
}

/** 동의 요청에 쓸 수 있는 상태인지 확인한 뒤, 서버가 준 값을 그대로 되돌려 보낸다. 동의는 청구가 아니다. */
export type ConsentableConversion = FlatRatePaidConversion & {
  contractId: string;
  termsVersion: string;
  statement: string;
  statementHash: string;
};

export function isConsentable(value: FlatRatePaidConversion): value is ConsentableConversion {
  return (
    value.state === "READY_FOR_CONSENT" &&
    typeof value.contractId === "string" &&
    typeof value.termsVersion === "string" &&
    typeof value.statement === "string" &&
    typeof value.statementHash === "string"
  );
}

export function requiresGeneralV2Evidence(value: FlatRatePaidConversion): boolean {
  return (
    value.contractKind === "GENERAL_FIRST_PAID" && value.statementVersion?.endsWith("_V2") === true
  );
}

export function consentFlatRatePaidConversion(
  conversion: ConsentableConversion,
  acknowledgement: FlatRateAcknowledgement,
  idempotencyKey: string,
) {
  return apiFetch(path, {
    method: "POST",
    idempotencyKey,
    body: {
      contractId: conversion.contractId,
      termsVersion: conversion.termsVersion,
      ...(acknowledgement.acknowledgedCheckItems
        ? { termsContentHash: conversion.termsContentHash }
        : {}),
      ...(requiresGeneralV2Evidence(conversion)
        ? { expectedCardRegisteredAt: conversion.cardRegisteredAt }
        : {}),
      monthlyAmountWon: conversion.monthlyAmountWon,
      vatAmountWon: conversion.vatAmountWon,
      memberLimit: conversion.memberLimit,
      statementHash: conversion.statementHash,
      ...acknowledgement,
    },
    schema: ConversionSchema,
  });
}

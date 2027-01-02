import { z } from "zod";
import {
  ArchiveGrantStatusResponseSchema,
  FirstPaymentResponseSchema,
  BillingInvoiceDetailResponseSchema,
  BillingInvoiceListResponseSchema,
  PublicPricingResponseSchema,
  RefundRequestStatusResponseSchema,
  SubscriptionCurrentResponseSchema,
  ReturnGrantExportResponseSchema,
  ReturnGrantStatusResponseSchema,
  TaxRecipientResponseSchema,
} from "@/lib/api/contracts/billing.schema";

/** 일회성 청구서는 구독 이용기간이 없어 청구기간 시작이 비어 있다. */
const invoicePeriodStart = z.iso.datetime({ offset: true }).nullable();

// 구형 응답은 두 필드가 없다. 잘못된 시각은 미제공과 구분하고 나머지 청구 내역은 유지한다.
const serviceTime = z.iso.datetime({ offset: true }).nullish().catch("");
const firstPaidPeriod = {
  firstPaidServiceStart: serviceTime,
  firstPaidServiceEnd: serviceTime,
};

export const InvoiceListWireSchema = BillingInvoiceListResponseSchema.extend({
  items: z.array(
    BillingInvoiceListResponseSchema.shape.items.element.extend({
      ...firstPaidPeriod,
      periodStart: invoicePeriodStart,
    }),
  ),
});
export type InvoiceList = z.infer<typeof InvoiceListWireSchema>;

export const InvoiceDetailWireSchema = BillingInvoiceDetailResponseSchema.extend({
  periodStart: invoicePeriodStart,
  ...firstPaidPeriod,
  attempts: z.array(
    BillingInvoiceDetailResponseSchema.shape.attempts.element.extend({
      receiptUrl: z.string().nullable().optional(),
    }),
  ),
  supplier: z
    .object({
      businessName: z.string().nullable().optional(),
      representativeName: z.string().nullable().optional(),
      businessNumber: z.string().nullable().optional(),
      address: z.string().nullable().optional(),
      infoVersion: z.number().nullable().optional(),
    })
    .nullable()
    .optional(),
});
export type InvoiceDetail = z.infer<typeof InvoiceDetailWireSchema>;

/** 첫 결제·재결제 응답에서 화면이 쓰는 값만 받는다. 결제 결과는 paymentStatus로 안내한다. */
export const PaymentAttemptWireSchema = FirstPaymentResponseSchema.pick({
  status: true,
  invoiceId: true,
  paymentStatus: true,
}).partial();
export type PaymentAttempt = z.infer<typeof PaymentAttemptWireSchema>;

export const RefundStatusWireSchema = RefundRequestStatusResponseSchema;
export type RefundStatus = z.infer<typeof RefundStatusWireSchema>;

export const PublicPricingWireSchema = PublicPricingResponseSchema;
export type PublicPricing = z.infer<typeof PublicPricingWireSchema>;

export const ReturnGrantStatusWireSchema = ReturnGrantStatusResponseSchema;
export const ArchiveGrantStatusWireSchema = ArchiveGrantStatusResponseSchema;
export const ExportWireSchema = ReturnGrantExportResponseSchema.extend({
  downloadUrl: z.url({ protocol: /^https$/ }).nullish(),
  expiresAt: z.iso.datetime({ offset: true }).nullish(),
});
export type ExportResult = z.infer<typeof ExportWireSchema>;

export const TaxRecipientWireSchema = TaxRecipientResponseSchema;
export type TaxRecipient = z.infer<typeof TaxRecipientWireSchema>;

export const SubscriptionWireSchema = SubscriptionCurrentResponseSchema.extend({
  /** 해지처럼 되돌리기 어려운 요청에 함께 보내, 그사이 다른 사무소로 바뀌었으면 서버가 거절하게 한다. */
  subscriptionId: z.number().int().positive().nullish().catch(undefined),
  officeId: z.number().nullish(),
  readiness: SubscriptionCurrentResponseSchema.shape.readiness.extend({
    // 이전 서버는 사무소별 카드 등록 가능 여부를 알려 주지 않는다.
    cardRegistrationAvailable: z.boolean().optional(),
    cardRegistrationBlockedReason: z.string().nullish(),
    // 미납 뒤 다시 결제할 수 없는 까닭. 값이 늘어날 수 있어 모르는 값도 받는다.
    retryBlockedReason: z.string().nullish(),
  }),
  // 지금 재결제하면 이용하게 될 기간. 읽을 수 없으면 기간만 보이지 않고 구독 화면은 계속 쓴다.
  retryPeriod: z
    .object({
      startsAt: z.iso.datetime({ offset: true }),
      endsAt: z.iso.datetime({ offset: true }),
      nextChargeAt: z.iso.datetime({ offset: true }),
      // 결제할 미납 청구서와 금액. 번호가 null이면 아직 청구서가 없어 결제할 때 만든다. 이전 서버는 두 값을 주지 않는다.
      invoiceId: z.number().nullish(),
      amount: z.number().nullish(),
    })
    .nullish()
    .catch(null),
  startCustomer: z
    .object({
      agreementId: z.number(),
      priceVersion: z.string(),
      priceEndsAt: z.string(),
    })
    .nullable(),
});
export type SubscriptionCurrent = z.infer<typeof SubscriptionWireSchema>;

export const PromotionPeriodSchema = z.object({
  id: z.number(),
  periodStart: z.string(),
  periodEnd: z.string(),
  listAmount: z.number(),
  discountAmount: z.number(),
  chargedAmount: z.number(),
  priceVersion: z.string(),
  createdAt: z.string(),
  campaignName: z.string(),
  campaignCode: z.string(),
  officeName: z.string(),
  plan: z.string(),
  freeEndsAt: z.string(),
});
export type PromotionPeriod = z.infer<typeof PromotionPeriodSchema>;

export const CurrentPromotionSchema = z
  .object({
    campaignName: z.string(),
    campaignCode: z.string(),
    startsAt: z.string(),
    freeEndsAt: z.string(),
    nextFreeRenewalAt: z.string().nullable(),
    conversionStatus: z.string(),
    potentialPaidAmount: z.number().nullable(),
  })
  .nullable();
export type CurrentPromotion = z.infer<typeof CurrentPromotionSchema>;

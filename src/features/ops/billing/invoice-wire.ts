import { z } from "zod";
import {
  OpsBillingInvoiceDetailResponseSchema,
  OpsBillingInvoiceListResponseSchema,
} from "@/lib/api/contracts/ops.schema";
import { opsRefundReason } from "./refund-wire";

/**
 * 일회성 청구서는 구독이 없어 구독 ID, 청구기간 시작, 동의 문안 버전, 구매 동의 사건 ID가 비어 있다.
 * 청구기간 종료에는 청구 확정 시각이 들어간다.
 */
const oneTimeNullable = {
  subscriptionId: z.number().nullable(),
  consentVersion: z.string().nullable(),
  purchaseConsentId: z.number().nullable(),
};

export const OpsInvoiceListWireSchema = OpsBillingInvoiceListResponseSchema.extend({
  items: z.array(
    OpsBillingInvoiceListResponseSchema.shape.items.element.extend({
      ...oneTimeNullable,
      billingPeriodStart: z.string().nullable(),
    }),
  ),
});
export type OpsInvoiceList = z.infer<typeof OpsInvoiceListWireSchema>;

export const OpsInvoiceDetailWireSchema = OpsBillingInvoiceDetailResponseSchema.extend({
  ...oneTimeNullable,
  billingPeriodStart: z.iso.datetime({ offset: true }).nullable(),
  refunds: z.array(
    OpsBillingInvoiceDetailResponseSchema.shape.refunds.element.extend({
      reasonCode: opsRefundReason,
    }),
  ),
});
export type OpsInvoiceDetail = z.infer<typeof OpsInvoiceDetailWireSchema>;

import { z } from "zod";
import {
  OpsRefundDetailResponseSchema,
  OpsRefundRequestListResponseSchema,
} from "@/lib/api/contracts/ops.schema";

export const opsRefundReason = z.enum([
  ...OpsRefundDetailResponseSchema.shape.reasonCode.options,
  "WITHDRAWAL_REQUEST",
  "LEGAL_WITHDRAWAL",
  "FIRST_PAYMENT_FULL_REFUND",
  "OTHER",
]);

export const OpsRefundDetailWireSchema = OpsRefundDetailResponseSchema.extend({
  reasonCode: opsRefundReason,
  reasonEventType: z.enum([
    ...OpsRefundDetailResponseSchema.shape.reasonEventType.options,
    "USER_REQUEST",
  ]),
});
export type OpsRefundDetail = z.infer<typeof OpsRefundDetailWireSchema>;

export const OpsRefundListWireSchema = OpsRefundRequestListResponseSchema.extend({
  items: z.array(
    OpsRefundRequestListResponseSchema.shape.items.element.extend({ reasonCode: opsRefundReason }),
  ),
});

import { z } from "zod";
import {
  VisitCoordinationDetailResponseSchema,
  VisitCoordinationListResponseSchema,
} from "@/lib/api/contracts/visit.schema";

export const coordinationListWire = VisitCoordinationListResponseSchema.extend({
  deferredCustomerEnabled: z.boolean().optional(),
  directRecordEnabled: z.boolean().optional(),
  items: z.array(
    VisitCoordinationListResponseSchema.shape.items.element.extend({
      customerId: z.number().nullable().optional(),
      directlyRecorded: z.boolean().optional(),
    }),
  ),
});
export const coordinationDetailWire = VisitCoordinationDetailResponseSchema.extend({
  customerId: z.number().nullable(),
});
export type CoordinationDetail = z.infer<typeof coordinationDetailWire>;
export const linkedCustomerWire = z.object({
  coordinationId: z.number(),
  customerId: z.number(),
  version: z.number(),
});

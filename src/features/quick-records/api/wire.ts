import { z } from "zod";

export const CustomerDefaultsSchema = z.object({
  configured: z.boolean(),
  dataSource: z.string().nullish(),
  processingBasis: z.string().nullish(),
  dataPurpose: z.string().nullish(),
  retentionMonths: z.number().nullish(),
  updatedAt: z.string().nullish(),
  version: z.number().nullish(),
});
export type CustomerDefaults = z.infer<typeof CustomerDefaultsSchema>;

export type CustomerDefaultsRequest = {
  dataSource: string;
  processingBasis: string;
  dataPurpose: string;
  retentionMonths: number;
};

export type QuickCustomerRequest = { name?: string; phone?: string; memo?: string };
export type QuickPropertyRequest = { name: string; categoryId?: number; memo?: string };

export const QuickCustomerSchema = z.object({
  customerId: z.number(),
  name: z.string(),
  phone: z.string().nullish(),
  /** 같은 번호의 기존 고객. 서버가 합치지 않고 알려 주기만 한다. */
  samePhoneCustomers: z.array(z.object({ customerId: z.number(), name: z.string() })).default([]),
  /** 볼 수 없는 기록과 번호가 겹치는지. 업무 범위를 좁힌 사무소의 직원에게만 온다. */
  otherManagerOverlap: z.boolean().nullish(),
  /** 알려 준 고객 말고 더 있는지. 값이 없는 서버에서는 더 있는지 알 수 없다. */
  samePhoneHasMore: z.boolean().nullish(),
});
export type QuickCustomer = z.infer<typeof QuickCustomerSchema>;

export const QuickPropertySchema = z.object({
  propertyId: z.number(),
  name: z.string(),
  unclassified: z.boolean(),
});
export type QuickProperty = z.infer<typeof QuickPropertySchema>;

export const PendingRecordSchema = z.object({
  quickRecordId: z.number(),
  targetType: z.string(),
  targetId: z.number(),
  name: z.string(),
  missing: z.array(z.string()).default([]),
  createdByName: z.string().nullish(),
  createdAt: z.string(),
});
export type PendingRecord = z.infer<typeof PendingRecordSchema>;

export const PendingRecordPageSchema = z.object({
  items: z.array(PendingRecordSchema),
  nextCursor: z.string().nullish(),
  hasNext: z.boolean(),
});

import { z } from "zod";
import {
  CustomerDetailResponseSchema,
  CustomerUpdateResponseSchema,
} from "@/lib/api/contracts/customer.schema";

/**
 * 예정 계약과 지난 계약 모두 초안이 들어갈 수 있고 초안의 체결일은 비어 있다.
 * 임대 만기일이 지난 초안과 체결 없이 끝난 계약은 지난 계약으로 온다.
 */
const ContractItemWireSchema = CustomerDetailResponseSchema.shape.upcomingContracts.element.extend({
  signedDate: z.iso.date().nullable(),
});

export const CustomerDetailWireSchema = CustomerDetailResponseSchema.extend({
  upcomingContracts: z.array(ContractItemWireSchema),
  pastContracts: z.array(ContractItemWireSchema),
});
export type CustomerDetail = z.infer<typeof CustomerDetailWireSchema>;

export const CustomerUpdateWireSchema = CustomerUpdateResponseSchema.extend({
  upcomingContracts: z.array(ContractItemWireSchema),
  pastContracts: z.array(ContractItemWireSchema),
});

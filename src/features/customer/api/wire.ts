import { z } from "zod";
import { SliceMoveFieldsSchema } from "@/shared/api/slice";
import {
  CustomerDetailResponseSchema,
  CustomerListResponseSchema,
  CustomerUpdateResponseSchema,
} from "@/lib/api/contracts/customer.schema";

export const CustomerSliceWireSchema = CustomerListResponseSchema.omit({
  totalElements: true,
}).extend({ hasNext: z.boolean(), ...SliceMoveFieldsSchema.shape });

export const CustomerCountWireSchema = z.object({
  totalElements: z.number().int().nonnegative(),
  // 상한(limit)을 보냈고 실제 일치가 상한을 넘으면 totalElements는 상한값이고 capped가 true다.
  capped: z.boolean().optional().default(false),
  // 서버가 적용한 상한. 구 서버는 보내지 않으며 비정상 값은 무시하고 요청한 상한을 쓴다.
  cappedAt: z.number().optional().catch(undefined),
  // 서버가 이 건수를 실제로 센 시각. 정확한 건수는 잠시 다시 쓸 수 있어 표시 시각과 다를 수 있다.
  countedAt: z.iso.datetime({ offset: true }).optional().catch(undefined),
});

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

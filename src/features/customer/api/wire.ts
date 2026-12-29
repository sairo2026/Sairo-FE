import { z } from "zod";
import { SliceMoveFieldsSchema } from "@/shared/api/slice";
import {
  CustomerConsultationListResponseSchema,
  CustomerConsultationRevisionListResponseSchema,
  CustomerDetailResponseSchema,
  CustomerListResponseSchema,
  CustomerUpdateResponseSchema,
} from "@/lib/api/contracts/customer.schema";
import type {
  CustomerConsultationCreateRequest,
  CustomerConsultationUpdateRequest,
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

// 상담 방법은 직원이 직접 적은 값이다. 적지 않은 상담과 이전 서버의 상담에는 없으며 짐작해 채우지 않는다.
export const ConsultationListWireSchema = z.object({
  items: z.array(
    CustomerConsultationListResponseSchema.shape.items.element.extend({
      contactMethod: z.string().nullish(),
    }),
  ),
});
export type Consultation = z.infer<typeof ConsultationListWireSchema>["items"][number];

export const ConsultationRevisionListWireSchema = z.object({
  items: z.array(
    CustomerConsultationRevisionListResponseSchema.shape.items.element.extend({
      previousContactMethod: z.string().nullish(),
    }),
  ),
});

/** 상담 방법을 받는 서버에만 넣는다. 이전 서버는 모르는 항목이 있으면 null이어도 거절한다. */
type ContactMethodField = { contactMethod?: string | null };
export type ConsultationCreateBody = CustomerConsultationCreateRequest & ContactMethodField;
export type ConsultationUpdateBody = CustomerConsultationUpdateRequest & ContactMethodField;

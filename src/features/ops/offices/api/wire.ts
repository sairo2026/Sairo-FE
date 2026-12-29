import { z } from "zod";
import {
  OperatorOfficeDetailResponseSchema,
  OperatorOfficeListResponseSchema,
} from "@/lib/api/contracts/ops.schema";

const SubscriptionSchema = OperatorOfficeDetailResponseSchema.shape.subscription.unwrap().unwrap();

/** 결제 전 구독은 현재 기간 종료와 체험 종료가 모두 비어 currentPeriodEnd가 null이다(백엔드 OpsHomeService). */
const detail = OperatorOfficeDetailResponseSchema.extend({
  subscription: SubscriptionSchema.extend({
    currentPeriodEnd: z.iso.datetime({ offset: true }).nullable(),
  })
    .nullable()
    .optional(),
});
// 일반 사무소의 필수값은 유지한다. 서버의 명시적인 내부 시험 표식만 구분에 사용한다.
const ordinary = { internalTest: z.literal(false).optional() };
// 따로 만든 내부 시험 사무소는 등록 정보가 비어 있고, 기존 사무소를 내부 시험으로 분류한 것은 등록 정보가 있다.
const registered = z.string().nullable().optional();
const internal = {
  internalTest: z.literal(true),
  businessRegistrationNumber: registered,
  realEstateLicenseNumber: registered,
  registrationAuthority: registered,
  address: registered,
};
const row = OperatorOfficeListResponseSchema.shape.items.element;
export const OfficeListWireSchema = OperatorOfficeListResponseSchema.extend({
  items: z.array(z.union([row.extend(ordinary), row.extend(internal)])),
});
export type OfficeList = z.infer<typeof OfficeListWireSchema>;
export const OfficeDetailWireSchema = z.union([
  detail.extend(ordinary),
  detail.extend({
    ...internal,
    representativeName: registered,
    phone: registered,
  }),
]);
export type OfficeDetail = z.infer<typeof OfficeDetailWireSchema>;

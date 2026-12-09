import { z } from "zod";
import { OpsMeResponseSchema } from "@/lib/api/contracts/ops-session.schema";

/**
 * GET /api/ops/me 응답. 생성된 스키마에 없는 `trustedDeviceEnabled`(신뢰 기기 기능 켜짐 여부)를 더한다.
 * 이 필드가 없는 서버(아직 배포되지 않은 환경)이거나 값이 불리언이 아니면 꺼짐으로 읽는다.
 */
export const OperatorMeSchema = OpsMeResponseSchema.extend({
  trustedDeviceEnabled: z.boolean().optional().catch(false),
});
export type OperatorMe = z.infer<typeof OperatorMeSchema>;

export function isTrustedDeviceEnabled(me: Pick<OperatorMe, "trustedDeviceEnabled"> | undefined) {
  return me?.trustedDeviceEnabled === true;
}

import { z } from "zod";
import { apiFetch } from "./client";

export const LaunchAvailabilitySchema = z.object({
  workSharingAvailable: z.boolean().optional().catch(undefined),
  memberSignup: z.boolean(),
  officeAdmission: z.boolean(),
  customerIntake: z.boolean(),
  customerEmailVerification: z.boolean(),
  // 구 서버는 이 필드를 보내지 않는다. 잘못된 값도 다른 기능의 개방 확인에 영향을 주지 않는다.
  buildingLookupAvailable: z.boolean().optional().catch(undefined),
});

export type LaunchAvailabilityState = z.infer<typeof LaunchAvailabilitySchema>;

export function fetchLaunchAvailability(signal?: AbortSignal) {
  return apiFetch("/api/public/launch-availability", {
    schema: LaunchAvailabilitySchema,
    cache: "no-store",
    skipAuthEvents: true,
    timeoutMs: 5000,
    retry: false,
    signal,
  });
}

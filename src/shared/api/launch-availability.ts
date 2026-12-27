import { z } from "zod";
import { apiFetch } from "./client";

export const LaunchAvailabilitySchema = z.object({
  workSharingAvailable: z.boolean().optional().catch(undefined),
  memberSignup: z.boolean(),
  officeAdmission: z.boolean(),
  customerIntake: z.boolean(),
  customerEmailVerification: z.boolean(),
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

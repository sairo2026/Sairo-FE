import { z } from "zod";
import { ApiError, apiFetch } from "@/shared/api/client";

const dateTime = z.iso.datetime({ offset: true }).nullable();

const LaunchPromotionSchema = z.object({
  eligibility: z
    .object({
      status: z.enum(["INELIGIBLE", "AWAITING_AVAILABILITY", "PERIOD_CALCULATED"]),
      offer: z.enum(["NONE", "GENERAL", "OUTREACH", "INTERVIEW"]),
      freeMonths: z.number().int().nonnegative(),
      joinedAt: dateTime,
      eligibleStartsAt: dateTime,
      eligibleEndsAt: dateTime,
    })
    .nullable(),
  currentTrialEndsAt: dateTime,
});

export type LaunchPromotion = z.infer<typeof LaunchPromotionSchema>;

export async function fetchLaunchPromotion() {
  try {
    return await apiFetch("/api/subscriptions/launch-promotion", {
      schema: LaunchPromotionSchema,
      cache: "no-store",
    });
  } catch (error) {
    // 이전 BE와 공존하는 배포 순서에서는 기존 구독 응답을 그대로 사용한다.
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

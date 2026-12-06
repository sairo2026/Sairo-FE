import { z } from "zod";
import { ApiError, apiFetch } from "@/shared/api/client";
import {
  PublicLaunchOfferResponseSchema,
  PublicPromotionPolicySchema,
} from "@/lib/api/contracts/billing.schema";

const dateTime = z.iso.datetime({ offset: true }).nullable();

const trialTerms = z.object({
  planCode: z.enum(["PERSONAL", "PRO", "BUSINESS"]),
  memberLimit: z.number().int().positive(),
  monthlyAmountWon: z.number().int().nonnegative(),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
});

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
  application: z
    .object({
      enabled: z.boolean(),
      canApply: z.boolean(),
      issuedTrial: trialTerms.extend({ status: z.string() }).nullable(),
    })
    .optional(),
});

export type LaunchPromotion = z.infer<typeof LaunchPromotionSchema>;

export async function fetchPublicLaunchOffer() {
  try {
    return await apiFetch("/api/public/launch-offer", {
      schema: PublicLaunchOfferResponseSchema,
      cache: "no-store",
      skipAuthEvents: true,
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/** 서버가 아직 이 경로를 열지 않았으면(404) 문구와 정원 없이 기존 안내만 보여 준다. */
export async function fetchPublicPromotionPolicy() {
  try {
    return await apiFetch("/api/public/launch-promotion-policy", {
      schema: PublicPromotionPolicySchema,
      cache: "no-store",
      skipAuthEvents: true,
      retry: false,
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export async function fetchLaunchPromotion(quoteId?: string) {
  const query = quoteId ? `?${new URLSearchParams({ quoteId })}` : "";
  try {
    return await apiFetch(`/api/subscriptions/launch-promotion${query}`, {
      schema: LaunchPromotionSchema,
      cache: "no-store",
    });
  } catch (error) {
    // 이전 BE와 공존하는 배포 순서에서는 기존 구독 응답을 그대로 사용한다.
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export function applyLaunchTrial(quoteId: string) {
  return apiFetch("/api/subscriptions/launch-promotion/apply", {
    method: "POST",
    body: { quoteId },
    schema: trialTerms.extend({ quoteId: z.uuid(), chargedAmountWon: z.literal(0) }),
  });
}

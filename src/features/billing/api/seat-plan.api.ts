import { z } from "zod";
import { apiFetch } from "@/shared/api/client";

const positiveInt = z.number().int().positive();
const nonnegativeInt = z.number().int().nonnegative();
const SeatCapacitySchema = z.object({
  contractStatus: z.enum(["LEGACY", "ACTIVE", "EXPIRED"]),
  planCode: z.string().nullable(),
  occupiedSeats: nonnegativeInt,
  memberLimit: positiveInt.nullable(),
  remainingSeats: nonnegativeInt.nullable(),
  monthlyAmountWon: nonnegativeInt.nullable(),
  activatedAt: z.iso.datetime({ offset: true }).nullable(),
  expiresAt: z.iso.datetime({ offset: true }).nullable(),
});

const SeatOffersSchema = z.array(
  z.object({
    code: z.string(),
    displayName: z.string(),
    memberLimit: positiveInt.nullable(),
    monthlyAmountWon: nonnegativeInt.nullable(),
    availableForPurchase: z.boolean(),
  }),
);

export type SeatCapacity = z.infer<typeof SeatCapacitySchema>;

export function fetchSeatCapacity() {
  return apiFetch("/api/subscriptions/seat-capacity", {
    schema: SeatCapacitySchema,
    cache: "no-store",
  });
}

export function fetchSeatPlanPreview() {
  return apiFetch("/api/billing/seat-plan-preview", {
    schema: SeatOffersSchema,
    cache: "no-store",
  });
}

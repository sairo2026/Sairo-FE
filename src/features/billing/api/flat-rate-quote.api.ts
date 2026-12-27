import { z } from "zod";
import { OptionalAmountBreakdownSchema } from "@/lib/api/contracts/billing.schema";
import { apiFetch } from "@/shared/api/client";

const path = "/api/subscriptions/flat-rate-quotes";
const won = z.number().int().nonnegative();
const dateTime = z.iso.datetime({ offset: true });

const QuoteSchema = z.object({
  quoteId: z.uuid(),
  planCode: z.enum(["PERSONAL", "PRO", "BUSINESS", "BUSINESS_MAX"]),
  priceRevision: z.number().int().positive(),
  memberLimit: z.number().int().positive(),
  occupiedSeats: z.number().int().nonnegative(),
  displayedMonthlyAmountWon: won,
  vatIncluded: z.boolean(),
  totalAmountWon: won,
  vatAmountWon: won,
  // totalAmountWon의 공급가액·부가세 분해. 서버가 주지 않으면 없다.
  amountBreakdown: OptionalAmountBreakdownSchema,
  termsVersion: z.string(),
  termsContentHash: z.string(),
  termsUrl: z.string(),
  expiresAt: dateTime,
  acceptedAt: dateTime.nullable(),
  acceptanceEnabled: z.boolean(),
  chargeEnabled: z.boolean(),
});
export type FlatRateQuote = z.infer<typeof QuoteSchema>;

export function createFlatRateQuote(planCode: FlatRateQuote["planCode"], idempotencyKey: string) {
  return apiFetch(path, {
    method: "POST",
    body: { planCode },
    idempotencyKey,
    schema: QuoteSchema,
  });
}

export function acceptFlatRateQuote(quote: FlatRateQuote) {
  return apiFetch(`${path}/${quote.quoteId}/accept`, {
    method: "POST",
    body: {
      termsVersion: quote.termsVersion,
      termsContentHash: quote.termsContentHash,
      totalAmountWon: quote.totalAmountWon,
      agreed: true,
    },
    schema: QuoteSchema,
  });
}

import { z } from "zod";
import { apiFetch } from "@/shared/api/client";

const result = z.object({
  available: z.boolean(),
  status: z.enum(["OK", "NOT_FOUND", "LOOKUP_UNAVAILABLE", "RATE_LIMITED"]),
  source: z.literal("OFFICIAL"),
  retryAfterSeconds: z.number().int().nonnegative().nullish(),
});
const identity = z.object({ buildingName: z.string().nullish(), dongName: z.string().nullish() });
const candidate = z.object({
  buildingKey: z.string().regex(/^\d{25}$/),
  roadAddress: z.string().min(1),
  jibunAddress: z.string().nullish(),
  buildingName: z.string().nullish(),
});
const area = z.object({
  sqm: z.number().positive().nullish(),
  pyeong: z.number().nonnegative().nullish(),
  reasonCode: z.enum(["NOT_RECORDED", "NOT_PROVIDED", "AMBIGUOUS"]).nullish(),
});
const ledger = identity.extend({
  ledgerKind: z.string().nullish(),
  mainPurpose: z.string().nullish(),
  mainAttach: z.string().nullish(),
  roadAddress: z.string().nullish(),
  jibunAddress: z.string().nullish(),
  landArea: area,
  grossFloorArea: area,
});
const unit = identity.extend({ unitName: z.string().min(1) });
export const LAST_BUILDING_PAGE = 99_999_999;
const page = result.extend({ complete: z.boolean() });
export type BuildingCandidate = z.infer<typeof candidate>;
export type BuildingLedger = z.infer<typeof ledger>;
export type BuildingUnit = z.infer<typeof unit>;
export type BuildingArea = z.infer<typeof area>;

function post<T>(path: string, body: object, schema: z.ZodType<T>, signal: AbortSignal) {
  return apiFetch("/api/addresses/buildings/" + path, {
    method: "POST",
    body,
    schema,
    signal,
    cache: "no-store",
    retry: false,
  });
}
export const buildingLookup = {
  search: (query: string, page: number, signal: AbortSignal) =>
    post(
      "search",
      { query, page },
      result
        .extend({
          items: z.array(candidate),
          page: z.number().int().nonnegative().max(LAST_BUILDING_PAGE).optional(),
          hasNext: z.boolean().optional(),
        })
        .refine((data) => data.page === undefined || data.page === page),
      signal,
    ),
  register: (buildingKey: string, signal: AbortSignal) =>
    post("register", { buildingKey }, page.extend({ items: z.array(ledger) }), signal),
  units: (buildingKey: string, dongName: string | null | undefined, signal: AbortSignal) =>
    post(
      "units",
      { buildingKey, dongName },
      page.extend({
        items: z.array(unit.extend({ floorNames: z.array(z.string()) })),
        dongNames: z.array(z.string()),
      }),
      signal,
    ),
  area: (
    buildingKey: string,
    { buildingName, dongName, unitName }: BuildingUnit,
    signal: AbortSignal,
  ) =>
    post(
      "unit-area",
      { buildingKey, buildingName, dongName, unitName },
      page.extend({ items: z.array(unit.extend({ exclusiveArea: area, supplyArea: area })) }),
      signal,
    ),
};

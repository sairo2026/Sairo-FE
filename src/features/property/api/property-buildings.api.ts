import { ApiError, apiFetch } from "@/shared/api/client";
import { z } from "zod";
import { CoverPhotoSchema } from "./cover-photo";

const BuildingSchema = z.object({
  address: z.string(),
  propertyCount: z.number().int().nonnegative(),
  countCapped: z.boolean(),
});
export type PropertyBuilding = z.infer<typeof BuildingSchema>;

const BuildingSliceSchema = z.object({
  items: z.array(BuildingSchema),
  hasNext: z.boolean(),
  nextCursor: z.string().min(1).nullish(),
});

const BuildingUnitSchema = z.object({
  propertyId: z.number(),
  name: z.string(),
  addressDetail: z.string().nullish(),
  dong: z.string().nullish(),
  ho: z.string().nullish(),
  registrationStage: z.string(),
  occupancyStatus: z.string(),
  exclusiveAreaSqm: z.number().nullish(),
  offers: z.array(
    z.object({
      dealType: z.string(),
      status: z.string(),
      salePrice: z.number().nullable(),
      depositAmount: z.number().nullable(),
      monthlyRentAmount: z.number().nullable(),
    }),
  ),
  coverPhoto: CoverPhotoSchema.nullish().catch(null),
  people: z.array(
    z.object({
      customerId: z.number(),
      name: z.string(),
      phone: z.string().nullish(),
      role: z.string(),
    }),
  ),
});
export type BuildingUnit = z.infer<typeof BuildingUnitSchema>;

const BuildingUnitsSchema = z.object({
  propertyCount: z.number().int().nonnegative(),
  countCapped: z.boolean(),
  dongs: z.array(z.object({ dong: z.string().nullish(), propertyCount: z.number() })),
  units: z.array(BuildingUnitSchema),
  unitsTruncated: z.boolean(),
});
export type BuildingUnits = z.infer<typeof BuildingUnitsSchema>;

/** 맞는 매물이 없으면 빈 결과가 오므로, 404는 건물 묶음이 없는 서버라는 뜻이다. */
async function nullIfUnsupported<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export function listBuildings(cursor: string | null, signal?: AbortSignal) {
  return nullIfUnsupported(
    apiFetch("/api/property-buildings/slice", {
      method: "POST",
      body: { size: 25, cursor },
      cache: "no-store",
      schema: BuildingSliceSchema,
      signal,
    }),
  );
}

/** dong이 null이면 건물 전체, 빈 문자열이면 동을 알 수 없는 매물만 받는다. */
export function fetchBuildingUnits(address: string, dong: string | null, signal?: AbortSignal) {
  return nullIfUnsupported(
    apiFetch("/api/property-buildings/units", {
      method: "POST",
      body: { address, dong },
      cache: "no-store",
      schema: BuildingUnitsSchema,
      signal,
    }),
  );
}

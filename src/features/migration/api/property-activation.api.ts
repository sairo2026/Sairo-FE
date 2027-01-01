import { z } from "zod";
import { ApiError } from "@/shared/api/api-error";
import { apiFetch, withQuery } from "@/shared/api/client";

const id = z.number().int().positive();
const row = z.object({
  propertyId: id,
  version: id,
  name: z.string(),
  address: z.string().nullish(),
  managingMembershipId: id.nullish(),
  registrationStage: z.enum(["ACTIVE", "DRAFT"]),
  reason: z.string().nullish(),
});
const pageSchema = z.object({
  defaultManagingMembershipId: id.nullish(),
  activeCount: z.number().int().nonnegative(),
  draftCount: z.number().int().nonnegative(),
  page: z.number().int().nonnegative(),
  size: z.number().int().positive(),
  totalElements: z.number().int().nonnegative(),
  hasNext: z.boolean(),
  items: z.array(row),
});
export type ActivationRow = z.infer<typeof row>;
export type ActivationPage = z.infer<typeof pageSchema>;
export type ActivationInput = {
  propertyId: number;
  version: number;
  address?: string;
  managingMembershipId?: number;
};
const resultStatus = z.enum([
  "READY",
  "ACTIVATED",
  "ALREADY_ACTIVE",
  "ADDRESS_REQUIRED",
  "MANAGER_UNAVAILABLE",
  "VERSION_CONFLICT",
  "RESOURCE_NOT_FOUND",
  "INVALID_REQUEST",
  "PROPERTY_ARCHIVED",
  "INCOMPLETE_FOR_ACTIVATION",
  "ADDRESS_ALREADY_SET",
  "MANAGER_ALREADY_SET",
  "DUPLICATE_PROPERTY",
]);
const result = z.object({
  confirmed: z.boolean(),
  items: z.array(
    z.object({
      propertyId: id,
      status: resultStatus,
      version: id.nullish(),
      // 이전 서버에는 없다. 담당자 문제와 편집 권한이 없는 경우를 나눈다.
      reason: z.string().nullish(),
    }),
  ),
});
export type ActivationResult = z.infer<typeof result>;
export const activationKey = (officeId: number | null, batchId: number) =>
  ["migration", "property-activation", officeId, batchId] as const;
const path = (batchId: number) => `/api/import-batches/${batchId}/property-activation`;

export async function readActivation(
  batchId: number,
  page: number,
  size: number,
  signal: AbortSignal,
) {
  try {
    return await apiFetch(withQuery(path(batchId), { page, size }), {
      cache: "no-store",
      retry: false,
      signal,
      schema: pageSchema.refine(
        (data) =>
          data.page === page &&
          data.size === size &&
          data.activeCount + data.draftCount === data.totalElements &&
          data.items.length <= size &&
          new Set(data.items.map((item) => item.propertyId)).size === data.items.length,
      ),
    });
  } catch (error) {
    // 이전 서버에서는 기존 이전 절차만 제공한다. 지원 여부 확인용으로 쓰기 요청을 보내지 않는다.
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export function activateProperties(
  batchId: number,
  items: ActivationInput[],
  confirm: boolean,
  signal?: AbortSignal,
) {
  const requested = new Map(items.map((item) => [item.propertyId, item.version]));
  if (!items.length || items.length > 100 || requested.size !== items.length) {
    throw new Error("invalid activation selection");
  }
  return apiFetch(path(batchId), {
    method: "POST",
    body: { confirm, items },
    signal,
    retry: false,
    cache: "no-store",
    schema: result.refine(
      (data) =>
        data.confirmed === confirm &&
        data.items.length === items.length &&
        new Set(data.items.map((item) => item.propertyId)).size === items.length &&
        data.items.every(
          (item) =>
            requested.has(item.propertyId) &&
            (confirm ? item.status !== "READY" : item.status !== "ACTIVATED") &&
            (item.status !== "READY" || item.version === requested.get(item.propertyId)),
        ),
    ),
  });
}

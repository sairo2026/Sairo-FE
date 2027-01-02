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
  // 파일에 적힌 담당자를 찾지 못해 비어 있는 까닭. 다른 직원의 매물일 수 있어 기본 담당자를 넣지 않는다. 이전 서버에는 없다.
  managerIssue: z.string().nullish(),
  // 이 묶음에서 활성으로 바꾼 뒤 아무도 고치거나 쓰지 않아 지금 되돌릴 수 있는지. 이전 서버에는 없다.
  undoable: z.boolean().optional(),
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

const undoResult = z.object({
  confirmed: z.literal(true),
  items: z.array(
    z.object({
      propertyId: id,
      status: z.string(),
      version: id.nullish(),
      reason: z.string().nullish(),
    }),
  ),
});

/** 활성 등록 때 채운 주소와 담당자를 비우고 임시저장으로 돌린다. 가능한지는 서버가 한 건씩 다시 확인한다. */
export function undoActivation(batchId: number, rows: readonly ActivationRow[]) {
  const requested = new Set(rows.map((item) => item.propertyId));
  return apiFetch(`${path(batchId)}/undo`, {
    method: "POST",
    body: {
      confirm: true,
      items: rows.map(({ propertyId, version }) => ({ propertyId, version })),
    },
    retry: false,
    cache: "no-store",
    schema: undoResult.refine(
      (data) =>
        data.items.length === requested.size &&
        new Set(data.items.map((item) => item.propertyId)).size === requested.size &&
        data.items.every((item) => requested.has(item.propertyId)),
    ),
  });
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

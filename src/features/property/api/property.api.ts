import {
  PropertyCategoryListResponseSchema,
  PropertyCategoryResponseSchema,
  PropertyCategoryUpdateResponseSchema,
  PropertyCategoryChangeResponseSchema,
  PropertyCreateResponseSchema,
  PropertyDetailResponseSchema,
  PropertyDuplicateCheckResponseSchema,
  PropertyFieldDefinitionListResponseSchema,
  PropertyFieldDefinitionResponseSchema,
  PropertyFieldDefinitionUpdateResponseSchema,
  PropertyFieldValueResponseSchema,
  PropertyListResponseSchema,
  PropertyOfferListResponseSchema,
  PropertyOfferResponseSchema,
  PropertyOfferUpdateResponseSchema,
  PropertyPhotoResponseSchema,
  PropertyPhotoUpdateResponseSchema,
  PropertyRestoreResponseSchema,
  PropertyUpdateResponseSchema,
} from "@/lib/api/contracts/property.schema";
import type {
  PropertyCategoryCreateRequest,
  PropertyCategoryUpdateRequest,
  PropertyCreateRequest,
  PropertyFieldDefinitionCreateRequest,
  PropertyFieldDefinitionUpdateRequest,
  PropertyOfferCreateRequest,
  PropertyOfferUpdateRequest,
  PropertyPhotoUpdateRequest,
  PropertyUpdateRequest,
} from "@/lib/api/contracts/property.schema";
import { apiFetch, withQuery } from "@/shared/api/client";
import { buildSliceBody, SliceMoveFieldsSchema } from "@/shared/api/slice";
import type { ExpectedEffect } from "@/shared/deletion-effect/deletion-effect";
import { z } from "zod";
import { CoverPhotoSchema } from "./cover-photo";

export type PropertyListParams = {
  keyword?: string;
  categoryId?: number;
  dealType?: string;
  priceMin?: number;
  priceMax?: number;
  areaType?: string;
  areaMin?: number;
  areaMax?: number;
  searchScope?: "AVAILABLE";
  region?: string;
  moveInType?: string;
  moveInBy?: string;
  managingMembershipId?: number;
  registrationStage?: string;
  /** 거래 상태. 이 조건을 모르는 이전 서버에는 보내지 않는다. */
  dealStatus?: string;
  archived?: boolean;
  sort?: string;
  page: number;
  size: number;
  /** 이전 응답의 nextCursor·prevCursor. 있으면 page 대신 이어서 이동한다(slice 전용). */
  cursor?: string;
  /** "LAST"면 정렬의 끝에서 size건을 받는다(slice 전용). */
  edge?: "LAST";
};

function ifMatch(version: number) {
  return { "If-Match": String(version) };
}

export type PropertyCountParams = Omit<
  PropertyListParams,
  "page" | "size" | "sort" | "cursor" | "edge"
>;

/** 따로 적어 두는 건물명. 값이 undefined면 이 항목을 모르는 서버이므로 보내지 않는다. */
const BuildingNameSchema = z.string().nullish().catch(undefined);
type BuildingNameRequest = { buildingName?: string | null };

const PropertyDetailSchema = PropertyDetailResponseSchema.extend({
  buildingName: BuildingNameSchema,
  // 면적을 어디서 가져왔는지. 이전 서버는 보내지 않고, 모르는 값은 출처를 적지 않는다.
  areaSource: z.enum(["OFFICIAL", "MANUAL"]).nullish().catch(undefined),
  areaSourceDate: z.iso.date().nullish().catch(undefined),
});
export type PropertyDetail = z.infer<typeof PropertyDetailSchema>;

const OptionalAreaSchema = z.number().nullish().catch(undefined);

/** 면적, 대표 사진, 건물명은 이 항목을 보내지 않는 서버에서도 목록이 열리도록 선택 값으로 읽는다. */
const PropertyListItemSchema = PropertyListResponseSchema.shape.items.element.extend({
  exclusiveAreaSqm: OptionalAreaSchema,
  commonAreaSqm: OptionalAreaSchema,
  supplyAreaSqm: OptionalAreaSchema,
  landAreaSqm: OptionalAreaSchema,
  grossFloorAreaSqm: OptionalAreaSchema,
  coverPhoto: CoverPhotoSchema.nullish().catch(undefined),
  buildingName: BuildingNameSchema,
});
export type PropertyListItem = z.infer<typeof PropertyListItemSchema>;

const PropertySliceSchema = PropertyListResponseSchema.pick({ page: true, size: true }).extend({
  items: z.array(PropertyListItemSchema),
  hasNext: z.boolean(),
  ...SliceMoveFieldsSchema.shape,
});
const PropertyCountSchema = z.object({
  totalElements: z.number().int().nonnegative(),
  // 상한(limit)을 보냈고 실제 일치가 상한을 넘으면 totalElements는 상한값이고 capped가 true다.
  capped: z.boolean().optional().default(false),
  // 서버가 적용한 상한. 구 서버는 보내지 않으며 비정상 값은 무시하고 요청한 상한을 쓴다.
  cappedAt: z.number().optional().catch(undefined),
  // 서버가 이 건수를 실제로 센 시각. 정확한 건수는 잠시 다시 쓸 수 있어 표시 시각과 다를 수 있다.
  countedAt: z.iso.datetime({ offset: true }).optional().catch(undefined),
});

export function listPropertySlice(
  { page, size, cursor, edge, ...criteria }: PropertyListParams,
  signal?: AbortSignal,
) {
  return apiFetch("/api/properties/slice", {
    method: "POST",
    body: buildSliceBody(criteria, size, { page, cursor, edge }),
    cache: "no-store",
    schema: PropertySliceSchema,
    signal,
  });
}

export function countProperties(
  criteria: PropertyCountParams,
  signal?: AbortSignal,
  limit?: number,
) {
  return apiFetch("/api/properties/count", {
    method: "POST",
    body: limit === undefined ? { criteria } : { criteria, limit },
    cache: "no-store",
    schema: PropertyCountSchema,
    signal,
  });
}

export function checkDuplicateProperty(address: string, addressDetail: string) {
  return apiFetch("/api/properties/duplicate-check", {
    method: "POST",
    body: { address, ...(addressDetail ? { addressDetail } : {}) },
    cache: "no-store",
    retry: false,
    schema: PropertyDuplicateCheckResponseSchema,
  });
}

export function createProperty(
  request: PropertyCreateRequest & BuildingNameRequest,
  idempotencyKey?: string,
) {
  return apiFetch("/api/properties", {
    method: "POST",
    body: request,
    idempotencyKey,
    schema: PropertyCreateResponseSchema,
  });
}

export function fetchProperty(propertyId: number) {
  return apiFetch(`/api/properties/${propertyId}`, { schema: PropertyDetailSchema });
}

export function updateProperty(
  propertyId: number,
  request: PropertyUpdateRequest & BuildingNameRequest,
  version: number,
) {
  return apiFetch(`/api/properties/${propertyId}`, {
    method: "PATCH",
    body: request,
    headers: ifMatch(version),
    schema: PropertyUpdateResponseSchema,
  });
}

export function changePropertyCategory(propertyId: number, categoryId: number, version: number) {
  return apiFetch(`/api/properties/${propertyId}/category`, {
    method: "PATCH",
    body: { categoryId },
    headers: ifMatch(version),
    schema: PropertyCategoryChangeResponseSchema,
  });
}

export type PropertyArchiveResult = "archived" | "unconfirmed";

export async function archiveProperty({
  propertyId,
  registrationStage,
  version,
  expectedEffect,
}: {
  propertyId: number;
  registrationStage: string;
  version: number;
  expectedEffect?: ExpectedEffect;
}): Promise<PropertyArchiveResult> {
  const path = `/api/properties/${propertyId}`;
  await apiFetch(withQuery(path, { expectedEffect }), {
    method: "DELETE",
    headers: ifMatch(version),
  });
  if (registrationStage !== "DRAFT") return "archived";

  // 임시저장도 참조가 있으면 보관되며 두 성공 경로의 응답은 모두 204다.
  try {
    const updated = await apiFetch(path, {
      cache: "no-store",
      retry: false,
      timeoutMs: 5_000,
      schema: PropertyDetailResponseSchema,
    });
    return updated.deletedAt ? "archived" : "unconfirmed";
  } catch {
    // 조회의 404는 삭제된 경우와 처리 당시 사무소에 접근할 수 없는 경우를 구분하지 못한다.
    return "unconfirmed";
  }
}

export function restoreProperty(propertyId: number) {
  return apiFetch(`/api/properties/${propertyId}/restore`, {
    method: "POST",
    schema: PropertyRestoreResponseSchema,
  });
}

export function putFieldValue(
  propertyId: number,
  fieldDefinitionId: number,
  value: string | number | boolean | null,
  version: number,
) {
  return apiFetch(`/api/properties/${propertyId}/fields/${fieldDefinitionId}`, {
    method: "PUT",
    headers: ifMatch(version),
    body: { value },
    schema: PropertyFieldValueResponseSchema,
  });
}

export function uploadPhoto(propertyId: number, form: FormData, signal?: AbortSignal) {
  return apiFetch(`/api/properties/${propertyId}/photos`, {
    method: "POST",
    body: form,
    signal,
    timeoutMs: 90_000,
    schema: PropertyPhotoResponseSchema,
  });
}

export function updatePhoto(
  propertyId: number,
  photoId: number,
  request: PropertyPhotoUpdateRequest,
  version: number,
) {
  return apiFetch(`/api/properties/${propertyId}/photos/${photoId}`, {
    method: "PATCH",
    headers: ifMatch(version),
    body: request,
    schema: PropertyPhotoUpdateResponseSchema,
  });
}

const CoverPhotoChangeSchema = z.object({
  photos: z.array(z.object({ photoId: z.number(), sortOrder: z.number() })),
  version: z.number(),
});

/** 고른 사진을 맨 앞으로 옮긴다. 이미 맨 앞이면 버전도 그대로라서, 응답을 잃은 뒤 다시 보내도 안전하다. */
export function setCoverPhoto(propertyId: number, photoId: number, version: number) {
  return apiFetch(`/api/properties/${propertyId}/cover-photo`, {
    method: "PUT",
    headers: ifMatch(version),
    body: { photoId },
    schema: CoverPhotoChangeSchema,
  });
}

export function deletePhoto(propertyId: number, photoId: number) {
  return apiFetch(`/api/properties/${propertyId}/photos/${photoId}`, { method: "DELETE" });
}

export function listOffers(propertyId: number) {
  return apiFetch(`/api/properties/${propertyId}/offers`, {
    schema: PropertyOfferListResponseSchema,
  });
}

export function createOffer(propertyId: number, request: PropertyOfferCreateRequest) {
  return apiFetch(`/api/properties/${propertyId}/offers`, {
    method: "POST",
    body: request,
    schema: PropertyOfferResponseSchema,
  });
}

export function updateOffer(
  propertyId: number,
  offerId: number,
  request: PropertyOfferUpdateRequest,
  version: number,
) {
  return apiFetch(`/api/properties/${propertyId}/offers/${offerId}`, {
    method: "PATCH",
    body: request,
    headers: ifMatch(version),
    schema: PropertyOfferUpdateResponseSchema,
  });
}

export function listCategories() {
  return apiFetch("/api/property-categories", { schema: PropertyCategoryListResponseSchema });
}

export function createCategory(request: PropertyCategoryCreateRequest) {
  return apiFetch("/api/property-categories", {
    method: "POST",
    body: request,
    schema: PropertyCategoryResponseSchema,
  });
}

export function updateCategory(categoryId: number, request: PropertyCategoryUpdateRequest) {
  return apiFetch(`/api/property-categories/${categoryId}`, {
    method: "PATCH",
    body: request,
    schema: PropertyCategoryUpdateResponseSchema,
  });
}

export function listFieldDefinitions(categoryId: number) {
  return apiFetch(`/api/property-categories/${categoryId}/fields`, {
    schema: PropertyFieldDefinitionListResponseSchema,
  });
}

export function createFieldDefinition(
  categoryId: number,
  request: PropertyFieldDefinitionCreateRequest,
) {
  return apiFetch(`/api/property-categories/${categoryId}/fields`, {
    method: "POST",
    body: request,
    schema: PropertyFieldDefinitionResponseSchema,
  });
}

export function updateFieldDefinition(
  categoryId: number,
  fieldDefinitionId: number,
  request: PropertyFieldDefinitionUpdateRequest,
) {
  return apiFetch(`/api/property-categories/${categoryId}/fields/${fieldDefinitionId}`, {
    method: "PATCH",
    body: request,
    schema: PropertyFieldDefinitionUpdateResponseSchema,
  });
}

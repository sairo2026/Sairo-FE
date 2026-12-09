import { queryOptions } from "@tanstack/react-query";
import type { AuthContextResponse } from "@/lib/api/contracts/common.schema";
import { PropertyListResponseSchema } from "@/lib/api/contracts/property.schema";
import { apiFetch, withQuery } from "./client";

export type PropertyListParams = {
  keyword?: string;
  categoryId?: number;
  dealType?: string;
  priceMin?: number;
  priceMax?: number;
  areaType?: string;
  areaMin?: number;
  areaMax?: number;
  managingMembershipId?: number;
  registrationStage?: string;
  archived?: boolean;
  sort?: string;
  page: number;
  size: number;
};

export const FIRST_PROPERTY_PAGE = { page: 0, size: 25 } as const;

export const propertyListQueryKey = (params: PropertyListParams) =>
  ["property", "list", params] as const;

export function listProperties(params: PropertyListParams, signal?: AbortSignal) {
  return apiFetch(withQuery("/api/properties", { ...params }), {
    schema: PropertyListResponseSchema,
    signal,
  });
}

/** 메뉴 이동 시점과 매물 화면이 동일한 사무소·역할 범위의 첫 목록을 공유한다. */
export function officePropertyListOptions(
  params: PropertyListParams,
  context: AuthContextResponse,
) {
  return queryOptions({
    queryKey: [...propertyListQueryKey(params), context.officeId ?? null, context.role ?? null],
    queryFn: ({ signal }) => listProperties(params, signal),
  });
}

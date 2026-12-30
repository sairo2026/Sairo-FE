"use client";

import { useQuery } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import {
  countProperties,
  fetchProperty,
  listCategories,
  listFieldDefinitions,
  listOffers,
  listPropertySlice,
} from "../api/property.api";
import type { PropertyCountParams, PropertyListParams } from "../api/property.api";

export const propertyKeys = {
  all: ["property"] as const,
  slice: (params: PropertyListParams) => ["property", "slice", params] as const,
  count: (params: PropertyCountParams, limit?: number) =>
    ["property", "count", params, limit ?? "exact"] as const,
  detail: (propertyId: number) => ["property", "detail", propertyId] as const,
  offers: (propertyId: number) => ["property", "offers", propertyId] as const,
  categories: ["property", "categories"] as const,
  fields: (categoryId: number) => ["property", "fields", categoryId] as const,
};

/**
 * 매물 조회를 모두 다시 읽고, 그 결과(거부 포함)가 화면에 반영된 뒤 끝난다.
 * 조회 상태는 다음 타이머에 한꺼번에 화면으로 전해지므로 한 번 더 기다린다.
 */
export async function refreshPropertyQueries(client: QueryClient): Promise<void> {
  await client.invalidateQueries({ queryKey: propertyKeys.all });
  await new Promise((resolve) => setTimeout(resolve, 0));
}

export function usePropertySlice(params: PropertyListParams, enabled = true) {
  return useQuery({
    queryKey: propertyKeys.slice(params),
    queryFn: ({ signal }) => listPropertySlice(params, signal),
    enabled,
  });
}

/** limit을 주면 그 수까지만 센다. 정확한 건수는 useExactCountJob으로 따로 요청한다. */
export function usePropertyCount(params: PropertyCountParams, enabled: boolean, limit?: number) {
  return useQuery({
    queryKey: propertyKeys.count(params, limit),
    queryFn: ({ signal }) => countProperties(params, signal, limit),
    enabled,
  });
}

export function usePropertyDetail(propertyId: number) {
  return useQuery({
    queryKey: propertyKeys.detail(propertyId),
    queryFn: () => fetchProperty(propertyId),
    enabled: propertyId > 0,
  });
}

export function usePropertyOffers(propertyId: number) {
  return useQuery({
    queryKey: propertyKeys.offers(propertyId),
    queryFn: () => listOffers(propertyId),
  });
}

export function usePropertyCategories() {
  return useQuery({ queryKey: propertyKeys.categories, queryFn: listCategories });
}

export function useFieldDefinitions(categoryId: number | null) {
  return useQuery({
    queryKey: propertyKeys.fields(categoryId ?? 0),
    queryFn: () => listFieldDefinitions(categoryId ?? 0),
    enabled: categoryId !== null,
  });
}

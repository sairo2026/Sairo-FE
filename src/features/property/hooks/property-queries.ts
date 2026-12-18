"use client";

import { useQuery } from "@tanstack/react-query";
import {
  countProperties,
  fetchProperty,
  listCategories,
  listFieldDefinitions,
  listOffers,
  listPropertySlice,
} from "../api/property.api";
import type { PropertyCountParams, PropertyListParams } from "../api/property.api";
import { EXACT_COUNT_RETRY_OPTIONS } from "@/shared/components/ui/bounded-count";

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

export function usePropertySlice(params: PropertyListParams, enabled = true) {
  return useQuery({
    queryKey: propertyKeys.slice(params),
    queryFn: ({ signal }) => listPropertySlice(params, signal),
    enabled,
  });
}

/** limit을 주면 그 수까지만 센다. 없으면 정확한 전체 건수를 센다. */
export function usePropertyCount(params: PropertyCountParams, enabled: boolean, limit?: number) {
  return useQuery({
    queryKey: propertyKeys.count(params, limit),
    queryFn: ({ signal }) => countProperties(params, signal, limit),
    enabled,
    // 상한 없는 정확한 건수만 서버 혼잡(429) 때 짧게 다시 요청한다.
    ...(limit === undefined ? EXACT_COUNT_RETRY_OPTIONS : {}),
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

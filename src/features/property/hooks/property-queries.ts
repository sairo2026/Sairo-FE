"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import {
  countProperties,
  fetchProperty,
  listCategories,
  listFieldDefinitions,
  listOffers,
  listPropertySlice,
} from "../api/property.api";
import { fetchBuildingUnits, listBuildings } from "../api/property-buildings.api";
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
  buildingNameSupport: ["property", "building-name-support"] as const,
  buildings: ["property", "buildings"] as const,
  buildingList: ["property", "buildings", "list"] as const,
  buildingUnitsAll: (address: string) => ["property", "buildings", "units", address] as const,
  buildingUnits: (address: string, dong: string | null) =>
    ["property", "buildings", "units", address, dong] as const,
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

const UNSUPPORTED_STALE_MS = 5 * 60_000;

/**
 * 새 매물에 건물명을 보내도 되는 서버인지. 등록 화면에는 읽어 둔 매물이 없어 목록 한 건에 항목이 있는지 본다.
 * 매물이 한 건도 없으면 알 수 없으므로 입력란을 두지 않는다. 등록한 뒤 수정 화면에서 적을 수 있다.
 */
export function useBuildingNameSupported(enabled: boolean): boolean {
  const query = useQuery({
    queryKey: propertyKeys.buildingNameSupport,
    queryFn: async ({ signal }) => {
      const { items } = await listPropertySlice({ page: 0, size: 1 }, signal);
      return items.some((item) => item.buildingName !== undefined);
    },
    enabled,
    staleTime: UNSUPPORTED_STALE_MS,
  });
  return enabled && query.data === true;
}

/** 건물 목록. 자료가 null이면 건물 묶음이 없는 서버다. */
export function useBuildingList() {
  return useInfiniteQuery({
    queryKey: propertyKeys.buildingList,
    queryFn: ({ pageParam, signal }) => listBuildings(pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
  });
}

/**
 * 한 건물의 호실. 자료가 null이면 건물 묶음이 없는 서버다.
 * 동을 바꾸는 동안에는 같은 건물의 이전 결과를 두어 동 선택 단추가 사라지지 않게 한다.
 */
export function useBuildingUnits(address: string, dong: string | null, enabled = true) {
  return useQuery({
    queryKey: propertyKeys.buildingUnits(address, dong),
    queryFn: ({ signal }) => fetchBuildingUnits(address, dong, signal),
    enabled: enabled && address.trim() !== "",
    staleTime: ({ state }) => (state.data === null ? UNSUPPORTED_STALE_MS : 30_000),
    placeholderData: (previous, query) => (query?.queryKey[3] === address ? previous : undefined),
  });
}

/** 어떤 매물의 주소도 아닌 값. 서버가 묶음과 대표 사진을 제공하는지만 가볍게 묻는다. */
const SUPPORT_PROBE_ADDRESS = "-";

/** 목록 대표 사진과 건물 묶음을 제공하는 서버인지. 둘은 함께 제공된다. */
export function usePropertyGroupsSupported(enabled: boolean): boolean {
  const query = useBuildingUnits(SUPPORT_PROBE_ADDRESS, null, enabled);
  return enabled && !!query.data;
}

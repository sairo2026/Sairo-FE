"use client";

import { useQuery } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { startGuardedPrefetch, takeGuardedPrefetch } from "@/features/auth/model/guarded-prefetch";
import {
  countCustomers,
  fetchCandidateProperties,
  fetchCustomer,
  listConsultationRevisions,
  listConsultations,
  listCustomerSlice,
  listPropertyCategories,
  searchPropertiesByKeyword,
} from "../api/customer.api";
import type { CustomerCountParams, CustomerListParams } from "../api/customer.api";

export const customerKeys = {
  all: ["customer"] as const,
  list: (params: CustomerListParams) => ["customer", "slice", params] as const,
  count: (params: CustomerCountParams, limit?: number) =>
    ["customer", "count", params, limit ?? "exact"] as const,
  detail: (customerId: number) => ["customer", "detail", customerId] as const,
  consultations: (customerId: number) => ["customer", "consultations", customerId] as const,
  revisions: (consultationId: number) => ["customer", "revisions", consultationId] as const,
  candidates: (conditionId: number) => ["customer", "candidates", conditionId] as const,
  propertySearch: (keyword: string) => ["customer", "property-search", keyword] as const,
  categories: ["customer", "property-categories"] as const,
};

/** 고객 목록 화면이 처음 여는 목록(필터·정렬·검색 없음, 첫 쪽, 25건). 화면과 미리 읽기가 같은 키를 쓰게 한 곳에 둔다. */
export const INITIAL_CUSTOMER_LIST_PARAMS: CustomerListParams = { page: 0, size: 25 };

/**
 * 접근 상태 확인 응답을 기다리는 동안 첫 목록을 먼저 요청해 두 요청이 직렬로 쌓이지 않게 한다.
 * 응답은 접근 판정이 허용이고 기억한 로그인 주체(사용자·사무소)와 같을 때만 화면 조회가 넘겨받는다(startGuardedPrefetch).
 * 그 밖에는 버려지고 화면의 조회가 인증 처리를 포함한 일반 요청으로 새로 읽는다.
 */
export function prefetchInitialCustomerList(queryClient: QueryClient): void {
  startGuardedPrefetch(queryClient, {
    queryKey: customerKeys.list(INITIAL_CUSTOMER_LIST_PARAMS),
    pathname: "/customers",
    fetcher: (signal) =>
      listCustomerSlice(INITIAL_CUSTOMER_LIST_PARAMS, signal, {
        skipAuthEvents: true,
        skipStepUp: true,
      }),
  });
}

export function useCustomerList(params: CustomerListParams) {
  return useQuery({
    queryKey: customerKeys.list(params),
    queryFn: async ({ signal, queryKey }) => {
      // 접근 상태와 함께 미리 보낸 첫 목록이 검증을 통과하면 그 요청에 합류하고, 아니면 일반 조회(인증 처리 포함)로 읽는다.
      const early = takeGuardedPrefetch<Awaited<ReturnType<typeof listCustomerSlice>>>(queryKey);
      if (early !== undefined) {
        const value = await early;
        if (value !== null) return value;
      }
      return listCustomerSlice(params, signal);
    },
  });
}

/** limit을 주면 그 수까지만 센다. 정확한 건수는 useExactCountJob으로 따로 요청한다. */
export function useCustomerCount(params: CustomerCountParams, enabled: boolean, limit?: number) {
  return useQuery({
    queryKey: customerKeys.count(params, limit),
    queryFn: ({ signal }) => countCustomers(params, signal, limit),
    enabled,
  });
}

export function useCustomerDetail(customerId: number) {
  return useQuery({
    queryKey: customerKeys.detail(customerId),
    queryFn: () => fetchCustomer(customerId),
    enabled: customerId > 0,
  });
}

export function useConsultations(customerId: number) {
  return useQuery({
    queryKey: customerKeys.consultations(customerId),
    queryFn: () => listConsultations(customerId),
  });
}

export function useConsultationRevisions(consultationId: number) {
  return useQuery({
    queryKey: customerKeys.revisions(consultationId),
    queryFn: () => listConsultationRevisions(consultationId),
  });
}

export function useCandidateProperties(conditionId: number, enabled: boolean) {
  return useQuery({
    queryKey: customerKeys.candidates(conditionId),
    queryFn: () => fetchCandidateProperties(conditionId),
    enabled,
  });
}

export function usePropertySearch(keyword: string) {
  return useQuery({
    queryKey: customerKeys.propertySearch(keyword),
    queryFn: ({ signal }) => searchPropertiesByKeyword(keyword, signal),
    enabled: keyword.trim() !== "",
  });
}

export function usePropertyCategoryOptions() {
  return useQuery({ queryKey: customerKeys.categories, queryFn: listPropertyCategories });
}

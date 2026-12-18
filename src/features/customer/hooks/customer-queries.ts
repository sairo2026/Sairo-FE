"use client";

import { useQuery } from "@tanstack/react-query";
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
import { EXACT_COUNT_RETRY_OPTIONS } from "@/shared/components/ui/bounded-count";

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

export function useCustomerList(params: CustomerListParams) {
  return useQuery({
    queryKey: customerKeys.list(params),
    queryFn: ({ signal }) => listCustomerSlice(params, signal),
  });
}

/** limit을 주면 그 수까지만 센다. 없으면 정확한 전체 건수를 센다. */
export function useCustomerCount(params: CustomerCountParams, enabled: boolean, limit?: number) {
  return useQuery({
    queryKey: customerKeys.count(params, limit),
    queryFn: ({ signal }) => countCustomers(params, signal, limit),
    enabled,
    // 상한 없는 정확한 건수만 서버 혼잡(429) 때 짧게 다시 요청한다.
    ...(limit === undefined ? EXACT_COUNT_RETRY_OPTIONS : {}),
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

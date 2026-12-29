"use client";

import { useQuery } from "@tanstack/react-query";
import {
  countCustomers,
  fetchCandidateProperties,
  fetchCustomer,
  filterCustomers,
  listConsultationRevisions,
  listConsultations,
  listCustomerSlice,
  listPropertyCategories,
} from "../api/customer.api";
import type {
  CustomerCountParams,
  CustomerFilterParams,
  CustomerListParams,
} from "../api/customer.api";

export const customerKeys = {
  all: ["customer"] as const,
  list: (params: CustomerListParams) => ["customer", "slice", params] as const,
  filter: (params: CustomerFilterParams) => ["customer", "filter", params] as const,
  count: (params: CustomerCountParams, limit?: number) =>
    ["customer", "count", params, limit ?? "exact"] as const,
  detail: (customerId: number) => ["customer", "detail", customerId] as const,
  consultations: (customerId: number) => ["customer", "consultations", customerId] as const,
  revisions: (consultationId: number) => ["customer", "revisions", consultationId] as const,
  candidates: (conditionId: number) => ["customer", "candidates", conditionId] as const,
  categories: ["customer", "property-categories"] as const,
};

export function useCustomerList(params: CustomerListParams, enabled = true) {
  return useQuery({
    queryKey: customerKeys.list(params),
    queryFn: ({ signal }) => listCustomerSlice(params, signal),
    enabled,
  });
}

export function useCustomerFilter(params: CustomerFilterParams, enabled: boolean) {
  return useQuery({
    queryKey: customerKeys.filter(params),
    queryFn: ({ signal }) => filterCustomers(params, signal),
    enabled,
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

export function usePropertyCategoryOptions() {
  return useQuery({ queryKey: customerKeys.categories, queryFn: listPropertyCategories });
}

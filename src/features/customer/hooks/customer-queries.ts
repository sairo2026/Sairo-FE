"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import {
  countCustomers,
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
import { useWorkFeature } from "@/shared/session/work-features";
import { fetchCandidatePage } from "../api/matching.api";
import type { CandidatePage } from "../api/matching.api";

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

function mergeCandidatePages(data: InfiniteData<CandidatePage>) {
  return {
    items: data.pages.flatMap((page) => page.items),
    hasReasons: data.pages[0]?.hasReasons ?? false,
  };
}

/** 후보 매물. 맞는 이유를 주는 서버인지 확인한 뒤 찾고, 확인하지 못하면 기존 조회를 쓴다. 서버가 나눠 찾아 주면 hasNextPage가 참인 동안 fetchNextPage로 이어서 찾는다. */
export function useCandidateProperties(conditionId: number, enabled: boolean) {
  const { status } = useWorkFeature("recommendationReasons");
  const withReasons = status === "on";
  return useInfiniteQuery({
    queryKey: [...customerKeys.candidates(conditionId), withReasons ? "reasons" : "plain"],
    queryFn: ({ pageParam, signal }) =>
      fetchCandidatePage(conditionId, withReasons, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasNext ? (last.nextCursor ?? undefined) : undefined),
    select: mergeCandidatePages,
    enabled: enabled && status !== "checking",
  });
}

export function usePropertyCategoryOptions() {
  return useQuery({ queryKey: customerKeys.categories, queryFn: listPropertyCategories });
}

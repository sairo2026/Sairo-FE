"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { fetchContactHours, fetchInquiryHistory, listInquiries } from "../api/inquiry.api";
import { searchPropertyPeople } from "../api/matching.api";
import { fetchTimeline } from "../api/timeline.api";

// 모두 "customer"로 시작해 상담·업무·희망조건을 저장한 뒤의 customerKeys.all 갱신에 함께 새로 받는다.
export const activityKeys = {
  timeline: (customerId: number, types: readonly string[]) =>
    ["customer", "timeline", customerId, types] as const,
  inquiries: (customerId: number) => ["customer", "inquiries", customerId] as const,
  inquiryHistory: (customerId: number, inquiryId: number) =>
    ["customer", "inquiries", customerId, "history", inquiryId] as const,
  contactHours: (customerId: number) => ["customer", "contact-hours", customerId] as const,
  propertyPeople: (keyword: string) => ["customer", "property-people", keyword] as const,
};

export function useCustomerTimeline(customerId: number, types: readonly string[]) {
  return useInfiniteQuery({
    queryKey: activityKeys.timeline(customerId, types),
    queryFn: ({ pageParam, signal }) =>
      fetchTimeline(customerId, { types, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasNext ? (last.nextCursor ?? undefined) : undefined),
    // 방문·계약처럼 다른 화면에서 바뀐 기록이 바로 보이도록 열 때마다 다시 받는다.
    staleTime: 0,
  });
}

export function useInquiries(customerId: number) {
  return useQuery({
    queryKey: activityKeys.inquiries(customerId),
    queryFn: ({ signal }) => listInquiries(customerId, signal),
  });
}

export function useInquiryHistory(customerId: number, inquiryId: number) {
  return useQuery({
    queryKey: activityKeys.inquiryHistory(customerId, inquiryId),
    queryFn: ({ signal }) => fetchInquiryHistory(customerId, inquiryId, signal),
  });
}

export function useContactHours(customerId: number) {
  return useQuery({
    queryKey: activityKeys.contactHours(customerId),
    queryFn: ({ signal }) => fetchContactHours(customerId, signal),
  });
}

export function usePropertyPeople(keyword: string, enabled: boolean) {
  return useQuery({
    queryKey: activityKeys.propertyPeople(keyword),
    queryFn: ({ signal }) => searchPropertyPeople(keyword, signal),
    enabled,
    retry: false,
  });
}

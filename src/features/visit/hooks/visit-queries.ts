"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import {
  fetchApproverLinkStatus,
  fetchAssistantCustomer,
  fetchCoordination,
  listAccessApprovals,
  listCoordinations,
  listReceivedGrants,
} from "../api/visit.api";
import type { VisitListParams } from "../api/visit.api";

export const visitKeys = {
  all: ["visit"] as const,
  list: (params: VisitListParams) => ["visit", "list", params] as const,
  detail: (coordinationId: number) => ["visit", "detail", coordinationId] as const,
  assistantCustomer: (customerId: number) => ["visit", "assistant-customer", customerId] as const,
  grants: (keyword: string) => ["visit", "received-grants", keyword] as const,
  approvals: (propertyId: number) => ["visit", "approvals", propertyId] as const,
  approverLink: (propertyId: number, approvalId: number) =>
    ["visit", "approver-link", propertyId, approvalId] as const,
};

/**
 * 방문 일정·결과가 바뀐 뒤 부른다. 방문 화면과 함께 홈 요약·캘린더도 낡은 것으로 표시해,
 * 홈으로 돌아오면 바뀐 방문을 다시 받는다(홈이 열려 있지 않으면 요청은 나가지 않는다).
 */
export function invalidateVisitSchedule(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: visitKeys.all }),
    queryClient.invalidateQueries({ queryKey: ["home", "summary"] }),
    queryClient.invalidateQueries({ queryKey: ["home", "overview"] }),
    queryClient.invalidateQueries({ queryKey: ["home", "calendar"] }),
  ]);
}

export function useCoordinationList(params: VisitListParams, enabled = true) {
  return useQuery({
    queryKey: visitKeys.list(params),
    queryFn: ({ signal }) => listCoordinations(params, signal),
    enabled,
  });
}

export function useCoordinationDetail(coordinationId: number) {
  return useQuery({
    queryKey: visitKeys.detail(coordinationId),
    queryFn: () => fetchCoordination(coordinationId),
  });
}

export function useAssistantCustomer(customerId: number, enabled: boolean) {
  return useQuery({
    queryKey: visitKeys.assistantCustomer(customerId),
    queryFn: () => fetchAssistantCustomer(customerId),
    enabled,
  });
}

export function useReceivedGrants(keyword: string) {
  return useQuery({
    queryKey: visitKeys.grants(keyword),
    queryFn: () => listReceivedGrants({ keyword: keyword || undefined, page: 0, size: 50 }),
  });
}

export function useAccessApprovals(propertyId: number) {
  return useQuery({
    queryKey: visitKeys.approvals(propertyId),
    queryFn: () => listAccessApprovals(propertyId),
  });
}

export function useApproverLinkStatus(propertyId: number, approvalId: number, enabled: boolean) {
  return useQuery({
    queryKey: visitKeys.approverLink(propertyId, approvalId),
    queryFn: () => fetchApproverLinkStatus(propertyId, approvalId),
    enabled,
  });
}

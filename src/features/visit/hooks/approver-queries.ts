"use client";

import { approverAccessKey } from "../api/guest-link.api";
import type { ApproverAccess } from "../api/guest-link.api";
import { useQuery } from "@tanstack/react-query";
import {
  fetchApproverConditions,
  fetchApproverConfirmed,
  fetchApproverRequests,
  fetchProxyConditionHistory,
} from "../api/approver.api";

export const approverKeys = {
  all: ["visit", "approver"] as const,
  conditions: (base: ApproverAccess) =>
    ["visit", "approver", approverAccessKey(base), "conditions"] as const,
  requests: (base: ApproverAccess) =>
    ["visit", "approver", approverAccessKey(base), "requests"] as const,
  confirmed: (base: ApproverAccess) =>
    ["visit", "approver", approverAccessKey(base), "confirmed"] as const,
  history: (propertyId: number, approvalId: number) =>
    ["visit", "approver", "history", propertyId, approvalId] as const,
};

export function useApproverConditions(base: ApproverAccess, enabled = true) {
  return useQuery({
    queryKey: approverKeys.conditions(base),
    queryFn: ({ signal }) => fetchApproverConditions(base, signal),
    enabled,
    retry: false,
    gcTime: typeof base === "string" ? undefined : 0,
  });
}

export function useApproverRequests(base: ApproverAccess, enabled = true) {
  return useQuery({
    queryKey: approverKeys.requests(base),
    queryFn: ({ signal }) => fetchApproverRequests(base, signal),
    enabled,
    retry: false,
    gcTime: typeof base === "string" ? undefined : 0,
  });
}

export function useApproverConfirmed(base: ApproverAccess, enabled = true) {
  return useQuery({
    queryKey: approverKeys.confirmed(base),
    queryFn: ({ signal }) => fetchApproverConfirmed(base, signal),
    enabled,
    retry: false,
    gcTime: typeof base === "string" ? undefined : 0,
  });
}

export function useProxyConditionHistory(propertyId: number, approvalId: number) {
  return useQuery({
    queryKey: approverKeys.history(propertyId, approvalId),
    queryFn: () => fetchProxyConditionHistory(propertyId, approvalId),
  });
}

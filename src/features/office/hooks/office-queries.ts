"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { authContextQueryKey } from "@/shared/session/auth-context-key";
import { ASSIGNMENT_CACHE_KEYS } from "@/shared/session/assignment-caches";
import {
  countHandoverTasks,
  fetchCurrentOffice,
  fetchCurrentTransfer,
  fetchExpiryNoticePolicy,
  fetchLatestRegistration,
  fetchMembershipDetail,
  fetchMyMembership,
  fetchRequesterName,
  fetchTransfer,
  listChangeRequests,
  listMemberships,
  listRoster,
} from "../api/office.api";
import type { MembershipListParams } from "../api/office.api";

export const officeKeys = {
  all: ["office"] as const,
  search: (query: unknown, page: number) => ["office", "search", query, page] as const,
  changeRequestsAll: ["office", "change-requests"] as const,
  registration: ["office", "registration"] as const,
  current: ["office", "current"] as const,
  expiryNoticePolicy: ["office", "expiry-notice-policy"] as const,
  changeRequests: (page: number, size: number) =>
    ["office", "change-requests", page, size] as const,
  myMembership: ["office", "my-membership"] as const,
  requesterName: ["office", "requester-name"] as const,
  memberships: ["office", "memberships"] as const,
  membershipList: (params: MembershipListParams) => ["office", "memberships", params] as const,
  membershipDetail: (id: number) => ["office", "memberships", "detail", id] as const,
  roster: ["office", "roster"] as const,
  rosterPage: (page: number, size: number) => ["office", "roster", page, size] as const,
  transfer: ["office", "transfer"] as const,
  transferStatus: (id: number) => ["office", "transfer", id] as const,
};

export function useLatestRegistration() {
  return useQuery({ queryKey: officeKeys.registration, queryFn: fetchLatestRegistration });
}

export function useCurrentOffice() {
  return useQuery({ queryKey: officeKeys.current, queryFn: fetchCurrentOffice });
}

export function useExpiryNoticePolicy() {
  return useQuery({
    queryKey: officeKeys.expiryNoticePolicy,
    queryFn: fetchExpiryNoticePolicy,
  });
}

export function useChangeRequests(page: number, size: number) {
  return useQuery({
    queryKey: officeKeys.changeRequests(page, size),
    queryFn: () => listChangeRequests(page, size),
  });
}

export function useMyMembership() {
  return useQuery({ queryKey: officeKeys.myMembership, queryFn: fetchMyMembership });
}

export function useRequesterName(enabled: boolean) {
  return useQuery({
    queryKey: officeKeys.requesterName,
    queryFn: fetchRequesterName,
    enabled,
  });
}

export function useMemberships(params: MembershipListParams, enabled = true) {
  return useQuery({
    queryKey: officeKeys.membershipList(params),
    queryFn: () => listMemberships(params),
    enabled,
  });
}

export function useMembershipDetail(membershipId: number) {
  return useQuery({
    queryKey: officeKeys.membershipDetail(membershipId),
    queryFn: () => fetchMembershipDetail(membershipId),
  });
}

export function useRoster(page: number, size: number) {
  return useQuery({
    queryKey: officeKeys.rosterPage(page, size),
    queryFn: () => listRoster(page, size),
  });
}

export function useCurrentTransfer() {
  return useQuery({ queryKey: officeKeys.transfer, queryFn: fetchCurrentTransfer });
}

export function useTransferStatus(transferId: number | null) {
  return useQuery({
    queryKey: officeKeys.transferStatus(transferId ?? 0),
    queryFn: () => fetchTransfer(transferId ?? 0),
    enabled: transferId !== null,
  });
}

export function useRefreshOfficeState() {
  const queryClient = useQueryClient();
  return async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: authContextQueryKey }),
      queryClient.invalidateQueries({ queryKey: officeKeys.all }),
    ]);
  };
}

/** 업무 목록과 같은 접두를 써서 담당이 바뀌면 함께 다시 센다. */
export function useHandoverTaskCount(membershipId: number) {
  return useQuery({
    queryKey: [...ASSIGNMENT_CACHE_KEYS.home, "handover-task-count", membershipId],
    queryFn: ({ signal }) => countHandoverTasks(membershipId, signal),
    refetchOnMount: "always",
  });
}

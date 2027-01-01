"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { OfficeRegistrationStatusResponse } from "@/lib/api/contracts/office.schema";
import { ApiError } from "@/shared/api/api-error";
import { isRetryEligible } from "@/shared/api/error-kind";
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
import { fetchContractNoticeTimings } from "../api/contract-notice.api";

const REVIEW_POLL_MS = 30_000;

export const officeKeys = {
  all: ["office"] as const,
  search: (query: unknown, page: number) => ["office", "search", query, page] as const,
  changeRequestsAll: ["office", "change-requests"] as const,
  registration: ["office", "registration"] as const,
  current: ["office", "current"] as const,
  expiryNoticePolicy: ["office", "expiry-notice-policy"] as const,
  contractNoticeTimings: ["office", "contract-notice-timings"] as const,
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

/**
 * 심사 상태를 다시 읽을 간격(ms). 마지막으로 확인한 상태가 심사 중이면 일시적인 실패 뒤에도 이어서 읽되,
 * 서버가 기다리라고 한 시간보다 먼저 보내지 않는다. 권한 회수처럼 다시 읽어도 풀리지 않는 오류에서는 멈춘다.
 */
function reviewPollInterval(
  state: {
    data: OfficeRegistrationStatusResponse | null | undefined;
    error: unknown;
    errorUpdatedAt: number;
  },
  now: number,
): number | false {
  if (state.data?.status !== "PENDING_REVIEW") return false;
  if (state.error && !isRetryEligible(state.error)) return false;
  const waitSeconds = state.error instanceof ApiError ? (state.error.retryAfterSeconds ?? 0) : 0;
  const remaining = state.errorUpdatedAt + waitSeconds * 1000 - now;
  return remaining > 0 ? Math.max(remaining, 1_000) : REVIEW_POLL_MS;
}

export function useLatestRegistration() {
  return useQuery({
    queryKey: officeKeys.registration,
    queryFn: fetchLatestRegistration,
    // 심사는 운영자가 다른 곳에서 끝낸다. 심사 중에 열어 둔 화면이 보완 요청·반려를 스스로 보여 주도록 다시 읽는다.
    refetchInterval: ({ state }) => reviewPollInterval(state, new Date().getTime()),
  });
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

export function useContractNoticeTimings(enabled: boolean) {
  return useQuery({
    queryKey: officeKeys.contractNoticeTimings,
    queryFn: ({ signal }) => fetchContractNoticeTimings(signal),
    enabled,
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

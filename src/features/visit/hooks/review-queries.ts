"use client";

import { approverAccessKey } from "../api/guest-link.api";
import type { ApproverAccess } from "../api/guest-link.api";
import { useQuery } from "@tanstack/react-query";
import {
  fetchApproverProfile,
  fetchApproverReviews,
  fetchPortalApprovals,
  fetchPreferredBrokers,
  fetchTrustSummary,
  listReceivedReviews,
} from "../api/review.api";
import type { ReviewScope } from "../api/review.api";

export const reviewKeys = {
  reviews: (base: ApproverAccess) =>
    ["visit", "review", approverAccessKey(base), "reviews"] as const,
  preferred: (base: ApproverAccess) =>
    ["visit", "review", approverAccessKey(base), "preferred"] as const,
  trust: ["visit", "review", "trust"] as const,
  received: (scope: ReviewScope, page: number, size: number) =>
    ["visit", "review", "received", scope, page, size] as const,
  receivedAll: ["visit", "review", "received"] as const,
  portal: ["visit", "review", "portal"] as const,
  profile: ["visit", "review", "profile"] as const,
};

export function useApproverReviews(base: ApproverAccess, enabled = true) {
  return useQuery({
    queryKey: reviewKeys.reviews(base),
    queryFn: ({ signal }) => fetchApproverReviews(base, signal),
    enabled,
    retry: false,
    gcTime: typeof base === "string" ? undefined : 0,
  });
}

export function usePreferredBrokers(base: ApproverAccess, enabled = true) {
  return useQuery({
    queryKey: reviewKeys.preferred(base),
    queryFn: ({ signal }) => fetchPreferredBrokers(base, signal),
    enabled,
    retry: false,
    gcTime: typeof base === "string" ? undefined : 0,
  });
}

export function useTrustSummary(enabled = true) {
  return useQuery({ queryKey: reviewKeys.trust, queryFn: fetchTrustSummary, enabled });
}

export function useReceivedReviews(scope: ReviewScope, page: number, size: number) {
  return useQuery({
    queryKey: reviewKeys.received(scope, page, size),
    queryFn: () => listReceivedReviews({ scope, page, size }),
  });
}

/**
 * 승인 목록 조회. 동의 문구의 근거가 되는 화면(일괄 저장)은 `fresh: true`로 열 때마다 반드시 다시 받는다.
 * 계정 목록과 캐시를 나눠 쓰므로 그렇지 않으면 30초 안에는 이전 동의 버전이나 구 응답으로 제출할 수 있다.
 */
export function usePortalApprovals(options: { fresh?: boolean } = {}) {
  return useQuery({
    queryKey: reviewKeys.portal,
    queryFn: ({ signal }) => fetchPortalApprovals(signal),
    retry: false,
    ...(options.fresh ? { refetchOnMount: "always" as const } : {}),
  });
}

export function useApproverProfile() {
  return useQuery({
    queryKey: reviewKeys.profile,
    queryFn: ({ signal }) => fetchApproverProfile(signal),
    retry: false,
  });
}

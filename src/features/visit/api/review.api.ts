import { approverAccessFetch } from "./guest-link.api";
import type { ApproverAccess } from "./guest-link.api";
import {
  ApproverConditionBulkApplyResponseSchema,
  ApproverConditionBulkPreviewResponseSchema,
  ApproverLinkDecisionResponseSchema,
  ApproverPortalApprovalListResponseSchema,
  ApproverPreferredBrokerListResponseSchema,
  ApproverPreferredBrokerResponseSchema,
  ApproverProfileCloseResponseSchema,
  ApproverProfileResponseSchema,
  ApproverSessionResponseSchema,
  ApproverOtpSendResponseSchema,
  ApproverVisitReviewListResponseSchema,
  ApproverVisitReviewResponseSchema,
  BrokerReceivedVisitReviewListResponseSchema,
  BrokerVisitTrustSummaryResponseSchema,
  VisitReviewDisputeResponseSchema,
} from "@/lib/api/contracts/visit.schema";
import type {
  ApproverConditionBulkApplyRequest,
  ApproverConditionBulkPreviewRequest,
  ApproverOtpSendRequest,
  ApproverOtpVerifyRequest,
  ApproverPreferredBrokerCreateRequest,
  ApproverVisitReviewUpsertRequest,
  VisitReviewDisputeCreateRequest,
} from "@/lib/api/contracts/visit.schema";
import { apiFetch, withQuery } from "@/shared/api/client";
import { consentField } from "../model/guest-link-consent";

const GUEST = { skipAuthEvents: true } as const;
const PORTAL = { skipAuthEvents: true, skipStepUp: true } as const;

export function portalApprovalBase(approvalId: number): string {
  return `/api/approver-portal/approvals/${approvalId}`;
}

/** 평가·계정 승인 목록 응답. 안내에 필수 동의 문구(consent)가 오면 함께 읽는다. */
const ApproverReviewListSchema = ApproverVisitReviewListResponseSchema.extend({
  privacyNotice: ApproverVisitReviewListResponseSchema.shape.privacyNotice.extend(consentField),
});
const ApproverPortalApprovalListSchema = ApproverPortalApprovalListResponseSchema.extend({
  privacyNotice: ApproverPortalApprovalListResponseSchema.shape.privacyNotice.extend(consentField),
});

export function fetchApproverReviews(base: ApproverAccess, signal?: AbortSignal) {
  return approverAccessFetch(base, "/visit-reviews", {
    ...GUEST,
    signal,
    retry: false,
    schema: ApproverReviewListSchema,
  });
}

export function saveApproverReview(
  base: ApproverAccess,
  scheduleItemId: number,
  request: ApproverVisitReviewUpsertRequest,
  version: number | null | undefined,
) {
  return approverAccessFetch(base, `/visit-reviews/${scheduleItemId}`, {
    ...GUEST,
    method: "PUT",
    body: request,
    headers:
      version === null || version === undefined ? undefined : { "If-Match": String(version) },
    schema: ApproverVisitReviewResponseSchema,
  });
}

export function withdrawApproverReview(
  base: ApproverAccess,
  scheduleItemId: number,
  version: number,
) {
  return approverAccessFetch(base, `/visit-reviews/${scheduleItemId}/withdraw`, {
    ...GUEST,
    method: "POST",
    headers: { "If-Match": String(version) },
    schema: ApproverVisitReviewResponseSchema,
  });
}

export function fetchPreferredBrokers(base: ApproverAccess, signal?: AbortSignal) {
  return approverAccessFetch(base, "/preferred-brokers", {
    ...GUEST,
    signal,
    retry: false,
    schema: ApproverPreferredBrokerListResponseSchema,
  });
}

export function designatePreferredBroker(
  base: ApproverAccess,
  request: ApproverPreferredBrokerCreateRequest,
) {
  return approverAccessFetch(base, "/preferred-brokers", {
    ...GUEST,
    method: "POST",
    body: request,
    schema: ApproverPreferredBrokerResponseSchema,
  });
}

export function releasePreferredBroker(base: ApproverAccess, preferredBrokerId: number) {
  return approverAccessFetch(base, `/preferred-brokers/${preferredBrokerId}/release`, {
    ...GUEST,
    method: "POST",
    schema: ApproverPreferredBrokerResponseSchema,
  });
}

export type ReviewScope = "MINE" | "OFFICE";

export function fetchTrustSummary() {
  return apiFetch("/api/visit-trust/me", { schema: BrokerVisitTrustSummaryResponseSchema });
}

export function listReceivedReviews(params: { scope: ReviewScope; page: number; size: number }) {
  return apiFetch(withQuery("/api/visit-reviews/received", { ...params }), {
    schema: BrokerReceivedVisitReviewListResponseSchema,
  });
}

export function fileReviewDispute(reviewId: number, request: VisitReviewDisputeCreateRequest) {
  return apiFetch(`/api/visit-reviews/${reviewId}/disputes`, {
    method: "POST",
    body: request,
    schema: VisitReviewDisputeResponseSchema,
  });
}

export function sendApproverOtp(request: ApproverOtpSendRequest) {
  return apiFetch("/api/public/approver-auth/otp", {
    ...PORTAL,
    method: "POST",
    body: request,
    schema: ApproverOtpSendResponseSchema,
  });
}

export function verifyApproverOtp(request: ApproverOtpVerifyRequest) {
  return apiFetch("/api/public/approver-auth/verify", {
    ...PORTAL,
    method: "POST",
    body: request,
    schema: ApproverSessionResponseSchema,
  });
}

export function logoutApprover() {
  return apiFetch("/api/approver-portal/session", { ...PORTAL, method: "DELETE" });
}

export function fetchApproverProfile(signal?: AbortSignal) {
  return apiFetch("/api/approver-portal/profile", {
    ...PORTAL,
    signal,
    retry: false,
    schema: ApproverProfileResponseSchema,
  });
}

export function closeApproverProfile() {
  return apiFetch("/api/approver-portal/profile/close", {
    ...PORTAL,
    method: "POST",
    body: { confirm: true },
    schema: ApproverProfileCloseResponseSchema,
  });
}

export function fetchPortalApprovals(signal?: AbortSignal) {
  return apiFetch("/api/approver-portal/approvals", {
    ...PORTAL,
    signal,
    retry: false,
    schema: ApproverPortalApprovalListSchema,
  });
}

export function decideApprovalLink(approvalId: number, decision: "ACCEPT" | "REJECT") {
  return apiFetch(`/api/approver-portal/approvals/${approvalId}/link-decision`, {
    ...PORTAL,
    method: "POST",
    body: { decision },
    schema: ApproverLinkDecisionResponseSchema,
  });
}

export function unlinkApproval(approvalId: number) {
  return apiFetch(`/api/approver-portal/approvals/${approvalId}/link`, {
    ...PORTAL,
    method: "DELETE",
  });
}

export function previewBulkConditions(request: ApproverConditionBulkPreviewRequest) {
  return apiFetch("/api/approver-portal/condition-bulk/preview", {
    ...PORTAL,
    method: "POST",
    body: request,
    schema: ApproverConditionBulkPreviewResponseSchema,
  });
}

export function applyBulkConditions(request: ApproverConditionBulkApplyRequest) {
  return apiFetch("/api/approver-portal/condition-bulk", {
    ...PORTAL,
    method: "POST",
    body: request,
    schema: ApproverConditionBulkApplyResponseSchema,
  });
}

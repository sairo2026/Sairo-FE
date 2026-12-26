import { approverAccessFetch } from "./guest-link.api";
import type { ApproverAccess } from "./guest-link.api";
import { z } from "zod";
import {
  ApproverConditionImpactPreviewResponseSchema,
  ApproverConditionResponseSchema,
  ApproverConfirmedScheduleResponseSchema,
  ApproverSelectionResponseSchema,
  ApproverVisitRequestCompareResponseSchema,
} from "@/lib/api/contracts/visit.schema";
import type {
  ApproverConditionUpsertRequest,
  ApproverSelectionRequest,
} from "@/lib/api/contracts/visit.schema";
import { apiFetch } from "@/shared/api/client";
import { consentField } from "../model/guest-link-consent";

/** 선택 요청의 If-Match 출처다. 백엔드가 항목마다 필수로 준다. */
const CompareItemSchema = ApproverVisitRequestCompareResponseSchema.shape.items.element.extend({
  version: z.number(),
});

export const ApproverCompareSchema = ApproverVisitRequestCompareResponseSchema.extend({
  items: z.array(CompareItemSchema),
  privacyNotice: ApproverVisitRequestCompareResponseSchema.shape.privacyNotice.extend(consentField),
});
export type ApproverCompare = z.infer<typeof ApproverCompareSchema>;
export type ApproverCompareItem = ApproverCompare["items"][number];

/** 조건 응답. 안내에 필수 동의 문구(consent)가 오면 함께 읽는다. */
const ApproverConditionSchema = ApproverConditionResponseSchema.extend({
  privacyNotice: ApproverConditionResponseSchema.shape.privacyNotice.extend(consentField),
});

export const ConditionHistorySchema = z.object({
  items: z.array(
    ApproverConditionResponseSchema.omit({
      normalizedRanges: true,
      normalizationApplied: true,
      privacyNotice: true,
    }),
  ),
});
export type ConditionHistory = z.infer<typeof ConditionHistorySchema>;

const GUEST = { skipAuthEvents: true } as const;

export function fetchApproverConditions(base: ApproverAccess, signal?: AbortSignal) {
  return approverAccessFetch(base, "/conditions", {
    ...GUEST,
    signal,
    retry: false,
    schema: ApproverConditionSchema,
  });
}

export function previewApproverConditions(
  base: ApproverAccess,
  request: ApproverConditionUpsertRequest,
) {
  return approverAccessFetch(base, "/conditions/impact-preview", {
    ...GUEST,
    method: "POST",
    body: request,
    schema: ApproverConditionImpactPreviewResponseSchema,
  });
}

export function saveApproverConditions(
  base: ApproverAccess,
  request: ApproverConditionUpsertRequest,
) {
  return approverAccessFetch(base, "/conditions", {
    ...GUEST,
    method: "PUT",
    body: request,
    schema: ApproverConditionSchema,
  });
}

export function fetchApproverRequests(base: ApproverAccess, signal?: AbortSignal) {
  return approverAccessFetch(base, "/visit-requests", {
    ...GUEST,
    signal,
    retry: false,
    schema: ApproverCompareSchema,
  });
}

export function selectApproverRequest(
  base: ApproverAccess,
  requestId: number,
  request: ApproverSelectionRequest,
  version: number,
) {
  return approverAccessFetch(base, `/visit-requests/${requestId}/select`, {
    ...GUEST,
    method: "POST",
    body: request,
    headers: { "If-Match": String(version) },
    schema: ApproverSelectionResponseSchema,
  });
}

export function fetchApproverConfirmed(base: ApproverAccess, signal?: AbortSignal) {
  return approverAccessFetch(base, "/confirmed-schedules", {
    ...GUEST,
    signal,
    retry: false,
    schema: ApproverConfirmedScheduleResponseSchema,
  });
}

export function fetchProxyConditionHistory(propertyId: number, approvalId: number) {
  return apiFetch(
    `/api/properties/${propertyId}/access-approvals/${approvalId}/approver-conditions`,
    { schema: ConditionHistorySchema },
  );
}

export function saveProxyConditions(
  propertyId: number,
  approvalId: number,
  request: ApproverConditionUpsertRequest,
) {
  const { acknowledgedNoticeVersion, ...body } = request;
  void acknowledgedNoticeVersion;
  return apiFetch(
    `/api/properties/${propertyId}/access-approvals/${approvalId}/approver-conditions/proxy`,
    { method: "PUT", body, schema: ApproverConditionResponseSchema },
  );
}

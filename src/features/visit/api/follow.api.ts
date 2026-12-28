import { guestLinkFetch } from "./guest-link.api";
import {
  AssistantNoticeConfirmResponseSchema,
  AssistantNoticeListResponseSchema,
  AssistantNoticeResponseSchema,
  AssistantNoticeSupervisionListResponseSchema,
  ConfirmationDeliveryListResponseSchema,
  ConfirmationDeliveryResponseSchema,
  ConfirmationMessagesResponseSchema,
  CustomerAvailableTimesResponseSchema,
  GuestConsentPurposeStateSchema,
  PublicConfirmedVisitResponseSchema,
  PublicVisitLinkResponseSchema,
  VisitAccessRevocationResponseSchema,
  VisitCoordinationCancelResponseSchema,
  VisitCoordinationCloneResponseSchema,
  VisitCoordinationRescheduleResponseSchema,
  VisitScheduleItemResultHistoryResponseSchema,
  VisitScheduleItemResultResponseSchema,
} from "@/lib/api/contracts/visit.schema";
import type {
  AssistantNoticeCreateRequest,
  AvailableTimesSubmitRequest,
  ConfirmationDeliveryCreateRequest,
  StaffAccessRevocationRequest,
  VisitCoordinationCloneRequest,
  VisitScheduleItemResultRequest,
} from "@/lib/api/contracts/visit.schema";
import { consentField } from "../model/guest-link-consent";
import { apiFetch, withQuery } from "@/shared/api/client";
import { z } from "zod";

/**
 * 담당자 법적 신분만 관대하게 읽는다. 값이 없거나 null이거나 알 수 없는 문자열이면 자격을 단정하지 않는
 * STAFF("담당 직원 {이름}")로 받아 화면 폴백에 닿게 하고, 나머지 필드의 엄격한 검증은 그대로 둔다.
 * 생성 파일(visit.schema.ts)을 고치지 않고 여기서 덧씌우므로 계약을 다시 생성해도 유지된다.
 */
const ManagerLegalRoleSchema = PublicVisitLinkResponseSchema.shape.managerLegalRole.catch("STAFF");
const CustomerLinkResponseSchema = PublicVisitLinkResponseSchema.extend({
  managerLegalRole: ManagerLegalRoleSchema,
  privacyNotice: PublicVisitLinkResponseSchema.shape.privacyNotice.extend(consentField),
});

/** 링크 응답(필수 동의 문구 포함). 고객 링크 화면과 포털 요청 화면이 같은 모양을 쓴다. */
export type CustomerLinkResponse = z.infer<typeof CustomerLinkResponseSchema>;
const CustomerConfirmedResponseSchema = PublicConfirmedVisitResponseSchema.extend({
  managerLegalRole: ManagerLegalRoleSchema,
});

const ReusableTimesSchema = z.object({
  timeSlots: z.array(z.object({ startsAt: z.string(), endsAt: z.string() })),
});

const CustomerPortalSendSchema = z.object({
  accepted: z.boolean(),
  maskedEmail: z.string(),
  expiresInSeconds: z.number(),
  // 서버가 주는 때만 쓴다. 숫자를 FE가 정하지 않는다.
  resendAvailableInSeconds: z.number().optional(),
  remainingSendsThisHour: z.number().optional(),
});

const CustomerPortalVerifySchema = z.object({
  verified: z.boolean(),
  expiresInSeconds: z.number(),
});

const CustomerPortalRequestsSchema = z.object({
  available: z.boolean(),
  verified: z.boolean(),
  items: z.array(
    z.object({
      coordinationId: z.number(),
      status: z.string(),
      periodStartDate: z.string(),
      periodEndDate: z.string(),
      canRespond: z.boolean().optional(),
      canViewSchedule: z.boolean().optional(),
    }),
  ),
});

const CustomerPreferenceSchema = z.object({
  exists: z.boolean(),
  version: z.number(),
  preferredWeekdays: z.array(
    z.enum(["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"]),
  ),
  preferredStartTime: z.string().nullable(),
  preferredEndTime: z.string().nullable(),
  confirmedAt: z.string().nullable(),
  retentionUntil: z.string().nullable(),
  noticeVersion: z.string(),
  preferenceDisclosureVersion: z.string(),
  preferenceDisclosureText: z.string(),
  sessionBinding: z.string(),
  consentCopy: GuestConsentPurposeStateSchema.shape.copy.nullish(),
});

export type CustomerPreference = z.infer<typeof CustomerPreferenceSchema>;
export type CustomerPreferenceInput = Pick<
  CustomerPreference,
  "preferredWeekdays" | "preferredStartTime" | "preferredEndTime"
> & {
  expectedVersion: number;
  acknowledgedNoticeVersion: string;
  acknowledgedPreferenceDisclosureVersion: string;
  sessionBinding: string;
  /** 인증 세션에서 서버가 내려 준 선택 동의 문구를 확인한 경우에만 보낸다. */
  acknowledgedConsentCopyVersion?: string;
};

/** 결과 기록·재조율·철회 접수·취소는 조율 건 version을 If-Match로 보낸다. */
function ifMatch(version: number) {
  return { "If-Match": String(version) };
}

export function recordItemResult(
  itemId: number,
  version: number,
  request: VisitScheduleItemResultRequest,
) {
  return apiFetch(`/api/visit-schedule-items/${itemId}/result`, {
    method: "PATCH",
    headers: ifMatch(version),
    body: request,
    schema: VisitScheduleItemResultResponseSchema,
  });
}

export function fetchResultHistory(itemId: number) {
  return apiFetch(`/api/visit-schedule-items/${itemId}/result-history`, {
    schema: VisitScheduleItemResultHistoryResponseSchema,
  });
}

export function rescheduleCoordination(
  coordinationId: number,
  version: number,
  reason: string | null,
) {
  return apiFetch(`/api/visit-coordinations/${coordinationId}/reschedule`, {
    method: "POST",
    headers: ifMatch(version),
    body: { reason },
    schema: VisitCoordinationRescheduleResponseSchema,
  });
}

export function recordAccessRevocation(
  coordinationId: number,
  version: number,
  request: StaffAccessRevocationRequest,
) {
  return apiFetch(`/api/visit-coordinations/${coordinationId}/access-revocations`, {
    method: "POST",
    headers: ifMatch(version),
    body: request,
    schema: VisitAccessRevocationResponseSchema,
  });
}

export function cancelCoordination(coordinationId: number, version: number, reason: string | null) {
  return apiFetch(`/api/visit-coordinations/${coordinationId}/cancel`, {
    method: "POST",
    headers: ifMatch(version),
    body: { reason },
    schema: VisitCoordinationCancelResponseSchema.extend({ customerId: z.number().nullable() }),
  });
}

export function cloneCoordination(coordinationId: number, request: VisitCoordinationCloneRequest) {
  return apiFetch(`/api/visit-coordinations/${coordinationId}/clone`, {
    method: "POST",
    body: request,
    schema: VisitCoordinationCloneResponseSchema,
  });
}

export function fetchConfirmationMessages(coordinationId: number) {
  return apiFetch(`/api/visit-coordinations/${coordinationId}/confirmation-messages`, {
    schema: ConfirmationMessagesResponseSchema,
  });
}

export function listConfirmationDeliveries(coordinationId: number) {
  return apiFetch(`/api/visit-coordinations/${coordinationId}/confirmation-deliveries`, {
    schema: ConfirmationDeliveryListResponseSchema,
  });
}

export function createConfirmationDelivery(
  coordinationId: number,
  request: ConfirmationDeliveryCreateRequest,
) {
  return apiFetch(`/api/visit-coordinations/${coordinationId}/confirmation-deliveries`, {
    method: "POST",
    body: request,
    schema: ConfirmationDeliveryResponseSchema,
  });
}

export function listAssistantNotices(itemId: number) {
  return apiFetch(`/api/visit-schedule-items/${itemId}/assistant-notices`, {
    schema: AssistantNoticeListResponseSchema,
  });
}

export function createAssistantNotice(itemId: number, request: AssistantNoticeCreateRequest) {
  return apiFetch(`/api/visit-schedule-items/${itemId}/assistant-notice`, {
    method: "POST",
    body: request,
    schema: AssistantNoticeResponseSchema,
  });
}

export function confirmAssistantNotice(
  noticeId: number,
  supervisorAdditionalNotice: string | null,
) {
  return apiFetch(`/api/visit-assistant-notices/${noticeId}/confirm`, {
    method: "POST",
    body: supervisorAdditionalNotice === null ? {} : { supervisorAdditionalNotice },
    schema: AssistantNoticeConfirmResponseSchema,
  });
}

export function listAssistantSupervision(params: { page: number; size: number }) {
  return apiFetch(withQuery("/api/visit-assistant-notices", { ...params }), {
    schema: AssistantNoticeSupervisionListResponseSchema,
  });
}

export function fetchCustomerLink(token: string, signal?: AbortSignal) {
  return guestLinkFetch("customer", token, "", {
    signal,
    retry: false,
    schema: CustomerLinkResponseSchema,
  });
}

export function previewReusableCustomerTimes(token: string, previousToken: string) {
  return guestLinkFetch("customer", token, "/reusable-times", {
    method: "POST",
    body: { previousToken },
    retry: false,
    schema: ReusableTimesSchema,
  });
}

export function previewBrowserReusableCustomerTimes(token: string) {
  return guestLinkFetch("customer", token, "/reusable-times", {
    retry: false,
    schema: ReusableTimesSchema,
  });
}

export function sendCustomerPortalCode(token: string) {
  return guestLinkFetch("customer", token, "/portal/otp", {
    method: "POST",
    body: {},
    retry: false,
    schema: CustomerPortalSendSchema,
  });
}

export function verifyCustomerPortalCode(token: string, code: string) {
  return guestLinkFetch("customer", token, "/portal/verify", {
    method: "POST",
    body: { code },
    retry: false,
    schema: CustomerPortalVerifySchema,
  });
}

export function fetchCustomerPortalRequests(token: string, signal?: AbortSignal) {
  return guestLinkFetch("customer", token, "/portal", {
    signal,
    cache: "no-store",
    retry: false,
    schema: CustomerPortalRequestsSchema,
  });
}

export function fetchCustomerPortalIndex() {
  return apiFetch("/api/public/customer-visit-links/portal", {
    retry: false,
    schema: CustomerPortalRequestsSchema,
  });
}

export function fetchCustomerPreference(signal?: AbortSignal) {
  return apiFetch("/api/public/customer-visit-links/portal/preferences", {
    retry: false,
    cache: "no-store",
    signal,
    schema: CustomerPreferenceSchema,
  });
}

export function fetchCustomerLinkPreference(token: string, signal?: AbortSignal) {
  return guestLinkFetch("customer", token, "/portal/preferences", {
    signal,
    cache: "no-store",
    retry: false,
    schema: CustomerPreferenceSchema,
  });
}

export function saveCustomerPreference(input: CustomerPreferenceInput) {
  return apiFetch("/api/public/customer-visit-links/portal/preferences", {
    method: "PUT",
    body: input,
    retry: false,
    schema: CustomerPreferenceSchema,
  });
}

export function deleteCustomerPreference(expectedVersion: number, sessionBinding: string) {
  return apiFetch(
    `/api/public/customer-visit-links/portal/preferences?expectedVersion=${expectedVersion}`,
    {
      method: "DELETE",
      headers: { "X-Customer-Portal-Binding": sessionBinding },
      retry: false,
      schema: CustomerPreferenceSchema,
    },
  );
}

export function fetchCustomerPortalRequest(coordinationId: number, signal?: AbortSignal) {
  return apiFetch(`/api/public/customer-visit-links/portal/requests/${coordinationId}`, {
    signal,
    retry: false,
    schema: CustomerLinkResponseSchema,
  });
}

export function fetchCustomerPortalConfirmed(coordinationId: number, signal?: AbortSignal) {
  return apiFetch(`/api/public/customer-visit-links/portal/requests/${coordinationId}/confirmed`, {
    signal,
    retry: false,
    schema: CustomerConfirmedResponseSchema,
  });
}

export function previewCustomerPortalRequestTimes(coordinationId: number) {
  return apiFetch(
    `/api/public/customer-visit-links/portal/requests/${coordinationId}/reusable-times`,
    { retry: false, schema: ReusableTimesSchema },
  );
}

export function submitCustomerPortalTimes(
  coordinationId: number,
  request: AvailableTimesSubmitRequest,
) {
  return apiFetch(
    `/api/public/customer-visit-links/portal/requests/${coordinationId}/available-times`,
    {
      method: "POST",
      body: request,
      retry: false,
      schema: CustomerAvailableTimesResponseSchema,
    },
  );
}

export function logoutCustomerPortalIndex() {
  return apiFetch("/api/public/customer-visit-links/portal/logout", {
    method: "POST",
    body: {},
    retry: false,
  });
}

export function previewCustomerPortalTimes(token: string) {
  return guestLinkFetch("customer", token, "/portal/reusable-times", {
    retry: false,
    schema: ReusableTimesSchema,
  });
}

export function logoutCustomerPortal(token: string) {
  return guestLinkFetch("customer", token, "/portal/logout", {
    method: "POST",
    body: {},
    retry: false,
  });
}

export function submitCustomerTimes(token: string, request: AvailableTimesSubmitRequest) {
  return guestLinkFetch("customer", token, "/available-times", {
    method: "POST",
    body: request,
    schema: CustomerAvailableTimesResponseSchema,
  });
}

export function fetchCustomerConfirmed(token: string, signal?: AbortSignal) {
  return guestLinkFetch("customer", token, "/confirmed", {
    signal,
    retry: false,
    schema: CustomerConfirmedResponseSchema,
  });
}

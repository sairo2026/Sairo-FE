import { z } from "zod";
import { WorkHandoverResponseSchema } from "@/lib/api/contracts/member-handover.schema";
import type { WorkHandoverRequest } from "@/lib/api/contracts/member-handover.schema";
import { TaskListResponseSchema } from "@/lib/api/contracts/work.schema";
import { MembershipDetailWithIdentitySchema } from "@/lib/api/contracts/member-legal-identity.schema";
import {
  EmploymentRosterCreateResponseSchema,
  EmploymentRosterListResponseSchema,
  EmploymentRosterUpdateResponseSchema,
  MembershipApproveResponseSchema,
  MembershipCancelResponseSchema,
  MembershipCreateResponseSchema,
  MembershipInvitationAcceptResponseSchema,
  MembershipInvitationCancelResponseSchema,
  MembershipInvitationResendResponseSchema,
  MembershipInvitationResponseSchema,
  MembershipReapplicationStartResponseSchema,
  MembershipRejectResponseSchema,
  MembershipReinstateResponseSchema,
  MembershipStatusResponseSchema,
  MembershipSuspendResponseSchema,
  OfficeChangeRequestListResponseSchema,
  OfficeChangeRequestResponseSchema,
  OfficeDetailResponseSchema,
  OfficeLookupResponseSchema,
  OfficeMembershipListResponseSchema,
  OfficeRegistrationCancelResponseSchema,
  OfficeRegistrationCreateResponseSchema,
  OfficeRegistrationEvidenceResponseSchema,
  OfficeRegistrationStatusResponseSchema,
  OfficeSearchResponseSchema,
  OfficeSuggestResponseSchema,
  OfficeUpdateResponseSchema,
  OwnerTransferAcceptResponseSchema,
  OwnerTransferCreateResponseSchema,
  OwnerTransferCurrentResponseSchema,
  OwnerTransferRejectResponseSchema,
  OwnerTransferStatusResponseSchema,
  OwnerTransferWithdrawResponseSchema,
  ReapplicationStartResponseSchema,
} from "@/lib/api/contracts/office.schema";
import { MeResponseSchema } from "@/lib/api/contracts/auth.schema";
import type {
  EmploymentRosterCreateRequest,
  EmploymentRosterUpdateRequest,
  MembershipCreateRequest,
  MembershipInvitationAcceptRequest,
  MembershipInviteRequest,
  OfficeChangeRequestCreateRequest,
  OfficeLookupRequest,
  OfficeRegistrationCreateRequest,
} from "@/lib/api/contracts/office.schema";
import { ApiError, apiFetch, withQuery } from "@/shared/api/client";
import { UploadLimitWireSchema } from "@/shared/lib/upload-limit";
import type { LegalNoticeConfirmationInput } from "@/shared/legal-notices/confirmation-port";

/** 명세 6장 상세 응답이 허용하는 참여 경로 네 가지. 대표 본인 행은 REGISTRATION 또는 TRANSFER로 온다. */
const REQUEST_SOURCES = ["REQUEST", "INVITE", "REGISTRATION", "TRANSFER"] as const;

export const MembershipStatusWireSchema = MembershipStatusResponseSchema.extend({
  requestSource: z.enum(REQUEST_SOURCES),
});
export type MembershipStatusWire = z.infer<typeof MembershipStatusWireSchema>;

/** 명세 6장은 대표가 아닌 호출자에게 소속 메타 정보를 null로 준다고 적는다. */
const MembershipListItemWireSchema = OfficeMembershipListResponseSchema.shape.items.element.extend({
  requestSource: z.enum(REQUEST_SOURCES).nullable().optional(),
  officeId: z.number().nullable(),
  createdAt: z.iso.datetime({ offset: true }).nullable(),
  updatedAt: z.iso.datetime({ offset: true }).nullable(),
  version: z.number().nullable(),
});
export const OfficeMembershipListWireSchema = OfficeMembershipListResponseSchema.extend({
  items: z.array(MembershipListItemWireSchema),
});
export type OfficeMembershipListWire = z.infer<typeof OfficeMembershipListWireSchema>;

/** 사무소별 임대 만기 알림 시점. leadDays는 내림차순이고 custom이 false면 기본값(defaultLeadDays)을 쓰는 중이다. */
export const ExpiryNoticePolicySchema = z.object({
  leadDays: z.array(z.number().int()),
  defaultLeadDays: z.array(z.number().int()),
  custom: z.boolean(),
});
export type ExpiryNoticePolicy = z.infer<typeof ExpiryNoticePolicySchema>;

function ifMatch(version: number) {
  return { "If-Match": String(version) };
}

async function nullOn404<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export function lookupOffice(request: OfficeLookupRequest) {
  return apiFetch(withQuery("/api/offices/lookup", { ...request }), {
    schema: OfficeLookupResponseSchema,
  });
}

type WithLegalNotice<T> = T & { legalNoticeConfirmation?: LegalNoticeConfirmationInput };

export function createRegistration(request: WithLegalNotice<OfficeRegistrationCreateRequest>) {
  return apiFetch("/api/office-registrations", {
    method: "POST",
    body: request,
    schema: OfficeRegistrationCreateResponseSchema,
  });
}

/**
 * 증빙서류를 제출한다. 신청이 아직 사무소 등록 고지 확인(②)과 연결되어 있지 않으면 서버가 선택 파트
 * legalNoticeItemCode·legalNoticeVersion·legalNoticeContentHash를 받아 기록한다(이미 연결되어 있으면 무시한다).
 */
export function submitEvidence(registrationId: number, form: FormData) {
  return apiFetch(`/api/office-registrations/${registrationId}/evidence`, {
    method: "POST",
    body: form,
    timeoutMs: 60_000,
    schema: OfficeRegistrationEvidenceResponseSchema,
  });
}

export function fetchLatestRegistration() {
  return nullOn404(
    apiFetch("/api/office-registrations/me", {
      schema: OfficeRegistrationStatusResponseSchema.extend({
        evidenceUpload: UploadLimitWireSchema,
      }),
    }),
  );
}

export function cancelRegistration(registrationId: number, reason?: string) {
  return apiFetch(`/api/office-registrations/${registrationId}/cancel`, {
    method: "POST",
    body: reason ? { reason } : {},
    schema: OfficeRegistrationCancelResponseSchema,
  });
}

export function startReapplication(registrationId: number) {
  return apiFetch(`/api/office-registrations/${registrationId}/reapplication-start`, {
    method: "POST",
    schema: ReapplicationStartResponseSchema,
  });
}

export function fetchCurrentOffice() {
  return apiFetch("/api/offices/current", { schema: OfficeDetailResponseSchema });
}

export function updateOfficePhone(representativePhone: string, version: number) {
  return apiFetch("/api/offices/current", {
    method: "PATCH",
    body: { representativePhone },
    headers: ifMatch(version),
    schema: OfficeUpdateResponseSchema,
  });
}

export function fetchExpiryNoticePolicy() {
  return apiFetch("/api/offices/current/expiry-notice-policy", {
    schema: ExpiryNoticePolicySchema,
  });
}

/** 대표만 바꿀 수 있다. leadDays가 null이면 기본값으로 되돌린다. 응답 본문에 기대지 않고 호출한 쪽이 다시 조회한다. */
export function updateExpiryNoticePolicy(leadDays: number[] | null) {
  return apiFetch("/api/offices/current/expiry-notice-policy", {
    method: "PUT",
    body: { leadDays },
    schema: z.unknown(),
  });
}

export function createChangeRequest(request: OfficeChangeRequestCreateRequest) {
  return apiFetch("/api/office-change-requests", {
    method: "POST",
    body: request,
    schema: OfficeChangeRequestResponseSchema,
  });
}

export function listChangeRequests(page: number, size: number) {
  return apiFetch(withQuery("/api/office-change-requests", { page, size }), {
    schema: OfficeChangeRequestListResponseSchema,
  });
}

export type OfficeSearchParams = {
  businessRegistrationNumber?: string;
  licenseNumber?: string;
  name?: string;
  region?: string;
  page: number;
  size: number;
};

export function searchOffices(
  params: OfficeSearchParams,
  signal?: AbortSignal,
  /** 입력마다 호출되는 자동완성은 한도(번호 10분에 10번, 이름 분당 30번)를 아끼려고 자동 재전송을 끈다. */
  options?: { retry?: false },
) {
  return apiFetch(withQuery("/api/offices/search", { ...params }), {
    schema: OfficeSearchResponseSchema,
    signal,
    ...(options?.retry === false ? { retry: false as const } : {}),
  });
}

/**
 * 입력 중 자동완성 후보(최대 10건). 숫자만 있는 검색어는 서버가 거절하므로 보내지 않는다.
 * 입력마다 호출되므로 짧은 간격의 자동 재전송은 하지 않는다(오류는 화면에서 다시 시도 버튼으로 받는다).
 */
export function suggestOffices(params: { q: string; region?: string }, signal?: AbortSignal) {
  return apiFetch(withQuery("/api/offices/suggest", { ...params }), {
    schema: OfficeSuggestResponseSchema,
    signal,
    retry: false,
  });
}

export function createMembership(
  officeId: number,
  request: WithLegalNotice<MembershipCreateRequest>,
) {
  return apiFetch(`/api/offices/${officeId}/memberships`, {
    method: "POST",
    body: request,
    schema: MembershipCreateResponseSchema,
  });
}

export function fetchMyMembership() {
  return nullOn404(apiFetch("/api/memberships/me", { schema: MembershipStatusWireSchema }));
}

export async function fetchRequesterName() {
  const me = await apiFetch("/api/me", { schema: MeResponseSchema, skipAuthEvents: true });
  return me.displayName;
}

export function cancelMembership(membershipId: number) {
  return apiFetch(`/api/memberships/${membershipId}/cancel`, {
    method: "POST",
    schema: MembershipCancelResponseSchema,
  });
}

export function startMembershipReapplication(
  membershipId: number,
  request: WithLegalNotice<MembershipCreateRequest>,
) {
  return apiFetch(`/api/memberships/${membershipId}/reapplication-start`, {
    method: "POST",
    body: request,
    schema: MembershipReapplicationStartResponseSchema,
  });
}

export function acceptInvitation(
  membershipId: number,
  request: WithLegalNotice<MembershipInvitationAcceptRequest>,
) {
  return apiFetch(`/api/memberships/${membershipId}/accept-invitation`, {
    method: "POST",
    body: request,
    schema: MembershipInvitationAcceptResponseSchema,
  });
}

export type MembershipListParams = {
  status?: "APPROVED" | "PENDING" | "SUSPENDED";
  page: number;
  size: number;
};

export function listMemberships(params: MembershipListParams) {
  return apiFetch(withQuery("/api/offices/current/memberships", { ...params }), {
    schema: OfficeMembershipListWireSchema,
  });
}

export function fetchMembershipDetail(membershipId: number) {
  return apiFetch(`/api/memberships/${membershipId}`, {
    schema: MembershipDetailWithIdentitySchema,
  });
}

/**
 * 참여 요청을 승인한다. 법적 고지 확인(⑤)이 있으면 본문 {legalNoticeConfirmation}만 보낸다.
 * legalStatus는 절대 보내지 않는다(보내면 서버가 직원의 법적 신분을 바꿔 고객·매물·계약 이용이 막힌다).
 */
export function approveMembership(
  membershipId: number,
  legalNoticeConfirmation?: LegalNoticeConfirmationInput,
) {
  return apiFetch(`/api/memberships/${membershipId}/approve`, {
    method: "POST",
    ...(legalNoticeConfirmation ? { body: { legalNoticeConfirmation } } : {}),
    schema: MembershipApproveResponseSchema,
  });
}

export function rejectMembership(membershipId: number, reason: string) {
  return apiFetch(`/api/memberships/${membershipId}/reject`, {
    method: "POST",
    body: { reason },
    schema: MembershipRejectResponseSchema,
  });
}

export function suspendMembership(membershipId: number, reason: string) {
  return apiFetch(`/api/memberships/${membershipId}/suspend`, {
    method: "POST",
    body: { reason },
    schema: MembershipSuspendResponseSchema,
  });
}

export function reinstateMembership(membershipId: number) {
  return apiFetch(`/api/memberships/${membershipId}/reinstate`, {
    method: "POST",
    schema: MembershipReinstateResponseSchema,
  });
}

export function revokeMembership(membershipId: number, reason: string) {
  return apiFetch(`/api/memberships/${membershipId}`, {
    method: "DELETE",
    body: { reason },
    schema: z.unknown(),
  });
}

export function inviteMember(request: MembershipInviteRequest) {
  return apiFetch("/api/offices/current/memberships/invite", {
    method: "POST",
    body: request,
    schema: MembershipInvitationResponseSchema,
  });
}

export function cancelInvitation(membershipId: number) {
  return apiFetch(`/api/memberships/${membershipId}/invitation/cancel`, {
    method: "POST",
    schema: MembershipInvitationCancelResponseSchema,
  });
}

export function resendInvitation(membershipId: number) {
  return apiFetch(`/api/memberships/${membershipId}/invitation/resend`, {
    method: "POST",
    schema: MembershipInvitationResendResponseSchema,
  });
}

export function listRoster(page: number, size: number) {
  return apiFetch(withQuery("/api/offices/current/employment-roster", { page, size }), {
    schema: EmploymentRosterListResponseSchema,
  });
}

export function createRosterItem(request: EmploymentRosterCreateRequest) {
  return apiFetch("/api/offices/current/employment-roster", {
    method: "POST",
    body: request,
    schema: EmploymentRosterCreateResponseSchema,
  });
}

export function updateRosterItem(
  rosterId: number,
  request: EmploymentRosterUpdateRequest,
  version: number,
) {
  return apiFetch(`/api/offices/current/employment-roster/${rosterId}`, {
    method: "PATCH",
    body: request,
    headers: ifMatch(version),
    schema: EmploymentRosterUpdateResponseSchema,
  });
}

export function fetchCurrentTransfer() {
  return nullOn404(
    apiFetch("/api/offices/current/owner-transfer", {
      schema: OwnerTransferCurrentResponseSchema,
    }),
  );
}

export function fetchTransfer(transferId: number) {
  return apiFetch(`/api/owner-transfers/${transferId}`, {
    schema: OwnerTransferStatusResponseSchema,
  });
}

export function createTransfer(toUserId: number) {
  return apiFetch("/api/offices/current/owner-transfer", {
    method: "POST",
    body: { toUserId },
    schema: OwnerTransferCreateResponseSchema,
  });
}

export function acceptTransfer(transferId: number) {
  return apiFetch(`/api/owner-transfers/${transferId}/accept`, {
    method: "POST",
    schema: OwnerTransferAcceptResponseSchema,
  });
}

export function rejectTransfer(transferId: number, reason?: string) {
  return apiFetch(`/api/owner-transfers/${transferId}/reject`, {
    method: "POST",
    body: reason ? { reason } : {},
    schema: OwnerTransferRejectResponseSchema,
  });
}

export function withdrawTransfer(transferId: number) {
  return apiFetch(`/api/owner-transfers/${transferId}/withdraw`, {
    method: "POST",
    schema: OwnerTransferWithdrawResponseSchema,
  });
}

/** 구성원이 맡은 고객·매물·업무를 다른 구성원에게 넘긴다. 접근 정지나 내보내기 전에만 할 수 있다. */
export function handOverWork(
  membershipId: number,
  request: WorkHandoverRequest,
  idempotencyKey: string,
) {
  return apiFetch(`/api/offices/current/memberships/${membershipId}/work-handover`, {
    method: "POST",
    body: request,
    idempotencyKey,
    schema: WorkHandoverResponseSchema,
  });
}

const OPEN_TASK_LIMIT = 100;

/**
 * 인계로 넘어갈 업무 건수. 구성원 상세의 업무 건수에는 넘어가지 않는 자동 업무가 섞여 있어 직접 만든 업무만 센다.
 * 미완료 업무가 한 번에 받을 수 있는 수보다 많으면 정확히 셀 수 없어 null이다.
 */
export async function countHandoverTasks(membershipId: number, signal?: AbortSignal) {
  const tasks = await apiFetch(
    withQuery("/api/tasks", {
      status: "TODO",
      assigneeMembershipId: membershipId,
      page: 0,
      size: OPEN_TASK_LIMIT,
    }),
    { schema: TaskListResponseSchema, signal },
  );
  if (tasks.totalElements > tasks.items.length) return null;
  return tasks.items.filter((item) => item.sourceType === "MANUAL").length;
}

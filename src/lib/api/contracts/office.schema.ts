// 이 파일은 scripts/generate-contracts.mjs가 API 명세서에서 생성한다. 직접 수정하지 않는다.
import { z } from "zod";
import {
  resolveRegionLabelFromAddress,
  resolveRegionLabelWithoutSido,
} from "@/shared/lib/admin-regions";

export const OfficeChangeRequestCreateRequestSchema = z.object({
  changeType: z.enum(["ADDRESS", "REGISTRATION_INFO", "REPRESENTATIVE"]),
  requestedValues: z.record(z.string(), z.unknown()),
});
export type OfficeChangeRequestCreateRequest = z.infer<
  typeof OfficeChangeRequestCreateRequestSchema
>;

export const OfficeChangeRequestResponseSchema = z.object({
  requestId: z.number(),
  officeId: z.number(),
  changeType: z.enum(["ADDRESS", "REGISTRATION_INFO", "REPRESENTATIVE"]),
  requestedValues: z.object({
    address: z.string().optional(),
    registrationAuthority: z.string().optional(),
    realEstateLicenseNumber: z.string().optional(),
    businessRegistrationNumber: z.string().optional(),
    entityType: z.enum(["INDIVIDUAL", "CORPORATION"]).optional(),
    representativeName: z.string().optional(),
    representativePhone: z.string().optional(),
  }),
  status: z.enum(["PENDING_REVIEW", "APPROVED", "REJECTED"]),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export type OfficeChangeRequestResponse = z.infer<typeof OfficeChangeRequestResponseSchema>;

export const OfficeRegistrationCreateRequestSchema = z.object({
  entityType: z.enum(["INDIVIDUAL", "CORPORATION"]),
  registrationAuthority: z.string(),
  realEstateLicenseNumber: z.string(),
  businessRegistrationNumber: z.string(),
  requestedOfficeName: z.string(),
  requestedRepresentativeName: z.string(),
  requestedRepresentativePhone: z.string(),
  requestedAddress: z.string(),
  applicantRegistrationRelation: z.string(),
});
export type OfficeRegistrationCreateRequest = z.infer<typeof OfficeRegistrationCreateRequestSchema>;

export const OfficeRegistrationCreateResponseSchema = z.object({
  registrationId: z.number(),
  status: z.string(),
  currentRevisionNo: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
  warning: z.string().optional(),
  /** 등록번호가 흔한 형식이 아닐 때만 온다. 신청은 그대로 접수된 상태다. */
  licenseNumberNotice: z.string().optional(),
});
export type OfficeRegistrationCreateResponse = z.infer<
  typeof OfficeRegistrationCreateResponseSchema
>;

export const OfficeRegistrationStatusResponseSchema = z.object({
  registrationId: z.number(),
  status: z.enum([
    "DRAFT",
    "PENDING_REVIEW",
    "SUPPLEMENT_REQUESTED",
    "APPROVED",
    "REJECTED",
    "REVOKED",
    "CANCELLED",
  ]),
  currentRevisionNo: z.number(),
  entityType: z.enum(["INDIVIDUAL", "CORPORATION"]),
  supplementReason: z.string().nullable().optional(),
  supplementDueAt: z.string().nullable().optional(),
  rejectionReason: z.string().nullable().optional(),
  revocationReason: z.string().nullable().optional(),
  revokedAt: z.string().nullable().optional(),
  resolved: z.boolean().nullable().optional(),
});
export type OfficeRegistrationStatusResponse = z.infer<
  typeof OfficeRegistrationStatusResponseSchema
>;

export const OfficeRegistrationCancelRequestSchema = z.object({
  reason: z.string().nullable().optional(),
});
export type OfficeRegistrationCancelRequest = z.infer<typeof OfficeRegistrationCancelRequestSchema>;

export const OfficeRegistrationCancelResponseSchema = z.object({
  registrationId: z.number(),
  status: z.string(),
  cancelledAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export type OfficeRegistrationCancelResponse = z.infer<
  typeof OfficeRegistrationCancelResponseSchema
>;

export const EvidenceSubmitRequestSchema = z.object({
  evidenceType: z.string(),
  file: z.unknown(),
});
export type EvidenceSubmitRequest = z.infer<typeof EvidenceSubmitRequestSchema>;

export const OfficeRegistrationEvidenceResponseSchema = z.object({
  registrationId: z.number(),
  status: z.string(),
  currentRevisionNo: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export type OfficeRegistrationEvidenceResponse = z.infer<
  typeof OfficeRegistrationEvidenceResponseSchema
>;

export const ReapplicationStartResponseSchema = z.object({
  registrationId: z.number(),
  resolved: z.boolean(),
});
export type ReapplicationStartResponse = z.infer<typeof ReapplicationStartResponseSchema>;

export const OfficeDetailResponseSchema = z.object({
  officeId: z.number(),
  name: z.string(),
  entityType: z.enum(["INDIVIDUAL", "CORPORATION"]),
  registrationAuthority: z.string(),
  // 중개보조원에게는 서버가 두 등록번호를 숨겨 null로 줄 수 있다. 화면은 값이 없으면 "대표만 볼 수 있습니다"로 안내한다.
  realEstateLicenseNumber: z.string().nullable(),
  businessRegistrationNumber: z.string().nullable(),
  representativeName: z.string(),
  representativePhone: z.string().nullable(),
  /** 고객에게 보이는 번호를 따로 정하는 서버만 보낸다. 키가 없으면 이 기능이 없는 서버다. */
  businessContactPhone: z.string().nullable().optional(),
  customerContactPhone: z.string().nullable().optional(),
  customerContactSource: z.string().optional(),
  address: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export type OfficeDetailResponse = z.infer<typeof OfficeDetailResponseSchema>;

export const OfficeUpdateRequestSchema = z.object({ representativePhone: z.string() });
export type OfficeUpdateRequest = z.infer<typeof OfficeUpdateRequestSchema>;

export const OfficeUpdateResponseSchema = z.object({
  officeId: z.number(),
  name: z.string(),
  entityType: z.enum(["INDIVIDUAL", "CORPORATION"]),
  registrationAuthority: z.string(),
  realEstateLicenseNumber: z.string(),
  businessRegistrationNumber: z.string(),
  representativeName: z.string(),
  representativePhone: z.string(),
  address: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export type OfficeUpdateResponse = z.infer<typeof OfficeUpdateResponseSchema>;

export const OfficeLookupRequestSchema = z.object({
  entityType: z.enum(["INDIVIDUAL", "CORPORATION"]),
  registrationAuthority: z.string(),
  realEstateLicenseNumber: z.string(),
});
export type OfficeLookupRequest = z.infer<typeof OfficeLookupRequestSchema>;

export const OfficeLookupResponseSchema = z.object({
  existingOfficeId: z.number().nullable().optional(),
  licenseNumberNotice: z.string().optional(),
});
export type OfficeLookupResponse = z.infer<typeof OfficeLookupResponseSchema>;

export const MembershipStatusResponseSchema = z.object({
  membershipId: z.number(),
  officeId: z.number(),
  officeName: z.string(),
  role: z.enum(["OWNER", "AGENT", "DEPUTY"]).catch("AGENT"),
  status: z.enum([
    "APPROVED",
    "PENDING",
    "REJECTED",
    "REVOKED",
    "CANCELLED",
    "SUSPENDED",
    "EXPIRED",
  ]),
  requestSource: z.enum(["REQUEST", "INVITE", "REGISTRATION", "TRANSFER"]),
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
  invitationAcceptedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  rejectionReason: z.string().nullable().optional(),
  resolved: z.boolean().nullable().optional(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
  version: z.number(),
});
export type MembershipStatusResponse = z.infer<typeof MembershipStatusResponseSchema>;

export const MembershipSuspendRequestSchema = z.object({ reason: z.string() });
export type MembershipSuspendRequest = z.infer<typeof MembershipSuspendRequestSchema>;

export const MembershipRevokeResponseSchema = z.object({});
export type MembershipRevokeResponse = z.infer<typeof MembershipRevokeResponseSchema>;

export const MembershipInvitationAcceptRequestSchema = z.object({
  qualificationNumber: z.string().nullable().optional(),
  employmentReportConfirmed: z.boolean().optional(),
  trainingConfirmed: z.boolean().optional(),
});
export type MembershipInvitationAcceptRequest = z.infer<
  typeof MembershipInvitationAcceptRequestSchema
>;

export const MembershipInvitationAcceptResponseSchema = z.object({
  membershipId: z.number(),
  invitationAcceptedAt: z.string(),
  officeId: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export type MembershipInvitationAcceptResponse = z.infer<
  typeof MembershipInvitationAcceptResponseSchema
>;

export const MembershipApproveResponseSchema = z.object({
  membershipId: z.number(),
  status: z.string(),
  role: z.enum(["AGENT", "DEPUTY"]).catch("AGENT"),
  officeId: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export type MembershipApproveResponse = z.infer<typeof MembershipApproveResponseSchema>;

export const MembershipCancelResponseSchema = z.object({
  membershipId: z.number(),
  status: z.string(),
  role: z.enum(["AGENT", "DEPUTY"]).catch("AGENT"),
  officeId: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export type MembershipCancelResponse = z.infer<typeof MembershipCancelResponseSchema>;

export const MembershipReapplicationStartResponseSchema = z.object({
  membershipId: z.number(),
  status: z.string(),
  officeId: z.number(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
  version: z.number(),
});
export type MembershipReapplicationStartResponse = z.infer<
  typeof MembershipReapplicationStartResponseSchema
>;

export const MembershipReinstateResponseSchema = z.object({
  membershipId: z.number(),
  status: z.string(),
  role: z.enum(["AGENT", "DEPUTY"]).catch("AGENT"),
  officeId: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export type MembershipReinstateResponse = z.infer<typeof MembershipReinstateResponseSchema>;

export const MembershipDecisionRequestSchema = z.object({
  reason: z.string().nullable().optional(),
});
export type MembershipDecisionRequest = z.infer<typeof MembershipDecisionRequestSchema>;

export const MembershipRejectResponseSchema = z.object({
  membershipId: z.number(),
  status: z.string(),
  role: z.enum(["AGENT", "DEPUTY"]).catch("AGENT"),
  officeId: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export type MembershipRejectResponse = z.infer<typeof MembershipRejectResponseSchema>;

export const MembershipRoleUpdateRequestSchema = z.object({ role: z.enum(["AGENT", "DEPUTY"]) });
export type MembershipRoleUpdateRequest = z.infer<typeof MembershipRoleUpdateRequestSchema>;

export const MembershipRoleUpdateResponseSchema = z.object({
  membershipId: z.number(),
  role: z.enum(["AGENT", "DEPUTY"]).catch("AGENT"),
  officeId: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export type MembershipRoleUpdateResponse = z.infer<typeof MembershipRoleUpdateResponseSchema>;

export const MembershipSuspendResponseSchema = z.object({
  membershipId: z.number(),
  status: z.string(),
  role: z.enum(["AGENT", "DEPUTY"]).catch("AGENT"),
  officeId: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export type MembershipSuspendResponse = z.infer<typeof MembershipSuspendResponseSchema>;

export const EmploymentRosterListResponseSchema = z.object({
  quota: z.object({
    qualifiedCount: z.number(),
    deputyCount: z.number(),
    deputyLimit: z.number(),
    exceeded: z.boolean(),
  }),
  items: z.array(
    z.object({
      rosterId: z.number(),
      officeId: z.number(),
      membershipId: z.number().nullable(),
      personName: z.string(),
      legalQualification: z.enum(["AGENT", "DEPUTY"]),
      employmentStartDate: z.string(),
      employmentEndDate: z.string().nullable(),
      confirmationSource: z.enum(["REGISTRATION_DOC", "MANUAL_ENTRY"]),
      createdAt: z.string(),
      updatedAt: z.string(),
      version: z.number(),
    }),
  ),
  page: z.number(),
  size: z.number(),
  totalElements: z.number(),
});
export type EmploymentRosterListResponse = z.infer<typeof EmploymentRosterListResponseSchema>;

export const EmploymentRosterCreateRequestSchema = z.object({
  personName: z.string(),
  legalQualification: z.enum(["AGENT", "DEPUTY"]),
  employmentStartDate: z.iso.date(),
  confirmationSource: z.enum(["REGISTRATION_DOC", "MANUAL_ENTRY"]),
  membershipId: z.number().nullable().optional(),
});
export type EmploymentRosterCreateRequest = z.infer<typeof EmploymentRosterCreateRequestSchema>;

export const EmploymentRosterCreateResponseSchema = z.object({
  rosterId: z.number(),
  officeId: z.number(),
  membershipId: z.number().nullable(),
  personName: z.string(),
  legalQualification: z.enum(["AGENT", "DEPUTY"]),
  employmentStartDate: z.string(),
  employmentEndDate: z.string().nullable(),
  confirmationSource: z.enum(["REGISTRATION_DOC", "MANUAL_ENTRY"]),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export type EmploymentRosterCreateResponse = z.infer<typeof EmploymentRosterCreateResponseSchema>;

export const EmploymentRosterUpdateRequestSchema = z.object({
  employmentEndDate: z.iso.date().nullable().optional(),
  legalQualification: z.enum(["AGENT", "DEPUTY"]).optional(),
});
export type EmploymentRosterUpdateRequest = z.infer<typeof EmploymentRosterUpdateRequestSchema>;

export const EmploymentRosterUpdateResponseSchema = z.object({
  rosterId: z.number(),
  officeId: z.number(),
  membershipId: z.number().nullable(),
  personName: z.string(),
  legalQualification: z.enum(["AGENT", "DEPUTY"]),
  employmentStartDate: z.string(),
  employmentEndDate: z.string().nullable(),
  confirmationSource: z.enum(["REGISTRATION_DOC", "MANUAL_ENTRY"]),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
  warning: z.string().optional(),
});
export type EmploymentRosterUpdateResponse = z.infer<typeof EmploymentRosterUpdateResponseSchema>;

export const OfficeMembershipListResponseSchema = z.object({
  items: z.array(
    z.object({
      membershipId: z.number(),
      userId: z.number().nullable(),
      displayName: z.string(),
      role: z.enum(["OWNER", "AGENT", "DEPUTY"]).catch("AGENT"),
      status: z.enum(["APPROVED", "PENDING", "SUSPENDED"]),
      approvedAt: z.iso.datetime({ offset: true }).nullable().optional(),
      requestSource: z
        .enum(["REQUEST", "INVITE", "REGISTRATION", "TRANSFER"])
        .nullable()
        .optional(),
      expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
      invitationAcceptedAt: z.iso.datetime({ offset: true }).nullable().optional(),
      qualificationNumber: z.string().nullable().optional(),
      employmentReportConfirmed: z.boolean().nullable().optional(),
      trainingConfirmed: z.boolean().nullable().optional(),
      billable: z.boolean().nullable().optional(),
      officeId: z.number().nullable(),
      createdAt: z.iso.datetime({ offset: true }).nullable(),
      updatedAt: z.iso.datetime({ offset: true }).nullable(),
      version: z.number().nullable(),
    }),
  ),
  page: z.number(),
  size: z.number(),
  totalElements: z.number(),
});
export type OfficeMembershipListResponse = z.infer<typeof OfficeMembershipListResponseSchema>;

export const MembershipInviteRequestSchema = z.object({
  email: z.string(),
  // 생략하면 서버가 초대를 받은 사람이 수락할 때 자격증 번호 유무로 직원의 자격 구분을 정한다.
  role: z.enum(["AGENT", "DEPUTY"]).optional(),
});
export type MembershipInviteRequest = z.infer<typeof MembershipInviteRequestSchema>;

export const MembershipInvitationResponseSchema = z.object({
  membershipId: z.number(),
  status: z.string(),
  role: z.enum(["AGENT", "DEPUTY"]).catch("AGENT"),
  officeId: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
  expiresAt: z.string(),
  /** 보낸 초대 목록이 있는 서버만 보낸다. 상대의 가입 여부와 관계없이 온다. */
  invitationId: z.number().optional(),
});
export type MembershipInvitationResponse = z.infer<typeof MembershipInvitationResponseSchema>;

export const OwnerTransferCreateRequestSchema = z.object({ toUserId: z.number() });
export type OwnerTransferCreateRequest = z.infer<typeof OwnerTransferCreateRequestSchema>;

export const OwnerTransferCreateResponseSchema = z.object({
  transferId: z.number(),
  officeId: z.number(),
  status: z.string(),
  requestedAt: z.string(),
  acceptDeadlineAt: z.string(),
  acceptedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  withdrawnAt: z.string().nullable(),
  updatedAt: z.string(),
  version: z.number(),
});
export type OwnerTransferCreateResponse = z.infer<typeof OwnerTransferCreateResponseSchema>;

export const OfficeSearchRequestSchema = z.object({
  businessRegistrationNumber: z.string().optional(),
  licenseNumber: z.string().optional(),
  name: z.string().optional(),
  region: z.string().optional(),
  page: z.number().optional(),
  size: z.number().optional(),
});
export type OfficeSearchRequest = z.infer<typeof OfficeSearchRequestSchema>;

/**
 * 사무소 검색·자동완성 후보 한 건. 새 서버는 지역 라벨과 마스킹한 개설등록번호만 주고(전체 번호·주소는 없다),
 * 이전 서버는 전체 개설등록번호와 주소도 주지만 여기서 일부러 읽지 않는다(스키마가 버려서 화면·저장소로 넘어가지 않는다).
 */
/**
 * 이전 서버의 주소에서 확인된 시·도와 시·군·구만 뽑는다(예: "서울특별시 성북구 정릉로 77" → "서울특별시 성북구").
 * 행정구역 목록에 없는 토큰은 쓰지 않는다. 주소의 나머지는 어디에도 남기지 않는다.
 */
export function regionLabelFromLegacyAddress(address: string | undefined): string | undefined {
  return resolveRegionLabelFromAddress(address);
}

const AUTHORITY_MAX_LENGTH = 50;

/** 마스킹한 번호로 보이는 값(별표가 있는 별표·하이픈·숫자 20자 이하)만 그대로 쓴다. 다른 형식은 버린다. */
function safeMaskedLicense(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  return /^(?=.*\*)[*\-\d]{1,20}$/.test(trimmed) ? trimmed : undefined;
}

/** 이전 서버의 전체 개설등록번호에서 새 서버와 같은 마스킹 형태(뒤 4자리만)를 만든다. 형식이 다르면 만들지 않는다. */
export function maskedLicenseFromLegacy(license: string | undefined): string | undefined {
  if (!license || !/^\d{5}-\d{4}-\d{5}$/.test(license.trim())) return undefined;
  return `*****-****-*${license.trim().slice(-4)}`;
}

/**
 * 이전 서버는 전체 개설등록번호와 주소를 주는데, 읽는 즉시 지역 라벨과 마스킹한 번호로만 바꾸고 원본은 버린다.
 * 그래서 화면·저장소·로그로 전체 주소나 전체 번호가 넘어가지 않는다. 새 서버의 값이 있으면 그것을 그대로 쓴다.
 */
export const OfficeSearchItemSchema = z
  .object({
    officeId: z.number(),
    name: z.string(),
    entityType: z.enum(["INDIVIDUAL", "CORPORATION"]),
    registrationAuthority: z.string(),
    regionLabel: z.string().nullish(),
    licenseNumberMasked: z.string().nullish(),
    realEstateLicenseNumber: z.string().optional(),
    address: z.string().optional(),
  })
  .transform(({ realEstateLicenseNumber, address, ...item }) => ({
    ...item,
    registrationAuthority: item.registrationAuthority.trim().slice(0, AUTHORITY_MAX_LENGTH),
    // 새 서버의 값도 행정구역 목록으로 확인된 시·도·시·군·구까지만 쓴다(상세 위치가 섞여 와도 잘라 낸다).
    regionLabel:
      resolveRegionLabelFromAddress(item.regionLabel ?? undefined) ??
      // 새 서버는 "성남시 분당구"처럼 시·도 없는 라벨도 준다. 확인되는 시·군·구까지만 입력한 그대로 쓴다.
      resolveRegionLabelWithoutSido(item.regionLabel ?? undefined) ??
      regionLabelFromLegacyAddress(address) ??
      null,
    licenseNumberMasked:
      safeMaskedLicense(item.licenseNumberMasked) ??
      maskedLicenseFromLegacy(realEstateLicenseNumber) ??
      null,
  }));
export type OfficeSearchItem = z.infer<typeof OfficeSearchItemSchema>;

export const OfficeSearchResponseSchema = z.object({
  items: z.array(OfficeSearchItemSchema),
  page: z.number(),
  size: z.number(),
  totalElements: z.number(),
});
export type OfficeSearchResponse = z.infer<typeof OfficeSearchResponseSchema>;

/** 자동완성 후보. 최대 10건 배열이며 전체 건수는 없다. */
export const OfficeSuggestResponseSchema = z.array(OfficeSearchItemSchema);
export type OfficeSuggestResponse = z.infer<typeof OfficeSuggestResponseSchema>;

export const MembershipCreateRequestSchema = z.object({
  role: z.string().optional(),
  qualificationNumber: z.string().nullable().optional(),
  employmentReportConfirmed: z.boolean().optional(),
  trainingConfirmed: z.boolean().optional(),
});
export type MembershipCreateRequest = z.infer<typeof MembershipCreateRequestSchema>;

export const MembershipCreateResponseSchema = z.object({
  membershipId: z.number(),
  status: z.string(),
  role: z.enum(["AGENT", "DEPUTY"]).catch("AGENT"),
  officeId: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});
export type MembershipCreateResponse = z.infer<typeof MembershipCreateResponseSchema>;

export const OwnerTransferStatusResponseSchema = z.object({
  transferId: z.number(),
  officeId: z.number(),
  fromDisplayName: z.string(),
  toDisplayName: z.string(),
  status: z.enum(["PENDING", "UNDER_REVIEW", "COMPLETED", "REJECTED", "WITHDRAWN", "EXPIRED"]),
  rejectionReason: z.string().nullable().optional(),
  rejectedAt: z.string().nullable().optional(),
  requestedAt: z.string(),
  acceptDeadlineAt: z.string(),
  acceptedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  withdrawnAt: z.string().nullable(),
  updatedAt: z.string(),
  version: z.number(),
});
export type OwnerTransferStatusResponse = z.infer<typeof OwnerTransferStatusResponseSchema>;

export const OwnerTransferAcceptResponseSchema = z.object({
  transferId: z.number(),
  status: z.string(),
});
export type OwnerTransferAcceptResponse = z.infer<typeof OwnerTransferAcceptResponseSchema>;

export const OwnerTransferWithdrawResponseSchema = z.object({
  transferId: z.number(),
  officeId: z.number(),
  status: z.string(),
  requestedAt: z.string(),
  acceptDeadlineAt: z.string(),
  acceptedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  withdrawnAt: z.string().nullable(),
  updatedAt: z.string(),
  version: z.number(),
});
export type OwnerTransferWithdrawResponse = z.infer<typeof OwnerTransferWithdrawResponseSchema>;

export const OfficeChangeRequestListRequestSchema = z.object({
  status: z.enum(["PENDING_REVIEW", "APPROVED", "REJECTED"]).optional(),
  page: z.number().optional(),
  size: z.number().optional(),
});
export type OfficeChangeRequestListRequest = z.infer<typeof OfficeChangeRequestListRequestSchema>;

export const OfficeChangeRequestListResponseSchema = z.object({
  items: z.array(
    z.object({
      requestId: z.number(),
      changeType: z.enum(["ADDRESS", "REGISTRATION_INFO", "REPRESENTATIVE"]),
      requestedValues: z.record(z.string(), z.unknown()),
      status: z.enum(["PENDING_REVIEW", "APPROVED", "REJECTED"]),
      rejectionReason: z.string().nullable().optional(),
      createdAt: z.iso.datetime({ offset: true }),
    }),
  ),
  page: z.number(),
  size: z.number(),
  totalElements: z.number(),
});
export type OfficeChangeRequestListResponse = z.infer<typeof OfficeChangeRequestListResponseSchema>;

export const OwnerTransferCurrentResponseSchema = z.object({
  transferId: z.number(),
  officeId: z.number(),
  fromDisplayName: z.string(),
  toDisplayName: z.string(),
  status: z.enum(["PENDING", "UNDER_REVIEW"]),
  requestedAt: z.iso.datetime({ offset: true }),
  acceptDeadlineAt: z.iso.datetime({ offset: true }),
  acceptedAt: z.iso.datetime({ offset: true }).nullable(),
  updatedAt: z.iso.datetime({ offset: true }),
  version: z.number(),
});
export type OwnerTransferCurrentResponse = z.infer<typeof OwnerTransferCurrentResponseSchema>;

export const OwnerTransferRejectRequestSchema = z.object({
  reason: z.string().nullable().optional(),
});
export type OwnerTransferRejectRequest = z.infer<typeof OwnerTransferRejectRequestSchema>;

export const OwnerTransferRejectResponseSchema = z.object({
  transferId: z.number(),
  status: z.string(),
  rejectedAt: z.iso.datetime({ offset: true }),
});
export type OwnerTransferRejectResponse = z.infer<typeof OwnerTransferRejectResponseSchema>;

export const MembershipDetailResponseSchema = z.object({
  membershipId: z.number(),
  officeId: z.number(),
  userId: z.number(),
  displayName: z.string(),
  role: z.enum(["OWNER", "AGENT", "DEPUTY"]).catch("AGENT"),
  status: z.enum([
    "APPROVED",
    "PENDING",
    "SUSPENDED",
    "REJECTED",
    "REVOKED",
    "CANCELLED",
    "EXPIRED",
  ]),
  requestSource: z.enum(["REQUEST", "INVITE", "REGISTRATION", "TRANSFER"]),
  qualificationNumber: z.string().nullable().optional(),
  employmentReportConfirmed: z.boolean().nullable().optional(),
  trainingConfirmed: z.boolean().nullable().optional(),
  billable: z.boolean(),
  approvedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  assignedCounts: z.object({
    customers: z.number(),
    properties: z.number(),
    tasks: z.number(),
    contracts: z.number(),
    confirmedVisits: z.number(),
  }),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
  version: z.number(),
});
export type MembershipDetailResponse = z.infer<typeof MembershipDetailResponseSchema>;

export const MembershipInvitationCancelResponseSchema = z.object({
  membershipId: z.number(),
  status: z.string(),
  role: z.enum(["AGENT", "DEPUTY"]).catch("AGENT"),
  officeId: z.number(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
  version: z.number(),
});
export type MembershipInvitationCancelResponse = z.infer<
  typeof MembershipInvitationCancelResponseSchema
>;

export const MembershipInvitationResendResponseSchema = z.object({
  membershipId: z.number(),
  status: z.string(),
  expiresAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
  version: z.number(),
});
export type MembershipInvitationResendResponse = z.infer<
  typeof MembershipInvitationResendResponseSchema
>;

export const MembershipLeaveResponseSchema = z.object({});
export type MembershipLeaveResponse = z.infer<typeof MembershipLeaveResponseSchema>;

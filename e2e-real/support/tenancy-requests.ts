import { randomUUID } from "node:crypto";
import { PNG_BYTES } from "./files";

/**
 * Valid requests for every write endpoint the tenancy matrix probes. An empty body stops most
 * writes at request validation (400) before the service looks the resource up, which proves
 * nothing about ownership. Each body here passes that validation, so a cross-office request
 * reaches the service's office check and must end in 403/404 there.
 *
 * Ids inside a body point at the caller's own resources (`own`), so the only foreign thing in the
 * request is the resource in the path. Field rules come from the BE parsers named in the comments.
 */

export type FilePart = { name: string; mimeType: string; buffer: Buffer };
export type ProbeRequest = {
  headers: Record<string, string>;
  json?: unknown;
  multipart?: Record<string, string | FilePart>;
  query?: string;
  kind: "none" | "json" | "multipart";
};

/** The caller's own resource ids and values that a valid body has to reference. */
export type OwnRefs = {
  officeId: number;
  officeVersion: number;
  ownerMembershipId: number;
  agentMembershipId: number;
  propertyId: number;
  customerId: number;
  contractId: number;
  categoryId: number;
  approvalId: number;
  candidatePropertyId: number;
  otherOfficeId: number;
  customerToken: string;
  noticeVersion: string;
};

export type RequestInput = {
  method: string;
  path: string;
  /** Concrete values of the path variables. */
  vars: Record<string, string>;
  /** Current version of the leaf path resource (If-Match), when it has one. */
  version: number | null;
  own: OwnRefs;
};

const png = (): FilePart => ({ name: "probe.png", mimeType: "image/png", buffer: PNG_BYTES });
const csv = (): FilePart => ({
  name: "probe.csv",
  mimeType: "text/csv",
  buffer: Buffer.from("이름,연락처\n격리이전고객,010-1234-5678\n", "utf-8"),
});

function seoul(offsetDays: number, time: string): string {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(
    new Date(Date.now() + offsetDays * 86_400_000),
  );
  return `${day}T${time}:00+09:00`;
}
const seoulDay = (offsetDays: number) => seoul(offsetDays, "00:00").slice(0, 10);

const conditionWindows = (own: OwnRefs) => ({
  appliesFrom: seoul(1, "00:00"),
  appliesUntil: seoul(30, "23:00"),
  windows: [
    {
      windowType: "WEEKDAY",
      weekday: 1,
      startsTime: "09:00",
      endsTime: "18:00",
      isException: false,
    },
  ],
  impactAcknowledged: false,
  acknowledgedNoticeVersion: own.noticeVersion,
});

/** The impact preview takes the same windows without the save-only fields. */
const conditionPreview = (own: OwnRefs) => {
  const { appliesFrom, appliesUntil, windows } = conditionWindows(own);
  return { appliesFrom, appliesUntil, windows };
};

type Builder = (input: RequestInput) => Omit<ProbeRequest, "headers" | "kind"> & {
  headers?: Record<string, string>;
};

const json = (body: unknown): ReturnType<Builder> => ({ json: body });

/** Keyed by "METHOD path" exactly as in tenancy/be-endpoints.json. */
const BUILDERS: Record<string, Builder> = {
  // contract (ContractCommandService, ContractStatusService, ContractCorrectionService)
  "PATCH /api/contracts/{contractId}/draft": () => json({ memo: "격리 시험" }),
  "POST /api/contracts/{contractId}/sign": () => ({}),
  "POST /api/contracts/{contractId}/corrections": ({ own }) =>
    json({
      baseRevisionId: 1,
      reason: "격리 시험 정정",
      effectiveAt: seoul(0, "00:00"),
      dealType: "SALE",
      managingMembershipId: own.ownerMembershipId,
      parties: [],
    }),
  "PATCH /api/contracts/{contractId}/status": () =>
    json({ toStatus: "ENDED", reason: "격리 시험", effectiveAt: seoul(-1, "00:00") }),
  "PATCH /api/contracts/{contractId}/settlement-status": () => json({ toStatus: "COMPLETE" }),
  "POST /api/contracts/{contractId}/renew": ({ own }) =>
    json({ dealType: "JEONSE", managingMembershipId: own.ownerMembershipId }),
  "POST /api/contracts/{contractId}/duplicate-exclusion": ({ own }) =>
    json({ duplicateOfContractId: own.contractId, reason: "격리 시험 중복" }),
  "PATCH /api/contract-followup-tasks/{taskId}": () => json({ submitted: true }),
  "POST /api/properties/{propertyId}/contracts/drafts": ({ own }) =>
    json({ dealType: "SALE", managingMembershipId: own.ownerMembershipId }),
  "POST /api/properties/{propertyId}/contracts": ({ own }) =>
    json({ dealType: "SALE", managingMembershipId: own.ownerMembershipId }),
  "POST /api/contracts/{contractId}/documents": () => ({
    multipart: {
      contractRevisionId: "1",
      documentType: "SALES_CONTRACT",
      writtenDate: seoulDay(0),
      deliveredDate: seoulDay(0),
      piiReviewed: "true",
      file: png(),
    },
  }),
  "POST /api/contracts/{contractId}/documents/{documentId}/revision": () => ({
    multipart: {
      contractRevisionId: "1",
      writtenDate: seoulDay(0),
      deliveredDate: seoulDay(0),
      piiReviewed: "true",
      file: png(),
    },
  }),
  // customer (CustomerConsultationService, CustomerCommandService, CustomerLinkService, DemandConditionService)
  "POST /api/customers/{customerId}/consultations": () =>
    json({
      occurredAt: seoul(0, "09:00"),
      content: "격리 시험 상담",
      consultationType: "FOLLOWUP",
    }),
  "PATCH /api/customer-consultations/{consultationId}": () =>
    json({ correctionReason: "격리 시험 정정", content: "격리 시험 상담 수정" }),
  "PATCH /api/customers/{customerId}": () => json({ memo: "격리 시험 메모" }),
  "POST /api/properties/{propertyId}/owner-occupants": ({ own }) =>
    json({ customerId: own.customerId, role: "OWNER", startDate: seoulDay(0) }),
  "PATCH /api/owner-occupants/{linkId}": () => json({ endDate: null }),
  "POST /api/customers/{customerId}/property-interests": ({ own }) =>
    json({ propertyId: own.propertyId, startDate: seoulDay(0) }),
  "PATCH /api/customer-property-interests/{interestId}": () => json({ note: "격리 시험" }),
  "POST /api/customers/{customerId}/demand-conditions": () => json({ dealType: "SALE" }),
  "PATCH /api/demand-conditions/{conditionId}": () => json({ priceMin: 1 }),
  "PATCH /api/tasks/{taskId}": () => json({ memo: "격리 시험" }),
  // import (ImportUploadService, ImportMappingService, ImportRowResultService, ImportSupportService)
  "POST /api/import-batches": () => ({ multipart: { targetType: "CUSTOMER", file: csv() } }),
  "PUT /api/import-batches/{batchId}/sheet": () => json({ sheetName: "Sheet1" }),
  "PUT /api/import-batches/{batchId}/mapping": () =>
    json({
      sourceSystem: "excel",
      mappings: [{ sourceColumn: "이름", targetField: "customerName" }],
    }),
  "PUT /api/import-batches/{batchId}/rows/{rowNumber}/correction": () =>
    json({ values: { name: "격리 시험" } }),
  "POST /api/import-support-requests/{requestId}/approve": () => ({}),
  "POST /api/import-support-requests/{requestId}/request-changes": () =>
    json({ reason: "격리 시험 수정 요청" }),
  "POST /api/import-support-requests/{requestId}/cancel": () => ({}),
  // office and membership (MembershipApplicationService, MembershipDecisionService, MembershipAdminService, EmploymentRosterService)
  "POST /api/offices/{officeId}/memberships": () =>
    json({
      role: "AGENT",
      qualificationNumber: "TENANCY-12345",
      employmentReportConfirmed: true,
      trainingConfirmed: true,
    }),
  "POST /api/memberships/{membershipId}/reject": () => json({ reason: "격리 시험" }),
  "PATCH /api/memberships/{membershipId}/role": () => json({ role: "AGENT" }),
  "POST /api/memberships/{membershipId}/suspend": () => json({ reason: "격리 시험" }),
  "DELETE /api/memberships/{membershipId}": () => json({ reason: "격리 시험" }),
  // The roster If-Match is the caller's own office version (EmploymentRosterService).
  "PATCH /api/offices/current/employment-roster/{rosterId}": ({ own }) => ({
    headers: { "If-Match": `"${own.officeVersion}"` },
    json: { legalQualification: "AGENT" },
  }),
  "POST /api/office-registrations/{registrationId}/evidence": () => ({
    multipart: { evidenceType: "BUSINESS_CERTIFICATE", file: png() },
  }),
  // property (PropertyCategoryService, PropertyCommandService, PropertyPhotoService, PropertyFieldValueService, PropertyOfferService, PropertyLifecycleService)
  "PATCH /api/property-categories/{categoryId}": () => json({ active: true }),
  "POST /api/property-categories/{categoryId}/fields": () =>
    json({ fieldName: "격리시험항목", fieldType: "TEXT" }),
  "PATCH /api/property-categories/{categoryId}/fields/{fieldDefinitionId}": () =>
    json({ active: false }),
  "PATCH /api/properties/{propertyId}": () => json({ memo: "격리 시험" }),
  "POST /api/properties/{propertyId}/photos": () => ({
    multipart: { description: "격리 시험", file: png() },
  }),
  "PATCH /api/properties/{propertyId}/photos/{photoId}": () => json({ sortOrder: 1 }),
  "PUT /api/properties/{propertyId}/fields/{fieldDefinitionId}": () => json({ value: null }),
  "POST /api/properties/{propertyId}/offers": () =>
    json({ dealType: "SALE", salePrice: 100_000_000 }),
  "PATCH /api/properties/{propertyId}/offers/{offerId}": () => json({ status: "WITHDRAWN" }),
  "PATCH /api/properties/{propertyId}/category": ({ own }) => json({ categoryId: own.categoryId }),
  "POST /api/entity-lifecycle-events/{eventId}/corrections": () =>
    json({ effectiveAt: seoul(-1, "00:00"), correctionReason: "격리 시험 정정" }),
  // support inquiries (SupportInquiryService, SupportAttachmentService, OpsSupportInquiryService)
  "POST /api/support-inquiries/{inquiryId}/replies": () => json({ content: "격리 시험 답글" }),
  "POST /api/support-inquiries/{inquiryId}/attachments": () => ({ multipart: { file: png() } }),
  "POST /api/ops/support-inquiries/{inquiryId}/attachments": () => ({
    multipart: { file: png() },
  }),
  // staff visit side (ApplyGrantService, PropertyAccessApprovalService, CoordinationDisruptionService, ...)
  "POST /api/properties/{propertyId}/access-approvals/{approvalId}/apply-grants": ({ own }) =>
    json({ granteeOfficeId: own.otherOfficeId }),
  "POST /api/properties/{propertyId}/access-approvals/{approvalId}/apply-grants/{grantId}/revoke":
    () => json({ reason: "격리 시험 회수" }),
  "POST /api/properties/{propertyId}/access-approvals": () =>
    json({
      approverType: "OWNER",
      approverName: "격리시험승인자",
      source: "DIRECT",
      approverPhone: "010-1234-5678",
      validFrom: seoul(1, "09:00"),
      validUntil: seoul(30, "18:00"),
    }),
  "POST /api/visit-coordinations/{coordinationId}/reschedule": () => ({}),
  "POST /api/visit-coordinations/{coordinationId}/access-revocations": ({ own }) =>
    json({
      approvalId: own.approvalId,
      revokedAt: seoul(-1, "00:00"),
      revocationReason: "격리 시험 철회",
    }),
  "POST /api/visit-coordinations/{coordinationId}/cancel": () => ({}),
  "POST /api/visit-coordinations/{coordinationId}/clone": () =>
    json({ periodStartDate: seoulDay(2), periodEndDate: seoulDay(9) }),
  "POST /api/visit-coordinations/{coordinationId}/candidate-properties": ({ own }) =>
    json({ propertyId: own.propertyId }),
  "POST /api/visit-coordinations/{coordinationId}/visit-requests": ({ own }) =>
    json({
      candidatePropertyId: own.candidatePropertyId,
      requestedStartAt: seoul(3, "10:00"),
      requestedEndAt: seoul(3, "11:00"),
      expectedDurationMinutes: 30,
    }),
  "POST /api/visit-reviews/{reviewId}/disputes": () =>
    json({ reasonCode: "OTHER", reasonText: "격리 시험 이의" }),
  "PUT /api/visit-coordinations/{coordinationId}/schedule": ({ own }) =>
    json({ items: [{ candidatePropertyId: own.candidatePropertyId, sortOrder: 1 }] }),
  "PATCH /api/visit-coordinations/{coordinationId}/manager": ({ own }) =>
    json({ managerMembershipId: own.ownerMembershipId }),
  "POST /api/visit-coordinations/{coordinationId}/confirmation-deliveries": () =>
    json({ scheduleVersion: 1, recipientType: "CUSTOMER", delivered: false }),
  "PATCH /api/visit-schedule-items/{itemId}/result": () => json({ result: "NO_SHOW" }),
  "POST /api/visit-schedule-items/{itemId}/assistant-notice": () =>
    json({
      recipientType: "CUSTOMER",
      recipientName: "격리시험고객",
      noticeMethod: "PHONE",
      notifiedAt: seoul(0, "09:00"),
    }),
  "POST /api/visit-schedule-items/{itemId}/change-requests": () =>
    json({
      requestedStartAt: seoul(3, "10:00"),
      requestedEndAt: seoul(3, "11:00"),
      expectedDurationMinutes: 30,
    }),
  // approver account session (ApproverAccountService, ApproverConditionService)
  "POST /api/approver-portal/approvals/{approvalId}/link-decision": () =>
    json({ decision: "REJECT" }),
  "PUT /api/approver-portal/approvals/{approvalId}/conditions": ({ own }) =>
    json(conditionWindows(own)),
  "POST /api/approver-portal/approvals/{approvalId}/conditions/impact-preview": ({ own }) =>
    json(conditionPreview(own)),
  // public links (CustomerVisitPortalService, GuestPrivacyIntakeService, ApproverConditionService, ...)
  "DELETE /api/public/customer-visit-links/portal/preferences": () => ({
    query: "expectedVersion=1",
    headers: { "X-Customer-Portal-Binding": "tenancy-probe-binding" },
  }),
  "POST /api/public/privacy-intakes": ({ own }) =>
    json({
      linkKind: "CUSTOMER",
      token: `tenancy-guess-${randomUUID()}`,
      requestType: "ACCESS",
      requesterRole: "SELF",
      contactChannel: "EMAIL",
      contact: "tenancy-probe@example.com",
      acknowledgedNoticeVersion: own.noticeVersion,
    }),
  "POST /api/public/customer-visit-links/{token}/portal/verify": () => json({ code: "000000" }),
  "PUT /api/public/approver-property-links/{token}/conditions": ({ own }) =>
    json(conditionWindows(own)),
  "POST /api/public/approver-property-links/{token}/conditions/impact-preview": ({ own }) =>
    json(conditionPreview(own)),
  "POST /api/public/approver-property-links/{token}/visit-requests/{requestId}/select": ({
    vars,
    own,
  }) =>
    json({
      comparedRequestIds: [Number(vars.requestId)],
      acknowledgedNoticeVersion: own.noticeVersion,
    }),
  "PUT /api/public/approver-property-links/{token}/visit-reviews/{scheduleItemId}": ({ own }) =>
    json({
      punctuality: "YES",
      advanceContact: "SKIP",
      asRequested: "SKIP",
      acknowledgedNoticeVersion: own.noticeVersion,
    }),
  "POST /api/public/approver-property-links/{token}/preferred-brokers": ({ own }) =>
    json({ sourceRequestId: 1, acknowledgedNoticeVersion: own.noticeVersion }),
  "POST /api/public/customer-visit-links/{token}/reusable-times": ({ own }) =>
    json({ previousToken: own.customerToken }),
  "POST /api/public/customer-visit-links/{token}/available-times": ({ own }) =>
    json({ acknowledgedNoticeVersion: own.noticeVersion, timeSlots: [] }),
};

export function hasBuilder(method: string, path: string): boolean {
  return `${method} ${path}` in BUILDERS;
}

/** The request the matrix sends: a valid body when one is known, `{}` otherwise. */
export function probeRequest(input: RequestInput): ProbeRequest {
  const headers: Record<string, string> = {
    "If-Match": `"${input.version ?? 1}"`,
    "Idempotency-Key": randomUUID(),
  };
  if (input.method === "GET" || input.method === "HEAD") return { headers, kind: "none" };
  const built = BUILDERS[`${input.method} ${input.path}`]?.(input);
  if (!built) return { headers, json: {}, kind: "json" };
  const merged = { ...headers, ...(built.headers ?? {}) };
  if (built.multipart) return { headers: merged, multipart: built.multipart, kind: "multipart" };
  if (built.json !== undefined)
    return { headers: merged, json: built.json, query: built.query, kind: "json" };
  return { headers: merged, query: built.query, kind: "none" };
}

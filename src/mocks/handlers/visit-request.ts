import { http, HttpResponse } from "msw";
import type {
  ApplyGrantResponse,
  CrossOfficeRequestListResponse,
  CrossOfficeScheduleListResponse,
  VisitRequestNoticeListResponse,
  VisitRequestResponse,
} from "@/lib/api/contracts/visit.schema";
import { errorResponse, mockErrors } from "../error-responses";
import { getMockPropertyState } from "./property";
import {
  activeApprovalOf,
  getMockVisitState,
  registerGrantStateProvider,
  registerReceivedGrantProvider,
  setMockVisitState,
} from "./visit";
import type { MockCoordination, MockGrant } from "./visit";
import {
  addMockApproverRequest,
  evaluateApprovalRules,
  expireStartedApproverRequests,
  getMockApproverState,
  onApproverSelection,
  setMockApproverRequestStatus,
  setMockConfirmedResult,
  setMockConfirmedState,
} from "./visit-approver";
import type { SelectionEvent } from "./visit-approver";
import { sortRules } from "./visit-rules";

const NOW = "2026-11-10T09:00:00+09:00";
const ACTIVE = ["PENDING", "SELECTED"];
const SUBMITTABLE = ["FINAL_CONFIRMATION_REQUIRED", "APPLYING"];

export type MockOfficeRequest = VisitRequestResponse;
export type MockNotice = VisitRequestNoticeListResponse["items"][number];
export type MockApplyGrant = ApplyGrantResponse;
export type MockCrossRequest = CrossOfficeRequestListResponse["items"][number];
export type MockCrossSchedule = CrossOfficeScheduleListResponse["items"][number];

export type VisitRequestMockState = {
  requests: MockOfficeRequest[];
  notices: MockNotice[];
  grants: MockApplyGrant[];
  crossRequests: MockCrossRequest[];
  crossSchedules: MockCrossSchedule[];
  quotaScope: "MEMBERSHIP" | "APPROVAL" | null;
  rateLimited: boolean;
  violatedRules: string[] | null;
  invalidGranteeOfficeIds: number[];
  nextId: number;
};

export function buildMockOfficeRequest(
  partial: Partial<MockOfficeRequest> & Pick<MockOfficeRequest, "requestId">,
): MockOfficeRequest {
  return {
    conditionId: 801,
    approvalId: 7001,
    propertyId: 501,
    propertyOfficeId: 12,
    crossOffice: false,
    accessGrantId: null,
    applicantOfficeId: 12,
    applicantMembershipId: 2,
    coordinationId: 801,
    candidatePropertyId: 8011,
    requestKind: "NEW",
    replacesScheduleItemId: null,
    requestedStartAt: "2026-11-12T10:00:00+09:00",
    requestedEndAt: "2026-11-12T10:30:00+09:00",
    expectedDurationMinutes: 30,
    partySize: 2,
    requestNote: null,
    status: "PENDING",
    statusReason: null,
    submittedAt: NOW,
    closedAt: null,
    updatedAt: NOW,
    version: 1,
    ...partial,
  };
}

export function buildMockApplyGrant(
  partial: Partial<MockApplyGrant> & Pick<MockApplyGrant, "grantId">,
): MockApplyGrant {
  return {
    approvalId: 7001,
    propertyId: 501,
    ownerOfficeId: 12,
    granteeOfficeId: 31,
    granteeOfficeName: "정릉부동산",
    granteeMembershipId: null,
    granteeMemberName: null,
    scope: "OFFICE",
    grantedByMembershipId: 1,
    grantedByName: "김대표",
    grantedAt: NOW,
    expiresAt: null,
    revokedAt: null,
    revokeSource: null,
    revokeReason: null,
    state: "ACTIVE",
    openRequestCount: 0,
    ...partial,
  };
}

function initialState(): VisitRequestMockState {
  return {
    requests: [],
    notices: [],
    grants: [],
    crossRequests: [],
    crossSchedules: [],
    quotaScope: null,
    rateLimited: false,
    violatedRules: null,
    invalidGranteeOfficeIds: [12, 98],
    nextId: 9500,
  };
}

let state = initialState();

export function resetMockVisitRequestState(): void {
  state = initialState();
}

export function getMockVisitRequestState(): VisitRequestMockState {
  return state;
}

export function setMockVisitRequestState(partial: Partial<VisitRequestMockState>): void {
  state = { ...state, ...partial };
}

function isDeputy(): boolean {
  return getMockVisitState().callerRole === "DEPUTY";
}

function deniedForDeputy() {
  return isDeputy() ? mockErrors.forbidden() : null;
}

function updateCoordination(
  coordinationId: number,
  changes: Partial<MockCoordination>,
): MockCoordination | undefined {
  const visit = getMockVisitState();
  const found = visit.coordinations.find((item) => item.coordinationId === coordinationId);
  if (!found) return undefined;
  const next = { ...found, ...changes, version: found.version + 1, updatedAt: NOW };
  setMockVisitState({
    coordinations: visit.coordinations.map((item) =>
      item.coordinationId === coordinationId ? next : item,
    ),
  });
  return next;
}

function recomputeStatus(coordinationId: number) {
  const visit = getMockVisitState();
  const found = visit.coordinations.find((item) => item.coordinationId === coordinationId);
  if (!found || !["APPLYING", "FINAL_CONFIRMATION_REQUIRED"].includes(found.status)) return;
  const hasActive = state.requests.some(
    (item) => item.coordinationId === coordinationId && ACTIVE.includes(item.status),
  );
  const status = hasActive ? "APPLYING" : "FINAL_CONFIRMATION_REQUIRED";
  if (status !== found.status) updateCoordination(coordinationId, { status });
}

function pushNotice(requestId: number, noticeType: string) {
  state.notices = [
    {
      noticeId: state.nextId++,
      requestId,
      noticeType,
      channel: "IN_APP",
      createdAt: NOW,
      readAt: null,
    },
    ...state.notices,
  ];
}

type SubmitBody = {
  candidatePropertyId?: number;
  requestedStartAt: string;
  requestedEndAt: string;
  expectedDurationMinutes: number;
  partySize?: number | null;
  requestNote?: string | null;
};

function validateBody(body: SubmitBody) {
  const start = Date.parse(body.requestedStartAt);
  const end = Date.parse(body.requestedEndAt);
  const fieldErrors: Array<{ field: string; message: string }> = [];
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
    fieldErrors.push({
      field: "requestedEndAt",
      message: "종료 시각은 시작 시각보다 늦어야 합니다.",
    });
  }
  if (!Number.isInteger(body.expectedDurationMinutes) || body.expectedDurationMinutes < 1) {
    fieldErrors.push({ field: "expectedDurationMinutes", message: "소요시간을 입력해 주세요." });
  }
  return fieldErrors;
}

type Candidate = MockCoordination["candidateProperties"][number];

function grantStateOf(grantId: number): "ACTIVE" | "EXPIRED" | "REVOKED" | null {
  return state.grants.find((item) => item.grantId === grantId)?.state ?? null;
}

registerGrantStateProvider(grantStateOf);

/** 신청이 걸릴 출입승인. 허용받은 매물은 허용이 가리키는 출입승인을 쓴다. */
function approvalIdFor(candidate: Candidate): number | null {
  if (candidate.crossOffice && candidate.grantId !== null && candidate.grantId !== undefined) {
    return state.grants.find((item) => item.grantId === candidate.grantId)?.approvalId ?? null;
  }
  return activeApprovalOf(candidate.propertyId)?.approvalId ?? null;
}

function submissionFailure(
  body: SubmitBody,
  candidate: Candidate,
  replacesScheduleItemId: number | null = null,
  customerSlots: Array<{ startsAt: string; endsAt: string }> | null = null,
) {
  const liveGrantState =
    candidate.grantId === null || candidate.grantId === undefined
      ? candidate.grantState
      : (grantStateOf(candidate.grantId) ?? candidate.grantState);
  if (candidate.crossOffice && liveGrantState !== "ACTIVE") {
    return errorResponse(403, "APPLY_GRANT_INACTIVE", "신청 허용이 회수되었거나 만료되었습니다.");
  }
  const fieldErrors = validateBody(body);
  if (fieldErrors.length > 0) return mockErrors.validation(fieldErrors);
  const duplicate = state.requests.some(
    (item) =>
      item.candidatePropertyId === candidate.candidatePropertyId &&
      ACTIVE.includes(item.status) &&
      item.requestKind === (replacesScheduleItemId === null ? "NEW" : "CHANGE"),
  );
  if (duplicate) {
    return errorResponse(
      409,
      "VISIT_REQUEST_DUPLICATE_ACTIVE",
      "이 후보 매물에는 신청 대기 중인 신청이 이미 있습니다.",
    );
  }
  if (state.rateLimited) return mockErrors.rateLimited(30);
  if (state.quotaScope) {
    return errorResponse(429, "VISIT_REQUEST_QUOTA_EXCEEDED", "동시 신청 한도를 넘었습니다.", {
      quotaScope: state.quotaScope,
      limit: state.quotaScope === "APPROVAL" ? 10 : 40,
      current: state.quotaScope === "APPROVAL" ? null : 40,
    });
  }
  if (state.violatedRules) {
    return errorResponse(422, "APPROVER_CONDITION_VIOLATED", "승인자 조건에 맞지 않습니다.", {
      violatedRules: state.violatedRules,
    });
  }
  const start = Date.parse(body.requestedStartAt);
  const end = Date.parse(body.requestedEndAt);
  const approvalId = approvalIdFor(candidate);
  const rules =
    approvalId === null
      ? []
      : evaluateApprovalRules({
          approvalId,
          start,
          end,
          includeMinLead: true,
          excludeScheduleItemId: replacesScheduleItemId,
        });
  // 새 신청은 일정 구성이 계산한 구간 안이어야 하고, 변경 신청은 고객이 가능하다고 한 시간 안이면 된다.
  const checkSlots =
    customerSlots !== null && customerSlots.length > 0 ? customerSlots : candidate.applicableSlots;
  const inside = checkSlots.some(
    (slot) => Date.parse(slot.startsAt) <= start && end <= Date.parse(slot.endsAt),
  );
  const violated = inside ? rules : sortRules([...rules, "CUSTOMER_TIME_MISMATCH"]);
  if (violated.length > 0) {
    return errorResponse(422, "APPROVER_CONDITION_VIOLATED", "승인자 조건에 맞지 않습니다.", {
      violatedRules: violated,
    });
  }
  return null;
}

function createRequest(
  coordination: MockCoordination,
  candidate: Candidate,
  body: SubmitBody,
  kind: "NEW" | "CHANGE",
  replacesScheduleItemId: number | null,
): MockOfficeRequest {
  const visit = getMockVisitState();
  const approvalId = approvalIdFor(candidate) ?? 7001;
  const created = buildMockOfficeRequest({
    requestId: state.nextId++,
    approvalId,
    applicantOfficeId: visit.actingOfficeId,
    applicantMembershipId: visit.callerMembershipId,
    propertyId: candidate.propertyId,
    propertyOfficeId: candidate.ownerOfficeId,
    crossOffice: candidate.crossOffice,
    accessGrantId: candidate.grantId ?? null,
    coordinationId: coordination.coordinationId,
    candidatePropertyId: candidate.candidatePropertyId,
    requestKind: kind,
    replacesScheduleItemId,
    requestedStartAt: body.requestedStartAt,
    requestedEndAt: body.requestedEndAt,
    expectedDurationMinutes: body.expectedDurationMinutes,
    partySize: body.partySize ?? null,
    requestNote: body.requestNote ?? null,
  });
  state.requests = [created, ...state.requests];
  const visitState = getMockVisitState();
  const applicantName = officeNameOf(visitState.actingOfficeId);
  const brokerName =
    visitState.actingOfficeId === 12
      ? (visitState.members.find((member) => member.membershipId === created.applicantMembershipId)
          ?.name ?? "담당자")
      : "최중개";
  addMockApproverRequest({
    requestId: created.requestId,
    approvalId: created.approvalId,
    requestKind: kind,
    status: "PENDING",
    applicantOfficeName: applicantName,
    applicantBrokerName: brokerName,
    applicantRelation: candidate.crossOffice ? "GRANTED_OFFICE" : "OWNER_OFFICE",
    requestedStartAt: created.requestedStartAt,
    requestedEndAt: created.requestedEndAt,
    expectedDurationMinutes: created.expectedDurationMinutes,
    partySize: created.partySize ?? null,
    requestNote: created.requestNote ?? null,
    submittedAt: created.submittedAt,
    applicantHistory: { previousCompletedVisitCount: 0, previousCancelledVisitCount: 0 },
    isPreferredBroker: false,
    applicantTrust: null,
    version: created.version,
    conditionId: getMockApproverState().conditions.find(
      (item) => item.approvalId === created.approvalId && item.status === "ACTIVE",
    )?.conditionId,
    replacesScheduleItemId,
    // 희망 시작이 아직 오지 않은 신청만 시각이 지나면 만료로 따진다. 이미 지난 시각으로 만든 시험 자료는 그대로 둔다.
    timeTracked: Date.parse(created.requestedStartAt) > Date.now(),
  });
  return created;
}

const OFFICE_NAMES: Record<number, string> = {
  12: "사이로공인중개사",
  31: "정릉부동산",
  5: "땡땡사무소",
};

function officeNameOf(officeId: number): string {
  return OFFICE_NAMES[officeId] ?? `사무소 ${officeId}`;
}

function pageOf<T>(items: T[], url: URL) {
  const page = Number(url.searchParams.get("page") ?? 0);
  const size = Number(url.searchParams.get("size") ?? 25);
  return {
    items: items.slice(page * size, page * size + size),
    page,
    size,
    totalElements: items.length,
  };
}

function findOwnProperty(propertyId: string | readonly string[] | undefined) {
  return getMockPropertyState().properties.find(
    (item) => String(item.propertyId) === String(propertyId),
  );
}

export const visitRequestHandlers = [
  http.post("/api/visit-coordinations/:id/visit-requests", async ({ params, request }) => {
    const denied = deniedForDeputy();
    if (denied) return denied;
    const coordination = getMockVisitState().coordinations.find(
      (item) => String(item.coordinationId) === params.id,
    );
    if (!coordination) return mockErrors.notFound();
    const body = (await request.json()) as SubmitBody;
    const candidate = coordination.candidateProperties.find(
      (item) => item.candidatePropertyId === body.candidatePropertyId,
    );
    if (!candidate) return mockErrors.notFound();
    if (!SUBMITTABLE.includes(coordination.status)) {
      return errorResponse(
        409,
        "INVALID_TRANSITION",
        "지금은 신규 신청을 받을 수 없는 상태입니다.",
      );
    }
    const failure = submissionFailure(body, candidate);
    if (failure) return failure;
    const created = createRequest(coordination, candidate, body, "NEW", null);
    updateCoordination(coordination.coordinationId, { status: "APPLYING" });
    return HttpResponse.json(created, { status: 201 });
  }),

  http.get("/api/visit-coordinations/:id/visit-requests", ({ params }) => {
    const coordination = getMockVisitState().coordinations.find(
      (item) => String(item.coordinationId) === params.id,
    );
    if (!coordination) return mockErrors.notFound();
    expireStartedApproverRequests();
    const items = state.requests
      .filter((item) => item.coordinationId === coordination.coordinationId)
      .map((item) => ({
        requestId: item.requestId,
        propertyId: item.propertyId,
        propertyOfficeId: item.propertyOfficeId,
        crossOffice: item.crossOffice,
        accessGrantId: item.accessGrantId,
        candidatePropertyId: item.candidatePropertyId,
        status: item.status,
        requestedStartAt: item.requestedStartAt,
        requestedEndAt: item.requestedEndAt,
        submittedAt: item.submittedAt,
        closedAt: item.closedAt,
        statusReason: item.statusReason,
        version: item.version,
        requestKind: item.requestKind,
      }));
    return HttpResponse.json({ items });
  }),

  http.get("/api/visit-requests/:requestId", ({ params }) => {
    const found = state.requests.find((item) => String(item.requestId) === params.requestId);
    if (!found) return mockErrors.notFound();
    return HttpResponse.json({
      propertyOfficeId: found.propertyOfficeId,
      crossOffice: found.crossOffice,
      accessGrantId: found.accessGrantId,
      statusHistory: [
        {
          fromStatus: null,
          toStatus: "PENDING",
          source: "BROKER",
          reason: null,
          effectiveAt: found.submittedAt,
        },
      ],
      selections: [],
      revalidations: [],
    });
  }),

  http.post("/api/visit-requests/:requestId/withdraw", ({ params, request }) => {
    const denied = deniedForDeputy();
    if (denied) return denied;
    const found = state.requests.find((item) => String(item.requestId) === params.requestId);
    if (!found) return mockErrors.notFound();
    const header = request.headers.get("If-Match");
    if (header === null || Number.isNaN(Number(header))) {
      return mockErrors.validation([{ field: "If-Match", message: "신청 버전이 필요합니다." }]);
    }
    if (Number(header) !== found.version) return mockErrors.versionConflict(found.version);
    if (found.status !== "PENDING") {
      return errorResponse(
        409,
        "VISIT_REQUEST_INVALID_STATE",
        "현재 신청 상태에서는 철회할 수 없습니다.",
      );
    }
    const next = {
      ...found,
      status: "WITHDRAWN",
      closedAt: NOW,
      updatedAt: NOW,
      version: found.version + 1,
    };
    state.requests = state.requests.map((item) => (item === found ? next : item));
    setMockApproverRequestStatus(found.requestId, "WITHDRAWN");
    recomputeStatus(found.coordinationId);
    return HttpResponse.json(next);
  }),

  http.post("/api/visit-schedule-items/:itemId/change-requests", async ({ params, request }) => {
    const denied = deniedForDeputy();
    if (denied) return denied;
    const coordination = getMockVisitState().coordinations.find((item) =>
      (item.scheduleItems ?? []).some((entry) => String(entry.itemId) === params.itemId),
    );
    const item = coordination?.scheduleItems?.find(
      (entry) => String(entry.itemId) === params.itemId,
    );
    if (!coordination || !item) return mockErrors.notFound();
    const candidate = coordination.candidateProperties.find(
      (entry) => entry.candidatePropertyId === item.candidatePropertyId,
    );
    if (!candidate) return mockErrors.notFound();
    const body = (await request.json()) as SubmitBody;
    if (item.result !== "SCHEDULED") {
      return errorResponse(
        409,
        "VISIT_REQUEST_INVALID_STATE",
        "예정 상태의 확정 방문만 변경할 수 있습니다.",
      );
    }
    const failure = submissionFailure(body, candidate, item.itemId, coordination.customerTimeSlots);
    if (failure) return failure;
    const created = createRequest(coordination, candidate, body, "CHANGE", item.itemId);
    pushNotice(created.requestId, "REAPPROVAL_REQUESTED");
    return HttpResponse.json(created, { status: 201 });
  }),

  http.get("/api/visit-request-notices", () => HttpResponse.json({ items: state.notices })),

  http.post("/api/visit-request-notices/read-all", () => {
    state.notices = state.notices.map((item) => (item.readAt ? item : { ...item, readAt: NOW }));
    return new HttpResponse(null, { status: 204 });
  }),

  http.post("/api/visit-request-notices/:noticeId/read", ({ params }) => {
    const found = state.notices.find((item) => String(item.noticeId) === params.noticeId);
    if (!found) return mockErrors.notFound();
    state.notices = state.notices.map((item) => (item === found ? { ...item, readAt: NOW } : item));
    return new HttpResponse(null, { status: 204 });
  }),

  http.get(
    "/api/properties/:propertyId/access-approvals/:approvalId/apply-grants",
    ({ params, request }) => {
      const denied = deniedForDeputy();
      if (denied) return denied;
      const approval = getMockVisitState().approvals.find(
        (item) => String(item.approvalId) === params.approvalId,
      );
      if (!approval || String(approval.propertyId) !== params.propertyId) {
        return mockErrors.notFound();
      }
      const items = state.grants.filter((item) => item.approvalId === approval.approvalId);
      return HttpResponse.json(pageOf(items, new URL(request.url)));
    },
  ),

  http.post(
    "/api/properties/:propertyId/access-approvals/:approvalId/apply-grants",
    async ({ params, request }) => {
      const denied = deniedForDeputy();
      if (denied) return denied;
      const approval = getMockVisitState().approvals.find(
        (item) => String(item.approvalId) === params.approvalId,
      );
      if (!approval || String(approval.propertyId) !== params.propertyId) {
        return mockErrors.notFound();
      }
      if (approval.approvalRole !== "PRIMARY" || approval.revokedAt) {
        return errorResponse(
          409,
          "INVALID_TRANSITION",
          "대표 승인자 출입승인에만 허용할 수 있습니다.",
        );
      }
      const body = (await request.json()) as {
        granteeOfficeId: number;
        granteeMembershipId?: number | null;
        expiresAt?: string | null;
      };
      if (state.invalidGranteeOfficeIds.includes(body.granteeOfficeId)) {
        return errorResponse(422, "APPLY_GRANT_TARGET_INVALID", "허용할 수 없는 대상입니다.");
      }
      const duplicate = state.grants.some(
        (item) =>
          item.approvalId === approval.approvalId &&
          item.state === "ACTIVE" &&
          item.granteeOfficeId === body.granteeOfficeId &&
          (item.granteeMembershipId ?? null) === (body.granteeMembershipId ?? null),
      );
      if (duplicate) {
        return errorResponse(
          409,
          "APPLY_GRANT_DUPLICATE_ACTIVE",
          "이미 적용 중인 허용이 있습니다.",
        );
      }
      const created = buildMockApplyGrant({
        grantId: state.nextId++,
        approvalId: approval.approvalId,
        propertyId: approval.propertyId,
        granteeOfficeId: body.granteeOfficeId,
        granteeOfficeName:
          body.granteeOfficeId === 31 ? "정릉부동산" : `사무소 ${body.granteeOfficeId}`,
        granteeMembershipId: body.granteeMembershipId ?? null,
        granteeMemberName: body.granteeMembershipId ? "박중개" : null,
        scope: body.granteeMembershipId ? "MEMBER" : "OFFICE",
        expiresAt: body.expiresAt ?? null,
      });
      state.grants = [created, ...state.grants];
      return HttpResponse.json(created, { status: 201 });
    },
  ),

  http.post(
    "/api/properties/:propertyId/access-approvals/:approvalId/apply-grants/:grantId/revoke",
    async ({ params, request }) => {
      const denied = deniedForDeputy();
      if (denied) return denied;
      const grant = state.grants.find((item) => String(item.grantId) === params.grantId);
      if (!grant) return mockErrors.notFound();
      const body = (await request.json()) as { reason?: string };
      if (!body.reason || body.reason.trim() === "") {
        return mockErrors.validation([{ field: "reason", message: "회수 사유를 입력해 주세요." }]);
      }
      if (grant.state !== "ACTIVE") {
        return errorResponse(409, "INVALID_TRANSITION", "적용 중인 허용만 회수할 수 있습니다.");
      }
      const closed = state.requests.filter(
        (item) => item.accessGrantId === grant.grantId && item.status === "PENDING",
      );
      const closedIds = closed.map((item) => item.requestId);
      state.requests = state.requests.map((item) =>
        closedIds.includes(item.requestId)
          ? { ...item, status: "EXPIRED", closedAt: NOW, statusReason: "GRANT_REVOKED" }
          : item,
      );
      const next = {
        ...grant,
        state: "REVOKED" as const,
        revokedAt: NOW,
        revokeSource: "OFFICE" as const,
        revokeReason: body.reason.trim(),
        openRequestCount: 0,
      };
      state.grants = state.grants.map((item) => (item === grant ? next : item));
      for (const id of closedIds) {
        setMockApproverRequestStatus(id, "EXPIRED");
        pushNotice(id, "GRANT_REVOKED");
      }
      for (const id of new Set(closed.map((item) => item.coordinationId))) recomputeStatus(id);
      return HttpResponse.json({
        grant: next,
        closedRequestIds: closedIds,
        keptScheduleItemIds: [],
      });
    },
  ),

  http.get("/api/properties/:propertyId/cross-office-requests", ({ params, request }) => {
    const denied = deniedForDeputy();
    if (denied) return denied;
    if (!findOwnProperty(params.propertyId)) return mockErrors.notFound();
    const url = new URL(request.url);
    const status = url.searchParams.get("status");
    const items = status
      ? state.crossRequests.filter((item) => status.split(",").includes(item.status))
      : state.crossRequests;
    return HttpResponse.json(pageOf(items, url));
  }),

  http.get("/api/properties/:propertyId/cross-office-schedules", ({ params, request }) => {
    const denied = deniedForDeputy();
    if (denied) return denied;
    if (!findOwnProperty(params.propertyId)) return mockErrors.notFound();
    return HttpResponse.json(pageOf(state.crossSchedules, new URL(request.url)));
  }),
];

// 허용한 사무소의 허용 목록을 허용받은 사무소가 받은 허용 목록으로 이어 준다.
registerReceivedGrantProvider(() =>
  state.grants
    .filter(
      (grant) =>
        grant.state === "ACTIVE" && grant.granteeOfficeId === getMockVisitState().actingOfficeId,
    )
    .flatMap((grant): MockGrant[] => {
      const property = getMockPropertyState().properties.find(
        (item) => item.propertyId === grant.propertyId,
      );
      const approval = getMockVisitState().approvals.find(
        (item) => item.approvalId === grant.approvalId,
      );
      if (!property || !approval) return [];
      const condition = getMockApproverState().conditions.find(
        (item) => item.approvalId === grant.approvalId && item.status === "ACTIVE",
      );
      return [
        {
          grantId: grant.grantId,
          approvalId: grant.approvalId,
          propertyId: grant.propertyId,
          ownerOfficeId: grant.ownerOfficeId,
          ownerOfficeName:
            grant.ownerOfficeId === 12
              ? "사이로 공인중개사사무소"
              : officeNameOf(grant.ownerOfficeId),
          scope: grant.scope,
          granteeMembershipId: grant.granteeMembershipId ?? null,
          propertyName: property.name,
          propertyAddress: property.address ?? "",
          categoryName: property.categoryName,
          dealTypes: property.offers.map((offer) => offer.dealType),
          approvalValidUntil: approval.validUntil,
          grantExpiresAt: grant.expiresAt ?? null,
          conditionRegistered: condition !== undefined,
          conditionAppliesUntil: condition?.appliesUntil ?? null,
        },
      ];
    }),
);

type ScheduleItem = NonNullable<MockCoordination["scheduleItems"]>[number];

function setOfficeRequest(requestId: number, changes: Partial<MockOfficeRequest>) {
  state.requests = state.requests.map((item) =>
    item.requestId === requestId
      ? { ...item, ...changes, updatedAt: NOW, version: item.version + 1 }
      : item,
  );
}

/**
 * 조율 건의 집계 상태를 다시 계산한다. 백엔드 ScheduleOutcomeService.settle과 같다.
 * 예정 방문이 남지 않으면 방문 완료 또는 방문 미완료가 되고, 재조율 필요 상태에서 영향 방문이 모두 해소되면 확정 완료로 돌아간다.
 */
export function settleCoordination(coordinationId: number): void {
  const coordination = getMockVisitState().coordinations.find(
    (item) => item.coordinationId === coordinationId,
  );
  if (!coordination) return;
  const items = coordination.scheduleItems ?? [];
  if (items.length === 0) return;
  const status = coordination.status;
  const concluded = status === "VISIT_COMPLETED" || status === "VISIT_INCOMPLETE";
  if (status !== "CONFIRMED" && status !== "RESCHEDULE_REQUIRED" && !concluded) return;
  const scheduled = items.filter((item) => item.result === "SCHEDULED");
  if (scheduled.length === 0) {
    const next = items.some((item) => item.result === "COMPLETED")
      ? "VISIT_COMPLETED"
      : "VISIT_INCOMPLETE";
    if (next !== status) updateCoordination(coordinationId, { status: next });
    return;
  }
  if (
    status === "RESCHEDULE_REQUIRED" &&
    !scheduled.some((item) => item.state === "RESCHEDULE_REQUIRED")
  ) {
    updateCoordination(coordinationId, { status: "CONFIRMED", rescheduleAlert: null });
  }
}

function freedSlotNotices(propertyId: number, startMs: number, endMs: number, except: number) {
  for (const closed of state.requests) {
    if (
      closed.status === "TIME_CLOSED" &&
      closed.propertyId === propertyId &&
      closed.requestId !== except &&
      Date.parse(closed.requestedStartAt) < endMs &&
      startMs < Date.parse(closed.requestedEndAt)
    ) {
      pushNotice(closed.requestId, "SLOT_REOPENED");
    }
  }
}

/**
 * 확정된 방문 한 건을 취소한다. 연결된 확정 신청은 취소 사유 코드와 함께 취소로 닫히고,
 * 그 시간 때문에 시간 마감됐던 신청에는 빈자리 재개방 알림만 간다. 시간 마감 신청이 자동으로 살아나지는 않는다.
 */
export function cancelConfirmedItem(
  coordinationId: number,
  itemId: number,
  reasonCode: string,
  replacement: { start: number; end: number } | null = null,
): void {
  const coordination = getMockVisitState().coordinations.find(
    (item) => item.coordinationId === coordinationId,
  );
  const item = coordination?.scheduleItems?.find((entry) => entry.itemId === itemId);
  if (!coordination || !item) return;
  const link = getMockVisitState().itemLinks[itemId];
  setMockConfirmedResult(itemId, "CANCELLED");
  if (!link?.requestId) return;
  const request = state.requests.find((entry) => entry.requestId === link.requestId);
  if (!request || request.status !== "CONFIRMED") return;
  setOfficeRequest(request.requestId, {
    status: "CANCELLED",
    statusReason: reasonCode,
    closedAt: NOW,
  });
  setMockApproverRequestStatus(request.requestId, "CANCELLED");
  recomputeStatus(coordinationId);
  if (!item.scheduledStartAt || !item.scheduledEndAt) return;
  const itemStart = Date.parse(item.scheduledStartAt);
  const itemEnd = Date.parse(item.scheduledEndAt);
  const freed =
    !replacement || replacement.end <= itemStart || itemEnd <= replacement.start
      ? [{ start: itemStart, end: itemEnd }]
      : [
          ...(itemStart < replacement.start ? [{ start: itemStart, end: replacement.start }] : []),
          ...(replacement.end < itemEnd ? [{ start: replacement.end, end: itemEnd }] : []),
        ];
  for (const slot of freed) {
    freedSlotNotices(request.propertyId, slot.start, slot.end, request.requestId);
  }
}

function confirmOnOffice(event: Extract<SelectionEvent, { kind: "CONFIRMED" }>): void {
  const found = state.requests.find((item) => item.requestId === event.target.requestId);
  if (!found) return;
  setOfficeRequest(found.requestId, { status: "CONFIRMED" });
  pushNotice(found.requestId, "SELECTED");
  pushNotice(found.requestId, "CONFIRMED");
  const visit = getMockVisitState();
  const coordination = visit.coordinations.find(
    (item) => item.coordinationId === found.coordinationId,
  );
  if (!coordination) return;
  const newItem: ScheduleItem = {
    itemId: event.confirmed.scheduleItemId,
    candidatePropertyId: found.candidatePropertyId,
    scheduledStartAt: found.requestedStartAt,
    scheduledEndAt: found.requestedEndAt,
    result: "SCHEDULED",
    resultRecordedAt: null,
    correctionCount: 0,
    state: "VALID",
  };
  setMockVisitState({
    itemLinks: {
      ...visit.itemLinks,
      [newItem.itemId]: { approvalId: found.approvalId, requestId: found.requestId },
    },
  });
  const change = found.requestKind === "CHANGE" && found.replacesScheduleItemId !== null;
  const replaced = change
    ? (coordination.scheduleItems ?? []).find(
        (item) => item.itemId === found.replacesScheduleItemId,
      )
    : undefined;
  if (replaced) {
    cancelConfirmedItem(coordination.coordinationId, replaced.itemId, "CHANGE_REPLACED", {
      start: Date.parse(found.requestedStartAt),
      end: Date.parse(found.requestedEndAt),
    });
  }
  const items = [
    ...(coordination.scheduleItems ?? []).map((item) =>
      replaced && item.itemId === replaced.itemId
        ? { ...item, result: "CANCELLED" as const, resultRecordedAt: NOW }
        : item,
    ),
    newItem,
  ];
  updateCoordination(coordination.coordinationId, { scheduleItems: items });
  // 시간이 겹쳐 마감된 다른 신청은 사무소 쪽에서도 시간 마감이 된다.
  const touched = new Set<number>();
  for (const closed of event.closed) {
    const twin = state.requests.find((item) => item.requestId === closed.requestId);
    if (!twin) continue;
    setOfficeRequest(twin.requestId, { status: "TIME_CLOSED", closedAt: NOW });
    pushNotice(twin.requestId, "TIME_CLOSED");
    touched.add(twin.coordinationId);
  }
  if (change) {
    settleCoordination(coordination.coordinationId);
  } else {
    const fresh = getMockVisitState().coordinations.find(
      (item) => item.coordinationId === coordination.coordinationId,
    );
    const confirmedCandidates = new Set(
      (fresh?.scheduleItems ?? [])
        .filter((item) => item.result === "SCHEDULED")
        .map((item) => item.candidatePropertyId),
    );
    const allConfirmed = (fresh?.candidateProperties ?? []).every((candidate) =>
      confirmedCandidates.has(candidate.candidatePropertyId),
    );
    if (allConfirmed) {
      updateCoordination(coordination.coordinationId, {
        status: "CONFIRMED",
        confirmedScheduleVersion: (fresh?.confirmedScheduleVersion ?? 0) + 1,
      });
    } else {
      recomputeStatus(coordination.coordinationId);
    }
  }
  for (const id of touched) recomputeStatus(id);
}

onApproverSelection((event) => {
  if (event.kind === "CONFIRMED") {
    confirmOnOffice(event);
    return;
  }
  const found = state.requests.find((item) => item.requestId === event.target.requestId);
  if (!found) return;
  if (event.kind === "REVALIDATION_FAILED") {
    setOfficeRequest(found.requestId, {
      status: "REVALIDATION_FAILED",
      statusReason: event.code,
      closedAt: NOW,
    });
    pushNotice(found.requestId, "SELECTED");
    pushNotice(found.requestId, "REVALIDATION_FAILED");
  } else {
    setOfficeRequest(found.requestId, {
      status: "EXPIRED",
      statusReason: "START_PASSED",
      closedAt: NOW,
    });
  }
  recomputeStatus(found.coordinationId);
});

/** 출입승인이 철회되면 그 출입승인으로 확정된 방문이 영향을 받아 재조율이 필요해진다. */
export function markItemsAffectedByApproval(approvalId: number): void {
  const visit = getMockVisitState();
  for (const coordination of visit.coordinations) {
    const items = coordination.scheduleItems ?? [];
    const hit = items.filter(
      (item) =>
        item.result === "SCHEDULED" && visit.itemLinks[item.itemId]?.approvalId === approvalId,
    );
    if (hit.length === 0) continue;
    updateCoordination(coordination.coordinationId, {
      scheduleItems: items.map((item) =>
        hit.includes(item) ? { ...item, state: "RESCHEDULE_REQUIRED" as const } : item,
      ),
    });
  }
  setMockConfirmedState(approvalId, "RESCHEDULE_REQUIRED");
}

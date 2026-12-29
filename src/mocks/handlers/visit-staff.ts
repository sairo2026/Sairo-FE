import { http, HttpResponse } from "msw";
import type { StaffCoordination } from "@/features/visit/api/staff-coordination.api";
import { errorResponse, mockErrors } from "../error-responses";
import { withIdempotency } from "../idempotency";
import { getMockCustomerState } from "./customer";
import { activeApprovalOf, getMockVisitState, setMockVisitState } from "./visit";
import type { MockCoordination } from "./visit";

/** 전화 조율의 모의 응답. 배포된 서버와 같이 기본은 꺼져 있고 조율 상세에 건너뛰기 표시도 없다. */
export type VisitStaffMockState = {
  enabled: boolean;
  availability: Record<number, NonNullable<StaffCoordination["customerAvailability"]>>;
  companionIds: Record<number, number[]>;
  skipReasons: Record<number, { reasonCode: string; skippedAt: string }>;
  confirmations: NonNullable<StaffCoordination["phoneConfirmations"]>;
  /** 승인자 조건을 벗어난 것으로 볼 시작 시각(ISO). 예외 동의가 있어야 확정된다. */
  outsideStarts: string[];
  nextItemId: number;
};

const OPEN = ["TIME_COLLECTING", "COORDINATABLE", "FINAL_CONFIRMATION_REQUIRED", "APPLYING"];
const FINISHED = ["CANCELLED", "VISIT_COMPLETED", "VISIT_INCOMPLETE"];

function initialState(): VisitStaffMockState {
  return {
    enabled: false,
    availability: {},
    companionIds: {},
    skipReasons: {},
    confirmations: [],
    outsideStarts: [],
    nextItemId: 7600,
  };
}

let state = initialState();

export function resetMockVisitStaffState(): void {
  state = initialState();
}

export function getMockVisitStaffState(): VisitStaffMockState {
  return state;
}

/** 기능이 있는 서버로 바꾼다. 이 서버는 기능을 끈 때에도 후보마다 건너뛰기 여부를 보낸다. */
export function setMockVisitStaff(partial: Partial<VisitStaffMockState>): void {
  state = { ...state, ...partial };
  setMockVisitState({
    coordinations: getMockVisitState().coordinations.map((item) => ({
      ...item,
      candidateProperties: item.candidateProperties.map((candidate) => ({
        ...candidate,
        skipped: candidate.skipped ?? false,
      })),
    })),
  });
}

function find(id: string | readonly string[] | undefined): MockCoordination | undefined {
  const visit = getMockVisitState();
  const found = visit.coordinations.find((item) => String(item.coordinationId) === String(id));
  if (visit.callerRole === "DEPUTY" && found) {
    return visit.deputyAssignedIds.includes(found.coordinationId) ? found : undefined;
  }
  return found;
}

function update(found: MockCoordination, changes: Partial<MockCoordination>): MockCoordination {
  const next = { ...found, ...changes, version: found.version + 1 };
  setMockVisitState({
    coordinations: getMockVisitState().coordinations.map((item) =>
      item.coordinationId === found.coordinationId ? next : item,
    ),
  });
  return next;
}

function changeBody(found: MockCoordination) {
  return HttpResponse.json({
    coordinationId: found.coordinationId,
    status: found.status,
    version: found.version,
  });
}

function versionProblem(request: Request, found: MockCoordination) {
  const header = request.headers.get("If-Match");
  if (header === null) return mockErrors.validation([{ field: "If-Match", message: "필수" }]);
  return Number(header) === found.version ? null : mockErrors.versionConflict(found.version);
}

const invalidState = () =>
  errorResponse(409, "VISIT_REQUEST_INVALID_STATE", "지금 상태에서 할 수 없습니다.");
const notOpen = () => errorResponse(403, "FEATURE_NOT_OPEN", "열리지 않은 기능입니다.");

function isScheduled(found: MockCoordination, candidateId: number): boolean {
  return (found.scheduleItems ?? []).some(
    (item) => item.candidatePropertyId === candidateId && item.result === "SCHEDULED",
  );
}

function settledStatus(found: MockCoordination): MockCoordination["status"] {
  const left = found.candidateProperties.filter((item) => !item.skipped);
  return left.length > 0 && left.every((item) => isScheduled(found, item.candidatePropertyId))
    ? "CONFIRMED"
    : found.status;
}

const callerName = () => {
  const visit = getMockVisitState();
  return visit.members.find((item) => item.membershipId === visit.callerMembershipId)?.name ?? null;
};

const PATH = "/api/visit-coordinations/:id";

export const visitStaffHandlers = [
  http.get(`${PATH}/staff-coordination`, ({ params }) => {
    const found = find(params.id);
    if (!found) return mockErrors.notFound();
    const id = found.coordinationId;
    const names = getMockCustomerState().customers;
    return HttpResponse.json({
      enabled: state.enabled,
      customerAvailability: state.availability[id] ?? null,
      companions: (state.companionIds[id] ?? []).map((customerId) => ({
        customerId,
        customerName: names.find((item) => item.customerId === customerId)?.name ?? "",
      })),
      skippedCandidates: found.candidateProperties
        .filter((item) => item.skipped)
        .map((item) => ({
          candidatePropertyId: item.candidatePropertyId,
          ...state.skipReasons[item.candidatePropertyId],
        })),
      phoneConfirmations: state.confirmations.filter((item) =>
        (found.scheduleItems ?? []).some((entry) => entry.itemId === item.scheduleItemId),
      ),
    });
  }),

  http.post(`${PATH}/customer-availability`, ({ params, request }) =>
    withIdempotency(request, `availability-${String(params.id)}`, async () => {
      if (!state.enabled) return notOpen();
      const found = find(params.id);
      if (!found) return mockErrors.notFound();
      if (found.customerId === null) return invalidState();
      const body = (await request.clone().json()) as {
        contactMethod: string;
        heardAt: string;
        timeSlots: MockCoordination["customerTimeSlots"];
      };
      const now = new Date().toISOString();
      state.availability = {
        ...state.availability,
        [found.coordinationId]: {
          ...body,
          recordedAt: now,
          recordedByName: callerName(),
          inUse: true,
        },
      };
      return changeBody(
        update(found, {
          customerTimeSlots: body.timeSlots,
          customerRespondedAt: body.heardAt,
          status: found.status === "TIME_COLLECTING" ? "COORDINATABLE" : found.status,
        }),
      );
    }),
  ),

  http.post(`${PATH}/phone-confirmations`, ({ params, request }) =>
    withIdempotency(request, `phone-${String(params.id)}`, async () => {
      if (getMockVisitState().callerRole === "DEPUTY") return mockErrors.forbidden();
      if (!state.enabled) return notOpen();
      const found = find(params.id);
      if (!found) return mockErrors.notFound();
      const body = (await request.clone().json()) as Record<string, unknown>;
      const candidateId = Number(body.candidatePropertyId);
      const candidate = found.candidateProperties.find(
        (item) => item.candidatePropertyId === candidateId,
      );
      if (!candidate || candidate.crossOffice) {
        return mockErrors.validation([
          { field: "candidatePropertyId", code: "NOT_ALLOWED", message: "고를 수 없는 매물" },
        ]);
      }
      const replaces = body.replacesScheduleItemId as number | null;
      if (
        found.customerId === null ||
        candidate.skipped ||
        (replaces === null
          ? !OPEN.includes(found.status) || isScheduled(found, candidateId)
          : FINISHED.includes(found.status))
      ) {
        return invalidState();
      }
      if (!activeApprovalOf(candidate.propertyId)) {
        return errorResponse(409, "ACCESS_APPROVAL_MISSING", "유효한 출입승인이 없습니다.");
      }
      const startAt = String(body.startAt);
      const endAt = String(body.endAt);
      const violated: string[] = [];
      if (!body.outsideApprovedTime && state.outsideStarts.includes(startAt)) {
        violated.push("WINDOW_MISMATCH");
      }
      if (
        body.customerConsentMethod === null &&
        !found.customerTimeSlots.some(
          (slot) =>
            Date.parse(slot.startsAt) <= Date.parse(startAt) &&
            Date.parse(slot.endsAt) >= Date.parse(endAt),
        )
      ) {
        violated.push("CUSTOMER_TIME_MISMATCH");
      }
      if (violated.length > 0) {
        return errorResponse(409, "APPROVER_CONDITION_VIOLATED", "조건을 벗어났습니다.", {
          details: { violatedRules: violated },
        });
      }
      const itemId = state.nextItemId++;
      const scheduleItems = [
        ...(found.scheduleItems ?? []).map((item) =>
          item.itemId === replaces ? { ...item, result: "CANCELLED" as const } : item,
        ),
        {
          itemId,
          candidatePropertyId: candidateId,
          scheduledStartAt: startAt,
          scheduledEndAt: endAt,
          result: "SCHEDULED" as const,
          state: "VALID" as const,
          resultRecordedAt: null,
          correctionCount: 0,
        },
      ];
      const next = update(found, {
        scheduleItems,
        status: settledStatus({ ...found, scheduleItems }),
      });
      state.confirmations = [
        ...state.confirmations,
        {
          scheduleItemId: itemId,
          candidatePropertyId: candidateId,
          recordKind: String(body.recordKind),
          approverConsentMethod: String(body.approverConsentMethod),
          approverConsentedAt: String(body.approverConsentedAt),
          customerConsentMethod: body.customerConsentMethod as string | null,
          customerConsentedAt: body.customerConsentedAt as string | null,
          outsideApprovedTime: body.outsideApprovedTime === true,
          recordedByName: callerName(),
        },
      ];
      return HttpResponse.json(
        {
          coordinationId: found.coordinationId,
          coordinationStatus: next.status,
          version: next.version,
          scheduleItemId: itemId,
          candidatePropertyId: candidateId,
          startAt,
          endAt,
          replacedScheduleItemId: replaces,
          closedRequestCount: 0,
        },
        { status: 201 },
      );
    }),
  ),

  http.post(`${PATH}/candidate-properties/:candidateId/skip`, async ({ params, request }) =>
    changeSkip(params, request, true),
  ),
  http.delete(`${PATH}/candidate-properties/:candidateId/skip`, async ({ params, request }) =>
    changeSkip(params, request, false),
  ),

  http.post(`${PATH}/companions`, async ({ params, request }) => {
    if (!state.enabled) return notOpen();
    const found = find(params.id);
    if (!found) return mockErrors.notFound();
    const problem = versionProblem(request, found);
    if (problem) return problem;
    const { customerId } = (await request.json()) as { customerId: number };
    const current = state.companionIds[found.coordinationId] ?? [];
    if (found.customerId === null || customerId === found.customerId || current.length >= 5) {
      return invalidState();
    }
    if (current.includes(customerId)) return changeBody(found);
    state.companionIds = {
      ...state.companionIds,
      [found.coordinationId]: [...current, customerId],
    };
    return changeBody(update(found, {}));
  }),

  http.delete(`${PATH}/companions/:customerId`, ({ params, request }) => {
    const found = find(params.id);
    if (!found) return mockErrors.notFound();
    const problem = versionProblem(request, found);
    if (problem) return problem;
    state.companionIds = {
      ...state.companionIds,
      [found.coordinationId]: (state.companionIds[found.coordinationId] ?? []).filter(
        (item) => String(item) !== params.customerId,
      ),
    };
    return changeBody(update(found, {}));
  }),
];

async function changeSkip(
  params: Record<string, string | readonly string[] | undefined>,
  request: Request,
  skipped: boolean,
) {
  if (getMockVisitState().callerRole === "DEPUTY") return mockErrors.forbidden();
  if (!state.enabled) return notOpen();
  const found = find(params.id);
  const candidateId = Number(params.candidateId);
  if (!found?.candidateProperties.some((item) => item.candidatePropertyId === candidateId)) {
    return mockErrors.notFound();
  }
  const problem = versionProblem(request, found);
  if (problem) return problem;
  const left = found.candidateProperties.filter((item) => !item.skipped).length;
  if (!OPEN.includes(found.status) || (skipped && (left <= 1 || isScheduled(found, candidateId)))) {
    return invalidState();
  }
  if (skipped) {
    const { reasonCode } = (await request.json()) as { reasonCode: string };
    state.skipReasons = {
      ...state.skipReasons,
      [candidateId]: { reasonCode, skippedAt: new Date().toISOString() },
    };
  }
  const candidateProperties = found.candidateProperties.map((item) =>
    item.candidatePropertyId === candidateId ? { ...item, skipped } : item,
  );
  return changeBody(
    update(found, {
      candidateProperties,
      status: settledStatus({ ...found, candidateProperties }),
    }),
  );
}

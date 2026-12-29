import { http, HttpResponse } from "msw";
import type { VisitOverlap } from "@/lib/api/contracts/visit.schema";
import { errorResponse, mockErrors } from "../error-responses";
import { withIdempotency } from "../idempotency";
import { getMockCustomerState } from "./customer";
import { getMockPropertyState } from "./property";
import {
  buildMockCandidate,
  buildMockCoordination,
  getMockVisitState,
  setMockVisitState,
} from "./visit";
import type { MockCoordination } from "./visit";

/** 다녀온 방문을 직접 기록하는 모의 응답. 기본은 꺼진 서버이고 `directRecordEnabled`로 켠다. */
type DirectRecordBody = {
  visits: Array<{ propertyId: number; visitedAt: string; endedAt?: string }>;
  customerIds?: number[];
  managerMembershipId?: number | null;
  acknowledgeOverlaps?: boolean;
};
type LinkedCustomer = NonNullable<MockCoordination["directRecord"]>["customers"][number];

const DAY_MS = 86_400_000;
const DEFAULT_LENGTH_MS = 1_800_000;

function endOf(visit: DirectRecordBody["visits"][number]): string {
  return visit.endedAt ?? new Date(Date.parse(visit.visitedAt) + DEFAULT_LENGTH_MS).toISOString();
}

/** 이미 확정됐고 아직 결과를 적지 않은 방문 가운데 담당자·고객·매물과 시간이 겹치는 것. */
function overlapsOf(body: DirectRecordBody, managerId: number): VisitOverlap[] {
  return body.visits.flatMap((visit) =>
    getMockVisitState().coordinations.flatMap((other) =>
      (other.scheduleItems ?? []).flatMap((item) => {
        const { scheduledStartAt: startAt, scheduledEndAt: endAt } = item;
        if (item.result !== "SCHEDULED" || !startAt || !endAt) return [];
        if (Date.parse(startAt) >= Date.parse(endOf(visit))) return [];
        if (Date.parse(endAt) <= Date.parse(visit.visitedAt)) return [];
        const propertyId = other.candidateProperties.find(
          (candidate) => candidate.candidatePropertyId === item.candidatePropertyId,
        )?.propertyId;
        const kinds = [
          ...(other.managerMembershipId === managerId ? ["MANAGER"] : []),
          ...(body.customerIds?.includes(other.customerId) ? ["CUSTOMER"] : []),
          ...(propertyId === visit.propertyId ? ["PROPERTY"] : []),
        ];
        if (kinds.length === 0) return [];
        return [
          {
            kinds,
            propertyId: propertyId === visit.propertyId ? visit.propertyId : null,
            startAt,
            endAt,
            coordinationId: other.coordinationId,
          },
        ];
      }),
    ),
  );
}

/** 없는 고객이 섞여 있으면 undefined. 대표 고객이 아직 없으면 첫 번째가 대표가 된다. */
function customersOf(ids: number[], linked: LinkedCustomer[] = []): LinkedCustomer[] | undefined {
  const next = [...linked];
  for (const id of ids) {
    if (next.some((item) => item.customerId === id)) continue;
    const customer = getMockCustomerState().customers.find((item) => item.customerId === id);
    if (!customer) return undefined;
    next.push({ customerId: id, customerName: customer.name, representative: next.length === 0 });
  }
  return next;
}

export const visitDirectHandlers = [
  http.post("/api/visit-coordinations/direct-records", ({ request }) =>
    withIdempotency(request, "direct-record", async () => {
      const state = getMockVisitState();
      if (!state.directRecordEnabled) {
        return errorResponse(403, "FEATURE_NOT_OPEN", "아직 열리지 않은 기능입니다.");
      }
      if (!request.headers.get("Idempotency-Key")) {
        return mockErrors.validation([
          { field: "Idempotency-Key", code: "REQUIRED", message: "키가 필요합니다." },
        ]);
      }
      const body = (await request.json()) as DirectRecordBody;
      const now = Date.now();
      const isOutOfRange = body.visits.some((visit) => {
        const startAt = Date.parse(visit.visitedAt);
        return startAt > now || startAt < now - DAY_MS;
      });
      if (isOutOfRange) {
        return mockErrors.validation([
          { field: "visits", code: "OUT_OF_RANGE", message: "방문 시각을 확인해 주세요." },
        ]);
      }
      const properties = body.visits.map((visit) =>
        getMockPropertyState().properties.find(
          (item) => item.propertyId === visit.propertyId && !item.deletedAt,
        ),
      );
      if (properties.some((item) => item === undefined)) {
        return errorResponse(422, "CANDIDATE_NOT_ALLOWED", "기록할 수 없는 매물이 있습니다.");
      }
      const customers = customersOf(body.customerIds ?? []);
      if (!customers) return mockErrors.notFound();
      const managerId = body.managerMembershipId ?? state.callerMembershipId;
      const overlaps = overlapsOf(body, managerId);
      if (overlaps.length > 0 && body.acknowledgeOverlaps !== true) {
        return errorResponse(409, "SCHEDULE_CONFLICT", "방문 일정이 겹칩니다.", { overlaps });
      }
      const coordinationId = state.nextId;
      const recordedAt = new Date(now).toISOString();
      const nameOf = (id: number) =>
        state.members.find((item) => item.membershipId === id)?.name ?? "담당자";
      const directRecord = {
        recordedByName: nameOf(state.callerMembershipId),
        recordedAt,
        approverApprovalRecorded: false,
        customerConsentRecorded: false,
        customers,
      };
      const created = buildMockCoordination({
        coordinationId,
        status: "VISIT_COMPLETED",
        customerId: customers[0]?.customerId ?? 0,
        customerName: customers[0]?.customerName ?? "",
        managerMembershipId: managerId,
        managerName: nameOf(managerId),
        candidateProperties: body.visits.map((visit, index) =>
          buildMockCandidate({
            candidatePropertyId: coordinationId + 1 + index,
            propertyId: visit.propertyId,
            propertyName: properties[index]?.name ?? "",
            propertyAddress: properties[index]?.address ?? "",
          }),
        ),
        scheduleItems: body.visits.map((visit, index) => ({
          itemId: coordinationId + 101 + index,
          candidatePropertyId: coordinationId + 1 + index,
          state: "VALID",
          result: "COMPLETED",
          resultRecordedAt: recordedAt,
          correctionCount: 0,
          scheduledStartAt: visit.visitedAt,
          scheduledEndAt: endOf(visit),
        })),
        directRecord,
      });
      setMockVisitState({
        coordinations: [created, ...state.coordinations],
        nextId: coordinationId + 200,
      });
      return HttpResponse.json(
        {
          coordinationId,
          status: created.status,
          customerId: customers[0]?.customerId ?? null,
          managerMembershipId: managerId,
          visits: [],
          directRecord,
          overlaps,
          version: created.version,
        },
        { status: 201 },
      );
    }),
  ),

  http.post("/api/visit-coordinations/:id/direct-record/customers", async ({ params, request }) => {
    const state = getMockVisitState();
    if (!state.directRecordEnabled) {
      return errorResponse(403, "FEATURE_NOT_OPEN", "아직 열리지 않은 기능입니다.");
    }
    const found = state.coordinations.find(
      (item) => String(item.coordinationId) === String(params.id),
    );
    if (!found) return mockErrors.notFound();
    if (!found.directRecord) {
      return errorResponse(409, "INVALID_TRANSITION", "직접 기록한 방문이 아닙니다.");
    }
    if (request.headers.get("If-Match") !== String(found.version)) {
      return mockErrors.versionConflict(found.version);
    }
    const { customerIds } = (await request.json()) as { customerIds: number[] };
    const customers = customersOf(customerIds, found.directRecord.customers);
    if (!customers) return mockErrors.notFound();
    const next: MockCoordination = {
      ...found,
      customerId: customers[0]?.customerId ?? 0,
      customerName: customers[0]?.customerName ?? "",
      directRecord: { ...found.directRecord, customers },
      version: found.version + 1,
    };
    setMockVisitState({
      coordinations: state.coordinations.map((item) =>
        item.coordinationId === found.coordinationId ? next : item,
      ),
    });
    return HttpResponse.json({
      coordinationId: next.coordinationId,
      version: next.version,
      directRecord: next.directRecord,
      overlaps: [],
    });
  }),
];

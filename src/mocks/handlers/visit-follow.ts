import { HttpResponse } from "msw";
import { guestLinkHttp as http } from "@/mocks/guest-link-http";
import type {
  AssistantNoticeListResponse,
  ConfirmationDeliveryListResponse,
  PublicConfirmedVisitResponse,
  PublicVisitLinkResponse,
  VisitScheduleItemResultHistoryResponse,
} from "@/lib/api/contracts/visit.schema";
import type { VisitContactRecord } from "@/lib/api/contracts/visit-contact.schema";
import { errorResponse, mockErrors } from "../error-responses";
import { getMockVisitState, setMockVisitState } from "./visit";
import type { MockCoordination } from "./visit";
import { setMockConfirmedResult } from "./visit-approver";
import {
  cancelConfirmedItem,
  markItemsAffectedByApproval,
  settleCoordination,
} from "./visit-request";

const NOW = "2026-11-10T09:00:00+09:00";

export const MOCK_CUSTOMER_TOKEN = "customer-token-0000001";
export const MOCK_PREVIOUS_CUSTOMER_TOKEN = "previous-customer-token-0000001";
export const MOCK_CUSTOMER_EXPIRED_TOKEN = "customer-expired-0000001";
export const MOCK_CUSTOMER_NOTICE_VERSION = "visit-customer-v1";

type Item = NonNullable<MockCoordination["scheduleItems"]>[number];
type MockHistory = VisitScheduleItemResultHistoryResponse["items"][number];
type MockNotice = AssistantNoticeListResponse["items"][number] & { scheduleItemId: number };
type MockDelivery = ConfirmationDeliveryListResponse["items"][number];

export type VisitFollowMockState = {
  histories: Record<number, MockHistory[]>;
  notices: MockNotice[];
  requiredRecipients: AssistantNoticeListResponse["requiredRecipients"];
  deliveries: MockDelivery[];
  customerLink: PublicVisitLinkResponse;
  customerSubmitted: Array<{ startsAt: string; endsAt: string }>;
  customerConfirmed: PublicConfirmedVisitResponse | "NONE";
  noAlternativeItemIds: number[];
  /** 조율별 방문 연락 기록. 추가만 되고 수정·삭제는 없다. */
  contactRecords: Record<number, VisitContactRecord[]>;
  /** 담당 범위 밖이라 방문 연락 기록을 보거나 남길 수 없는 조율. */
  contactForbiddenIds: number[];
  nextId: number;
};

function initialState(): VisitFollowMockState {
  return {
    histories: {},
    notices: [],
    requiredRecipients: [
      { recipientType: "CUSTOMER", candidatePropertyId: null, recorded: false },
      { recipientType: "APPROVER", candidatePropertyId: 8011, recorded: false },
    ],
    deliveries: [],
    customerLink: {
      role: "CUSTOMER",
      officeName: "사이로 공인중개사사무소",
      managerDisplayName: "이중개",
      managerLegalRole: "AFFILIATED_AGENT",
      candidateWindow: { startDate: "2026-11-11", endDate: "2026-11-20" },
      candidateProperties: [
        { candidatePropertyId: 8011, displayName: "국민대 앞 아파트", district: "성북구 정릉동" },
      ],
      submittedTimeSlots: [],
      responseVersion: 0,
      coordinationStatus: "TIME_COLLECTING",
      linkExpiresAt: "2026-11-20T18:00:00+09:00",
      officeContactPhone: "02-1234-5678",
      privacyNotice: {
        purpose: "방문 가능 시간 수집과 방문 일정 조율",
        collectedItems: ["방문 가능 시간"],
        retentionPeriod: "방문 조율 기록 보유기한",
        noticeCode: "CUSTOMER_VISIT",
        noticeVersion: MOCK_CUSTOMER_NOTICE_VERSION,
        retentionDays: 365,
      },
    },
    customerSubmitted: [],
    customerConfirmed: "NONE",
    noAlternativeItemIds: [],
    contactRecords: {},
    contactForbiddenIds: [],
    nextId: 9000,
  };
}

let state = initialState();

export function resetMockVisitFollowState(): void {
  state = initialState();
}

export function getMockVisitFollowState(): VisitFollowMockState {
  return state;
}

export function setMockVisitFollowState(partial: Partial<VisitFollowMockState>): void {
  state = { ...state, ...partial };
}

function locate(itemId: string | readonly string[] | undefined) {
  const visit = getMockVisitState();
  for (const coordination of visit.coordinations) {
    const item = coordination.scheduleItems?.find(
      (entry) => String(entry.itemId) === String(itemId),
    );
    if (item) {
      const hidden =
        visit.callerRole === "DEPUTY" &&
        !visit.deputyAssignedIds.includes(coordination.coordinationId);
      return hidden ? undefined : { coordination, item };
    }
  }
  return undefined;
}

function findCoordination(id: string | readonly string[] | undefined) {
  const visit = getMockVisitState();
  const found = visit.coordinations.find((entry) => String(entry.coordinationId) === String(id));
  if (!found) return undefined;
  if (visit.callerRole === "DEPUTY" && !visit.deputyAssignedIds.includes(found.coordinationId)) {
    return undefined;
  }
  return found;
}

function save(next: MockCoordination) {
  const visit = getMockVisitState();
  setMockVisitState({
    coordinations: visit.coordinations.map((entry) =>
      entry.coordinationId === next.coordinationId ? next : entry,
    ),
  });
  return next;
}

function bump(coordination: MockCoordination, changes: Partial<MockCoordination>) {
  return save({ ...coordination, ...changes, updatedAt: NOW, version: coordination.version + 1 });
}

function settledStatus(items: Item[], current: string): string {
  if (items.length === 0 || items.some((entry) => entry.result === "SCHEDULED")) return current;
  return items.some((entry) => entry.result === "COMPLETED")
    ? "VISIT_COMPLETED"
    : "VISIT_INCOMPLETE";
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

/** 백엔드 IfMatchVersion.parse처럼 헤더가 없으면 400, 조율 버전과 다르면 409. */
function versionProblem(request: Request, coordination: MockCoordination) {
  const header = request.headers.get("If-Match");
  if (header === null || header.trim() === "" || Number.isNaN(Number(header))) {
    return mockErrors.validation([{ field: "If-Match", message: "조율 버전이 필요합니다." }]);
  }
  return Number(header) === coordination.version
    ? null
    : mockErrors.versionConflict(coordination.version);
}

function denyDeputy() {
  return getMockVisitState().callerRole === "DEPUTY" ? mockErrors.forbidden() : null;
}

/** 사무소가 발급한 고객 링크의 토큰이면 그 조율을 돌려준다. */
function issuedCoordination(token: string | readonly string[] | undefined) {
  const visit = getMockVisitState();
  const coordinationId = visit.customerTokens[String(token)];
  return coordinationId === undefined
    ? undefined
    : visit.coordinations.find((entry) => entry.coordinationId === coordinationId);
}

/** 고객이 낸 가능 시간을 조율에 반영한다. 시간을 모으던 조율은 일정을 구성할 수 있는 상태가 된다. */
function submitIssuedTimes(coordination: MockCoordination, raw: unknown) {
  const body = raw as {
    timeSlots: Array<{ startsAt: string; endsAt: string }>;
    acknowledgedNoticeVersion: string;
  };
  if (body.acknowledgedNoticeVersion !== state.customerLink.privacyNotice.noticeVersion) {
    return errorResponse(409, "NOTICE_VERSION_CHANGED", "개인정보 안내가 바뀌었습니다.");
  }
  const responseVersion = (coordination.customerLink?.responseVersion ?? 0) + 1;
  const status =
    coordination.status === "TIME_COLLECTING" && body.timeSlots.length > 0
      ? "COORDINATABLE"
      : coordination.status;
  bump(coordination, {
    customerTimeSlots: body.timeSlots,
    customerRespondedAt: body.timeSlots.length > 0 ? NOW : null,
    status,
    customerLink: coordination.customerLink
      ? { ...coordination.customerLink, responseVersion }
      : coordination.customerLink,
  });
  return HttpResponse.json({
    coordinationId: coordination.coordinationId,
    responseVersion,
    submittedAt: NOW,
  });
}

export const visitFollowHandlers = [
  http.patch("/api/visit-schedule-items/:itemId/result", async ({ params, request }) => {
    const found = locate(params.itemId);
    if (!found) return mockErrors.notFound();
    const { coordination, item } = found;
    const stale = versionProblem(request, coordination);
    if (stale) return stale;
    const body = (await request.json()) as {
      result: "COMPLETED" | "NO_SHOW" | "CANCELLED";
      actualVisitedAt?: string | null;
      correctionReason?: string | null;
      cancelReasonCode?: string | null;
    };
    if (coordination.status === "CANCELLED") {
      return errorResponse(409, "INVALID_TRANSITION", "취소된 조율에는 결과를 기록할 수 없습니다.");
    }
    const isCorrection = item.result !== "SCHEDULED";
    const fieldErrors: Array<{ field: string; message: string }> = [];
    if (body.result === "COMPLETED" && !body.actualVisitedAt) {
      fieldErrors.push({ field: "actualVisitedAt", message: "실제 방문 시각이 필요합니다." });
    }
    if (
      body.actualVisitedAt &&
      Date.parse(body.actualVisitedAt) > Math.max(Date.parse(NOW), Date.now())
    ) {
      fieldErrors.push({ field: "actualVisitedAt", message: "미래 시각은 입력할 수 없습니다." });
    }
    if (isCorrection && (body.correctionReason ?? "").trim() === "") {
      fieldErrors.push({ field: "correctionReason", message: "정정 사유가 필요합니다." });
    }
    if (fieldErrors.length > 0) return mockErrors.validation(fieldErrors);
    const nextItems = (coordination.scheduleItems ?? []).map((entry) =>
      entry.itemId === item.itemId
        ? {
            ...entry,
            result: body.result,
            resultRecordedAt: NOW,
            correctionCount: isCorrection ? entry.correctionCount + 1 : entry.correctionCount,
          }
        : entry,
    );
    // 집계 상태는 확정 이후 단계에서만 방문 결과로 정해진다. 신청을 받는 중인 조율은 상태를 그대로 둔다.
    const status = [
      "CONFIRMED",
      "RESCHEDULE_REQUIRED",
      "VISIT_COMPLETED",
      "VISIT_INCOMPLETE",
    ].includes(coordination.status)
      ? settledStatus(nextItems, coordination.status)
      : coordination.status;
    bump(coordination, { scheduleItems: nextItems, status });
    if (body.result === "CANCELLED") {
      cancelConfirmedItem(
        coordination.coordinationId,
        item.itemId,
        body.cancelReasonCode ?? "USER_CANCEL",
      );
    } else {
      setMockConfirmedResult(item.itemId, body.result);
    }
    settleCoordination(coordination.coordinationId);
    const history = state.histories[item.itemId] ?? [];
    state.histories = {
      ...state.histories,
      [item.itemId]: [
        ...history,
        {
          historyId: state.nextId++,
          previousResult: isCorrection ? item.result : null,
          newResult: body.result,
          previousActualVisitedAt: null,
          newActualVisitedAt: body.actualVisitedAt ?? null,
          correctionReason: body.correctionReason ?? null,
          effectiveAt: NOW,
          recordedAt: NOW,
          recordedByName: "이중개",
        },
      ],
    };
    return HttpResponse.json({
      itemId: item.itemId,
      coordinationId: coordination.coordinationId,
      result: body.result,
      actualVisitedAt: body.actualVisitedAt ?? null,
      resultRecordedAt: NOW,
      reviewWindowEndsAt: body.result === "COMPLETED" ? "2026-11-24T09:00:00+09:00" : null,
      correctionCount: isCorrection ? item.correctionCount + 1 : item.correctionCount,
      coordinationStatus: findCoordination(params.id)?.status ?? status,
      affectedItems: [],
      updatedAt: NOW,
    });
  }),

  http.get("/api/visit-schedule-items/:itemId/result-history", ({ params }) => {
    const found = locate(params.itemId);
    if (!found) return mockErrors.notFound();
    return HttpResponse.json({ items: state.histories[found.item.itemId] ?? [] });
  }),

  http.post("/api/visit-coordinations/:id/reschedule", async ({ params, request }) => {
    const denied = denyDeputy();
    if (denied) return denied;
    const coordination = findCoordination(params.id);
    if (!coordination) return mockErrors.notFound();
    const stale = versionProblem(request, coordination);
    if (stale) return stale;
    if (coordination.status !== "CONFIRMED") {
      return errorResponse(409, "INVALID_TRANSITION", "지금은 재조율로 전환할 수 없습니다.");
    }
    const body = (await request.json()) as { reason?: string | null };
    const items = coordination.scheduleItems ?? [];
    const affected = items.filter((entry) => entry.result === "SCHEDULED");
    const next = bump(coordination, {
      status: "RESCHEDULE_REQUIRED",
      rescheduleAlert: {
        triggerType: "SCHEDULE_CHANGED",
        reason: body.reason ?? null,
        raisedAt: NOW,
        approvalId: null,
      },
      scheduleItems: items.map((entry) =>
        entry.result === "SCHEDULED" ? { ...entry, state: "RESCHEDULE_REQUIRED" as const } : entry,
      ),
    });
    return HttpResponse.json({
      coordinationId: next.coordinationId,
      status: next.status,
      customerId: next.customerId,
      customerName: next.customerName,
      managerMembershipId: next.managerMembershipId,
      periodStartDate: next.periodStartDate,
      periodEndDate: next.periodEndDate,
      candidateProperties: next.candidateProperties.map((entry) => ({
        candidatePropertyId: entry.candidatePropertyId,
        propertyId: entry.propertyId,
        sortOrder: entry.sortOrder,
      })),
      scheduleItems: (next.scheduleItems ?? []).map((entry) => ({
        itemId: entry.itemId,
        candidatePropertyId: entry.candidatePropertyId,
        scheduledStartAt: entry.scheduledStartAt,
        scheduledEndAt: entry.scheduledEndAt,
        result: entry.result,
        state: entry.state,
      })),
      fixedScheduleItemIds: items
        .filter((entry) => entry.result !== "SCHEDULED")
        .map((entry) => entry.itemId),
      affectedItems: affected.map((entry) => ({
        scheduleItemId: entry.itemId,
        candidatePropertyId: entry.candidatePropertyId,
        state: "RESCHEDULE_REQUIRED",
        reason: body.reason ?? "일정 변경",
      })),
      alternatives: next.alternatives,
      noAlternativeScheduleItemIds: state.noAlternativeItemIds,
      createdAt: next.createdAt,
      updatedAt: next.updatedAt,
      version: next.version,
      officeId: next.officeId,
    });
  }),

  http.post("/api/visit-coordinations/:id/access-revocations", async ({ params, request }) => {
    const denied = denyDeputy();
    if (denied) return denied;
    const coordination = findCoordination(params.id);
    if (!coordination) return mockErrors.notFound();
    const stale = versionProblem(request, coordination);
    if (stale) return stale;
    const body = (await request.json()) as {
      approvalId: number;
      revokedAt: string;
      revocationReason: string;
    };
    if (Date.parse(body.revokedAt) > Date.parse(NOW)) {
      return mockErrors.validation([
        { field: "revokedAt", message: "미래 시각은 입력할 수 없습니다." },
      ]);
    }
    const approval = getMockVisitState().approvals.find(
      (entry) => entry.approvalId === body.approvalId,
    );
    if (!approval || approval.revokedAt) {
      return errorResponse(409, "INVALID_TRANSITION", "이미 철회되었거나 없는 출입승인입니다.");
    }
    setMockVisitState({
      approvals: getMockVisitState().approvals.map((entry) =>
        entry.approvalId === body.approvalId
          ? {
              ...entry,
              revokedAt: body.revokedAt,
              revocationReason: body.revocationReason,
              revocationRecordedAt: NOW,
            }
          : entry,
      ),
    });
    markItemsAffectedByApproval(body.approvalId);
    const next = bump(findCoordination(params.id) ?? coordination, {
      status: "RESCHEDULE_REQUIRED",
      rescheduleAlert: {
        triggerType: "ACCESS_REVOKED",
        reason: body.revocationReason,
        raisedAt: NOW,
        approvalId: body.approvalId,
      },
    });
    return HttpResponse.json({
      approvalId: body.approvalId,
      coordinationId: next.coordinationId,
      officeId: next.officeId,
      revokedAt: body.revokedAt,
      revocationRecordedAt: NOW,
      revokedByUserId: 1,
      status: next.status,
      version: next.version,
    });
  }),

  http.post("/api/visit-coordinations/:id/cancel", async ({ params, request }) => {
    const coordination = findCoordination(params.id);
    if (!coordination) return mockErrors.notFound();
    const stale = versionProblem(request, coordination);
    if (stale) return stale;
    if (["CANCELLED", "VISIT_COMPLETED", "VISIT_INCOMPLETE"].includes(coordination.status)) {
      return errorResponse(409, "INVALID_TRANSITION", "이미 종료된 조율입니다.");
    }
    const items = (coordination.scheduleItems ?? []).map((entry) =>
      entry.result === "SCHEDULED" ? { ...entry, result: "CANCELLED" as const } : entry,
    );
    const anyDone = items.some((entry) => entry.result === "COMPLETED");
    const status = anyDone
      ? "VISIT_COMPLETED"
      : items.some((entry) => entry.result === "NO_SHOW")
        ? "VISIT_INCOMPLETE"
        : "CANCELLED";
    const next = bump(coordination, { status, scheduleItems: items });
    return HttpResponse.json({
      coordinationId: next.coordinationId,
      status: next.status,
      customerId: next.customerId,
      customerName: next.customerName,
      managerMembershipId: next.managerMembershipId,
      periodStartDate: next.periodStartDate,
      periodEndDate: next.periodEndDate,
      candidateProperties: next.candidateProperties.map((entry) => ({
        candidatePropertyId: entry.candidatePropertyId,
        propertyId: entry.propertyId,
        sortOrder: entry.sortOrder,
      })),
      scheduleItems: items.map((entry) => ({
        itemId: entry.itemId,
        candidatePropertyId: entry.candidatePropertyId,
        scheduledStartAt: entry.scheduledStartAt,
        scheduledEndAt: entry.scheduledEndAt,
        result: entry.result,
      })),
      affectedItems: [],
      createdAt: next.createdAt,
      updatedAt: next.updatedAt,
      version: next.version,
      officeId: next.officeId,
    });
  }),

  http.post("/api/visit-coordinations/:id/clone", async ({ params, request }) => {
    const coordination = findCoordination(params.id);
    if (!coordination) return mockErrors.notFound();
    if (coordination.status !== "CANCELLED") {
      return errorResponse(409, "INVALID_TRANSITION", "취소된 조율만 복제할 수 있습니다.");
    }
    const body = (await request.json()) as { periodStartDate: string; periodEndDate: string };
    if (body.periodEndDate < body.periodStartDate) {
      return mockErrors.validation([
        { field: "periodEndDate", message: "종료일은 시작일보다 앞설 수 없습니다." },
      ]);
    }
    const visit = getMockVisitState();
    const coordinationId = visit.nextId;
    const created: MockCoordination = {
      ...coordination,
      coordinationId,
      status: "TIME_COLLECTING",
      periodStartDate: body.periodStartDate,
      periodEndDate: body.periodEndDate,
      scheduleItems: [],
      alternatives: [],
      rescheduleAlert: null,
      customerLink: null,
      customerTimeSlots: [],
      customerRespondedAt: null,
      confirmedScheduleVersion: null,
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    };
    setMockVisitState({
      nextId: visit.nextId + 1,
      coordinations: [created, ...visit.coordinations],
    });
    return HttpResponse.json(
      {
        coordinationId,
        status: created.status,
        candidateProperties: created.candidateProperties.map((entry) => ({
          candidatePropertyId: entry.candidatePropertyId,
          propertyId: entry.propertyId,
          sortOrder: entry.sortOrder,
        })),
        officeId: created.officeId,
        createdAt: NOW,
        updatedAt: NOW,
        version: 1,
      },
      { status: 201 },
    );
  }),

  http.get("/api/visit-coordinations/:id/confirmation-messages", ({ params }) => {
    const coordination = findCoordination(params.id);
    if (!coordination) return mockErrors.notFound();
    if (coordination.confirmedScheduleVersion === null) {
      return errorResponse(409, "INVALID_TRANSITION", "확정된 일정이 없습니다.");
    }
    if (
      coordination.status !== "FINAL_CONFIRMATION_REQUIRED" &&
      coordination.status !== "APPLYING" &&
      coordination.status !== "CONFIRMED" &&
      coordination.status !== "VISIT_COMPLETED" &&
      coordination.status !== "VISIT_INCOMPLETE"
    ) {
      return errorResponse(
        409,
        "INVALID_TRANSITION",
        "지금 상태에서는 확정 안내를 만들 수 없습니다.",
      );
    }
    if (
      coordination.status === "FINAL_CONFIRMATION_REQUIRED" ||
      coordination.status === "APPLYING"
    ) {
      return HttpResponse.json({
        scheduleVersion: coordination.confirmedScheduleVersion,
        available: false,
        unavailableReason: "NOT_ALL_CONFIRMED",
        customerMessage: null,
        approverMessages: [],
      });
    }
    return HttpResponse.json({
      scheduleVersion: coordination.confirmedScheduleVersion,
      available: true,
      unavailableReason: null,
      customerMessage:
        process.env.NEXT_PUBLIC_DEMO_MODE === "enabled"
          ? demoCustomerMessage(coordination)
          : "11월 12일 오전 10시에 국민대 앞 아파트를 방문합니다.",
      approverMessages: coordination.candidateProperties
        .filter((entry) => !entry.crossOffice)
        .map((entry) => ({
          candidatePropertyId: entry.candidatePropertyId,
          approvalId: 7001,
          // 시연 빌드는 후보 매물의 실제 승인자 이름을 안내문에 쓴다.
          approverName:
            (process.env.NEXT_PUBLIC_DEMO_MODE === "enabled"
              ? getMockVisitState().approvals.find((a) => a.approvalId === entry.approvalId)
                  ?.approverName
              : undefined) ?? "박소유",
          message:
            process.env.NEXT_PUBLIC_DEMO_MODE === "enabled"
              ? demoApproverMessage(coordination, entry)
              : `${entry.propertyName} 방문 일정을 안내드립니다.`,
        })),
    });
  }),

  http.get("/api/visit-coordinations/:id/confirmation-deliveries", ({ params }) => {
    if (!findCoordination(params.id)) return mockErrors.notFound();
    return HttpResponse.json({ items: state.deliveries });
  }),

  http.post("/api/visit-coordinations/:id/confirmation-deliveries", async ({ params, request }) => {
    const coordination = findCoordination(params.id);
    if (!coordination) return mockErrors.notFound();
    const body = (await request.json()) as {
      recipientType: "CUSTOMER" | "APPROVER";
      scheduleVersion: number;
      delivered: boolean;
      channel?: string | null;
      deliveredAt?: string | null;
      candidatePropertyId?: number | null;
    };
    const target = coordination.candidateProperties.find(
      (entry) => entry.candidatePropertyId === body.candidatePropertyId,
    );
    if (body.recipientType === "APPROVER" && target?.crossOffice) {
      return errorResponse(
        409,
        "INVALID_TRANSITION",
        "허용받은 매물은 승인자 전달 기록을 받지 않습니다.",
      );
    }
    const delivery: MockDelivery = {
      deliveryId: state.nextId++,
      scheduleVersion: body.scheduleVersion,
      recipientType: body.recipientType,
      candidatePropertyId: body.candidatePropertyId ?? null,
      delivered: body.delivered,
      channel: body.channel ?? null,
      deliveredAt: body.deliveredAt ?? null,
      createdAt: NOW,
    };
    state.deliveries = [...state.deliveries, delivery];
    return HttpResponse.json(
      {
        ...delivery,
        coordinationId: coordination.coordinationId,
        officeId: coordination.officeId,
        version: 1,
      },
      { status: 201 },
    );
  }),

  http.get("/api/visit-schedule-items/:itemId/assistant-notices", ({ params }) => {
    const found = locate(params.itemId);
    if (!found) return mockErrors.notFound();
    return HttpResponse.json({
      items: state.notices.filter((entry) => entry.scheduleItemId === found.item.itemId),
      requiredRecipients: state.requiredRecipients,
    });
  }),

  http.post("/api/visit-schedule-items/:itemId/assistant-notice", async ({ params, request }) => {
    const found = locate(params.itemId);
    if (!found) return mockErrors.notFound();
    const body = (await request.json()) as {
      recipientType: string;
      recipientName: string;
      noticeMethod: string;
      notifiedAt?: string | null;
      missingExceptionReason?: string | null;
      followupAction?: string | null;
    };
    const hasTime = Boolean(body.notifiedAt);
    const hasReason = Boolean(body.missingExceptionReason);
    if (hasTime === hasReason) {
      return mockErrors.validation([
        { field: "notifiedAt", message: "실제 시각과 예외 사유 중 하나만 입력해 주세요." },
      ]);
    }
    const notice: MockNotice = {
      noticeId: state.nextId++,
      scheduleItemId: found.item.itemId,
      recipientType: body.recipientType,
      recipientName: body.recipientName,
      noticeMethod: body.noticeMethod,
      notifiedAt: body.notifiedAt ?? null,
      missingExceptionReason: body.missingExceptionReason ?? null,
      followupAction: body.followupAction ?? null,
      recordedAfterTheFact: false,
      confirmedAt: null,
    };
    state.notices = [...state.notices, notice];
    state.requiredRecipients = state.requiredRecipients.map((entry) =>
      entry.recipientType === body.recipientType ? { ...entry, recorded: true } : entry,
    );
    return HttpResponse.json(
      { ...notice, recordedAt: NOW, recordedByMembershipId: 3 },
      { status: 201 },
    );
  }),

  http.post("/api/visit-assistant-notices/:noticeId/confirm", async ({ params, request }) => {
    if (getMockVisitState().callerRole === "DEPUTY") return mockErrors.forbidden();
    const notice = state.notices.find((entry) => String(entry.noticeId) === params.noticeId);
    if (!notice) return mockErrors.notFound();
    if (notice.confirmedAt) {
      return errorResponse(409, "INVALID_TRANSITION", "이미 확인한 고지입니다.");
    }
    const body = (await request.json().catch(() => ({}))) as {
      supervisorAdditionalNotice?: string;
    };
    state.notices = state.notices.map((entry) =>
      entry.noticeId === notice.noticeId ? { ...entry, confirmedAt: NOW } : entry,
    );
    return HttpResponse.json({
      ...notice,
      recordedAt: NOW,
      recordedByMembershipId: 3,
      confirmedByMembershipId: 1,
      confirmedAt: NOW,
      supervisorAdditionalNotice: body.supervisorAdditionalNotice ?? null,
      supervisorAdditionalNoticedAt: body.supervisorAdditionalNotice ? NOW : null,
    });
  }),

  http.get("/api/visit-assistant-notices", ({ request }) => {
    if (getMockVisitState().callerRole !== "OWNER") return mockErrors.forbidden();
    const rows = state.notices.map((entry) => ({
      noticeId: entry.noticeId,
      scheduleItemId: entry.scheduleItemId,
      assistantMembershipId: 3,
      recipientType: entry.recipientType,
      notifiedAt: entry.notifiedAt,
      recordedAfterTheFact: entry.recordedAfterTheFact,
      confirmedAt: entry.confirmedAt,
    }));
    return HttpResponse.json(pageOf(rows, new URL(request.url)));
  }),

  http.get("/api/public/customer-visit-links/portal", () =>
    HttpResponse.json({ available: false, verified: false, items: [] }),
  ),

  http.get("/api/public/customer-visit-links/portal/requests/:coordinationId", () =>
    errorResponse(404, "PUBLIC_LINK_NOT_FOUND", "본인 확인이 필요합니다."),
  ),

  http.get("/api/public/customer-visit-links/portal/requests/:coordinationId/reusable-times", () =>
    errorResponse(404, "PUBLIC_LINK_NOT_FOUND", "본인 확인이 필요합니다."),
  ),

  http.post(
    "/api/public/customer-visit-links/portal/requests/:coordinationId/available-times",
    () => errorResponse(404, "PUBLIC_LINK_NOT_FOUND", "본인 확인이 필요합니다."),
  ),

  http.post(
    "/api/public/customer-visit-links/portal/logout",
    () => new HttpResponse(null, { status: 204 }),
  ),

  http.get("/api/public/customer-visit-links/:token/portal", () =>
    errorResponse(404, "PUBLIC_LINK_NOT_FOUND", "본인 확인이 필요합니다."),
  ),
  http.get("/api/public/customer-visit-links/portal/preferences", () =>
    errorResponse(404, "PUBLIC_LINK_NOT_FOUND", "본인 확인이 필요합니다."),
  ),
  http.get("/api/public/customer-visit-links/:token/portal/preferences", () =>
    errorResponse(404, "PUBLIC_LINK_NOT_FOUND", "본인 확인이 필요합니다."),
  ),
  http.post(
    "/api/public/customer-visit-links/:token/portal/logout",
    () => new HttpResponse(null, { status: 204 }),
  ),

  http.get("/api/public/customer-visit-links/:token", ({ params }) => {
    const issued = issuedCoordination(params.token);
    if (issued) {
      return HttpResponse.json({
        ...state.customerLink,
        candidateWindow: { startDate: issued.periodStartDate, endDate: issued.periodEndDate },
        candidateProperties: issued.candidateProperties.map((entry) => ({
          candidatePropertyId: entry.candidatePropertyId,
          displayName: entry.propertyName,
          district: "성북구",
        })),
        coordinationStatus: issued.status,
        responseVersion: issued.customerLink?.responseVersion ?? 0,
        submittedTimeSlots: issued.customerTimeSlots,
      });
    }
    if (params.token === MOCK_CUSTOMER_EXPIRED_TOKEN) {
      return errorResponse(404, "PUBLIC_LINK_EXPIRED", "링크가 만료되었습니다.");
    }
    if (params.token !== MOCK_CUSTOMER_TOKEN) {
      return errorResponse(404, "PUBLIC_LINK_NOT_FOUND", "링크를 찾을 수 없습니다.");
    }
    return HttpResponse.json({
      ...state.customerLink,
      submittedTimeSlots: state.customerSubmitted,
    });
  }),

  http.get("/api/public/customer-visit-links/:token/reusable-times", () =>
    HttpResponse.json({ timeSlots: [] }),
  ),

  http.post(
    "/api/public/customer-visit-links/:token/reusable-times",
    async ({ params, request }) => {
      const body = (await request.json()) as { previousToken?: string };
      if (
        params.token !== MOCK_CUSTOMER_TOKEN ||
        body.previousToken !== MOCK_PREVIOUS_CUSTOMER_TOKEN
      ) {
        return errorResponse(404, "PUBLIC_LINK_NOT_FOUND", "링크를 찾을 수 없습니다.");
      }
      return HttpResponse.json({
        timeSlots: [
          {
            startsAt: "2026-11-12T10:00:00+09:00",
            endsAt: "2026-11-12T11:00:00+09:00",
          },
        ],
      });
    },
  ),

  http.post(
    "/api/public/customer-visit-links/:token/available-times",
    async ({ params, request }) => {
      const issued = issuedCoordination(params.token);
      if (issued) return submitIssuedTimes(issued, await request.json());
      if (params.token !== MOCK_CUSTOMER_TOKEN) {
        return errorResponse(404, "PUBLIC_LINK_NOT_FOUND", "링크를 찾을 수 없습니다.");
      }
      const body = (await request.json()) as {
        timeSlots: Array<{ startsAt: string; endsAt: string }>;
        acknowledgedNoticeVersion: string;
      };
      if (body.acknowledgedNoticeVersion !== state.customerLink.privacyNotice.noticeVersion) {
        return errorResponse(409, "NOTICE_VERSION_CHANGED", "개인정보 안내가 바뀌었습니다.");
      }
      // 빈 목록은 제출 취소다(백엔드 PublicCustomerLinkSubmitService).
      state.customerSubmitted = body.timeSlots;
      state.customerLink = {
        ...state.customerLink,
        responseVersion: state.customerLink.responseVersion + 1,
      };
      return HttpResponse.json({
        coordinationId: 801,
        responseVersion: state.customerLink.responseVersion,
        submittedAt: NOW,
      });
    },
  ),

  http.get("/api/public/customer-visit-links/:token/confirmed", ({ params }) => {
    if (params.token !== MOCK_CUSTOMER_TOKEN) {
      return errorResponse(404, "PUBLIC_LINK_NOT_FOUND", "링크를 찾을 수 없습니다.");
    }
    if (state.customerConfirmed === "NONE") {
      return errorResponse(404, "RESOURCE_NOT_FOUND", "확정된 일정이 없습니다.");
    }
    return HttpResponse.json(state.customerConfirmed);
  }),
];

// 시연 빌드의 확정 안내문: 디자인 견본과 같은 형식으로 실제 일정에서 만든다.
type DemoCoordination = NonNullable<ReturnType<typeof findCoordination>>;

function demoClock(iso: string): string {
  const shifted = new Date(Date.parse(iso) + 9 * 60 * 60 * 1000).toISOString();
  return shifted.slice(11, 16);
}

function demoMonthDay(iso: string): string {
  const shifted = new Date(Date.parse(iso) + 9 * 60 * 60 * 1000).toISOString();
  return `${Number(shifted.slice(5, 7))}월 ${Number(shifted.slice(8, 10))}일`;
}

function demoRange(startAt: string, endAt: string | null | undefined): string {
  const end = endAt ? `-${demoClock(endAt)}` : "";
  return `${demoMonthDay(startAt)} ${demoClock(startAt)}${end}`;
}

function demoCustomerMessage(coordination: DemoCoordination): string {
  const lines = (coordination.scheduleItems ?? []).flatMap((item, index) => {
    const candidate = coordination.candidateProperties.find(
      (entry) => entry.candidatePropertyId === item.candidatePropertyId,
    );
    if (!candidate || !item.scheduledStartAt) return [];
    return [
      `${index + 1}. ${demoRange(item.scheduledStartAt, item.scheduledEndAt)} ${candidate.propertyName} (${candidate.propertyAddress})`,
    ];
  });
  return ["방문 일정 안내", ...lines, `담당 ${coordination.managerName}`].join("\n");
}

function demoApproverMessage(
  coordination: DemoCoordination,
  entry: DemoCoordination["candidateProperties"][number],
): string {
  const item = (coordination.scheduleItems ?? []).find(
    (scheduled) => scheduled.candidatePropertyId === entry.candidatePropertyId,
  );
  const when = item?.scheduledStartAt
    ? `: ${demoRange(item.scheduledStartAt, item.scheduledEndAt)}`
    : "";
  return `${entry.propertyName} 방문 시각 안내${when}`;
}

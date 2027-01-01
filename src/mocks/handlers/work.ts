import { http, HttpResponse } from "msw";
import type { TaskSliceParams } from "@/features/home/api/home.api";
import type { HomeSummary } from "@/features/home/api/wire";
import type {
  HomeSummaryResponse,
  MonthlySettlementResponse,
  NotificationListResponse,
  TaskListResponse,
} from "@/lib/api/contracts/work.schema";
import { isPageSize } from "@/lib/api/contracts/pagination";
import { errorResponse, mockErrors } from "../error-responses";
import { getMockCustomerState, setMockCustomerState } from "./customer";
import { mockForwardSlice } from "../slice-cursor";
import { getMockOfficeState } from "./office";
import { getMockPropertyState } from "./property";
import { hasMockWorkFeature } from "./work-features";

const NOW = "2026-11-10T09:00:00+09:00";

export type MockTask = TaskListResponse["items"][number] & {
  taskKind?: string | null;
  importance?: string | null;
};
export type MockNotification = NotificationListResponse["items"][number];
export type MockWorkRole = "OWNER" | "AGENT" | "DEPUTY";
type StatusCount = HomeSummaryResponse["coordinationStatusCounts"][number];

export type MockMemo = {
  content: string | null;
  version: number;
  updatedByMemberName: string | null;
  updatedAt: string | null;
};

/** 업무 담당을 정한 마지막 동작(백엔드 work_assignment_event의 최신 행). */
export type MockTaskAssignment = {
  action: "ASSIGN" | "HANDOVER" | "RECALL" | "CLAIM";
  actorId: number;
  fromId: number | null;
  toId: number;
  /** 배정이 이어진 업무의 처음 담당자. 이력을 남길 때 정한다. */
  originId: number | null;
};

/** 맡을 사람을 구하려고 올린 업무. claimedBy가 없으면 아직 아무도 맡지 않았다. */
export type MockOpenTask = { openedBy: number; claimedBy: number | null; openedAt: string };

export type WorkMockState = {
  callerRole: MockWorkRole;
  callerMembershipId: number;
  tasks: MockTask[];
  /** 공유 업무의 참여자 번호. 업무 번호가 있고 참여자가 한 명이라도 있으면 공유 업무다. */
  taskShares: Record<number, number[]>;
  taskAssignments: Record<number, MockTaskAssignment>;
  openTasks: Record<number, MockOpenTask>;
  notifications: MockNotification[];
  todayVisits: HomeSummaryResponse["todayScheduledVisits"];
  followupTasks: HomeSummary["openFollowupTasks"];
  statusCounts: StatusCount[];
  leaseExpiringCount: number;
  unreadVisitRequestNoticeCount: number;
  visitRequestSummary: {
    pendingCount: number;
    revalidationFailedCount: number;
    timeClosedCount: number;
  };
  calendarDays: HomeSummaryResponse["calendarDays"];
  /** 시연 데이터 전용. 있으면 달력 날짜별 방문을 오늘 방문 대신 이 목록에서 찾는다. */
  calendarVisits?: Array<HomeSummaryResponse["todayScheduledVisits"][number] & { status?: string }>;
  officeCreatedYearMonth: string;
  settlement: Partial<MonthlySettlementResponse>;
  /** 시연 데이터 전용. 있으면 월별 정산 값을 이 함수 결과로 덮어쓴다. */
  settlementOverride?: (yearMonth: string) => Partial<MonthlySettlementResponse>;
  /** 시연 데이터 전용. 있으면 정산 지표 상세 행을 이 함수 결과로 대신한다. */
  detailRowsOverride?: (metric: string, yearMonth: string) => Record<string, unknown>[];
  memos: Record<string, MockMemo>;
  nextId: number;
};

export const MOCK_STATUS_ORDER = [
  "TIME_COLLECTING",
  "COORDINATABLE",
  "FINAL_CONFIRMATION_REQUIRED",
  "APPLYING",
  "CONFIRMED",
  "RESCHEDULE_REQUIRED",
  "VISIT_COMPLETED",
  "VISIT_INCOMPLETE",
  "CANCELLED",
] as const;

export function buildMockTask(partial: Partial<MockTask> & Pick<MockTask, "taskId">): MockTask {
  return {
    assigneeMembershipId: 2,
    assigneeName: "이중개",
    dueDate: todayKst(),
    title: "업무",
    status: "TODO",
    sourceType: "MANUAL",
    dueTime: null,
    relatedCustomerId: null,
    relatedCustomerName: null,
    relatedPropertyId: null,
    relatedPropertyName: null,
    memo: null,
    completedAt: null,
    officeId: 12,
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
    ...partial,
  };
}

export function buildMockNotification(
  partial: Partial<MockNotification> & Pick<MockNotification, "notificationId">,
): MockNotification {
  return {
    type: "VISIT_CONFIRMED",
    message: "방문 일정이 확정되었습니다.",
    read: false,
    targetType: "VISIT_COORDINATION",
    targetId: 801,
    createdAt: NOW,
    ...partial,
  };
}

/**
 * 업무 담당자 이름은 서버가 구성원에서 읽어 돌려준다. 모의 서버도 구성원 목록 응답과 같은
 * 구성원 상태(office 핸들러, 시연 데이터 포함)에서 읽는다. 상태에 없는 번호는 fallback을 쓴다.
 */
export function mockMemberName(membershipId: number, fallback: string): string {
  const found = getMockOfficeState().members.find((item) => item.membershipId === membershipId);
  return found?.displayName ?? fallback;
}

function todayKst(): string {
  return new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
}

function currentMonthKst(): string {
  return todayKst().slice(0, 7);
}

function initialState(): WorkMockState {
  return {
    callerRole: "OWNER",
    callerMembershipId: 2,
    tasks: [buildMockTask({ taskId: 6001, title: "방문 안내 문자 확인", dueDate: todayKst() })],
    taskShares: {},
    taskAssignments: {},
    openTasks: {},
    notifications: [
      buildMockNotification({ notificationId: 9001 }),
      buildMockNotification({
        notificationId: 9002,
        type: "PAYMENT",
        message: "결제가 완료되었습니다.",
        read: true,
        targetType: "SUBSCRIPTION",
        targetId: null,
      }),
    ],
    todayVisits: [
      {
        scheduleItemId: 5001,
        coordinationId: 801,
        scheduledStartAt: "2026-11-10T14:00:00+09:00",
        propertyAddress: "서울특별시 성북구 정릉로 77",
        customerName: "김수요",
      },
    ],
    followupTasks: [
      { taskId: 7001, title: "전세 계약 D-90 후속업무", dueDate: "2026-12-01", contractId: 601 },
    ],
    statusCounts: MOCK_STATUS_ORDER.map((status) => ({
      status,
      count: status === "COORDINATABLE" ? 1 : 0,
    })),
    leaseExpiringCount: 2,
    unreadVisitRequestNoticeCount: 0,
    visitRequestSummary: { pendingCount: 0, revalidationFailedCount: 0, timeClosedCount: 0 },
    calendarDays: [{ date: todayKst(), visitCount: 1, taskCount: 1 }],
    officeCreatedYearMonth: "2026-08",
    settlement: {},
    memos: {},
    nextId: 6100,
  };
}

let state = initialState();

/** 계약에서 만든 D-90 후속업무를 홈의 후속업무와 만기 임박 계약 수에 반영한다. */
export function addMockFollowupTask(task: {
  taskId: number;
  dueDate: string;
  contractId: number;
}): void {
  state.followupTasks = [...state.followupTasks, { ...task, title: "임대 만기 D-90 후속업무" }];
  state.leaseExpiringCount += 1;
}

/** 후속업무를 제출하면 홈의 미제출 후속업무에서 빠진다. */
export function removeMockFollowupTask(taskId: number): void {
  state.followupTasks = state.followupTasks.filter((task) => task.taskId !== taskId);
}

/**
 * 체결 계약에서 나오는 자동 업무. 잔금 예정일이 있으면 잔금 예정 업무를, 전세·월세의 만기가 오늘부터 90일 안이면
 * 임대 만기 업무를 계약마다 하나씩 둔다. 이미 있는 업무는 다시 만들지 않는다.
 */
export function addMockContractTasks(contract: {
  contractId: number;
  propertyId: number;
  managingMembershipId: number;
  balanceDueDate: string | null;
  maturityDate: string | null;
}): void {
  const property = getMockPropertyState().properties.find(
    (item) => item.propertyId === contract.propertyId,
  );
  const name = property?.name ?? "";
  const add = (
    sourceType: "CONTRACT_BALANCE" | "CONTRACT_MATURITY",
    prefix: string,
    due: string,
  ) => {
    if (
      state.tasks.some(
        (task) => task.sourceType === sourceType && task.sourceId === contract.contractId,
      )
    ) {
      return;
    }
    state.tasks = [
      ...state.tasks,
      buildMockTask({
        taskId: state.nextId++,
        title: `${prefix}${name}`,
        dueDate: due,
        sourceType,
        sourceId: contract.contractId,
        assigneeMembershipId: contract.managingMembershipId,
        relatedPropertyId: contract.propertyId,
        relatedPropertyName: name || null,
      }),
    ];
  };
  if (contract.balanceDueDate) add("CONTRACT_BALANCE", "잔금 예정 · ", contract.balanceDueDate);
  if (contract.maturityDate) add("CONTRACT_MATURITY", "임대 만기 · ", contract.maturityDate);
}

/** 고객 상세는 관련 업무를 함께 돌려주므로 고객을 고른 업무를 그 고객에도 이어 둔다. */
function linkTaskToCustomer(customerId: number | null | undefined, task: MockTask): void {
  if (!customerId) return;
  const { taskId, title, dueDate } = task;
  setMockCustomerState({
    customers: getMockCustomerState().customers.map((customer) =>
      customer.customerId === customerId
        ? { ...customer, tasks: [...customer.tasks, { taskId, title, dueDate, status: "TODO" }] }
        : customer,
    ),
  });
}

export function resetMockWorkState(): void {
  state = initialState();
}

export function getMockWorkState(): WorkMockState {
  return state;
}

export function setMockWorkState(partial: Partial<WorkMockState>): void {
  state = { ...state, ...partial };
}

function isOverdue(task: MockTask): boolean {
  return task.status === "TODO" && task.dueDate < todayKst();
}

/**
 * 백엔드 IfMatchVersion.parse와 같다. 비었으면 REQUIRED, 큰따옴표로 감싼 값은 벗기고,
 * 십진수가 아니면 INVALID_FORMAT, 1 미만이면 OUT_OF_RANGE로 400을 돌려준다.
 */
export function parseIfMatch(header: string | null): number | Response {
  const fail = (code: "REQUIRED" | "INVALID_FORMAT" | "OUT_OF_RANGE", message: string) =>
    mockErrors.validation([{ field: "If-Match", code, message }]);
  if (header === null || header.trim() === "") {
    return fail("REQUIRED", "If-Match 헤더에 현재 version을 보내야 합니다.");
  }
  let value = header.trim();
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    value = value.slice(1, -1);
  }
  if (!/^[+-]?\d+$/.test(value)) return fail("INVALID_FORMAT", "If-Match 값은 십진수여야 합니다.");
  const parsed = Number(value);
  if (parsed < 1) return fail("OUT_OF_RANGE", "If-Match 값은 1 이상의 십진수여야 합니다.");
  return parsed;
}

/**
 * 담당자는 같은 사무소의 승인된 구성원이어야 한다(백엔드 validateReferences).
 * 호출한 본인은 항상 승인된 구성원이므로, 구성원 목록 모의에 없더라도 허용한다.
 */
function isApprovedAssignee(membershipId: number): boolean {
  if (membershipId === state.callerMembershipId) return true;
  return getMockOfficeState().members.some(
    (item) => item.membershipId === membershipId && item.status === "APPROVED",
  );
}

function notApprovedAssignee() {
  return mockErrors.validation([
    {
      field: "assigneeMembershipId",
      code: "INVALID_VALUE",
      message: "같은 사무소의 승인된 구성원이어야 합니다.",
    },
  ]);
}

/** 백엔드처럼 존재하지만 이 계정에게 보이지 않는 업무는 404가 아니라 403으로 답하게 한다. */
function findForWrite(taskId: string | readonly string[] | undefined) {
  const exists = state.tasks.find((task) => String(task.taskId) === taskId);
  if (!exists) return { error: mockErrors.notFound() } as const;
  const visible = visibleTasks().find((task) => task === exists);
  if (!visible) return { error: mockErrors.forbidden() } as const;
  return { found: visible } as const;
}

/** 업무 목록 한 줄의 배정·공유 정보. 중개보조원에게는 배정자와 원래 담당자를 가린다. */
function scopeFields(task: MockTask) {
  const shared = (state.taskShares[task.taskId] ?? []).length > 0;
  const last = state.taskAssignments[task.taskId];
  const isCurrent = last !== undefined && last.toId === task.assigneeMembershipId;
  const isAssigned = isCurrent && last.actorId !== task.assigneeMembershipId;
  const shown = isCurrent && state.callerRole !== "DEPUTY" ? last : undefined;
  const origin = shown && shown.originId !== task.assigneeMembershipId ? shown.originId : null;
  return {
    scope: shared ? "SHARED" : isAssigned ? "ASSIGNED" : "PERSONAL",
    shared,
    claimed: isCurrent && last.action === "CLAIM",
    assignedByMembershipId: shown?.actorId ?? null,
    assignedByName: shown ? mockMemberName(shown.actorId, "이전 구성원") : null,
    assignedAt: shown ? NOW : null,
    originMembershipId: origin,
    originName: origin === null ? null : mockMemberName(origin, "이전 구성원"),
  };
}

/** 올린 뒤에 공유하거나 다른 길로 담당자를 바꾸면 백엔드처럼 더는 올린 업무가 아니다. */
export function currentMockOpenTask(task: MockTask): MockOpenTask | null {
  const open = state.openTasks[task.taskId];
  if (!open || (state.taskShares[task.taskId] ?? []).length > 0) return null;
  return task.assigneeMembershipId === (open.claimedBy ?? open.openedBy) ? open : null;
}

function openTaskField(task: MockTask) {
  const open = currentMockOpenTask(task);
  if (!open) return null;
  return {
    state: open.claimedBy === null ? "WAITING" : "CLAIMED",
    openedByMembershipId: open.openedBy,
    openedByName: mockMemberName(open.openedBy, "이전 구성원"),
    claimedByMembershipId: open.claimedBy,
    claimedByName: open.claimedBy === null ? null : mockMemberName(open.claimedBy, "이전 구성원"),
  };
}

/** 담당이 바뀌면 배정 이력을 남긴다. */
export function recordMockAssignment(
  taskId: number,
  assignment: Omit<MockTaskAssignment, "originId">,
): void {
  const before = state.taskAssignments[taskId];
  const originId =
    before !== undefined && before.toId === assignment.fromId ? before.originId : assignment.fromId;
  state.taskAssignments = { ...state.taskAssignments, [taskId]: { ...assignment, originId } };
}

export function visibleMockTasks(): MockTask[] {
  return visibleTasks();
}

function visibleTasks(): MockTask[] {
  if (state.callerRole !== "DEPUTY") return state.tasks;
  // 백엔드처럼 중개보조원에게는 계약 자동 업무를 보여주지 않는다(TaskRepository excludeContract).
  return state.tasks.filter(
    (task) =>
      task.assigneeMembershipId === state.callerMembershipId &&
      !task.sourceType.startsWith("CONTRACT_"),
  );
}

/** 업무 목록과 상세 조건 목록이 같은 뜻으로 쓰는 조건. */
function matchingTasks(criteria: {
  status?: string;
  assigneeMembershipId?: number;
  q?: string;
  view?: string;
  participantMembershipId?: number;
}) {
  const { status, assigneeMembershipId: assignee, q, view } = criteria;
  const participant = criteria.participantMembershipId;
  return (
    visibleTasks()
      .filter((task) => !status || status.split(",").includes(task.status))
      .filter((task) => assignee === undefined || task.assigneeMembershipId === assignee)
      .filter((task) => !q || `${task.title}\n${task.memo ?? ""}`.includes(q))
      .map((task) => ({ ...task, ...scopeFields(task), openTask: openTaskField(task) }))
      .filter((task) => view === undefined || task.scope === view)
      // 백엔드처럼 참여자 조건은 공유 업무에서만 쓴다.
      .filter(
        (task) =>
          view !== "SHARED" ||
          participant === undefined ||
          (state.taskShares[task.taskId] ?? []).includes(participant),
      )
  );
}

export function paged<T>(items: T[], url: URL) {
  const size = Number(url.searchParams.get("size") ?? 25);
  const page = Number(url.searchParams.get("page") ?? 0);
  return {
    items: items.slice(page * size, page * size + size),
    page,
    size,
    totalElements: items.length,
  };
}

function settlementFor(yearMonth: string): MonthlySettlementResponse {
  return {
    yearMonth,
    isFinalized: yearMonth < currentMonthKst(),
    propertyCountTotal: 12,
    customerCountTotal: 30,
    propertyCountNew: 3,
    customerCountNew: 5,
    firstInquiryCount: 4,
    visitCompletedCount: 7,
    visitCompletedPropertyCount: 5,
    coordinationEndedCount: 4,
    coordinationVisitCompletedCount: 3,
    coordinationVisitIncompleteCount: 1,
    contractSignedCount: 2,
    contractSignedPropertyCount: 2,
    leaseMaturityCount: 1,
    leaseMaturityPropertyCount: 1,
    agreedFeeTotal: 3_000_000,
    actualFeeReceivedTotal: 2_500_000,
    outstandingAmount: 500_000,
    overcollectedAmount: 0,
    propertyCountNewMigrated: 1,
    customerCountNewMigrated: 2,
    agreedFeeUndatedCount: 0,
    asOf: NOW,
    ...state.settlement,
    ...state.settlementOverride?.(yearMonth),
  };
}

function monthProblem(yearMonth: string | readonly string[] | undefined) {
  const value = String(yearMonth);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    return mockErrors.validation([{ field: "yearMonth", message: "형식이 올바르지 않습니다." }]);
  }
  if (value > currentMonthKst() || value < state.officeCreatedYearMonth) {
    return mockErrors.validation([
      { field: "yearMonth", code: "OUT_OF_RANGE", message: "조회할 수 없는 월입니다." },
    ]);
  }
  return null;
}

const SENSITIVE = /\d{6}-?[1-4]\d{6}/;

/** 서버처럼 숫자 매개변수는 숫자만 받는다. 빈 문자열이나 소수는 NaN이 되어 400으로 간다. */
function wholeNumber(value: string): number {
  return /^-?\d+$/.test(value) ? Number(value) : Number.NaN;
}

/** 서버의 방문 정렬 계약: 예정 시작 시각, 일정 항목 id 순. */
function byVisitOrder(
  a: { scheduledStartAt: string; scheduleItemId: number },
  b: { scheduledStartAt: string; scheduleItemId: number },
) {
  return (
    Date.parse(a.scheduledStartAt) - Date.parse(b.scheduledStartAt) ||
    a.scheduleItemId - b.scheduleItemId
  );
}

export const workHandlers = [
  http.get("/api/home/calendar", ({ request }) => {
    const date = new URL(request.url).searchParams.get("date") ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
      return mockErrors.validation([{ field: "date", message: "날짜를 입력해 주세요." }]);

    // 실제 서버처럼 visitLimit(1~100)과 visitOffset(0 이상, visitLimit과 함께)으로 그날 방문을 나눠 준다.
    const params = new URL(request.url).searchParams;
    const limitParam = params.get("visitLimit");
    const offsetParam = params.get("visitOffset");
    const limit = limitParam === null ? null : wholeNumber(limitParam);
    const offset = offsetParam === null ? 0 : wholeNumber(offsetParam);
    if (
      (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > 100)) ||
      (offsetParam !== null && (limit === null || !Number.isInteger(offset) || offset < 0))
    ) {
      return mockErrors.validation([
        { field: "visitLimit", message: "visitLimit는 1~100, visitOffset은 0 이상이어야 합니다." },
      ]);
    }
    const monthDays = state.calendarDays.filter((day) => day.date.slice(0, 7) === date.slice(0, 7));
    const dayVisits = (state.calendarVisits ?? state.todayVisits).flatMap((visit) => {
      const start = Date.parse(visit.scheduledStartAt);
      if (new Date(start + 9 * 3_600_000).toISOString().slice(0, 10) !== date) return [];
      return [
        {
          scheduleItemId: visit.scheduleItemId,
          coordinationId: visit.coordinationId,
          scheduledStartAt: visit.scheduledStartAt,
          scheduledEndAt: new Date(start + 30 * 60_000).toISOString(),
          propertyName:
            getMockPropertyState().properties.find(
              (property) => property.address === visit.propertyAddress,
            )?.name ?? null,
          status: ("status" in visit && visit.status) || "CONFIRMED",
        },
      ];
    });
    const tasks = visibleTasks()
      .filter((task) => task.dueDate === date && task.status === "TODO")
      .map(({ taskId, title, dueDate, dueTime, sourceType, sourceId }) => ({
        taskId,
        title,
        dueDate,
        dueTime: dueTime ?? null,
        sourceType,
        sourceId: sourceId ?? null,
      }));
    dayVisits.sort(byVisitOrder);
    const visits = limit === null ? dayVisits : dayVisits.slice(offset, offset + limit);
    return HttpResponse.json({ date, monthDays, visits, visitTotal: dayVisits.length, tasks });
  }),
  http.get("/api/home", ({ request }) => {
    const tasks = visibleTasks().filter((task) => task.status === "TODO");
    const deputy = state.callerRole === "DEPUTY";
    // 실제 서버처럼 todayVisitLimit(1~100)만큼 앞쪽 방문만 주고, 전체 건수는 따로 준다.
    const limitParam = new URL(request.url).searchParams.get("todayVisitLimit");
    const limit = limitParam === null ? null : wholeNumber(limitParam);
    if (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
      return HttpResponse.json(
        { code: "INVALID_REQUEST", message: "todayVisitLimit는 1~100이어야 합니다." },
        { status: 400 },
      );
    }
    return HttpResponse.json({
      todayScheduledVisits:
        limit === null
          ? [...state.todayVisits].sort(byVisitOrder)
          : [...state.todayVisits].sort(byVisitOrder).slice(0, limit),
      todayScheduledVisitCount: state.todayVisits.length,
      openFollowupTasks: deputy ? [] : state.followupTasks,
      activeCoordinationCount: state.statusCounts
        .filter(
          (item) => !["VISIT_COMPLETED", "VISIT_INCOMPLETE", "CANCELLED"].includes(item.status),
        )
        .reduce((sum, item) => sum + item.count, 0),
      openTasks: tasks.map((task) => ({
        taskId: task.taskId,
        title: task.title,
        dueDate: task.dueDate,
        status: "TODO" as const,
        assigneeMembershipId: task.assigneeMembershipId,
        assigneeName: task.assigneeName,
        sourceType: task.sourceType,
        sourceId: task.sourceId ?? null,
        overdue: isOverdue(task),
      })),
      unreadNotificationCount: state.notifications.filter((item) => !item.read).length,
      coordinationStatusCounts: state.statusCounts,
      leaseExpiringWithin90DaysCount: deputy ? 0 : state.leaseExpiringCount,
      unreadVisitRequestNoticeCount: state.unreadVisitRequestNoticeCount,
      visitRequestSummary: state.visitRequestSummary,
      calendarDays: state.calendarDays,
    } satisfies HomeSummary);
  }),

  http.get("/api/tasks", ({ request }) => {
    const url = new URL(request.url);
    const status = url.searchParams.get("status");
    const assignee = url.searchParams.get("assigneeMembershipId");
    // 백엔드 TaskService는 본인 업무만 보는 계정이 다른 담당자를 물으면 403을 돌려준다.
    if (
      state.callerRole === "DEPUTY" &&
      assignee !== null &&
      assignee !== String(state.callerMembershipId)
    ) {
      return mockErrors.forbidden();
    }
    const view = url.searchParams.get("view");
    if (view !== null && !["PERSONAL", "ASSIGNED", "SHARED"].includes(view)) {
      return mockErrors.validation([{ field: "view", message: "업무 구분이 올바르지 않습니다." }]);
    }
    const keyword = url.searchParams.get("q")?.trim() ?? "";
    if (keyword.length > 100) {
      return mockErrors.validation([{ field: "q", message: "100자까지 입력할 수 있습니다." }]);
    }
    const participant = url.searchParams.get("participantMembershipId");
    if (
      state.callerRole === "DEPUTY" &&
      participant !== null &&
      participant !== String(state.callerMembershipId)
    ) {
      return mockErrors.forbidden();
    }
    const rows = matchingTasks({
      status: status ?? undefined,
      assigneeMembershipId: assignee ? Number(assignee) : undefined,
      q: keyword,
      view: view ?? undefined,
      participantMembershipId: participant === null ? undefined : Number(participant),
    });
    return HttpResponse.json(paged(rows, url));
  }),

  http.post("/api/tasks/slice", async ({ request }) => {
    const { criteria, sort, cursor, size } = (await request.json()) as TaskSliceParams;
    const isOther = (id: number | undefined) => id !== undefined && id !== state.callerMembershipId;
    if (
      state.callerRole === "DEPUTY" &&
      (isOther(criteria.assigneeMembershipId) || isOther(criteria.participantMembershipId))
    ) {
      return mockErrors.forbidden();
    }
    const byImportance = sort === "importance,desc";
    if (byImportance && (!hasMockWorkFeature("taskImportance") || criteria.status !== "TODO")) {
      return mockErrors.validation([{ field: "sort", message: "허용되지 않은 순서입니다." }]);
    }
    const rank = (task: MockTask) =>
      byImportance ? ["HIGH", "NORMAL", "LOW"].indexOf(task.importance ?? "NORMAL") : 0;
    const direction = sort === "dueDate,desc" ? -1 : 1;
    const rows = matchingTasks(criteria)
      .filter((task) => !criteria.sourceType || task.sourceType === criteria.sourceType)
      .filter((task) => !criteria.dueFrom || task.dueDate >= criteria.dueFrom)
      .filter((task) => !criteria.dueTo || task.dueDate <= criteria.dueTo)
      .sort(
        (a, b) =>
          rank(a) - rank(b) ||
          direction * (a.dueDate.localeCompare(b.dueDate) || a.taskId - b.taskId),
      );
    return mockForwardSlice(rows, cursor, size);
  }),

  http.post("/api/tasks", async ({ request }) => {
    const body = (await request.json()) as Partial<MockTask> & { assigneeMembershipId?: number };
    const allowedKeys = [
      "title",
      "assigneeMembershipId",
      "dueDate",
      "dueTime",
      "relatedCustomerId",
      "relatedPropertyId",
      "memo",
      ...(hasMockWorkFeature("contactDetails") ? ["taskKind"] : []),
      ...(hasMockWorkFeature("taskImportance") ? ["importance"] : []),
    ];
    const extra = Object.keys(body).find((key) => !allowedKeys.includes(key));
    if (extra)
      return mockErrors.validation([{ field: extra, message: "허용되지 않은 필드입니다." }]);
    if (!body.title || String(body.title).trim() === "") {
      return mockErrors.validation([{ field: "title", message: "제목은 필수입니다." }]);
    }
    if (state.callerRole === "DEPUTY" && body.assigneeMembershipId !== state.callerMembershipId) {
      return mockErrors.forbidden();
    }
    if (body.assigneeMembershipId !== undefined && !isApprovedAssignee(body.assigneeMembershipId)) {
      return notApprovedAssignee();
    }
    const created = buildMockTask({
      taskId: state.nextId++,
      title: body.title,
      assigneeMembershipId: body.assigneeMembershipId ?? state.callerMembershipId,
      assigneeName: mockMemberName(body.assigneeMembershipId ?? state.callerMembershipId, "담당자"),
      dueDate: body.dueDate ?? todayKst(),
      dueTime: body.dueTime ?? null,
      memo: body.memo ?? null,
      ...(body.taskKind ? { taskKind: body.taskKind } : {}),
      ...(hasMockWorkFeature("taskImportance") ? { importance: body.importance ?? "NORMAL" } : {}),
    });
    state.tasks = [...state.tasks, created];
    // 백엔드는 다른 사람에게 맡긴 업무만 배정 이력을 남긴다.
    if (created.assigneeMembershipId !== state.callerMembershipId) {
      recordMockAssignment(created.taskId, {
        action: "ASSIGN",
        actorId: state.callerMembershipId,
        fromId: state.callerMembershipId,
        toId: created.assigneeMembershipId,
      });
    }
    linkTaskToCustomer(body.relatedCustomerId, created);
    return HttpResponse.json({ ...created, sourceId: null }, { status: 201 });
  }),

  http.get("/api/tasks/:taskId", ({ params }) => {
    // 번호가 아닌 하위 주소는 다른 처리기에 맡긴다.
    if (!/^\d+$/.test(String(params.taskId))) return undefined;
    const task = visibleTasks().find((item) => String(item.taskId) === params.taskId);
    return task ? HttpResponse.json(task) : mockErrors.notFound();
  }),

  http.patch("/api/tasks/:taskId", async ({ request, params }) => {
    // 백엔드 컨트롤러는 업무를 찾기 전에 If-Match 헤더부터 파싱한다.
    const expectedVersion = parseIfMatch(request.headers.get("If-Match"));
    if (typeof expectedVersion !== "number") return expectedVersion;
    const lookup = findForWrite(params.taskId);
    if ("error" in lookup) return lookup.error;
    const found = lookup.found;
    const body = (await request.json()) as Partial<MockTask>;
    if ("importance" in body && !hasMockWorkFeature("taskImportance")) {
      return mockErrors.validation([{ field: "importance", message: "허용되지 않은 필드입니다." }]);
    }
    // 백엔드 TaskService는 자동 업무 제한을 버전 비교보다 먼저 본다.
    if (found.sourceType !== "MANUAL") {
      const allowed = Object.keys(body).every((key) =>
        ["memo", "status", "importance"].includes(key),
      );
      if (!allowed || body.status === "CANCELLED") {
        return errorResponse(403, "AUTO_TASK_IMMUTABLE", "자동 생성 업무는 고칠 수 없습니다.");
      }
    }
    // 백엔드는 자동 업무 제한을 본 뒤에 보조 계정의 타인 담당자 지정을 막는다.
    if (
      state.callerRole === "DEPUTY" &&
      body.assigneeMembershipId !== undefined &&
      body.assigneeMembershipId !== state.callerMembershipId
    ) {
      return mockErrors.forbidden();
    }
    if (expectedVersion !== found.version) return mockErrors.versionConflict(found.version);
    // 백엔드는 바뀌는 담당자가 같은 사무소의 승인된 구성원이어야 한다고 검증한다.
    if (
      body.assigneeMembershipId !== undefined &&
      body.assigneeMembershipId !== found.assigneeMembershipId &&
      !isApprovedAssignee(body.assigneeMembershipId)
    ) {
      return notApprovedAssignee();
    }
    if (typeof body.memo === "string" && SENSITIVE.test(body.memo)) {
      return errorResponse(400, "SENSITIVE_DATA_DETECTED", "민감한 정보가 감지되었습니다.");
    }
    const next: MockTask = {
      ...found,
      ...body,
      assigneeName:
        body.assigneeMembershipId === undefined
          ? found.assigneeName
          : mockMemberName(body.assigneeMembershipId, found.assigneeName),
      version: found.version + 1,
      completedAt: body.status === "DONE" ? NOW : body.status === "TODO" ? null : found.completedAt,
    };
    state.tasks = state.tasks.map((task) => (task === found ? next : task));
    if (next.assigneeMembershipId !== found.assigneeMembershipId) {
      recordMockAssignment(next.taskId, {
        action: "ASSIGN",
        actorId: state.callerMembershipId,
        fromId: found.assigneeMembershipId,
        toId: next.assigneeMembershipId,
      });
    }
    return HttpResponse.json({ ...next, sourceId: null });
  }),

  http.delete("/api/tasks/:taskId", ({ params }) => {
    const lookup = findForWrite(params.taskId);
    if ("error" in lookup) return lookup.error;
    const found = lookup.found;
    if (found.sourceType !== "MANUAL") {
      return errorResponse(403, "AUTO_TASK_IMMUTABLE", "자동 생성 업무는 삭제할 수 없습니다.");
    }
    state.tasks = state.tasks.filter((task) => task !== found);
    return new HttpResponse(null, { status: 204 });
  }),

  http.get("/api/notifications", ({ request }) => {
    const url = new URL(request.url);
    // 실제 서버(PageQuery)처럼 쪽 크기는 25·50·100만 받는다.
    const size = url.searchParams.get("size");
    if (size !== null && !isPageSize(Number(size))) {
      return mockErrors.validation([
        { field: "size", message: "size는 25, 50, 100 중 하나입니다." },
      ]);
    }
    const unreadOnly = url.searchParams.get("unreadOnly") === "true";
    const rows = state.notifications.filter((item) => (unreadOnly ? !item.read : true));
    return HttpResponse.json(paged(rows, url));
  }),

  http.post("/api/notifications/read-all", () => {
    state.notifications = state.notifications.map((item) => ({ ...item, read: true }));
    return new HttpResponse(null, { status: 204 });
  }),

  http.post("/api/notifications/:notificationId/read", ({ params }) => {
    const found = state.notifications.find(
      (item) => String(item.notificationId) === params.notificationId,
    );
    if (!found) return mockErrors.notFound();
    state.notifications = state.notifications.map((item) =>
      item === found ? { ...item, read: true } : item,
    );
    return new HttpResponse(null, { status: 204 });
  }),

  http.get("/api/settlements", () => {
    if (state.callerRole === "DEPUTY") return mockErrors.forbidden();
    const items: Array<{ yearMonth: string; isFinalized: boolean; contractSignedCount: number }> =
      [];
    let month = state.officeCreatedYearMonth;
    const last = currentMonthKst();
    while (month <= last) {
      items.push({
        yearMonth: month,
        isFinalized: month < last,
        contractSignedCount: state.settlementOverride
          ? settlementFor(month).contractSignedCount
          : 2,
      });
      const [year, mm] = month.split("-").map(Number);
      const index = (year ?? 0) * 12 + (mm ?? 1);
      month = `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
    }
    return HttpResponse.json({ items });
  }),

  http.get("/api/settlements/:yearMonth", ({ params }) => {
    if (state.callerRole === "DEPUTY") return mockErrors.forbidden();
    const problem = monthProblem(params.yearMonth);
    if (problem) return problem;
    return HttpResponse.json(settlementFor(String(params.yearMonth)));
  }),

  http.get("/api/settlements/:yearMonth/details", ({ params, request }) => {
    if (state.callerRole === "DEPUTY") return mockErrors.forbidden();
    const problem = monthProblem(params.yearMonth);
    if (problem) return problem;
    const url = new URL(request.url);
    const metric = url.searchParams.get("metric");
    const known = [
      "propertyCountTotal",
      "propertyCountNew",
      "propertyCountNewMigrated",
      "customerCountTotal",
      "customerCountNew",
      "customerCountNewMigrated",
      "firstInquiryCount",
      "visitCompletedCount",
      "visitCompletedPropertyCount",
      "coordinationEndedCount",
      "coordinationVisitCompletedCount",
      "coordinationVisitIncompleteCount",
      "contractSignedCount",
      "contractSignedPropertyCount",
      "leaseMaturityCount",
      "leaseMaturityPropertyCount",
      "agreedFeeTotal",
      "agreedFeeUndatedCount",
      "actualFeeReceivedTotal",
      "outstandingAmount",
      "overcollectedAmount",
    ];
    if (!metric || !known.includes(metric)) {
      return mockErrors.validation([
        { field: "metric", message: "지표 이름이 올바르지 않습니다." },
      ]);
    }
    const rows: Record<string, unknown>[] =
      state.detailRowsOverride?.(metric, String(params.yearMonth)) ?? detailRows(metric);
    return HttpResponse.json({ metric, yearMonth: params.yearMonth, ...paged(rows, url) });
  }),

  http.get("/api/settlements/:yearMonth/export.xlsx", ({ params }) => {
    if (state.callerRole === "DEPUTY") return mockErrors.forbidden();
    const problem = monthProblem(params.yearMonth);
    if (problem) return problem;
    // 내용 없는 zip(끝 디렉터리 22바이트)만 돌려주는 최소 응답이다.
    const emptyZip = new Uint8Array(22);
    emptyZip.set([0x50, 0x4b, 0x05, 0x06]);
    return new HttpResponse(emptyZip, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="settlement-${String(params.yearMonth)}.xlsx"`,
      },
    });
  }),

  http.get("/api/settlements/:yearMonth/memo", ({ params }) => {
    if (state.callerRole === "DEPUTY") return mockErrors.forbidden();
    const problem = monthProblem(params.yearMonth);
    if (problem) return problem;
    const memo = state.memos[String(params.yearMonth)];
    return HttpResponse.json({
      yearMonth: params.yearMonth,
      content: memo?.content ?? null,
      version: memo?.version ?? 0,
      updatedByMemberName: memo?.updatedByMemberName ?? null,
      updatedAt: memo?.updatedAt ?? null,
    });
  }),

  http.put("/api/settlements/:yearMonth/memo", async ({ params, request }) => {
    if (state.callerRole === "DEPUTY") return mockErrors.forbidden();
    const problem = monthProblem(params.yearMonth);
    if (problem) return problem;
    const key = String(params.yearMonth);
    const header = request.headers.get("If-Match");
    if (header === null || Number.isNaN(Number(header))) {
      return mockErrors.validation([{ field: "If-Match", message: "메모 버전이 필요합니다." }]);
    }
    const current = state.memos[key] ?? {
      content: null,
      version: 0,
      updatedByMemberName: null,
      updatedAt: null,
    };
    if (Number(header) !== current.version) return mockErrors.versionConflict(current.version);
    const body = (await request.json()) as { content: string };
    if (Array.from(body.content).length > 2000) {
      return mockErrors.validation([
        { field: "content", message: "2000자까지 입력할 수 있습니다." },
      ]);
    }
    if (SENSITIVE.test(body.content)) {
      return errorResponse(400, "SENSITIVE_DATA_DETECTED", "민감한 정보가 감지되었습니다.");
    }
    const saved: MockMemo = {
      content: body.content === "" ? null : body.content,
      version: current.version + 1,
      updatedByMemberName: "이중개",
      updatedAt: NOW,
    };
    state.memos = { ...state.memos, [key]: saved };
    return HttpResponse.json({
      yearMonth: key,
      content: saved.content,
      version: saved.version,
      updatedByMembershipId: state.callerMembershipId,
      updatedByMemberName: "이중개",
      updatedAt: NOW,
    });
  }),
];

function detailRows(metric: string): Record<string, unknown>[] {
  if (metric.startsWith("propertyCount")) {
    return [
      {
        propertyId: 501,
        propertyName: "국민대 앞 아파트",
        address: "서울특별시 성북구 정릉로 77",
        effectiveAt: NOW,
        isMigrated: metric.endsWith("Migrated"),
      },
    ];
  }
  if (metric.startsWith("customerCount")) {
    return [{ customerId: 301, customerName: "김수요", effectiveAt: NOW, isMigrated: false }];
  }
  switch (metric) {
    case "firstInquiryCount":
      return [{ consultationId: 1, customerId: 301, customerName: "김수요", occurredAt: NOW }];
    case "visitCompletedCount":
      return [
        {
          coordinationId: 801,
          scheduleItemId: 5001,
          propertyId: 501,
          propertyAddress: "서울특별시 성북구 정릉로 77",
          customerName: "김수요",
          actualVisitedAt: NOW,
        },
      ];
    case "visitCompletedPropertyCount":
    case "contractSignedPropertyCount":
    case "leaseMaturityPropertyCount":
      return [
        {
          propertyId: 501,
          propertyAddress: "서울특별시 성북구 정릉로 77",
          visitCompletedCount: 2,
          contractCount: 1,
        },
      ];
    case "coordinationEndedCount":
    case "coordinationVisitCompletedCount":
    case "coordinationVisitIncompleteCount":
      return [
        { coordinationId: 801, customerName: "김수요", endedAt: NOW, endType: "VISIT_COMPLETED" },
      ];
    case "contractSignedCount":
      return [
        {
          contractId: 9101,
          propertyId: 501,
          propertyAddress: "서울특별시 성북구 정릉로 77",
          dealType: "JEONSE",
          signedDate: "2026-11-03",
        },
      ];
    case "leaseMaturityCount":
      return [
        {
          contractId: 9101,
          propertyId: 501,
          propertyAddress: "서울특별시 성북구 정릉로 77",
          leaseEndDate: "2026-11-30",
        },
      ];
    case "agreedFeeTotal":
      return [
        {
          feeId: 1,
          contractId: 9101,
          propertyAddress: "서울특별시 성북구 정릉로 77",
          payerName: "박임대",
          balanceDueDate: "2026-11-20",
          agreedFeeAmount: 1_500_000,
        },
      ];
    case "agreedFeeUndatedCount":
      return [
        {
          contractId: 9102,
          propertyAddress: "서울특별시 성북구 보국문로 10",
          balanceDatePendingReason: "잔금일 협의 중",
          balanceDueDatePendingReason: "잔금일 협의 중",
        },
      ];
    case "actualFeeReceivedTotal":
      return [
        {
          transactionId: 1,
          feeId: 1,
          contractId: 9101,
          propertyAddress: "서울특별시 성북구 정릉로 77",
          payerName: "박임대",
          transactionType: "RECEIPT",
          amount: 1_000_000,
          actualDate: "2026-11-05",
        },
      ];
    default:
      return [
        {
          payerPartyId: 1,
          payerName: metric === "outstandingAmount" ? "박임대" : "최임차",
          payerType: "SELLER_LANDLORD",
          contractId: 9101,
          propertyAddress: "서울특별시 성북구 정릉로 77",
          billedTotal: 1_500_000,
          netReceivedTotal: metric === "outstandingAmount" ? 1_000_000 : 1_600_000,
          balanceAmount: 100_000,
        },
      ];
  }
}

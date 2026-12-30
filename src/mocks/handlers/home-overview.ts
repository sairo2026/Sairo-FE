import { http, HttpResponse } from "msw";
import type { HomeOverview, OverviewItem } from "@/features/home/api/wire";
import { mockErrors } from "../error-responses";
import { getMockAuthContext } from "./auth";
import { getMockCustomerState } from "./customer";
import { getMockPropertyState } from "./property";
import { getMockWorkState, visibleMockTasks } from "./work";
import type { MockTask } from "./work";

type Recent = { targetType: string; targetId: number; at?: string };

let recent: Recent[] = [];
let override: Partial<HomeOverview> = {};

/** 더 있음, 우선순위 순서처럼 업무 상태만으로 만들기 어려운 응답을 시험할 때 일부를 바꾼다. */
export function setMockHomeOverview(next: Partial<HomeOverview>): void {
  override = next;
}

export function getMockRecentViews(): readonly Recent[] {
  return recent.map(({ targetType, targetId }) => ({ targetType, targetId }));
}

export function resetMockHomeOverview(): void {
  recent = [];
  override = {};
}

const seoulDate = (value: number) => new Date(value + 9 * 3_600_000).toISOString().slice(0, 10);

const isDeputyCaller = () =>
  getMockWorkState().callerRole === "DEPUTY" || getMockAuthContext()?.role === "DEPUTY";

function toTaskItem(task: MockTask, today: string): OverviewItem {
  return {
    kind: "TASK",
    id: task.taskId,
    parentId: null,
    date: task.dueDate,
    at: task.dueTime ? `${task.dueDate}T${task.dueTime}+09:00` : null,
    title: task.title,
    subtitle: task.relatedCustomerName ?? task.relatedPropertyName ?? null,
    status: task.status,
    reason: task.dueDate < today ? "OVERDUE" : "DUE_TODAY",
    sourceType: task.sourceType,
    sourceId: task.sourceId ?? null,
    assigneeMembershipId: task.assigneeMembershipId,
    assigneeName: task.assigneeName,
  };
}

function toRecentItem({ targetType, targetId, at }: Recent): OverviewItem {
  // 방문은 VISIT으로 기록하지만 방문 조율로 돌려준다.
  if (targetType === "VISIT") {
    const visit = getMockWorkState().todayVisits.find((item) => item.coordinationId === targetId);
    const title = visit?.customerName ?? null;
    return { kind: "COORDINATION", id: targetId, parentId: null, at, title };
  }
  const customer = getMockCustomerState().customers.find((item) => item.customerId === targetId);
  const property = getMockPropertyState().properties.find((item) => item.propertyId === targetId);
  const title =
    targetType === "CUSTOMER"
      ? customer?.name
      : targetType === "PROPERTY"
        ? property?.name
        : `계약 ${targetId}`;
  return { kind: targetType, id: targetId, at, title: title ?? null };
}

const section = (items: OverviewItem[], limit: number) => ({
  items: items.slice(0, limit),
  hasMore: items.length > limit,
});

export const homeOverviewHandlers = [
  http.get("/api/home/overview", ({ request }) => {
    const state = getMockWorkState();
    const today = seoulDate(Date.now());
    const isMine = new URL(request.url).searchParams.get("mine") === "true" || isDeputyCaller();
    const tasks = visibleMockTasks()
      .filter((task) => task.status === "TODO")
      .filter((task) => !isMine || task.assigneeMembershipId === state.callerMembershipId)
      .filter((task) => !isDeputyCaller() || !task.sourceType.startsWith("CONTRACT"))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.taskId - b.taskId)
      .map((task) => toTaskItem(task, today));
    const overdue = tasks.filter((item) => item.reason === "OVERDUE");
    const due = tasks.filter((item) => item.date === today);
    const visits: OverviewItem[] = state.todayVisits
      .filter((visit) => seoulDate(Date.parse(visit.scheduledStartAt)) === today)
      .map((visit) => ({
        kind: "VISIT",
        id: visit.scheduleItemId,
        parentId: visit.coordinationId,
        date: today,
        at: visit.scheduledStartAt,
        title: visit.propertyAddress,
        subtitle: visit.customerName,
        status: "SCHEDULED",
        reason: "VISIT_TODAY",
        assigneeMembershipId: state.callerMembershipId,
        assigneeName: "이중개",
      }));
    const priority = [...visits, ...overdue, ...due];
    return HttpResponse.json({
      date: today,
      priority: priority.slice(0, 10),
      priorityHasMore: priority.length > 10,
      today: section([...due, ...visits], 20),
      overdue: section(overdue, 20),
      waiting: section([], 10),
      recent: section(recent.map(toRecentItem), 10),
      ...override,
    } satisfies HomeOverview);
  }),

  http.post("/api/home/recent", async ({ request }) => {
    const { targetType, targetId } = (await request.json()) as Recent;
    if (isDeputyCaller() && targetType !== "VISIT") return mockErrors.forbidden();
    const isSame = (item: Recent) => item.targetType === targetType && item.targetId === targetId;
    const at = new Date().toISOString();
    recent = [{ targetType, targetId, at }, ...recent.filter((item) => !isSame(item))].slice(0, 50);
    return new HttpResponse(null, { status: 204 });
  }),
];

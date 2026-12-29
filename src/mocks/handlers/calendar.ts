import { http, HttpResponse } from "msw";
import type { CalendarItem } from "@/features/calendar/api/calendar.api";
import { mockErrors } from "../error-responses";
import { getMockWorkState } from "./work";

export type MockCalendarItem = CalendarItem & { assigneeMembershipId: number | null };

const TYPE_OF: Record<string, string> = { TASK: "TASK", VISIT: "VISIT", FEE_DUE: "SETTLEMENT" };
const MAX_RANGE_DAYS = 42;
const DAY_MS = 86_400_000;

const typeOf = (kind: string) => TYPE_OF[kind] ?? "CONTRACT";

export function buildMockCalendarItem(
  partial: Partial<MockCalendarItem> & Pick<MockCalendarItem, "kind" | "id">,
): MockCalendarItem {
  return {
    parentId: 601,
    date: "2026-11-10",
    time: null,
    startAt: null,
    endAt: null,
    title: "정릉 푸른아파트",
    status: "SIGNED",
    done: false,
    assigneeMembershipId: 2,
    assigneeName: "이중개",
    ...partial,
  };
}

const defaultExtra = (): MockCalendarItem[] => [
  buildMockCalendarItem({ kind: "BALANCE_DUE", id: 601, date: "2026-11-20" }),
  buildMockCalendarItem({ kind: "FEE_DUE", id: 601, date: "2026-11-20", status: "SCHEDULED" }),
];

/** 업무와 방문은 업무 모의 상태에서 만들고, 계약·정산과 시험용 일정만 따로 둔다. */
let extra = defaultExtra();

export function resetMockCalendar(): void {
  extra = defaultExtra();
}

export function setMockCalendarItems(items: MockCalendarItem[]): void {
  extra = items;
}

function allItems(): MockCalendarItem[] {
  const work = getMockWorkState();
  const tasks = work.tasks
    .filter((task) => task.status !== "CANCELLED")
    .map((task) =>
      buildMockCalendarItem({
        kind: "TASK",
        id: task.taskId,
        parentId: null,
        date: task.dueDate,
        time: task.dueTime?.slice(0, 5) ?? null,
        title: task.title,
        status: task.status,
        done: task.status === "DONE",
        assigneeMembershipId: task.assigneeMembershipId,
        assigneeName: task.assigneeName,
      }),
    );
  const visits = work.todayVisits.map((visit) => {
    const start = Date.parse(visit.scheduledStartAt);
    return buildMockCalendarItem({
      kind: "VISIT",
      id: visit.scheduleItemId,
      parentId: visit.coordinationId,
      date: new Date(start + 9 * 3_600_000).toISOString().slice(0, 10),
      startAt: visit.scheduledStartAt,
      endAt: new Date(start + 30 * 60_000).toISOString(),
      status: "SCHEDULED",
    });
  });
  return [...tasks, ...visits, ...extra];
}

function select(url: URL): MockCalendarItem[] | Response {
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
  if (!(days >= 1 && days <= MAX_RANGE_DAYS)) {
    return mockErrors.validation([
      { field: "to", code: "OUT_OF_RANGE", message: "기간을 확인해 주세요." },
    ]);
  }
  const { callerRole, callerMembershipId } = getMockWorkState();
  const isDeputy = callerRole === "DEPUTY";
  const types = url.searchParams.get("types")?.split(",");
  const member = isDeputy ? String(callerMembershipId) : url.searchParams.get("memberId");
  const includeDone = url.searchParams.get("includeDone") === "true";
  return allItems()
    .filter((item) => item.date >= from && item.date <= to)
    .filter((item) => !types || types.includes(typeOf(item.kind)))
    .filter((item) => !isDeputy || ["TASK", "VISIT"].includes(typeOf(item.kind)))
    .filter((item) => !member || String(item.assigneeMembershipId) === member)
    .filter((item) => includeDone || item.kind !== "TASK" || !item.done)
    .sort((a, b) => `${a.date}${a.time ?? ""}`.localeCompare(`${b.date}${b.time ?? ""}`));
}

export const calendarHandlers = [
  http.get("/api/calendar/days", ({ request }) => {
    const url = new URL(request.url);
    const items = select(url);
    if (!Array.isArray(items)) return items;
    const dates = [...new Set(items.map((item) => item.date))];
    const count = (date: string, type: string) =>
      items.filter((item) => item.date === date && typeOf(item.kind) === type).length;
    return HttpResponse.json({
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
      days: dates.map((date) => ({
        date,
        tasks: count(date, "TASK"),
        visits: count(date, "VISIT"),
        contracts: count(date, "CONTRACT"),
        settlements: count(date, "SETTLEMENT"),
      })),
    });
  }),

  http.get("/api/calendar/items", ({ request }) => {
    const url = new URL(request.url);
    const items = select(url);
    if (!Array.isArray(items)) return items;
    const size = Number(url.searchParams.get("size") ?? 25);
    const start = Number(url.searchParams.get("cursor") ?? 0);
    const hasNext = items.length > start + size;
    return HttpResponse.json({
      items: items.slice(start, start + size),
      nextCursor: hasNext ? String(start + size) : null,
      hasNext,
    });
  }),
];

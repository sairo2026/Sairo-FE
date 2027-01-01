import { z } from "zod";
import { TaskListWithScopeResponseSchema } from "@/lib/api/contracts/work-sharing.schema";
import type { TaskWithScope } from "@/lib/api/contracts/work-sharing.schema";
import { apiFetch, withQuery } from "@/shared/api/client";

const CalendarDaysSchema = z.object({
  days: z.array(
    z.object({
      date: z.string(),
      tasks: z.number(),
      visits: z.number(),
      contracts: z.number(),
      settlements: z.number(),
    }),
  ),
});
export type CalendarDay = z.infer<typeof CalendarDaysSchema>["days"][number];

const CalendarItemSchema = z.object({
  kind: z.string(),
  id: z.number(),
  parentId: z.number().nullish(),
  date: z.string(),
  time: z.string().nullish(),
  startAt: z.string().nullish(),
  endAt: z.string().nullish(),
  title: z.string().nullish(),
  status: z.string().nullish(),
  done: z.boolean(),
  assigneeName: z.string().nullish(),
});
export type CalendarItem = z.infer<typeof CalendarItemSchema>;

const CalendarItemPageSchema = z.object({
  items: z.array(CalendarItemSchema),
  nextCursor: z.string().nullish(),
  hasNext: z.boolean(),
});

export type CalendarFilter = {
  /** 비어 있으면 모든 종류다. */
  types: readonly string[];
  memberId?: number;
  includeDone: boolean;
};

export type CalendarRange = { from: string; to: string };

const PAGE_SIZE = 50;

function commonQuery(range: CalendarRange, filter: CalendarFilter) {
  return {
    from: range.from,
    to: range.to,
    types: filter.types.length > 0 ? filter.types.join(",") : undefined,
    memberId: filter.memberId,
    includeDone: filter.includeDone ? true : undefined,
  };
}

export async function fetchCalendarDays(
  range: CalendarRange,
  filter: CalendarFilter,
  signal?: AbortSignal,
): Promise<CalendarDay[]> {
  const response = await apiFetch(withQuery("/api/calendar/days", commonQuery(range, filter)), {
    schema: CalendarDaysSchema,
    signal,
  });
  return response.days;
}

export function fetchCalendarItems(
  range: CalendarRange,
  filter: CalendarFilter,
  cursor?: string,
  signal?: AbortSignal,
) {
  return apiFetch(
    withQuery("/api/calendar/items", { ...commonQuery(range, filter), cursor, size: PAGE_SIZE }),
    { schema: CalendarItemPageSchema, signal },
  );
}

export type TaskItem = TaskWithScope;

/** 업무 한 건만 주는 주소가 없어 목록에서 찾는다. 이만큼 읽고도 없으면 있는지 없는지 모르는 것으로 둔다. */
const MAX_TASK_PAGES = 5;
const TASK_PAGE_SIZE = 100;
const TITLE_QUERY_MAX = 50;

async function searchTask(taskId: number, q: string | undefined, signal?: AbortSignal) {
  for (let page = 0; page < MAX_TASK_PAGES; page += 1) {
    const response = await apiFetch(
      withQuery("/api/tasks", { status: "TODO,DONE", q, page, size: TASK_PAGE_SIZE }),
      { schema: TaskListWithScopeResponseSchema, signal },
    );
    const task = response.items.find((item) => item.taskId === taskId);
    if (task) return { task, isComplete: true };
    if (response.items.length === 0 || (page + 1) * TASK_PAGE_SIZE >= response.totalElements) {
      return { task: null, isComplete: true };
    }
  }
  return { task: null, isComplete: false };
}

/** 제목으로 먼저 좁혀 찾고, 그 사이 제목이 바뀌었을 수 있으면 전체에서 다시 찾는다. */
export async function findCalendarTask(
  taskId: number,
  title: string,
  signal?: AbortSignal,
): Promise<{ task: TaskItem | null; isComplete: boolean }> {
  const q = Array.from(title.trim()).slice(0, TITLE_QUERY_MAX).join("").trim();
  if (q !== "") {
    const found = await searchTask(taskId, q, signal);
    if (found.task) return found;
  }
  return searchTask(taskId, undefined, signal);
}

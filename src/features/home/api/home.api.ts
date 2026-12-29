import {
  NotificationListResponseSchema,
  TaskCreateResponseSchema,
  TaskUpdateResponseSchema,
} from "@/lib/api/contracts/work.schema";
import type { TaskCreateRequest, TaskUpdateRequest } from "@/lib/api/contracts/work.schema";
import { TaskListWithScopeResponseSchema } from "@/lib/api/contracts/work-sharing.schema";
import type { WorkView } from "@/lib/api/contracts/work-sharing.schema";
import type { PageSize } from "@/lib/api/contracts/pagination";
import { apiFetch, withQuery } from "@/shared/api/client";
import { HomeCalendarWireSchema, HomeSummaryWireSchema, TaskSliceWireSchema } from "./wire";

export type TaskListParams = {
  status?: string;
  assigneeMembershipId?: number;
  view?: WorkView;
  /** 공유 업무(view=SHARED)에서만 서버가 참여자를 거르는 데 쓴다. */
  participantMembershipId?: number;
  /** 제목과 메모에서 찾을 말. 100자까지 받는다. */
  q?: string;
  page: number;
  size: number;
};

/** size는 서버가 받는 25·50·100만 쓴다. 다른 값은 400이 된다. */
export type NotificationListParams = { unreadOnly: boolean; page: number; size: PageSize };

/** 홈에 그리는 오늘 방문 수. 나머지는 같은 화면의 캘린더가 그날 전체를 보여준다. */
export const HOME_TODAY_VISIT_LIMIT = 20;

export function getHomeSummary() {
  return apiFetch(withQuery("/api/home", { todayVisitLimit: HOME_TODAY_VISIT_LIMIT }), {
    schema: HomeSummaryWireSchema,
  });
}

/** 캘린더가 한 번에 받는 그날 방문 수. 더 보기를 누를 때마다 이만큼 더 받는다. */
export const HOME_CALENDAR_VISIT_PAGE = 20;

/**
 * 그날 캘린더. visitOffset은 visitLimit과 함께만 보낸다(서버는 visitLimit 없는 visitOffset을 400으로
 * 거절한다). 첫 쪽에는 visitOffset을 붙이지 않는다.
 */
export function getHomeCalendar(
  date: string,
  visitOffset = 0,
  visitLimit: number = HOME_CALENDAR_VISIT_PAGE,
) {
  return apiFetch(
    withQuery("/api/home/calendar", {
      date,
      visitLimit,
      visitOffset: visitOffset > 0 ? visitOffset : undefined,
    }),
    { schema: HomeCalendarWireSchema },
  );
}

export function listTasks(params: TaskListParams, signal?: AbortSignal) {
  return apiFetch(withQuery("/api/tasks", { ...params }), {
    schema: TaskListWithScopeResponseSchema,
    signal,
  });
}

export type TaskSliceParams = {
  criteria: {
    status?: string;
    assigneeMembershipId?: number;
    view?: WorkView;
    participantMembershipId?: number;
    sourceType?: string;
    q?: string;
    dueFrom?: string;
    dueTo?: string;
  };
  sort: string;
  cursor: string | null;
  size: number;
};

/** 상세 조건으로 거른 업무. 서버에 기능(listFilters)이 있을 때만 부른다. */
export function listTaskSlice(params: TaskSliceParams, signal?: AbortSignal) {
  return apiFetch("/api/tasks/slice", {
    method: "POST",
    body: params,
    cache: "no-store",
    retry: false,
    schema: TaskSliceWireSchema,
    signal,
  });
}

export function createTask(request: TaskCreateRequest) {
  return apiFetch("/api/tasks", {
    method: "POST",
    body: request,
    schema: TaskCreateResponseSchema,
  });
}

export function updateTask(taskId: number, version: number, request: TaskUpdateRequest) {
  return apiFetch(`/api/tasks/${taskId}`, {
    method: "PATCH",
    body: request,
    headers: { "If-Match": String(version) },
    schema: TaskUpdateResponseSchema,
  });
}

export function deleteTask(taskId: number, version: number) {
  return apiFetch(`/api/tasks/${taskId}`, {
    method: "DELETE",
    headers: { "If-Match": String(version) },
  });
}

export function listNotifications(params: NotificationListParams) {
  return apiFetch(withQuery("/api/notifications", { ...params }), {
    schema: NotificationListResponseSchema,
  });
}

export function markAllNotificationsRead() {
  return apiFetch("/api/notifications/read-all", { method: "POST" });
}

export function markNotificationRead(notificationId: number) {
  return apiFetch(`/api/notifications/${notificationId}/read`, { method: "POST" });
}

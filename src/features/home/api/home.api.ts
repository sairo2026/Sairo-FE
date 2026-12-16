import {
  NotificationListResponseSchema,
  TaskCreateResponseSchema,
  TaskListResponseSchema,
  TaskUpdateResponseSchema,
} from "@/lib/api/contracts/work.schema";
import type { TaskCreateRequest, TaskUpdateRequest } from "@/lib/api/contracts/work.schema";
import type { PageSize } from "@/lib/api/contracts/pagination";
import { apiFetch, withQuery } from "@/shared/api/client";
import { HomeCalendarWireSchema, HomeSummaryWireSchema } from "./wire";

export type TaskListParams = {
  status?: string;
  assigneeMembershipId?: number;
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

export function getHomeCalendar(date: string, visitOffset = 0) {
  return apiFetch(
    withQuery("/api/home/calendar", {
      date,
      visitLimit: HOME_CALENDAR_VISIT_PAGE,
      visitOffset: visitOffset > 0 ? visitOffset : undefined,
    }),
    { schema: HomeCalendarWireSchema },
  );
}

export function listTasks(params: TaskListParams) {
  return apiFetch(withQuery("/api/tasks", { ...params }), { schema: TaskListResponseSchema });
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

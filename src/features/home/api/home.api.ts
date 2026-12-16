import {
  NotificationListResponseSchema,
  TaskCreateResponseSchema,
  TaskListResponseSchema,
  TaskUpdateResponseSchema,
} from "@/lib/api/contracts/work.schema";
import type { TaskCreateRequest, TaskUpdateRequest } from "@/lib/api/contracts/work.schema";
import { apiFetch, withQuery } from "@/shared/api/client";
import { HomeCalendarWireSchema, HomeSummaryWireSchema } from "./wire";

export type TaskListParams = {
  status?: string;
  assigneeMembershipId?: number;
  page: number;
  size: number;
};

export type NotificationListParams = { unreadOnly: boolean; page: number; size: number };

/** 홈에 그리는 오늘 방문 수. 나머지는 같은 화면의 캘린더가 그날 전체를 보여준다. */
export const HOME_TODAY_VISIT_LIMIT = 20;

export function getHomeSummary() {
  return apiFetch(withQuery("/api/home", { todayVisitLimit: HOME_TODAY_VISIT_LIMIT }), {
    schema: HomeSummaryWireSchema,
  });
}

export function getHomeCalendar(date: string) {
  return apiFetch(withQuery("/api/home/calendar", { date }), { schema: HomeCalendarWireSchema });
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

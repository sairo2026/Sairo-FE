import { z } from "zod";
import type { TaskImportance } from "../model/importance";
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
import {
  HomeCalendarWireSchema,
  HomeOverviewWireSchema,
  HomeSummaryWireSchema,
  TaskDetailWireSchema,
  TaskSliceWireSchema,
} from "./wire";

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

/** 홈 첫 화면에 필요한 것만 한 번에 받는다. 서버에 기능(homeOverview)이 있을 때만 부른다. */
export function getHomeOverview(mine: boolean, signal?: AbortSignal) {
  return apiFetch(withQuery("/api/home/overview", { mine: mine ? true : undefined }), {
    schema: HomeOverviewWireSchema,
    signal,
  });
}

export type RecentTargetType = "CUSTOMER" | "PROPERTY" | "CONTRACT" | "VISIT";

/** 최근 연 항목으로 남긴다. 보조 요청이라 실패해도 로그인 만료 같은 전역 처리를 일으키지 않는다. */
export function recordRecentView(targetType: RecentTargetType, targetId: number) {
  return apiFetch("/api/home/recent", {
    method: "POST",
    body: { targetType, targetId },
    retry: false,
    skipAuthEvents: true,
    skipStepUp: true,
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

/** 업무 한 건. 서버에 기능(taskDetail)이 있을 때만 부른다. 볼 수 없거나 없는 업무는 모두 404다. */
export function getTask(taskId: number, signal?: AbortSignal) {
  return apiFetch(`/api/tasks/${taskId}`, { schema: TaskDetailWireSchema, signal });
}

/** taskKind(재연락)는 연락 정보를 받는 서버(contactDetails)에만 넣는다. 이전 서버는 null이어도 거절한다. */
export type TaskCreateBody = TaskCreateRequest & {
  taskKind?: "RECONTACT";
  /** 중요도를 받는 서버(taskImportance)에만 넣는다. */
  importance?: TaskImportance;
};

/** 멱등 키를 아직 읽지 않는 서버도 있어, 키를 보냈더라도 결과를 모르는 등록을 자동으로 다시 보내지 않는다. */
export function createTask(request: TaskCreateBody, idempotencyKey?: string) {
  return apiFetch("/api/tasks", {
    method: "POST",
    body: request,
    idempotencyKey,
    schema: TaskCreateResponseSchema,
  });
}

export function updateTask(
  taskId: number,
  version: number,
  request: TaskUpdateRequest & { importance?: TaskImportance },
) {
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

const OpenedNotificationSchema = z.object({
  notificationId: z.number(),
  available: z.boolean(),
  reason: z.string().nullish(),
  type: z.string().nullish(),
  targetType: z.string(),
  targetId: z.number().nullish(),
});

/** 읽음으로 바꾸면서 지금 권한으로 열 수 있는 화면을 받는다. 남의 알림과 없는 알림은 모두 404다. */
export function openNotification(notificationId: number) {
  return apiFetch(`/api/me/notifications/${notificationId}/open`, {
    method: "POST",
    schema: OpenedNotificationSchema,
  });
}

export function markNotificationRead(notificationId: number) {
  return apiFetch(`/api/notifications/${notificationId}/read`, { method: "POST" });
}

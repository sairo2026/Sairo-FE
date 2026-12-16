"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { MembershipStatusResponseSchema } from "@/lib/api/contracts/office.schema";
import { listCustomerSlice } from "@/features/customer/api/customer.api";
import { customerKeys } from "@/features/customer/hooks/customer-queries";
import { usePropertySlice } from "@/features/property/hooks/property-queries";
import { apiFetch } from "@/shared/api/client";
import { getHomeCalendar, getHomeSummary, listNotifications, listTasks } from "../api/home.api";
import type { NotificationListParams, TaskListParams } from "../api/home.api";

export const homeKeys = {
  all: ["home"] as const,
  summary: ["home", "summary"] as const,
  calendar: (date: string) => ["home", "calendar", date] as const,
  myMembership: ["home", "my-membership"] as const,
  taskCustomers: ["home", "task-customers"] as const,
  tasks: (params: TaskListParams) => ["home", "tasks", params] as const,
  notifications: (params: NotificationListParams) => ["home", "notifications", params] as const,
};

export function useHomeSummary() {
  return useQuery({ queryKey: homeKeys.summary, queryFn: getHomeSummary });
}

/**
 * 선택한 날의 캘린더. 방문은 앞쪽 일부만 받고 더 보기로 이어 받는다. data는 받은 쪽을 합친 하루치다.
 * 전체 건수(visitTotal)를 주지 않는 이전 서버는 방문 전체를 한 번에 주므로 다음 쪽이 없다.
 */
export function useHomeCalendar(date: string, available = true) {
  const query = useInfiniteQuery({
    queryKey: homeKeys.calendar(date),
    queryFn: ({ pageParam }) => getHomeCalendar(date, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.visits.length, 0);
      if (last.visitTotal === undefined || last.visits.length === 0) return undefined;
      return loaded < last.visitTotal ? loaded : undefined;
    },
    enabled: available,
    retry: false,
  });
  const pages = query.data?.pages;
  const first = pages?.[0];
  const last = pages?.[pages.length - 1];
  const data =
    first && last
      ? { ...first, visits: pages.flatMap((page) => page.visits), visitTotal: last.visitTotal }
      : undefined;
  return {
    data,
    error: query.error,
    isError: query.isError,
    isSuccess: query.isSuccess,
    isFetching: query.isFetching,
    refetch: query.refetch,
    hasMoreVisits: query.hasNextPage,
    loadMoreVisits: query.fetchNextPage,
    isLoadingMoreVisits: query.isFetchingNextPage,
  };
}

export function useTasks(params: TaskListParams, enabled = true) {
  return useQuery({
    queryKey: homeKeys.tasks(params),
    queryFn: () => listTasks(params),
    enabled,
  });
}

export function useNotifications(params: NotificationListParams) {
  return useQuery({
    queryKey: homeKeys.notifications(params),
    queryFn: () => listNotifications(params),
  });
}

/**
 * 사무소 화면 상단 알림 종의 읽지 않은 알림 수. 홈 요약 전체를 부르지 않도록 읽지 않은 알림 목록의
 * 전체 건수를 쓴다. 서버는 쪽 크기로 25·50·100만 받으므로 가장 작은 25로 묻는다.
 * homeKeys.all 아래에 있어 알림을 읽으면 홈 요약과 함께 다시 불러온다.
 */
export function useUnreadNotificationCount() {
  const query = useNotifications({ unreadOnly: true, page: 0, size: 25 });
  return query.data?.totalElements ?? 0;
}

export function useMyMembership() {
  return useQuery({
    queryKey: homeKeys.myMembership,
    queryFn: () => apiFetch("/api/memberships/me", { schema: MembershipStatusResponseSchema }),
  });
}

const FIRST_USE_PROBE = { page: 0, size: 25 } as const;

/** 매물과 고객이 모두 하나도 없는 새 사무소인지 확인한다. 둘 다 불러온 뒤에만 참이 된다. */
export function useIsEmptyOffice(enabled: boolean) {
  const properties = usePropertySlice(FIRST_USE_PROBE, enabled);
  const customers = useQuery({
    queryKey: customerKeys.list(FIRST_USE_PROBE),
    queryFn: ({ signal }) => listCustomerSlice(FIRST_USE_PROBE, signal),
    enabled,
  });
  return properties.data?.items.length === 0 && customers.data?.items.length === 0;
}

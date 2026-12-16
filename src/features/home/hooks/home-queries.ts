"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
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
  unreadNotificationCount: ["home", "notifications", "unread-count"] as const,
};

export function useHomeSummary() {
  return useQuery({ queryKey: homeKeys.summary, queryFn: getHomeSummary });
}

/** 쪽 사이 변화로 첫 쪽부터 다시 받는 횟수의 상한. 계속 바뀌는 날에 무한히 다시 받지 않는다. */
const MAX_CALENDAR_RESYNC = 2;

/**
 * 선택한 날의 캘린더. 방문은 앞쪽 일부만 받고 더 보기로 이어 받는다. data는 받은 쪽을 합친 하루치다.
 * 전체 건수(visitTotal)를 주지 않는 이전 서버는 방문 전체를 한 번에 주므로 다음 쪽이 없다.
 * 쪽을 받는 사이 그날 방문이 바뀌어 같은 방문이 두 번 오거나 전체 건수가 달라지면 첫 쪽부터 다시 받는다.
 * 건수가 같은 채로 앞쪽이 바뀌는 경우는 offset 방식의 알려진 한계로 남는다.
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
  const seen = new Set<number>();
  const visits: NonNullable<typeof first>["visits"] = [];
  let duplicated = false;
  for (const page of pages ?? []) {
    for (const visit of page.visits) {
      if (seen.has(visit.scheduleItemId)) duplicated = true;
      else {
        seen.add(visit.scheduleItemId);
        visits.push(visit);
      }
    }
  }
  const drifted = duplicated || (pages ?? []).some((page) => page.visitTotal !== first?.visitTotal);
  const data = first && last ? { ...first, visits, visitTotal: last.visitTotal } : undefined;

  const { isFetching, refetch, fetchNextPage } = query;
  const resyncs = useRef(0);
  useEffect(() => {
    if (!drifted) {
      resyncs.current = 0;
      return;
    }
    if (isFetching || resyncs.current >= MAX_CALENDAR_RESYNC) return;
    resyncs.current += 1;
    // 무한 쿼리의 refetch는 첫 쪽부터 차례로 다시 받으며 다음 쪽 위치도 새 응답으로 다시 계산한다.
    void refetch();
  }, [drifted, isFetching, refetch]);

  return {
    data,
    error: query.error,
    isError: query.isError,
    isSuccess: query.isSuccess,
    isFetching,
    refetch,
    hasMoreVisits: query.hasNextPage && !drifted,
    // 진행 중인 다시 받기를 취소하지 않는다. 취소하면 바뀐 첫 쪽 대신 낡은 쪽 뒤로 이어 받는다.
    loadMoreVisits: () => fetchNextPage({ cancelRefetch: false }),
    isLoadingMoreVisits: query.isFetchingNextPage,
    loadMoreFailed: query.isFetchNextPageError,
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
 * 종을 열기 전에는 알림 본문이 필요 없으므로 건수만 캐시에 남긴다.
 * homeKeys.all 아래에 있어 알림을 읽으면 홈 요약과 함께 다시 불러온다.
 */
export function useUnreadNotificationCount() {
  const query = useQuery({
    queryKey: homeKeys.unreadNotificationCount,
    queryFn: async () =>
      (await listNotifications({ unreadOnly: true, page: 0, size: 25 })).totalElements,
  });
  return query.data ?? 0;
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

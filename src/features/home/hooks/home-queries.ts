"use client";

import { useInfiniteQuery, useQuery, type QueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { MembershipStatusResponseSchema } from "@/lib/api/contracts/office.schema";
import { listCustomerSlice } from "@/features/customer/api/customer.api";
import { customerKeys } from "@/features/customer/hooks/customer-queries";
import { usePropertySlice } from "@/features/property/hooks/property-queries";
import { apiFetch } from "@/shared/api/client";
import { isWithinServerWait } from "@/shared/api/error-kind";
import {
  HOME_CALENDAR_VISIT_PAGE,
  getHomeCalendar,
  getHomeSummary,
  listNotifications,
  listTasks,
} from "../api/home.api";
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
 * 다음 쪽을 받을 때 앞 쪽의 마지막 방문 1건을 겹쳐 받는다. 그 방문이 그대로면 두 쪽 사이에 빠진 방문이
 * 없고, 달라졌으면(앞쪽에서 방문이 생기거나 취소되어 밀림) 첫 쪽부터 다시 받는다.
 */
async function getCalendarPage(date: string, offset: number, signal?: AbortSignal) {
  if (offset === 0) {
    return {
      ...(await getHomeCalendar(date, 0, HOME_CALENDAR_VISIT_PAGE, signal)),
      anchorId: undefined,
    };
  }
  const page = await getHomeCalendar(date, offset - 1, HOME_CALENDAR_VISIT_PAGE + 1, signal);
  return {
    ...page,
    anchorId: page.visits[0]?.scheduleItemId ?? null,
    visits: page.visits.slice(1),
  };
}

/** 서울 기준 오늘 날짜(YYYY-MM-DD). 홈 캘린더가 처음 여는 날과 같다. */
function seoulTodayDate(): string {
  return new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * 홈 요약을 기다리지 않고 오늘 캘린더의 첫 쪽을 미리 받는다. 캘린더는 요약이 온 뒤에야 그려지므로 그때 시작하면
 * 두 요청이 차례로 끝난다. 같은 쿼리 키를 쓰므로 캘린더가 그려질 때는 받아 둔 값(또는 진행 중인 요청)을 이어 쓴다.
 * 이미 받은 지 30초가 안 됐으면 다시 받지 않고, 실패하면 캘린더가 그려질 때 기존처럼 다시 시도한다.
 */
export function prefetchTodayHomeCalendar(client: QueryClient) {
  const date = seoulTodayDate();
  const queryKey = homeKeys.calendar(date);
  // 선조회는 쿼리의 retryOnMount·refetchOnMount 판정을 거치지 않으므로, 캘린더가 직접 받은 Retry-After 대기 안에서는 보내지 않는다.
  const state = client.getQueryState(queryKey);
  if (state && isWithinServerWait(state)) return Promise.resolve();
  return client.prefetchInfiniteQuery({
    queryKey,
    // signal을 넘겨 로그아웃·세션 전환으로 캐시가 비워질 때 진행 중인 요청도 취소된다.
    queryFn: ({ pageParam, signal }) => getCalendarPage(date, pageParam, signal),
    initialPageParam: 0,
  });
}

/**
 * 선택한 날의 캘린더. 방문은 앞쪽 일부만 받고 더 보기로 이어 받는다. data는 받은 쪽을 합친 하루치다.
 * 전체 건수(visitTotal)를 주지 않는 이전 서버는 방문 전체를 한 번에 주므로 다음 쪽이 없다.
 * 쪽을 받는 사이 그날 방문이 바뀌어 겹쳐 받은 방문이 달라지거나, 같은 방문이 두 번 오거나, 전체 건수가
 * 달라지면 첫 쪽부터 다시 받는다. 그래도 맞지 않으면 incomplete로 알려 사용자가 다시 불러오게 한다.
 * 첫 쪽 자체가 받은 뒤 낡는 것(그 사이 생긴 방문)은 다른 목록 화면과 같은 한계로 남는다.
 */
export function useHomeCalendar(date: string, available = true) {
  const query = useInfiniteQuery({
    queryKey: homeKeys.calendar(date),
    queryFn: ({ pageParam }) => getCalendarPage(date, pageParam),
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
  let drifted = false;
  for (const page of pages ?? []) {
    if (page !== first && page.anchorId !== visits.at(-1)?.scheduleItemId) drifted = true;
    if (page.visitTotal !== first?.visitTotal) drifted = true;
    for (const visit of page.visits) {
      if (seen.has(visit.scheduleItemId)) drifted = true;
      else {
        seen.add(visit.scheduleItemId);
        visits.push(visit);
      }
    }
  }
  const data = first && last ? { ...first, visits, visitTotal: last.visitTotal } : undefined;

  const { isFetching, refetch, fetchNextPage } = query;
  const resyncs = useRef(0);
  useEffect(() => {
    // 같은 날을 함께 구독하는 비활성 관찰자는 다시 받지 않는다.
    if (!available) return;
    if (!drifted) {
      resyncs.current = 0;
      return;
    }
    if (isFetching || resyncs.current >= MAX_CALENDAR_RESYNC) return;
    resyncs.current += 1;
    // 무한 쿼리의 refetch는 첫 쪽부터 차례로 다시 받으며 다음 쪽 위치도 새 응답으로 다시 계산한다.
    void refetch({ cancelRefetch: false });
  }, [available, drifted, isFetching, refetch]);

  return {
    data,
    error: query.error,
    isError: query.isError,
    isSuccess: query.isSuccess,
    isFetching,
    refetch,
    /** 쪽이 맞지 않아 목록에 빠진 방문이 있을 수 있다. 다시 불러오기를 보여 준다. */
    incomplete: drifted && !isFetching,
    reload: () => {
      resyncs.current = 0;
      return refetch();
    },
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
    queryFn: ({ signal }) => listTasks(params, signal),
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

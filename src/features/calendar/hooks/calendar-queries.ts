"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { fetchCalendarDays, fetchCalendarItems } from "../api/calendar.api";
import type { CalendarFilter, CalendarRange } from "../api/calendar.api";

export const calendarKeys = {
  all: ["work-calendar"] as const,
  days: (range: CalendarRange, filter: CalendarFilter) =>
    ["work-calendar", "days", range, filter] as const,
  items: (range: CalendarRange, filter: CalendarFilter) =>
    ["work-calendar", "items", range, filter] as const,
};

/** 월 칸에 적을 날짜별 건수. 원본 화면에서 고치고 돌아오면 바로 맞도록 들어올 때마다 다시 받는다. */
export function useCalendarDays(range: CalendarRange, filter: CalendarFilter, enabled: boolean) {
  return useQuery({
    queryKey: calendarKeys.days(range, filter),
    queryFn: ({ signal }) => fetchCalendarDays(range, filter, signal),
    enabled,
    staleTime: 0,
  });
}

export function useCalendarItems(range: CalendarRange, filter: CalendarFilter) {
  return useInfiniteQuery({
    queryKey: calendarKeys.items(range, filter),
    queryFn: ({ pageParam, signal }) => fetchCalendarItems(range, filter, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasNext ? (last.nextCursor ?? undefined) : undefined),
    staleTime: 0,
  });
}

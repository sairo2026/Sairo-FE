"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { listCategories } from "@/features/property/api/property.api";
import { propertyKeys } from "@/features/property/hooks/property-queries";
import { fetchCustomerDefaults, listPendingRecords } from "../api/quick-records.api";

export const quickRecordKeys = {
  all: ["quick-records"] as const,
  defaults: ["quick-records", "customer-defaults"] as const,
  pendingLists: ["quick-records", "pending"] as const,
  pending: (mine: boolean) => ["quick-records", "pending", mine] as const,
};

/** 대표가 정한 고객 수집 안내 기본값. 다른 사람이 방금 정했을 수 있어 창을 열 때마다 다시 확인한다. */
export function useCustomerDefaults(enabled = true) {
  return useQuery({
    queryKey: quickRecordKeys.defaults,
    queryFn: ({ signal }) => fetchCustomerDefaults(signal),
    enabled,
    staleTime: 0,
  });
}

/** 매물 탭을 열었을 때만 받는 카테고리 목록. 매물 화면과 같은 캐시를 쓴다. */
export function useQuickCategories(enabled: boolean) {
  return useQuery({ queryKey: propertyKeys.categories, queryFn: listCategories, enabled });
}

/** 정리할 기록. 다른 화면에서 채운 항목이 바로 빠지도록 들어올 때마다 다시 받는다. */
export function usePendingRecords(mine: boolean) {
  return useInfiniteQuery({
    queryKey: quickRecordKeys.pending(mine),
    queryFn: ({ pageParam, signal }) => listPendingRecords({ mine, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasNext ? (last.nextCursor ?? undefined) : undefined),
    staleTime: 0,
  });
}

import type { QueryClient } from "@tanstack/react-query";
import { approvedMembersKey, assignableMembersKey } from "./assignable-members";

/**
 * 기능 사이 import 규칙 때문에 각 기능의 키 묶음 대신 그 맨 앞 조각을 쓴다.
 * 맞는지는 assignment-caches.test.ts가 각 기능의 키와 대조해 지킨다.
 */
export const ASSIGNMENT_CACHE_KEYS = {
  officeMemberships: ["office", "memberships"],
  home: ["home"],
  customers: ["customer"],
  properties: ["property"],
} as const;

/**
 * 구성원이 승인·정지·복구·내보내기되면 그 사람의 업무·고객·매물이 대표에게 넘어가거나 담당자
 * 선택지가 달라진다. 구성원 목록만 무효화하면 담당자 필터·업무 창의 선택지와 업무 목록·건수가
 * 30초 동안 이전 값으로 남으므로, 영향받는 캐시를 함께 무효화한다.
 */
export async function invalidateAssignmentCaches(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ASSIGNMENT_CACHE_KEYS.officeMemberships }),
    queryClient.invalidateQueries({ queryKey: approvedMembersKey }),
    queryClient.invalidateQueries({ queryKey: assignableMembersKey }),
    queryClient.invalidateQueries({ queryKey: ASSIGNMENT_CACHE_KEYS.home }),
    queryClient.invalidateQueries({ queryKey: ASSIGNMENT_CACHE_KEYS.customers }),
    queryClient.invalidateQueries({ queryKey: ASSIGNMENT_CACHE_KEYS.properties }),
  ]);
}

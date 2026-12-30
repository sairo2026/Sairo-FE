"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import {
  subscribeLocalSessionChanges,
  subscribeSessionChanges,
} from "@/shared/session/session-broadcast";
import type { SessionChange } from "@/shared/session/session-broadcast";
import {
  readTabPrincipalEpoch,
  subscribeTabPrincipalEpoch,
} from "@/shared/session/session-principal";
import { useWorkFeature } from "@/shared/session/work-features";
import { fetchMatchingCustomers } from "../api/matching-customers.api";
import type { MatchingCustomerPage } from "../api/matching-customers.api";
import { mergeMatchingPages } from "../model/matching-customers";

/** 매물에 맞는 고객 찾기를 보일지. 대표와 소속 공인중개사이고 서버가 제공할 때만 참이다. */
export function useCanFindMatchingCustomers(): boolean {
  const { role } = useOfficeAccess();
  const { status } = useWorkFeature("recommendationReasons");
  return status === "on" && (role === "OWNER" || role === "AGENT");
}

function mergePages(data: InfiniteData<MatchingCustomerPage>) {
  return mergeMatchingPages(data.pages);
}

const subscribeMemberEpoch = (listener: () => void) =>
  subscribeTabPrincipalEpoch("member", listener);
const readMemberEpoch = () => readTabPrincipalEpoch("member");

/**
 * 매물에 맞는 희망 고객. 고객 이름과 전화번호가 들어 있어 화면을 닫거나 보기를 바꾸면 바로 버리고 처음부터 다시 찾는다.
 * 보기·계정·사무소가 다르면 다른 조회이므로 늦게 온 이전 응답이 지금 목록에 섞이지 않는다.
 */
export function useMatchingCustomers(propertyId: number) {
  const { context, role } = useOfficeAccess();
  // round는 처음부터 다시 찾을 때마다 올려 앞서 받은 묶음과 이어 볼 자리를 쓰지 않게 한다.
  const [search, setSearch] = useState({ round: 0, includeExcluded: false, isStopped: false });
  const { includeExcluded, isStopped } = search;
  // 로그인 알림 없이 접근 상태만 바뀌어도 바로 다시 그려 이전 계정으로 찾은 고객을 남기지 않는다.
  const memberEpoch = useSyncExternalStore(subscribeMemberEpoch, readMemberEpoch, () => 0);

  useEffect(() => {
    function onChange({ scope }: SessionChange) {
      if (scope !== "member") return;
      setSearch(({ round }) => ({ round: round + 1, includeExcluded: false, isStopped: true }));
    }
    const stopOtherTabs = subscribeSessionChanges(onChange);
    const stopThisTab = subscribeLocalSessionChanges(onChange);
    return () => {
      stopOtherTabs();
      stopThisTab();
    };
  }, []);

  const query = useInfiniteQuery({
    queryKey: [
      "property",
      "matching-customers",
      propertyId,
      { includeExcluded, round: search.round },
      context.officeId ?? null,
      role,
      memberEpoch,
    ],
    queryFn: ({ pageParam, signal }) =>
      fetchMatchingCustomers(propertyId, { includeExcluded, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    // 이미 물어본 자리를 서버가 다시 주면 되풀이하지 않는다. 화면은 처음부터 다시 찾게 한다.
    getNextPageParam: (last, _pages, _param, asked) =>
      last.hasNext && last.nextCursor && !asked.includes(last.nextCursor)
        ? last.nextCursor
        : undefined,
    select: mergePages,
    enabled: !isStopped,
    staleTime: Infinity,
    gcTime: 0,
  });

  return {
    query,
    includeExcluded,
    /** 보기를 바꾸면 받은 목록을 버리고 처음부터 다시 찾는다. */
    setIncludeExcluded: (next: boolean) =>
      setSearch(({ round }) => ({ round: round + 1, includeExcluded: next, isStopped: false })),
    /** 로그인이 바뀌어 목록을 비우고 멈춘 상태 */
    isStopped,
    restart: () =>
      setSearch((current) => ({ ...current, round: current.round + 1, isStopped: false })),
  };
}

"use client";

import type { Query, QueryClient } from "@tanstack/react-query";
import { ApiError } from "@/shared/api/client";
import { useEffect, useRef } from "react";
import type { AuthContextResponse } from "@/lib/api/contracts/common.schema";
import type { OpsMeResponse } from "@/lib/api/contracts/ops-session.schema";
import { announceDetectedSignIn } from "@/shared/session/session-broadcast";
import type { SessionScope } from "@/shared/session/session-broadcast";
import {
  confirmSessionPrincipalInTab,
  consumeSessionChangeAnnounced,
  forgetConfirmedSessionPrincipalInTab,
  isDifferentPrincipal,
  rememberSessionPrincipal,
} from "@/shared/session/session-principal";
import type { SessionPrincipal } from "@/shared/session/session-principal";
import { dropOtherAccountsHandovers } from "@/shared/session/unconfirmed-handover";
import { fetchMe } from "../api/account.api";
import { authContextQueryKey, operatorQueryKey } from "./use-auth-context";

function scopeOf(query: Query): SessionScope | null {
  const key = JSON.stringify(query.queryKey);
  if (key === JSON.stringify(authContextQueryKey)) return "member";
  if (key === JSON.stringify(operatorQueryKey)) return "operator";
  return null;
}

// 세션 조회 응답에서 주체가 바뀌었을 수 있는 값만 모은다. 같은 값으로 다시 조회한 것은 다시 확인하지 않는다.
function fingerprintOf(scope: SessionScope, data: unknown): string {
  if (scope === "operator") return String((data as OpsMeResponse).operatorId);
  const context = data as AuthContextResponse;
  return JSON.stringify([
    context.accessCondition,
    context.officeId ?? null,
    context.role ?? null,
    context.pendingRegistrationId ?? null,
    context.pendingMembershipId ?? null,
  ]);
}

async function principalOf(scope: SessionScope, data: unknown): Promise<SessionPrincipal> {
  if (scope === "operator") return { userId: (data as OpsMeResponse).operatorId, officeId: null };
  // 회원 세션 조회 응답에는 사용자 ID가 없어서 내 정보에서 읽는다.
  const me = await fetchMe();
  return { userId: me.userId, officeId: (data as AuthContextResponse).officeId ?? null };
}

/**
 * 로그인한 화면에 도착해 세션 조회가 성공하면, 이 브라우저가 직전에 알던 주체와 비교한다.
 * 다르면 다른 탭에 로그인을 알린다. 로그인 화면이 이미 알렸거나 이 탭이 다른 탭의 알림을 받아 이동한 경우는 다시 알리지 않는다.
 * 이 탭이 다른 주체의 화면을 띄운 채로 새 주체를 알게 되면 onChangedInTab으로 이 탭의 화면도 정리하게 한다.
 */
export function useSessionPrincipalSync(
  queryClient: QueryClient,
  onChangedInTab: (scope: SessionScope) => void,
) {
  const inTab = useRef<Partial<Record<SessionScope, SessionPrincipal>>>({});
  const onChangedInTabRef = useRef(onChangedInTab);

  useEffect(() => {
    onChangedInTabRef.current = onChangedInTab;
  }, [onChangedInTab]);

  useEffect(() => {
    const cache = queryClient.getQueryCache();
    const checked = new WeakMap<Query, string>();
    // 주체 확인은 비동기라, 확인하는 사이 세션이 바뀌었다면 늦게 도착한 결과를 버리기 위한 세대 번호다.
    const generation: Record<SessionScope, number> = { member: 0, operator: 0 };
    let isActive = true;

    function invalidateTabPrincipal(scope: SessionScope) {
      generation[scope] += 1;
      forgetConfirmedSessionPrincipalInTab(scope);
    }

    function apply(scope: SessionScope, principal: SessionPrincipal) {
      if (scope === "member") dropOtherAccountsHandovers(principal);
      confirmSessionPrincipalInTab(scope, principal);
      const isAnnounced = consumeSessionChangeAnnounced(scope);
      const previousInBrowser = rememberSessionPrincipal(scope, principal);
      const previousInTab = inTab.current[scope];
      inTab.current[scope] = principal;
      if (isAnnounced) return;
      if (previousInBrowser && isDifferentPrincipal(previousInBrowser, principal)) {
        announceDetectedSignIn(scope);
      }
      if (previousInTab && isDifferentPrincipal(previousInTab, principal)) {
        onChangedInTabRef.current(scope);
      }
    }

    function check(query: Query) {
      const scope = scopeOf(query);
      if (!scope || query.state.status !== "success" || query.state.data === undefined) return;
      const fingerprint = fingerprintOf(scope, query.state.data);
      const previousFingerprint = checked.get(query);
      if (previousFingerprint === fingerprint) return;
      // 같은 조회가 다른 값으로 바뀌었다면 새 주체의 확인이 끝나기 전에는 이전 주체를 이 탭의 확인값으로 쓰지 않는다.
      if (previousFingerprint !== undefined) invalidateTabPrincipal(scope);
      checked.set(query, fingerprint);
      generation[scope] += 1;
      const startedAt = generation[scope];
      principalOf(scope, query.state.data)
        .then((principal) => {
          if (isActive && generation[scope] === startedAt) apply(scope, principal);
        })
        .catch(() => {
          // 내 정보를 읽지 못하면 이번에는 비교하지 않는다. 다음 세션 조회에서 다시 확인한다.
          checked.delete(query);
        });
    }

    for (const queryKey of [authContextQueryKey, operatorQueryKey]) {
      const query = cache.find({ queryKey, exact: true });
      if (query) check(query);
    }
    const unsubscribe = cache.subscribe((event) => {
      if (event.type === "removed") {
        // 로그아웃·세션 만료·다른 탭의 세션 변경으로 조회가 비워지면 이 탭이 확인한 주체도 함께 지운다.
        const scope = scopeOf(event.query);
        if (scope) invalidateTabPrincipal(scope);
        return;
      }
      if (event.type === "updated") {
        // 접근 상태 조회가 401로 끝나 오류 상태로 캐시에 남는 경로(전역 만료 처리를 건너뛴다)에서도 이전 주체를 쓰지 않는다.
        const scope = scopeOf(event.query);
        if (
          scope &&
          event.query.state.status === "error" &&
          event.query.state.error instanceof ApiError &&
          event.query.state.error.status === 401
        ) {
          invalidateTabPrincipal(scope);
          // 같은 값으로 회복해도 다음 성공에서 주체를 다시 읽도록 이전 확인 기록을 지운다.
          checked.delete(event.query);
          return;
        }
      }
      if (event.type === "added" || event.type === "updated") check(event.query);
    });
    return () => {
      isActive = false;
      unsubscribe();
    };
  }, [queryClient]);
}

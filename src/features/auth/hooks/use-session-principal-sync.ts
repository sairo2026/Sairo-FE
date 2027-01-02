"use client";

import type { Query, QueryClient } from "@tanstack/react-query";
import { ApiError } from "@/shared/api/client";
import { useEffect, useRef } from "react";
import type { SessionContext as AuthContextResponse } from "../api/auth-context.api";
import type { OpsMeResponse } from "@/lib/api/contracts/ops-session.schema";
import { announceDetectedSignIn } from "@/shared/session/session-broadcast";
import type { SessionScope } from "@/shared/session/session-broadcast";
import {
  confirmSessionPrincipalInTab,
  consumeSessionChangeAnnounced,
  forgetConfirmedSessionPrincipalInTab,
  isDifferentPrincipal,
  pauseSessionPrincipalCheck,
  readConfirmedSessionPrincipal,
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
    context.userId ?? null,
    context.accessCondition,
    context.officeId ?? null,
    context.role ?? null,
    context.pendingRegistrationId ?? null,
    context.pendingMembershipId ?? null,
  ]);
}

async function principalOf(scope: SessionScope, data: unknown): Promise<SessionPrincipal> {
  if (scope === "operator") return { userId: (data as OpsMeResponse).operatorId, officeId: null };
  const context = data as AuthContextResponse;
  if (context.userId !== undefined) {
    return { userId: context.userId, officeId: context.officeId ?? null };
  }
  // 이전 서버와 병행하는 동안에는 기존 조회를 유지한다.
  const me = await fetchMe();
  return { userId: me.userId, officeId: (data as AuthContextResponse).officeId ?? null };
}

/**
 * 로그인한 화면에 도착해 세션 조회가 성공하면, 이 브라우저가 직전에 알던 주체와 비교한다.
 * 다르면 다른 탭에 로그인을 알린다. 로그인 화면이 이미 알렸거나 이 탭이 다른 탭의 알림을 받아 이동한 경우는 다시 알리지 않는다.
 * 이 탭이 다른 주체의 화면을 띄운 채로 새 주체를 알게 되면 onChangedInTab으로 이 탭의 화면도 정리하게 한다.
 * 접근 상태의 사무소가 다른 사무소로 바뀌면 사용자 확인을 기다리지 않고, 새 사무소가 화면에 그려지기 전에
 * onOfficeChangedInTab("changed")를 부른다. 사용자 확인이 끝나거나 실패하면 "settled"로 한 번 더 알린다.
 */
export function useSessionPrincipalSync(
  queryClient: QueryClient,
  onChangedInTab: (scope: SessionScope) => void,
  onOfficeChangedInTab: (step: "changed" | "settled") => void,
  onLegacyCheck: (step: "pending" | "failed" | "idle") => void,
) {
  const inTab = useRef<Partial<Record<SessionScope, SessionPrincipal>>>({});
  const onChangedInTabRef = useRef(onChangedInTab);
  const onOfficeChangedInTabRef = useRef(onOfficeChangedInTab);

  useEffect(() => {
    onChangedInTabRef.current = onChangedInTab;
    onOfficeChangedInTabRef.current = onOfficeChangedInTab;
  }, [onChangedInTab, onOfficeChangedInTab]);

  useEffect(() => {
    const cache = queryClient.getQueryCache();
    const checked = new WeakMap<Query, string>();
    const lastLegacyUpdate = new WeakMap<Query, number>();
    // 주체 확인은 비동기라, 확인하는 사이 세션이 바뀌었다면 늦게 도착한 결과를 버리기 위한 세대 번호다.
    const generation: Record<SessionScope, number> = { member: 0, operator: 0 };
    // 이 탭의 조회 결과가 속한 사무소. 소속이 잠시 비어도 남겨 두어 다른 사무소로 이어지는 것을 알아본다.
    let officeInTab: number | null = null;
    let isOfficeUnsettled = false;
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

    // 캐시 알림은 화면이 다시 그려지기 전에 온다. 여기서 바로 정리해야 새 사무소 화면에 이전 목록이 섞이지 않는다.
    function checkOffice(context: AuthContextResponse) {
      const officeId = context.officeId ?? null;
      const known = inTab.current.member;
      // 같은 사무소 안에서도 계정이 바뀌면 목록과 입력을 함께 버린다.
      // 구 서버 조회가 끝나지 않아 직전 사용자가 불명확한 경우도 포함한다.
      const changedUser =
        context.userId !== undefined &&
        (known ? context.userId !== known.userId : officeInTab !== null);
      const changedOffice = officeId !== null && officeInTab !== null && officeId !== officeInTab;
      const unconfirmedOffice = !known && officeInTab !== null && officeId === officeInTab;
      if (officeId !== null || changedUser) officeInTab = officeId;
      // 최초 확인이 실패하거나 지연된 동안 목록이 이미 그려졌다면 같은 사무소라도 이전 계정을 신뢰하지 않는다.
      if (!changedUser && !changedOffice && !unconfirmedOffice) return;
      // 이전 주체의 화면은 여기서 모두 정리하므로 사용자 확인이 끝난 뒤 같은 변화로 다시 정리하지 않는다.
      delete inTab.current.member;
      isOfficeUnsettled = true;
      onOfficeChangedInTabRef.current("changed");
    }

    function settleOffice(scope: SessionScope) {
      if (scope !== "member" || !isOfficeUnsettled) return;
      isOfficeUnsettled = false;
      onOfficeChangedInTabRef.current("settled");
    }

    function check(query: Query) {
      const scope = scopeOf(query);
      if (!scope || query.state.status !== "success" || query.state.data === undefined) return;
      const fingerprint = fingerprintOf(scope, query.state.data);
      const previousFingerprint = checked.get(query);
      // 구서버 응답은 같은 사무소에서 바뀐 계정을 구분할 수 없다.
      // 한 번의 실제 성공마다 한 번만 확인하고, 같은 응답의 캐시 알림은 무시한다.
      const legacy =
        scope === "member" && (query.state.data as AuthContextResponse).userId === undefined;
      // 약관 재동의 전에는 이전 서버가 내 정보 조회를 거절한다. 업무 화면도 열리지 않으므로 재동의를 마친 응답에서 확인한다.
      if (legacy && (query.state.data as AuthContextResponse).reconsentRequired) {
        if (readConfirmedSessionPrincipal(scope)) invalidateTabPrincipal(scope);
        checked.delete(query);
        return;
      }
      if (legacy) {
        if (lastLegacyUpdate.get(query) === query.state.dataUpdateCount) return;
        lastLegacyUpdate.set(query, query.state.dataUpdateCount);
      } else if (previousFingerprint === fingerprint) return;
      // 같은 조회가 다른 값으로 바뀌었다면 새 주체의 확인이 끝나기 전에는 이전 주체를 이 탭의 확인값으로 쓰지 않는다.
      const rechecking =
        legacy &&
        officeInTab !== null &&
        officeInTab === (query.state.data as AuthContextResponse).officeId;
      if (rechecking && inTab.current.member) pauseSessionPrincipalCheck(scope);
      else if (
        rechecking ||
        (previousFingerprint !== undefined && previousFingerprint !== fingerprint)
      )
        invalidateTabPrincipal(scope);
      if (scope === "member") onLegacyCheck(rechecking ? "pending" : "idle");
      checked.set(query, fingerprint);
      if (scope === "member") checkOffice(query.state.data as AuthContextResponse);
      generation[scope] += 1;
      const startedAt = generation[scope];
      principalOf(scope, query.state.data)
        .then((principal) => {
          if (!isActive || generation[scope] !== startedAt) return;
          const previous = inTab.current[scope];
          if (rechecking && previous && isDifferentPrincipal(previous, principal))
            forgetConfirmedSessionPrincipalInTab(scope);
          apply(scope, principal);
          if (rechecking) onLegacyCheck("idle");
          settleOffice(scope);
        })
        .catch(() => {
          // 같은 사무소의 기존 화면은 사용자를 확인하지 못한 채로 다시 열지 않는다.
          if (!isActive || generation[scope] !== startedAt) return;
          checked.delete(query);
          if (legacy) forgetConfirmedSessionPrincipalInTab(scope);
          if (rechecking) {
            delete inTab.current.member;
            onLegacyCheck("failed");
          }
          settleOffice(scope);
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
        if (scope === "member") {
          onLegacyCheck("idle");
          officeInTab = null;
          isOfficeUnsettled = false;
        }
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
          if (scope === "member") onLegacyCheck("idle");
          return;
        }
      }
      if (event.type === "added" || event.type === "updated") check(event.query);
    });
    return () => {
      isActive = false;
      unsubscribe();
    };
  }, [queryClient, onLegacyCheck]);
}

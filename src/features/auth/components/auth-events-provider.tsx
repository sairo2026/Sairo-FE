"use client";

import { useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { AuthContextResponse } from "@/lib/api/contracts/common.schema";
import { ConsentRequiredDialog } from "@/features/subprocessing/components/consent-required-dialog";
import type { OpsMeResponse } from "@/lib/api/contracts/ops-session.schema";
import {
  setSessionRecoveryHandler,
  setStepUpHandler,
  subscribeApiAuthEvents,
  subscribeStepUpCompleted,
} from "@/shared/api/auth-events";
import { WORK_HOME_PATH } from "@/shared/lib/app-paths";
import { subscribeSessionChanges } from "@/shared/session/session-broadcast";
import type { SessionScope } from "@/shared/session/session-broadcast";
import { markSessionChangeAnnounced } from "@/shared/session/session-principal";
import { OpsStepUpDialog } from "@/features/ops/components/common/ops-step-up-dialog";
import { recoverOperatorSession } from "@/features/ops/trusted-device/trusted-device-api";
import { authContextQueryKey, operatorQueryKey } from "../hooks/use-auth-context";
import { useSessionPrincipalSync } from "../hooks/use-session-principal-sync";
import { safeNextPath } from "../model/landing";
import { AUTH_ROUTES } from "../model/routes";
import { SessionExpiredDialog } from "./session-expired-dialog";
import { StepUpDialog } from "./step-up-dialog";

function isOpsPath(pathname: string): boolean {
  return pathname === "/ops" || pathname.startsWith("/ops/");
}

type StepUpRequest = { resolve: (isSuccess: boolean) => void; operatorId?: number };
type SessionExpiry = {
  scope: SessionScope;
  destination: string | null;
  /** 만료 때 보고 있던 회원 화면 경로. 다시 로그인한 뒤 돌아오는 데 쓴다. 쿼리는 담지 않는다. */
  returnTo?: string | null;
};

/** 경로 자체에 일회용 값(링크 토큰)이 든 공개 링크는 로그인 주소에 실어 남기지 않는다. */
const LINK_TOKEN_PATH_PREFIXES = ["/approver/", "/visit-responses/"] as const;

function isLinkTokenPath(path: string): boolean {
  return LINK_TOKEN_PATH_PREFIXES.some((prefix) => path.startsWith(prefix));
}

/**
 * 로그인하면 돌아올 화면을 붙인 로그인 주소. 주소의 쿼리·해시에는 일회용 값이 있을 수 있어 경로만 쓰고,
 * 로그인·가입 화면 자신이나 검증을 통과하지 못하는 경로는 붙이지 않는다. 운영 콘솔 로그인은 복귀 경로를 받지 않는다.
 */
function loginUrlWithReturn(loginRoute: string, returnTo: string | null | undefined): string {
  const safe = returnTo && !isLinkTokenPath(returnTo) ? safeNextPath(returnTo) : null;
  return safe ? `${loginRoute}?next=${encodeURIComponent(safe)}` : loginRoute;
}

/**
 * API client가 알리는 세션 만료, 재동의 필요, 재인증 필요를 한곳에서 받아 처리한다.
 * 세션 만료는 로그인 중이던 사용자에게만 대화상자를 보이고 그렇지 않으면 로그인 화면으로 보낸다.
 */
export function AuthEventsProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const [sessionExpiry, setSessionExpiry] = useState<SessionExpiry | null>(null);
  const sessionExpiryRef = useRef<SessionExpiry | null>(null);
  const [stepUp, setStepUp] = useState<StepUpRequest | null>(null);
  const [hasStepUpNotice, setHasStepUpNotice] = useState(false);
  const [consentRequired, setConsentRequired] = useState<{
    isOwner: boolean;
    allowedTasks?: string[];
  } | null>(null);
  const pendingStepUp = useRef<Promise<boolean> | null>(null);
  const stepUpRequestRef = useRef<StepUpRequest | null>(null);
  const pathnameRef = useRef(pathname);

  const finishStepUp = useCallback((request: StepUpRequest | null, isSuccess: boolean) => {
    if (!request || stepUpRequestRef.current !== request) return;
    stepUpRequestRef.current = null;
    pendingStepUp.current = null;
    request.resolve(isSuccess);
    setStepUp(null);
  }, []);

  const updateSessionExpiry = useCallback((expiry: SessionExpiry | null) => {
    sessionExpiryRef.current = expiry;
    setSessionExpiry(expiry);
  }, []);

  useEffect(() => {
    pathnameRef.current = pathname;
    if (sessionExpiryRef.current?.destination === pathname) updateSessionExpiry(null);
  }, [pathname, updateSessionExpiry]);

  useEffect(() => {
    return subscribeApiAuthEvents((event) => {
      const isOps = isOpsPath(pathnameRef.current);
      if (event.type === "session-expired") {
        if (sessionExpiryRef.current) return;
        const loginRoute = isOps ? AUTH_ROUTES.opsLogin : AUTH_ROUTES.login;
        const wasSignedIn =
          queryClient.getQueryData(isOps ? operatorQueryKey : authContextQueryKey) !== undefined;
        if (wasSignedIn) {
          if (pathnameRef.current !== loginRoute) {
            updateSessionExpiry({
              scope: isOps ? "operator" : "member",
              destination: null,
              returnTo: isOps ? null : pathnameRef.current,
            });
            setHasStepUpNotice(false);
            finishStepUp(stepUpRequestRef.current, false);
          }
          queryClient.clear();
        } else if (pathnameRef.current !== loginRoute) {
          router.replace(loginUrlWithReturn(loginRoute, isOps ? null : pathnameRef.current));
        }
        return;
      }
      if (isOps) return;
      if (event.type === "office-restricted") {
        // 서버가 읽기 전용 상태를 알려 주면 접근 상태를 다시 읽어 화면을 읽기 전용으로 바꾼다.
        void queryClient.invalidateQueries({ queryKey: authContextQueryKey });
        return;
      }
      if (event.type === "consent-required") {
        // 재위탁 필수 동의가 없어 막힌 요청이다. 일반 권한 오류로 두지 않고 동의 안내를 띄운다.
        const context = queryClient.getQueryData<AuthContextResponse>(authContextQueryKey);
        setConsentRequired({
          isOwner: context?.role === "OWNER",
          allowedTasks: event.error.allowedTasks,
        });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: authContextQueryKey });
      if (pathnameRef.current !== AUTH_ROUTES.reconsent) router.replace(AUTH_ROUTES.reconsent);
    });
  }, [finishStepUp, queryClient, router, updateSessionExpiry]);

  // 같은 브라우저의 다른 탭에서 로그인·로그아웃하거나 소속이 바뀌면 이전 조회 결과를 지운다.
  // 로그아웃 시 로그인 화면으로 보내고, 나머지는 첫 화면에서 현재 서버 권한을 다시 확인한다.
  useEffect(() => {
    return subscribeSessionChanges((change) => {
      const isOps = isOpsPath(pathnameRef.current);
      if ((change.scope === "operator") !== isOps) return;
      const wasSignedIn =
        queryClient.getQueryData(isOps ? operatorQueryKey : authContextQueryKey) !== undefined;
      const expiry = sessionExpiryRef.current;
      if (!wasSignedIn && expiry?.scope !== change.scope) return;
      // 이 탭이 이동한 화면에서 새 주체를 확인해도 다른 탭은 이미 알고 있으므로 다시 알리지 않는다.
      if (change.type === "signed-in") markSessionChangeAnnounced(change.scope);
      const loginRoute = isOps ? AUTH_ROUTES.opsLogin : AUTH_ROUTES.login;
      const homeRoute = isOps ? AUTH_ROUTES.opsHome : WORK_HOME_PATH;
      const destination = change.type === "signed-out" ? loginRoute : homeRoute;
      if (expiry) {
        updateSessionExpiry(
          destination === pathnameRef.current ? null : { scope: change.scope, destination },
        );
      }
      finishStepUp(stepUpRequestRef.current, false);
      setHasStepUpNotice(false);
      setConsentRequired(null);
      queryClient.clear();
      router.replace(destination);
    });
  }, [finishStepUp, queryClient, router, updateSessionExpiry]);

  // 카카오 로그인처럼 서버가 바로 업무 화면으로 보낸 로그인은 착지한 화면이 주체 변화를 확인해 다른 탭에 알린다.
  // 이 탭이 이전 주체의 화면을 띄운 채로 새 주체를 알게 되면 이 탭의 조회 결과도 지우고 첫 화면으로 보낸다.
  const resetForNewPrincipal = useCallback(
    (scope: SessionScope) => {
      const isOps = isOpsPath(pathnameRef.current);
      if ((scope === "operator") !== isOps) return;
      const destination = isOps ? AUTH_ROUTES.opsHome : WORK_HOME_PATH;
      if (sessionExpiryRef.current) {
        updateSessionExpiry(destination === pathnameRef.current ? null : { scope, destination });
      }
      finishStepUp(stepUpRequestRef.current, false);
      setHasStepUpNotice(false);
      queryClient.clear();
      router.replace(destination);
    },
    [finishStepUp, queryClient, router, updateSessionExpiry],
  );
  useSessionPrincipalSync(queryClient, resetForNewPrincipal);

  // 운영 콘솔에서 만료된 세션은 이 브라우저가 신뢰 기기로 등록된 같은 운영자일 때만 서버의 갱신으로 되살린다.
  // 이미 만료 안내가 떠 있으면 되살리지 않고 #701의 화면 보호를 그대로 따른다.
  useEffect(() => {
    setSessionRecoveryHandler(() => {
      if (sessionExpiryRef.current || !isOpsPath(pathnameRef.current))
        return Promise.resolve(false);
      return recoverOperatorSession(
        queryClient.getQueryData<OpsMeResponse>(operatorQueryKey)?.operatorId,
      );
    });
    return () => setSessionRecoveryHandler(null);
  }, [queryClient]);

  useEffect(() => {
    setStepUpHandler(() => {
      if (sessionExpiryRef.current) return Promise.resolve(false);
      if (pendingStepUp.current) return pendingStepUp.current;
      const operatorId = isOpsPath(pathnameRef.current)
        ? queryClient.getQueryData<OpsMeResponse>(operatorQueryKey)?.operatorId
        : undefined;
      const promise = new Promise<boolean>((resolve) => {
        const request = { resolve, operatorId };
        stepUpRequestRef.current = request;
        setStepUp(request);
      });
      pendingStepUp.current = promise;
      return promise;
    });
    return () => setStepUpHandler(null);
  }, [queryClient]);

  useEffect(
    () =>
      subscribeStepUpCompleted(() => {
        if (!sessionExpiryRef.current) setHasStepUpNotice(true);
      }),
    [],
  );

  const confirmSessionExpired = useCallback(() => {
    const expiry = sessionExpiryRef.current;
    if (!expiry) return;
    const destination = expiry.scope === "operator" ? AUTH_ROUTES.opsLogin : AUTH_ROUTES.login;
    if (destination === pathnameRef.current) {
      updateSessionExpiry(null);
      return;
    }
    updateSessionExpiry({ scope: expiry.scope, destination });
    router.replace(
      expiry.scope === "operator" ? destination : loginUrlWithReturn(destination, expiry.returnTo),
    );
  }, [router, updateSessionExpiry]);

  const hidePreviousScreen = sessionExpiry !== null && sessionExpiry.destination !== pathname;

  return (
    <>
      {hidePreviousScreen ? null : children}
      {hidePreviousScreen ? <SessionExpiredDialog onConfirm={confirmSessionExpired} /> : null}
      {!hidePreviousScreen && consentRequired ? (
        <ConsentRequiredDialog
          isOwner={consentRequired.isOwner}
          allowedTasks={consentRequired.allowedTasks}
          onClose={() => setConsentRequired(null)}
        />
      ) : null}
      {!hidePreviousScreen && hasStepUpNotice ? (
        <div
          role="status"
          className="fixed right-4 bottom-4 left-4 z-[60] flex items-center justify-between gap-3 rounded-control border border-primary bg-primary px-4 py-3 text-caption font-medium text-white shadow-popup sm:left-auto"
        >
          <span>카카오로 본인 확인을 마쳤습니다. 10분 안에 하던 작업을 다시 진행해 주세요.</span>
          <button
            type="button"
            aria-label="본인 확인 알림 닫기"
            onClick={() => setHasStepUpNotice(false)}
            className="flex size-6 shrink-0 items-center justify-center text-current"
          >
            ×
          </button>
        </div>
      ) : null}
      {!hidePreviousScreen && stepUp && isOpsPath(pathname) ? (
        <OpsStepUpDialog
          expectedOperatorId={stepUp.operatorId}
          onSuccess={() => finishStepUp(stepUp, true)}
          onCancel={() => finishStepUp(stepUp, false)}
        />
      ) : null}
      {!hidePreviousScreen && stepUp && !isOpsPath(pathname) ? (
        <StepUpDialog
          onSuccess={() => finishStepUp(stepUp, true)}
          onCancel={() => finishStepUp(stepUp, false)}
        />
      ) : null}
    </>
  );
}

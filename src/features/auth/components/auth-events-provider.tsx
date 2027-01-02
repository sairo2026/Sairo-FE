"use client";

import { hashKey, useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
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
import {
  notifyMemberSessionExpiry,
  subscribeLocalSessionChanges,
  subscribeSessionChanges,
} from "@/shared/session/session-broadcast";
import type { SessionScope } from "@/shared/session/session-broadcast";
import {
  forgetConfirmedSessionPrincipalInTab,
  markSessionChangeAnnounced,
  readConfirmedSessionPrincipal,
} from "@/shared/session/session-principal";
import { clearUnconfirmedHandovers } from "@/shared/session/unconfirmed-handover";
import { OpsStepUpDialog } from "@/features/ops/components/common/ops-step-up-dialog";
import { recoverOperatorSession } from "@/features/ops/trusted-device/trusted-device-api";
import { authContextQueryKey, operatorQueryKey } from "../hooks/use-auth-context";
import { useSessionPrincipalSync } from "../hooks/use-session-principal-sync";
import { saveReturnPath } from "../model/return-path";
import { AUTH_ROUTES } from "../model/routes";
import { clearSignupDraftForSessionChange } from "../model/signup-draft";
import { SessionExpiredDialog } from "./session-expired-dialog";
import { StepUpDialog } from "./step-up-dialog";

function isOpsPath(pathname: string): boolean {
  return pathname === "/ops" || pathname.startsWith("/ops/");
}

type StepUpRequest = { resolve: (isSuccess: boolean) => void; operatorId?: number };
type SessionExpiry = { scope: SessionScope; destination: string | null };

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
  // 조회 결과를 지워도 이미 떠 있는 화면은 받아 둔 값을 계속 그린다. 주체가 바뀌면 이 번호를 올려 화면을 새로 만든다.
  const [screenVersion, setScreenVersion] = useState(0);
  const officeChangePathRef = useRef<string | null>(null);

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
      if (event.scope && (event.scope === "operator") !== isOps) return;
      if (event.type === "session-expired") {
        if (!isOps) clearSignupDraftForSessionChange();
        if (sessionExpiryRef.current) return;
        const loginRoute = isOps ? AUTH_ROUTES.opsLogin : AUTH_ROUTES.login;
        const wasSignedIn =
          queryClient.getQueryData(isOps ? operatorQueryKey : authContextQueryKey) !== undefined;
        if (wasSignedIn) {
          if (pathnameRef.current !== loginRoute) {
            // 다시 로그인한 뒤 이 화면으로 돌아올 수 있게 경로만 탭 안에 잠시 둔다(운영 콘솔 제외).
            if (!isOps) {
              notifyMemberSessionExpiry();
              saveReturnPath(pathnameRef.current, readConfirmedSessionPrincipal("member"));
            }
            updateSessionExpiry({ scope: isOps ? "operator" : "member", destination: null });
            setHasStepUpNotice(false);
            finishStepUp(stepUpRequestRef.current, false);
          }
          queryClient.clear();
        } else if (pathnameRef.current !== loginRoute) {
          if (!isOps) {
            saveReturnPath(pathnameRef.current, readConfirmedSessionPrincipal("member"));
          }
          router.replace(loginRoute);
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

  // 로그인과 로그아웃 사이에 공용 PC의 이전 가입 입력이 이어지지 않게 한다.
  useEffect(
    () =>
      subscribeLocalSessionChanges((change) => {
        if (change.scope === "member") clearSignupDraftForSessionChange();
      }),
    [],
  );

  // 같은 브라우저의 다른 탭에서 로그인·로그아웃하거나 소속이 바뀌면 이전 조회 결과를 지운다.
  // 로그아웃 시 로그인 화면으로 보내고, 나머지는 첫 화면에서 현재 서버 권한을 다시 확인한다.
  useEffect(() => {
    return subscribeSessionChanges((change) => {
      if (change.scope === "member") {
        clearSignupDraftForSessionChange();
        // 로그인 알림은 같은 계정일 수 있으므로 계정을 확인한 뒤에 다른 계정 것만 지운다.
        if (change.type === "signed-out") clearUnconfirmedHandovers();
      }
      const isOps = isOpsPath(pathnameRef.current);
      if ((change.scope === "operator") !== isOps) return;
      const wasSignedIn =
        queryClient.getQueryData(isOps ? operatorQueryKey : authContextQueryKey) !== undefined;
      const expiry = sessionExpiryRef.current;
      if (!wasSignedIn && expiry?.scope !== change.scope) {
        // 첫 확인이 아직 캐시에 없어도 이전 요청은 진행 중일 수 있다. 공개 화면은 이동시키지 않는다.
        forgetConfirmedSessionPrincipalInTab(change.scope);
        const queryKey = isOps ? operatorQueryKey : authContextQueryKey;
        const state = queryClient.getQueryState(queryKey);
        if (state && state.fetchStatus !== "idle") {
          if (change.type === "signed-in") markSessionChangeAnnounced(change.scope);
          void queryClient.resetQueries({ queryKey, exact: true });
        }
        return;
      }
      // 이 탭이 이동한 화면에서 새 주체를 확인해도 다른 탭은 이미 알고 있으므로 다시 알리지 않는다.
      if (change.type === "signed-in") markSessionChangeAnnounced(change.scope);
      const loginRoute = isOps ? AUTH_ROUTES.opsLogin : AUTH_ROUTES.login;
      const homeRoute = isOps ? AUTH_ROUTES.opsHome : WORK_HOME_PATH;
      const destination = change.type === "signed-out" ? loginRoute : homeRoute;
      // 다른 탭의 로그아웃도 이동 완료 전에 기존 화면을 제거한다.
      if (expiry || change.type === "signed-out") {
        updateSessionExpiry(
          destination === pathnameRef.current ? null : { scope: change.scope, destination },
        );
      }
      finishStepUp(stepUpRequestRef.current, false);
      setHasStepUpNotice(false);
      setConsentRequired(null);
      queryClient.clear();
      setScreenVersion((version) => version + 1);
      router.replace(destination);
    });
  }, [finishStepUp, queryClient, router, updateSessionExpiry]);

  // 카카오 로그인처럼 서버가 바로 업무 화면으로 보낸 로그인은 착지한 화면이 주체 변화를 확인해 다른 탭에 알린다.
  // 이 탭이 이전 주체의 화면을 띄운 채로 새 주체를 알게 되면 이 탭의 조회 결과도 지우고 첫 화면으로 보낸다.
  const resetForNewPrincipal = useCallback(
    (scope: SessionScope) => {
      if (scope === "member") clearSignupDraftForSessionChange();
      const isOps = isOpsPath(pathnameRef.current);
      if ((scope === "operator") !== isOps) return;
      const destination = isOps ? AUTH_ROUTES.opsHome : WORK_HOME_PATH;
      if (sessionExpiryRef.current) {
        updateSessionExpiry(destination === pathnameRef.current ? null : { scope, destination });
      }
      finishStepUp(stepUpRequestRef.current, false);
      setHasStepUpNotice(false);
      setConsentRequired(null);
      queryClient.clear();
      setScreenVersion((version) => version + 1);
      router.replace(destination);
    },
    [finishStepUp, queryClient, router, updateSessionExpiry],
  );
  // 접근 상태가 다른 사무소를 알려 주면 방금 받은 접근 상태만 남기고 이전 사무소의 조회·처리 결과를 바로 지운다.
  // 첫 화면으로 옮기는 것은 다른 탭에 알릴지 판단하는 사용자 확인이 끝난 뒤에 한다.
  const resetForNewOffice = useCallback(
    (step: "changed" | "settled") => {
      if (step === "settled") {
        // 확인을 기다리는 사이 다른 화면으로 옮겼으면 그 화면은 이미 새 사무소의 것이므로 끌어오지 않는다.
        if (officeChangePathRef.current === pathnameRef.current) router.replace(WORK_HOME_PATH);
        return;
      }
      officeChangePathRef.current = pathnameRef.current;
      clearSignupDraftForSessionChange();
      finishStepUp(stepUpRequestRef.current, false);
      setHasStepUpNotice(false);
      setConsentRequired(null);
      const accessHash = hashKey(authContextQueryKey);
      queryClient.removeQueries({ predicate: (query) => query.queryHash !== accessHash });
      queryClient.getMutationCache().clear();
      setScreenVersion((version) => version + 1);
    },
    [finishStepUp, queryClient, router],
  );
  const [legacyCheck, setLegacyCheck] = useState<"idle" | "pending" | "failed">("idle");
  const handleLegacyCheck = useCallback(
    (step: "idle" | "pending" | "failed") => {
      if (step !== "idle" && isOpsPath(pathnameRef.current)) return;
      if (step === "failed") {
        finishStepUp(stepUpRequestRef.current, false);
        clearSignupDraftForSessionChange();
        setConsentRequired(null);
        setHasStepUpNotice(false);
        queryClient.clear();
        setScreenVersion((version) => version + 1);
      }
      setLegacyCheck(step);
    },
    [finishStepUp, queryClient],
  );
  useSessionPrincipalSync(queryClient, resetForNewPrincipal, resetForNewOffice, handleLegacyCheck);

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
    setStepUpHandler((scope) => {
      if (scope && (scope === "operator") !== isOpsPath(pathnameRef.current))
        return Promise.resolve(false);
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
    router.replace(destination);
  }, [router, updateSessionExpiry]);

  const hidePreviousScreen = sessionExpiry !== null && sessionExpiry.destination !== pathname;

  const checking = legacyCheck === "pending" && !hidePreviousScreen && !isOpsPath(pathname);
  if (legacyCheck === "failed" && !hidePreviousScreen && !isOpsPath(pathname)) {
    return (
      <section role="alert" className="mx-auto flex max-w-lg flex-col gap-4 p-6">
        <p>현재 로그인한 계정을 확인하지 못해 이전 화면을 닫았습니다.</p>
        <button
          className="rounded-control bg-primary p-3 text-white"
          type="button"
          onClick={() => window.location.reload()}
        >
          계정 다시 확인
        </button>
      </section>
    );
  }
  return (
    <>
      {checking ? <AccountCheckScreen /> : null}
      <div className={checking ? "hidden" : "contents"} hidden={checking} inert={checking}>
        {hidePreviousScreen ? null : <Fragment key={screenVersion}>{children}</Fragment>}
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
            className="fixed right-4 bottom-[calc(1rem+var(--bottom-bar))] left-4 z-[60] flex items-center justify-between gap-3 rounded-control border border-primary bg-primary px-4 py-3 text-caption font-medium text-white shadow-popup sm:left-auto"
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
      </div>
    </>
  );
}

// 포털에 떠 있는 알림과 대화상자도 확인이 끝날 때까지 가리고 입력을 막는다.
function AccountCheckScreen() {
  return (
    <dialog
      ref={(node) => {
        if (node && !node.open) node.showModal?.();
      }}
      onCancel={(event) => event.preventDefault()}
      aria-label="계정 확인 중"
      className="m-auto bg-white p-6 backdrop:bg-white"
    >
      <p role="status">현재 로그인한 계정을 확인하는 중입니다.</p>
    </dialog>
  );
}

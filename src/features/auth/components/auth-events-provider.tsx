"use client";

import { useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { OpsMeResponse } from "@/lib/api/contracts/ops-session.schema";
import {
  setStepUpHandler,
  subscribeApiAuthEvents,
  subscribeStepUpCompleted,
} from "@/shared/api/auth-events";
import { WORK_HOME_PATH } from "@/shared/lib/app-paths";
import { subscribeSessionChanges } from "@/shared/session/session-broadcast";
import type { SessionScope } from "@/shared/session/session-broadcast";
import { markSessionChangeAnnounced } from "@/shared/session/session-principal";
import { OpsStepUpDialog } from "@/features/ops/components/common/ops-step-up-dialog";
import { authContextQueryKey, operatorQueryKey } from "../hooks/use-auth-context";
import { useSessionPrincipalSync } from "../hooks/use-session-principal-sync";
import { AUTH_ROUTES } from "../model/routes";
import { SessionExpiredDialog } from "./session-expired-dialog";
import { StepUpDialog } from "./step-up-dialog";

function isOpsPath(pathname: string): boolean {
  return pathname === "/ops" || pathname.startsWith("/ops/");
}

type StepUpRequest = { resolve: (isSuccess: boolean) => void; operatorId?: number };

/**
 * API client가 알리는 세션 만료, 재동의 필요, 재인증 필요를 한곳에서 받아 처리한다.
 * 세션 만료는 로그인 중이던 사용자에게만 대화상자를 보이고 그렇지 않으면 로그인 화면으로 보낸다.
 */
export function AuthEventsProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const [isSessionExpired, setIsSessionExpired] = useState(false);
  const [stepUp, setStepUp] = useState<StepUpRequest | null>(null);
  const [hasStepUpNotice, setHasStepUpNotice] = useState(false);
  const pendingStepUp = useRef<Promise<boolean> | null>(null);
  const pathnameRef = useRef(pathname);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    return subscribeApiAuthEvents((event) => {
      const isOps = isOpsPath(pathnameRef.current);
      if (event.type === "session-expired") {
        const wasSignedIn =
          queryClient.getQueryData(isOps ? operatorQueryKey : authContextQueryKey) !== undefined;
        if (wasSignedIn) setIsSessionExpired(true);
        else router.replace(isOps ? AUTH_ROUTES.opsLogin : AUTH_ROUTES.login);
        return;
      }
      if (isOps) return;
      if (event.type === "office-restricted") {
        // 서버가 읽기 전용 상태를 알려 주면 접근 상태를 다시 읽어 화면을 읽기 전용으로 바꾼다.
        void queryClient.invalidateQueries({ queryKey: authContextQueryKey });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: authContextQueryKey });
      if (pathnameRef.current !== AUTH_ROUTES.reconsent) router.replace(AUTH_ROUTES.reconsent);
    });
  }, [queryClient, router]);

  // 같은 브라우저의 다른 탭에서 로그아웃하거나 다른 계정으로 로그인하면 이 탭에 남은 이전 계정의 조회 결과를 지우고
  // 로그아웃이면 로그인 화면으로, 로그인이면 업무 첫 화면으로 보낸다. 회원 화면과 운영 콘솔은 세션이 따로라 각자의 알림만 따른다.
  useEffect(() => {
    return subscribeSessionChanges((change) => {
      const isOps = isOpsPath(pathnameRef.current);
      if ((change.scope === "operator") !== isOps) return;
      const wasSignedIn =
        queryClient.getQueryData(isOps ? operatorQueryKey : authContextQueryKey) !== undefined;
      if (!wasSignedIn) return;
      // 이 탭이 이동한 화면에서 새 주체를 확인해도 다른 탭은 이미 알고 있으므로 다시 알리지 않는다.
      if (change.type === "signed-in") markSessionChangeAnnounced(change.scope);
      setIsSessionExpired(false);
      queryClient.clear();
      if (change.type === "signed-out") {
        router.replace(isOps ? AUTH_ROUTES.opsLogin : AUTH_ROUTES.login);
      } else {
        router.replace(isOps ? AUTH_ROUTES.opsHome : WORK_HOME_PATH);
      }
    });
  }, [queryClient, router]);

  // 카카오 로그인처럼 서버가 바로 업무 화면으로 보낸 로그인은 착지한 화면이 주체 변화를 확인해 다른 탭에 알린다.
  // 이 탭이 이전 주체의 화면을 띄운 채로 새 주체를 알게 되면 이 탭의 조회 결과도 지우고 첫 화면으로 보낸다.
  const resetForNewPrincipal = useCallback(
    (scope: SessionScope) => {
      const isOps = isOpsPath(pathnameRef.current);
      if ((scope === "operator") !== isOps) return;
      setIsSessionExpired(false);
      queryClient.clear();
      router.replace(isOps ? AUTH_ROUTES.opsHome : WORK_HOME_PATH);
    },
    [queryClient, router],
  );
  useSessionPrincipalSync(queryClient, resetForNewPrincipal);

  useEffect(() => {
    setStepUpHandler(() => {
      if (pendingStepUp.current) return pendingStepUp.current;
      const operatorId = isOpsPath(pathnameRef.current)
        ? queryClient.getQueryData<OpsMeResponse>(operatorQueryKey)?.operatorId
        : undefined;
      const promise = new Promise<boolean>((resolve) => {
        setStepUp({ resolve, operatorId });
      }).finally(() => {
        pendingStepUp.current = null;
      });
      pendingStepUp.current = promise;
      return promise;
    });
    return () => setStepUpHandler(null);
  }, [queryClient]);

  useEffect(() => subscribeStepUpCompleted(() => setHasStepUpNotice(true)), []);

  const finishStepUp = useCallback(
    (isSuccess: boolean) => {
      stepUp?.resolve(isSuccess);
      setStepUp(null);
    },
    [stepUp],
  );

  const confirmSessionExpired = useCallback(() => {
    setIsSessionExpired(false);
    queryClient.clear();
    router.replace(isOpsPath(pathnameRef.current) ? AUTH_ROUTES.opsLogin : AUTH_ROUTES.login);
  }, [queryClient, router]);

  return (
    <>
      {isSessionExpired && isOpsPath(pathname) ? null : children}
      {isSessionExpired ? <SessionExpiredDialog onConfirm={confirmSessionExpired} /> : null}
      {hasStepUpNotice ? (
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
      {stepUp && isOpsPath(pathname) ? (
        <OpsStepUpDialog
          expectedOperatorId={stepUp.operatorId}
          onSuccess={() => finishStepUp(true)}
          onCancel={() => finishStepUp(false)}
        />
      ) : null}
      {stepUp && !isOpsPath(pathname) ? (
        <StepUpDialog onSuccess={() => finishStepUp(true)} onCancel={() => finishStepUp(false)} />
      ) : null}
    </>
  );
}

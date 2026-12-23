"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@/shared/api/client";
import { isWithinServerWait, toErrorScreenKind } from "@/shared/api/error-kind";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { isTrustedDeviceEnabled } from "@/features/ops/model/operator-me";
import { OpsSessionProvider } from "@/features/ops/model/ops-session";
import { toOpsRoles } from "@/features/ops/model/roles";
import { opsKeys } from "@/features/ops/api/ops-api";
import { ReconnectingScreen } from "@/shared/components/feedback/reconnecting-screen";
import { isReconnecting, useOperatorMe } from "../hooks/use-auth-context";
import { decideOpsAccess } from "../model/access-policy";

/** 운영 콘솔(/ops)은 사무소 세션과 분리돼 있어 운영자 확인에 성공한 경우에만 연다. */
export function OpsAccessGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const query = useOperatorMe();
  const { refetch } = query;
  const stateRef = useRef({ error: query.error, errorUpdatedAt: query.errorUpdatedAt });
  useEffect(() => {
    stateRef.current = { error: query.error, errorUpdatedAt: query.errorUpdatedAt };
  }, [query.error, query.errorUpdatedAt]);

  const isUnauthenticated = query.error instanceof ApiError && query.error.status === 401;
  const isForbidden = query.error instanceof ApiError && query.error.status === 403;
  const decision = decideOpsAccess(query.isSuccess);
  const to =
    (isUnauthenticated || isForbidden) && decision.kind === "redirect" ? decision.to : null;

  useEffect(() => {
    // 설치형 창은 다시 활성화되어도 문서의 visibilityState가 바뀌지 않을 수 있다.
    const verifySession = () => {
      // 서버가 기다리라고 한 시간 안에는 창을 다시 켜도 확인 요청을 보내지 않는다.
      if (isWithinServerWait(stateRef.current)) return;
      if (document.visibilityState === "visible") void refetch({ cancelRefetch: false });
    };
    window.addEventListener("focus", verifySession);
    window.addEventListener("visibilitychange", verifySession);
    return () => {
      window.removeEventListener("focus", verifySession);
      window.removeEventListener("visibilitychange", verifySession);
    };
  }, [refetch]);

  useEffect(() => {
    if (to === null) return;
    queryClient.removeQueries({ queryKey: opsKeys.all, type: "inactive" });
    router.replace(to);
  }, [to, queryClient, router]);

  if (isReconnecting(query)) return <ReconnectingScreen onRetry={() => void query.refetch()} />;
  if (query.isPending || to !== null) return <PageSkeleton label="운영자 확인 중입니다." />;
  if (!query.data) {
    return (
      <ErrorScreen
        kind={toErrorScreenKind(query.error)}
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }
  return (
    <OpsSessionProvider
      value={{
        operatorId: query.data.operatorId,
        name: query.data.name,
        roles: toOpsRoles(query.data.roles),
        trustedDeviceEnabled: isTrustedDeviceEnabled(query.data),
      }}
    >
      {children}
    </OpsSessionProvider>
  );
}

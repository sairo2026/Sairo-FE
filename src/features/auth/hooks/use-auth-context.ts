"use client";

import { useQuery } from "@tanstack/react-query";
import { isTransientGatewayError, isWithinServerWait } from "@/shared/api/error-kind";
import { TRANSIENT_RETRY_OPTIONS } from "@/shared/api/query-client";
import { authContextQueryKey } from "@/shared/session/auth-context-key";
import type { OperatorMe } from "@/features/ops/model/operator-me";
import { fetchAuthContext, fetchOperatorMeRecovering } from "../api/auth-context.api";
import type { SessionContext } from "../api/auth-context.api";

export { authContextQueryKey };
export const operatorQueryKey = ["ops", "me"] as const;

/** 로그인한 사용자의 접근 상태 8조건 판정 결과. 서버가 재시작하는 동안에는 자동으로 다시 시도한다. */
export function useAuthContext() {
  return useQuery({
    queryKey: authContextQueryKey,
    queryFn: ({ client }) =>
      fetchAuthContext(client.getQueryData<SessionContext>(authContextQueryKey)),
    ...TRANSIENT_RETRY_OPTIONS,
    // 운영 심사와 대표 결제는 다른 세션에서 끝날 수 있다. 대기 중인 화면은 서버 판정으로만 연다.
    refetchInterval: ({ state }) => {
      if (state.status !== "success" || isWithinServerWait(state)) return false;
      const access = state.data?.accessCondition;
      return access === "OFFICE_UNDER_REVIEW" ||
        access === "VERIFIED_UNPAID" ||
        access === "PAYMENT_OVERDUE" ||
        (access === "PRE_VERIFICATION" &&
          state.data?.pendingMembershipId !== null &&
          state.data?.pendingMembershipId !== undefined)
        ? 15_000
        : false;
    },
  });
}

export function useOperatorMe() {
  return useQuery({
    queryKey: operatorQueryKey,
    // 만료된 세션은 신뢰 기기로 등록된 같은 운영자일 때만 한 번 되살린다. 이 조회가 운영 콘솔 진입과 로그인 화면의 기준이다.
    queryFn: ({ client }) =>
      fetchOperatorMeRecovering(client.getQueryData<OperatorMe>(operatorQueryKey)?.operatorId),
    ...TRANSIENT_RETRY_OPTIONS,
  });
}

/** 아직 응답을 받지 못했고 일시적인 서버 오류로 자동 재연결을 시도하는 중인지 알려준다. */
export function isReconnecting(query: {
  isPending: boolean;
  failureCount: number;
  failureReason: unknown;
}): boolean {
  return query.isPending && query.failureCount > 0 && isTransientGatewayError(query.failureReason);
}

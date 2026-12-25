"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useState } from "react";
import type { GuestConsentStatus } from "@/lib/api/contracts/visit.schema";
import { isWithinServerWait } from "@/shared/api/error-kind";
import {
  fetchApproverConsentStatus,
  requiredConsentSubmitFields,
  SUPPORTS_REQUIRED_WITHDRAW,
  toRequiredConsentView,
  withdrawRequiredConsent,
} from "../api/required-consent.api";
import type { RequiredConsentTarget, RequiredConsentView } from "../api/required-consent.api";
import { setGuestConsentStatus, useGuestConsentStatus } from "./guest-consent-queries";
import { useGuestLinkScope } from "./guest-link-scope";

export type RequiredConsent = {
  /** loading·failed에서는 제출할 수 없다. absent는 서버가 필수 동의를 받지 않는 경우다. */
  phase: "loading" | "failed" | "absent" | "ready";
  view: RequiredConsentView;
  /** 체크 상태. 서버 문구나 상태가 바뀌면 자동으로 해제된다. */
  checked: boolean;
  setChecked: (checked: boolean) => void;
  canSubmit: boolean;
  /** 제출 본문에 합칠 필드. 서버가 필수 동의를 내려 주지 않으면 빈 객체다. */
  submitFields: Record<string, string>;
  retry: () => void;
  canWithdraw: boolean;
  withdraw: () => void;
  isWithdrawing: boolean;
  withdrawFailed: boolean;
  /** 제출이 끝났거나 서버가 동의 문제로 거절하면 서버의 동의 상태를 다시 읽는다. */
  refresh: () => void;
};

/** 승인자 화면 안의 저장·선택 단추가 같은 동의 상태를 쓰게 한다. 값이 없으면(대리 입력 등) 동의로 막지 않는다. */
export const RequiredConsentContext = createContext<RequiredConsent | null>(null);

export function useRequiredConsentGate(): RequiredConsent | null {
  return useContext(RequiredConsentContext);
}

const APPROVER_ABSENT: RequiredConsentView = { offered: false };

/**
 * 비회원 링크의 필수 동의 상태. 서버가 진실이다(마운트·창 복귀마다 다시 조회).
 * 고객 링크는 선택 동의와 같은 조회 결과를 쓰고, 승인자 링크는 자기 조회를 쓴다.
 * 조회에 실패하면 제출을 막고 다시 시도하게 한다(fail-closed). 단 서버가 필수 동의를 내려 주지 않는
 * 경우는 실패가 아니라 absent다.
 */
export function useRequiredConsent(target: RequiredConsentTarget | null): RequiredConsent {
  const queryClient = useQueryClient();
  const scope = useGuestLinkScope();
  const customerToken = target?.role === "customer" ? target.token : null;
  const customer = useGuestConsentStatus(customerToken, customerToken !== null);
  const approverAccess = target?.role === "approver" ? target.access : null;
  const approverKey = ["visit", "required-consent", scope] as const;
  const approver = useQuery({
    queryKey: approverKey,
    queryFn: ({ signal }) =>
      approverAccess ? fetchApproverConsentStatus(approverAccess, signal) : Promise.resolve(null),
    enabled: approverAccess !== null,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: (query) => !isWithinServerWait(query.state) && "always",
  });

  const role = target?.role;
  const status: GuestConsentStatus | null | undefined =
    role === "customer" ? customer.data : role === "approver" ? approver.data : null;
  const isError = role === "customer" ? customer.isError : role === "approver" && approver.isError;
  const isLoading = role !== undefined && status === undefined && !isError;
  const view =
    role === undefined || !status ? APPROVER_ABSENT : toRequiredConsentView(role, status);

  const [checkedFor, setCheckedFor] = useState<string | null>(null);
  const checkId = view.offered ? `${view.noticeVersion}|${view.copy.version}|${view.state}` : null;
  const checked = checkId !== null && checkedFor === checkId;
  const setChecked = useCallback(
    (next: boolean) => setCheckedFor(next ? checkId : null),
    [checkId],
  );

  const refetchStatus = role === "customer" ? customer.refetch : approver.refetch;
  const refresh = useCallback(() => {
    void refetchStatus();
  }, [refetchStatus]);

  const withdrawMutation = useMutation({
    mutationFn: () =>
      target ? withdrawRequiredConsent(target) : Promise.reject(new Error("동의 대상이 없습니다.")),
    onSuccess: (change) => {
      setCheckedFor(null);
      if (role === "customer") setGuestConsentStatus(queryClient, customer.queryKey, change.status);
    },
    onError: () => {
      refresh();
    },
  });

  const phase: RequiredConsent["phase"] = isError
    ? "failed"
    : isLoading
      ? "loading"
      : view.offered
        ? "ready"
        : "absent";
  const effective = view.offered && view.effective;
  const canSubmit = phase === "absent" || (phase === "ready" && (effective || checked));

  return {
    phase,
    view,
    checked,
    setChecked,
    canSubmit,
    submitFields: canSubmit ? requiredConsentSubmitFields(view) : {},
    retry: refresh,
    canWithdraw:
      role !== undefined && SUPPORTS_REQUIRED_WITHDRAW[role] && view.offered && effective,
    withdraw: () => withdrawMutation.mutate(),
    isWithdrawing: withdrawMutation.isPending,
    withdrawFailed: withdrawMutation.isError,
    refresh,
  };
}

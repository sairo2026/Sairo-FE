"use client";

import { useIsMutating, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";

/**
 * 이미 보낸 신청·동의·계약의 응답을 저장해도 되는지 알려 준다. 그사이 다른 계정으로 바뀌었으면 이전 사무소의 결과를
 * 새 화면의 정보로 저장하지 않아야 한다. 화면만 떠난 경우에는 같은 사무소의 최신 결과이므로 저장한다.
 */
export function trackMemberSession(): () => boolean {
  const epoch = readTabPrincipalEpoch("member");
  return () => readTabPrincipalEpoch("member") === epoch;
}

/**
 * 견적 수락과 정액 계약 확정이 함께 쓰는 작업 이름. 확정용 확인부터 계약 응답까지, 수락부터 새 견적 반영까지 한 번에
 * 하나만 진행해 화면에 보이는 견적과 다른 견적으로 계약하지 않게 한다.
 */
export const flatRateWriteKey = ["billing", "flat-rate-write"] as const;

/** 견적 수락이나 계약 확정이 진행 중인지 알려 준다. `isBusy`는 화면이 다시 그려지기 전의 연속 클릭도 막는다. */
export function useFlatRateWriteLock() {
  const client = useQueryClient();
  const locked = useIsMutating({ mutationKey: flatRateWriteKey }) > 0;
  return { locked, isBusy: () => client.isMutating({ mutationKey: flatRateWriteKey }) > 0 };
}

/**
 * 결제나 계약을 보내기 직전의 확인 요청이 끝났을 때, 시작한 화면과 로그인이 그대로인지 알려 준다.
 * 화면을 떠났거나 다른 계정으로 바뀌었으면 늦게 온 응답으로 결제를 보내거나 새 화면의 정보를 덮지 않아야 한다.
 */
export function useRequestScope(): () => () => boolean {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useCallback(() => {
    const isSameSession = trackMemberSession();
    return () => mounted.current && isSameSession();
  }, []);
}

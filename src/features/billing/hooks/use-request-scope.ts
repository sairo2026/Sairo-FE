"use client";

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

import { useSyncExternalStore } from "react";

/**
 * 탈퇴 요청의 진행·미확정 잠금. 오류 화면으로 바뀌었다 돌아오거나, 다시 로그인하면서 쿼리 캐시가 비워져도
 * 이어지도록 쿼리 캐시가 아니라 이 탭의 모듈 메모리에 둔다. 저장소(localStorage 등)에는 쓰지 않으며
 * 사용자 식별 정보 없이 '탈퇴 요청의 처리 여부를 모른다'는 사실만 담는다. 새로고침하면 사라진다.
 *
 * - "pending": 요청을 보내고 응답과 확인 조회를 기다리는 중
 * - "unconfirmed": 응답을 받지 못해 처리 여부를 모르는 상태
 * 탈퇴 완료는 서버의 명시적 성공 응답을 받았을 때만 표시한다.
 */
export type WithdrawalLock = false | "pending" | "unconfirmed";

let current: WithdrawalLock = false;
const listeners = new Set<() => void>();

export function getWithdrawalLock(): WithdrawalLock {
  return current;
}

export function setWithdrawalLock(next: WithdrawalLock): void {
  if (current === next) return;
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useWithdrawalLock(): WithdrawalLock {
  return useSyncExternalStore(subscribe, getWithdrawalLock, () => false);
}

/** 시험에서 잠금을 비운다. */
export function resetWithdrawalLock(): void {
  setWithdrawalLock(false);
}

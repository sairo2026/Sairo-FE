import { useSyncExternalStore } from "react";
import type { ApiError } from "@/shared/api/api-error";
import { errorObservedAt } from "@/shared/api/error-kind";
import { useCountdown } from "@/shared/components/feedback/wait-button";

/**
 * 주소 검색의 호출 한도(사용자당 분당 60회)는 입력 중 추천과 검색 대화상자가 함께 쓴다. 어느 쪽에서든 429를 받으면
 * 서버가 알려 준 시간 동안은 양쪽 모두 새로 묻지 않도록 가장 늦게 풀리는 429를 한 곳에 기억한다.
 */
/** 서버가 대기 시간을 알려 주지 않았을 때 기다리는 초. */
export const ADDRESS_RATE_LIMIT_DEFAULT_WAIT_SECONDS = 10;
const DEFAULT_WAIT_SECONDS = ADDRESS_RATE_LIMIT_DEFAULT_WAIT_SECONDS;

let latest: ApiError | null = null;
const listeners = new Set<() => void>();

function endsAt(error: ApiError): number {
  return errorObservedAt(error) + (error.retryAfterSeconds ?? DEFAULT_WAIT_SECONDS) * 1000;
}

/** 주소 검색이 429로 거절됐음을 알린다. 이미 더 늦게 풀리는 대기가 있으면 그대로 둔다. */
export function noteAddressRateLimit(error: ApiError): void {
  if (latest !== null && endsAt(latest) >= endsAt(error)) return;
  latest = error;
  for (const listener of listeners) listener();
}

export function resetAddressRateLimitForTest(): void {
  latest = null;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 서버가 알려 준 429 대기가 남아 있는지와 남은 초. 대기가 없으면 waitSeconds는 0이다. */
export function useAddressRateLimit(): { waitSeconds: number; error: ApiError | null } {
  const error = useSyncExternalStore(
    subscribe,
    () => latest,
    () => null,
  );
  const waitSeconds = useCountdown(
    error ? (error.retryAfterSeconds ?? DEFAULT_WAIT_SECONDS) : 0,
    error ?? undefined,
  );
  return { waitSeconds, error: waitSeconds > 0 ? error : null };
}

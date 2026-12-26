import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api-error";
import { isTransientGatewayError, isWithinServerWait } from "./error-kind";

/** 서버 재시작을 넘길 수 있도록 대기 간격(ms)을 늘려 가며 합계 약 90초까지 다시 시도한다. */
const TRANSIENT_RETRY_DELAYS_MS = [
  1_000, 2_000, 4_000, 8_000, 15_000, 15_000, 15_000, 15_000, 15_000,
];

const MAX_AUTO_RETRY_WAIT_MS = 15_000;

/** 접근 상태 확인처럼 화면을 열기 전에 꼭 필요한 조회에만 쓴다. 일시적인 서버 오류만 다시 시도한다. */
export function shouldRetryTransient(failureCount: number, error: unknown): boolean {
  if (failureCount >= TRANSIENT_RETRY_DELAYS_MS.length || !isTransientGatewayError(error)) {
    return false;
  }
  // 서버가 긴 대기를 지정하면(최대 간격보다 길면) 몇 분씩 화면을 붙잡지 않고 대기 시간이 보이는 오류 화면으로 넘긴다.
  const asked = error instanceof ApiError ? (error.retryAfterSeconds ?? 0) : 0;
  return asked * 1000 <= MAX_AUTO_RETRY_WAIT_MS;
}

/** 동시에 열린 화면이 같은 순간에 몰리지 않도록 대기 시간의 75~100%에서 무작위로 고른다. */
export function transientRetryDelay(
  failureCount: number,
  random: () => number = Math.random,
): number {
  const base =
    TRANSIENT_RETRY_DELAYS_MS[Math.min(failureCount, TRANSIENT_RETRY_DELAYS_MS.length - 1)] ?? 0;
  return Math.round(base * (0.75 + 0.25 * random()));
}

export const TRANSIENT_RETRY_OPTIONS = {
  retry: shouldRetryTransient,
  // 서버가 Retry-After로 기다릴 시간을 알려 줬다면 그보다 일찍 다시 보내지 않는다.
  retryDelay: (failureCount: number, error: unknown) => {
    const asked = error instanceof ApiError ? (error.retryAfterSeconds ?? 0) * 1000 : 0;
    return Math.max(transientRetryDelay(failureCount), asked);
  },
} as const;

/** 일반 조회 재시도는 API client가 맡으므로 쿼리 단계의 재시도는 끈다. */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      // 기본값(online)이면 브라우저가 오프라인일 때 요청을 아예 보내지 않고 멈춰 둔다. 그러면 화면이 끝없이 로딩만 하고
      // 오류 안내도 뜨지 않으며, 연결이 돌아온 뒤 사용자가 잊은 저장 요청이 자동으로 나갈 수 있다.
      // always로 두면 요청을 바로 보내 시간 안에 연결 실패로 알려 주고, 사용자가 확인한 뒤 다시 시도하게 한다.
      queries: {
        retry: false,
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        // networkMode를 always로 두면 TanStack이 재연결 시 자동 재조회 기본값을 끄므로 명시해서 유지한다.
        // 서버가 기다리라고 한 조회는 그 시간 안에는 재연결·화면 재진입으로 다시 보내지 않는다.
        refetchOnReconnect: (query) => !isWithinServerWait(query.state),
        refetchOnMount: (query) => !isWithinServerWait(query.state),
        // 데이터 없이 실패한 조회는 화면에 다시 들어올 때 retryOnMount로 다시 보낸다. 이것도 같은 대기를 따른다.
        retryOnMount: (query) => !isWithinServerWait(query.state),
        networkMode: "always",
      },
      mutations: { retry: false, networkMode: "always" },
    },
  });
}

import { useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { ApiError } from "@/shared/api/api-error";
import { errorObservedAt } from "@/shared/api/error-kind";
import { useCountdown } from "@/shared/components/feedback/wait-button";

/**
 * 주소 검색의 호출 한도(사용자당 분당 60회)는 입력 중 추천과 검색 대화상자가 함께 쓴다. 어느 쪽에서든 429를 받으면
 * 서버가 알려 준 시간 동안은 양쪽 모두 새로 묻지 않도록 가장 늦게 풀리는 429를 한 곳에 기억한다.
 *
 * 기억하는 곳은 조회 캐시다. 로그인·로그아웃으로 조회 캐시를 비우면 대기도 함께 사라져 다른 계정에 넘어가지 않는다.
 */
/** 서버가 대기 시간을 알려 주지 않았을 때 기다리는 초. */
export const ADDRESS_RATE_LIMIT_DEFAULT_WAIT_SECONDS = 10;

const ROOT_KEY = ["property", "address-rate-limit"] as const;
const LATEST_KEY = [...ROOT_KEY, "latest"] as const;
const SESSION_KEY = [...ROOT_KEY, "session"] as const;

function endsAt(error: ApiError): number {
  return (
    errorObservedAt(error) +
    (error.retryAfterSeconds ?? ADDRESS_RATE_LIMIT_DEFAULT_WAIT_SECONDS) * 1000
  );
}

function latestOf(queryClient: QueryClient): ApiError | null {
  return queryClient.getQueryData<ApiError>(LATEST_KEY) ?? null;
}

/** 조회 캐시가 비워지면 사라지는 표식. 요청을 보낸 뒤 캐시가 비워졌는지(계정이 바뀌었는지) 알아내는 데 쓴다. */
function sessionMarker(queryClient: QueryClient): object {
  // 이 값은 구독자가 없어도 지워지지 않아야 한다(비우기 전까지 유지).
  queryClient.setQueryDefaults(ROOT_KEY, { gcTime: Number.POSITIVE_INFINITY });
  let marker = queryClient.getQueryData<object>(SESSION_KEY);
  if (!marker) {
    marker = {};
    queryClient.setQueryData(SESSION_KEY, marker);
  }
  return marker;
}

/**
 * 주소 검색 요청을 실행하고 429가 나오면 공유 대기로 기록한다. 요청을 보낸 뒤 조회 캐시가 비워졌다면(다른 계정으로 바뀜)
 * 늦게 온 429는 기록하지 않는다.
 */
export async function trackAddressSearch<T>(
  queryClient: QueryClient,
  run: () => Promise<T>,
): Promise<T> {
  const marker = sessionMarker(queryClient);
  try {
    return await run();
  } catch (caught) {
    if (
      caught instanceof ApiError &&
      caught.status === 429 &&
      queryClient.getQueryData(SESSION_KEY) === marker
    ) {
      const current = latestOf(queryClient);
      if (current === null || endsAt(current) < endsAt(caught)) {
        queryClient.setQueryData(LATEST_KEY, caught);
      }
    }
    throw caught;
  }
}

/** 서버가 알려 준 429 대기가 남아 있는지와 남은 초. 대기가 없으면 waitSeconds는 0이다. */
export function useAddressRateLimit(): { waitSeconds: number; error: ApiError | null } {
  const queryClient = useQueryClient();
  const error = useSyncExternalStore(
    (onChange) => queryClient.getQueryCache().subscribe(onChange),
    () => latestOf(queryClient),
    () => null,
  );
  const waitSeconds = useCountdown(
    error ? (error.retryAfterSeconds ?? ADDRESS_RATE_LIMIT_DEFAULT_WAIT_SECONDS) : 0,
    error ?? undefined,
  );
  return { waitSeconds, error: waitSeconds > 0 ? error : null };
}

/**
 * 지금 화면이 속한 세션의 표식. 조회 캐시가 비워지면(로그인·로그아웃·계정 전환) 다른 표식으로 바뀐다.
 * 입력한 뒤 표식이 바뀌었다면 그 입력은 이전 계정의 것이므로 새 세션에서 서버로 보내지 않는다.
 */
export function useAddressSession(): object | null {
  const queryClient = useQueryClient();
  const marker = useSyncExternalStore(
    (onChange) => queryClient.getQueryCache().subscribe(onChange),
    () => queryClient.getQueryData<object>(SESSION_KEY) ?? null,
    () => null,
  );
  useEffect(() => {
    if (marker === null) sessionMarker(queryClient);
  }, [marker, queryClient]);
  return marker;
}

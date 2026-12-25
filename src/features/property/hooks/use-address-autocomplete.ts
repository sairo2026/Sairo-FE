"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { ApiError } from "@/shared/api/api-error";
import { useCountdown } from "@/shared/components/feedback/wait-button";
import { useDebouncedValue } from "@/shared/hooks/use-debounced-value";
import { searchPropertyAddresses } from "../api/address-search.api";
import type { AddressSearchResponse } from "../api/address-search.api";
import { checkAddressQuery, describeAddressSearchFailure } from "../model/address-search";
import type { AddressQueryCheck, AddressSearchFailure } from "../model/address-search";

/** 입력을 멈추고 이 시간(350ms 이상)이 지나야 서버에 묻는다. 서버 한도는 사용자당 분당 60회다. */
export const ADDRESS_DEBOUNCE_MS = 400;

const ADDRESS_QUERY_KEY = ["property", "address-autocomplete"] as const;

/**
 * 어느 검색어에서든 가장 최근에 받은 429. 서버의 한도는 검색어가 아니라 사용자 기준이라, 다른 검색어로 바꿔도
 * 알려 준 시간 안에는 새로 묻지 않아야 한다.
 */
function latestRateLimit(queryClient: QueryClient): ApiError | null {
  let latest: { error: ApiError; at: number } | null = null;
  for (const entry of queryClient.getQueryCache().findAll({ queryKey: ADDRESS_QUERY_KEY })) {
    const { error, errorUpdatedAt } = entry.state;
    if (!(error instanceof ApiError) || error.status !== 429) continue;
    if (latest === null || errorUpdatedAt > latest.at) latest = { error, at: errorUpdatedAt };
  }
  return latest?.error ?? null;
}

export type AddressAutocomplete = {
  /** 입력 글자만 보고 알 수 있는 상태. "ok"가 아니면 서버에 묻지 않는다. */
  check: AddressQueryCheck;
  /** 서버 응답을 기다리는 중(입력이 멈추기를 기다리는 동안은 false). */
  isFetching: boolean;
  /** 현재 입력에 대한 후보. 입력이 바뀐 뒤 새 조회가 끝나기 전에는 비어 있다. */
  items: AddressSearchResponse["items"];
  /** 서버가 주소 후보를 만들지 못했다고 답했다(available:false). 이유는 알 수 없다. */
  isUnavailable: boolean;
  /** 현재 입력에 대한 조회가 후보 없이 정상 응답했다. */
  isEmpty: boolean;
  failure: AddressSearchFailure | null;
  /** 서버가 알려 준 429 대기의 남은 초. 0이면 대기가 없다. */
  waitSeconds: number;
  rateLimitError: ApiError | null;
  retry: () => void;
};

/**
 * 주소 입력 중 후보를 찾는다. `term`은 사용자가 직접 입력한 글자만 넣는다(저장된 값을 열거나 후보를 고른 직후에는
 * 빈 문자열이어야 서버에 묻지 않는다). 입력이 멈춘 뒤에만 묻고, 입력이 다시 바뀌면 진행 중인 요청을 취소하며,
 * 현재 입력에 대한 응답만 결과로 쓴다. 같은 검색어는 잠시 다시 묻지 않고, 429를 받으면 알려 준 시간 동안 묻지 않는다.
 */
export function useAddressAutocomplete(term: string): AddressAutocomplete {
  const queryClient = useQueryClient();
  const trimmed = term.trim();
  const debounced = useDebouncedValue(trimmed, ADDRESS_DEBOUNCE_MS);
  const isDebouncing = trimmed !== debounced;
  const check = checkAddressQuery(trimmed);
  const settledCheck = checkAddressQuery(debounced);

  const rateLimitError = latestRateLimit(queryClient);
  const waitSeconds = useCountdown(
    rateLimitError ? (rateLimitError.retryAfterSeconds ?? 10) : 0,
    rateLimitError ?? undefined,
  );

  const query = useQuery<AddressSearchResponse>({
    queryKey: [...ADDRESS_QUERY_KEY, debounced],
    enabled: settledCheck === "ok" && !isDebouncing && waitSeconds === 0,
    retry: false,
    // 서버가 후보를 못 만든 응답(available:false)은 일시적일 수 있어 보관하지 않고 다음 입력에서 다시 묻는다.
    staleTime: (current) => (current.state.data?.available === false ? 0 : 30_000),
    queryFn: ({ signal }) => searchPropertyAddresses(debounced, signal),
  });

  // 입력이 바뀌는 즉시 이전 입력의 진행 중 요청을 취소한다(결과는 어차피 쓰지 않는다).
  useEffect(() => {
    if (isDebouncing) void queryClient.cancelQueries({ queryKey: ADDRESS_QUERY_KEY });
  }, [isDebouncing, queryClient]);

  const error = query.error;
  const isCurrent = !isDebouncing && settledCheck === "ok";
  const data = isCurrent && query.data?.available === true ? query.data : undefined;
  return {
    check,
    isFetching: isCurrent && query.isFetching,
    items: data?.items ?? [],
    isUnavailable: isCurrent && query.data?.available === false && !query.isFetching,
    isEmpty: data !== undefined && data.items.length === 0 && !query.isFetching,
    failure: isCurrent && error && !query.isFetching ? describeAddressSearchFailure(error) : null,
    waitSeconds,
    rateLimitError: waitSeconds > 0 ? rateLimitError : null,
    retry: () => void query.refetch(),
  };
}

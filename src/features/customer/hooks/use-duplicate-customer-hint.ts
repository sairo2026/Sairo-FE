"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDebouncedValue } from "@/shared/hooks/use-debounced-value";
import { findDuplicateCustomers } from "../api/customer.api";
import { duplicateCandidate } from "../model/form";
import type { CustomerFormValues } from "../model/form";

/** 이름과 연락처 입력이 이 시간 동안 더 바뀌지 않아야 한 번 확인한다. 연락처를 치는 중에는 묻지 않는다. */
export const DUPLICATE_HINT_DEBOUNCE_MS = 700;
/** 등록 버튼을 눌렀을 때 같은 이름·연락처의 확인 결과를 다시 쓸 수 있는 시간. */
export const DUPLICATE_RESULT_FRESH_MS = 30_000;

type DuplicateResult = Awaited<ReturnType<typeof findDuplicateCustomers>>;

export function duplicateHintKey(name: string, phone: string) {
  return ["customer", "duplicate-hint", name, phone] as const;
}

/**
 * 고객 등록 중 이름과 연락처가 모두 유효해지면, 입력이 멈춘 뒤 같은 쌍에 대해 한 번만 같은 이름·연락처(완전 일치)의
 * 고객이 있는지 묻는다. 같은 쌍은 다시 묻지 않고, 쌍이 바뀌면 진행 중인 요청을 취소한다. 실패해도 화면에는 알리지 않는다
 * (등록할 때 같은 확인을 다시 하며 그 실패는 그때 알린다).
 */
export function useDuplicateCustomerHint(
  values: Pick<CustomerFormValues, "name" | "phone">,
  enabled: boolean,
) {
  const queryClient = useQueryClient();
  const candidate = duplicateCandidate(values);
  const pair = candidate ? `${candidate.name}\u0000${candidate.phone}` : "";
  const settled = useDebouncedValue(pair, DUPLICATE_HINT_DEBOUNCE_MS);
  const isCurrent = candidate !== null && pair === settled;

  const query = useQuery<DuplicateResult>({
    queryKey: duplicateHintKey(candidate?.name ?? "", candidate?.phone ?? ""),
    enabled: enabled && isCurrent,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    // 고객 이름이 담긴 응답이라 화면을 떠난 뒤 오래 들고 있지 않는다.
    gcTime: 60_000,
    queryFn: ({ signal }) =>
      findDuplicateCustomers(candidate?.name ?? "", candidate?.phone ?? "", signal),
  });

  /**
   * 등록할 때 쓸 확인 결과. 같은 쌍의 결과가 30초 안에 성공했으면 그것을, 같은 쌍을 지금 확인하는 중이면 그 요청을
   * 기다리고, 그 밖에는 없음(undefined)을 돌려줘 호출자가 직접 확인하게 한다.
   */
  function readForSubmit(name: string, phone: string, signal: AbortSignal) {
    const key = duplicateHintKey(name, phone);
    const state = queryClient.getQueryState<DuplicateResult>(key);
    if (state?.status === "success" && state.data) {
      const age = new Date().getTime() - state.dataUpdatedAt;
      if (age >= 0 && age <= DUPLICATE_RESULT_FRESH_MS) return Promise.resolve(state.data);
    }
    if (state?.fetchStatus === "fetching") {
      return new Promise<DuplicateResult | undefined>((resolve, reject) => {
        const abort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
        if (signal.aborted) return abort();
        signal.addEventListener("abort", abort, { once: true });
        queryClient
          .fetchQuery<DuplicateResult>({
            queryKey: key,
            queryFn: ({ signal: own }) => findDuplicateCustomers(name, phone, own),
            staleTime: DUPLICATE_RESULT_FRESH_MS,
          })
          .then(resolve, () => resolve(undefined))
          .finally(() => signal.removeEventListener("abort", abort));
      });
    }
    return Promise.resolve(undefined);
  }

  const items = isCurrent && query.data ? query.data.items : [];
  return { items, readForSubmit };
}

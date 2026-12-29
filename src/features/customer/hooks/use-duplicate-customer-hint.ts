"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ApiError } from "@/shared/api/client";
import { useDebouncedValue } from "@/shared/hooks/use-debounced-value";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { findDuplicateCustomers } from "../api/customer.api";
import { duplicateCandidate } from "../model/form";
import type { CustomerFormValues } from "../model/form";

/** 이름과 연락처 입력이 이 시간 동안 더 바뀌지 않아야 한 번 확인한다. 연락처를 치는 중에는 묻지 않는다. */
export const DUPLICATE_HINT_DEBOUNCE_MS = 700;
/** 등록 버튼을 눌렀을 때 같은 이름·연락처의 확인 결과를 다시 쓸 수 있는 시간. */
export const DUPLICATE_RESULT_FRESH_MS = 30_000;

type DuplicateResult = Awaited<ReturnType<typeof findDuplicateCustomers>>;

const DUPLICATE_HINT_ROOT = ["customer", "duplicate-hint"] as const;

/** 사무소·역할이 다르면 같은 이름·연락처라도 다른 결과이므로 키에 범위를 넣는다. */
export function duplicateHintKey(scope: string, name: string, phone: string) {
  return [...DUPLICATE_HINT_ROOT, scope, name, phone] as const;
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
  const { context, role } = useOfficeAccess();
  const scope = `${context.officeId ?? 0}:${role ?? ""}`;
  // 이미 확인을 시도한 쌍(성공·실패 모두). 같은 쌍으로 돌아와도 자동으로 다시 묻지 않는다. 등록 버튼의 확인은 별개다.
  const [asked, setAsked] = useState<ReadonlySet<string>>(() => new Set());
  const candidate = duplicateCandidate(values);
  const pair = candidate ? `${candidate.name}\u0000${candidate.phone}` : "";
  const settled = useDebouncedValue(pair, DUPLICATE_HINT_DEBOUNCE_MS);
  const isCurrent = candidate !== null && pair === settled;

  // 고객 이름·연락처가 담긴 결과는 이 등록 화면을 쓰는 동안만 둔다. 화면을 열 때 이전 결과를 비우고 닫을 때 지운다.
  useEffect(() => {
    queryClient.removeQueries({ queryKey: DUPLICATE_HINT_ROOT });
    return () => queryClient.removeQueries({ queryKey: DUPLICATE_HINT_ROOT });
  }, [queryClient]);

  const query = useQuery<DuplicateResult>({
    queryKey: duplicateHintKey(scope, candidate?.name ?? "", candidate?.phone ?? ""),
    enabled: enabled && isCurrent && !asked.has(pair),
    retry: false,
    // 실패한 쌍으로 돌아와도, 창으로 돌아오거나 연결이 돌아와도 자동으로 다시 묻지 않는다.
    retryOnMount: false,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: Number.POSITIVE_INFINITY,
    // 같은 쌍을 다시 묻지 않으므로 결과도 이 화면을 쓰는 동안은 지우지 않는다. 고객 이름이 담긴 응답이라 화면을 열 때와
    // 닫을 때 직접 비운다(아래 effect).
    gcTime: Number.POSITIVE_INFINITY,
    queryFn: async ({ signal }) => {
      try {
        return await findDuplicateCustomers(candidate?.name ?? "", candidate?.phone ?? "", signal);
      } finally {
        // 취소된 요청은 물어본 것으로 치지 않는다. 끝까지 간 요청(성공·실패)만 같은 쌍을 다시 묻지 않는 근거가 된다.
        if (!signal.aborted) markAsked(pair);
      }
    },
  });

  function markAsked(key: string) {
    setAsked((existing) => (existing.has(key) ? existing : new Set(existing).add(key)));
  }

  /**
   * 등록할 때 쓸 확인 결과. 같은 쌍의 결과가 30초 안에 성공했으면 그것을, 같은 쌍을 지금 확인하는 중이면 그 요청을
   * 기다리고, 그 밖에는 없음(undefined)을 돌려줘 호출자가 직접 확인하게 한다.
   */
  function readForSubmit(name: string, phone: string, signal: AbortSignal) {
    const key = duplicateHintKey(scope, name, phone);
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
          .then(resolve, (caught: unknown) => {
            // 합류한 요청이 한도(429)로 실패했다면 같은 쌍을 곧바로 다시 보내지 않고 등록 화면의 오류로 알린다.
            if (caught instanceof ApiError && caught.status === 429) reject(caught);
            else resolve(undefined);
          })
          .finally(() => signal.removeEventListener("abort", abort));
      });
    }
    return Promise.resolve(undefined);
  }

  /**
   * 등록 버튼의 확인. 입력 중 확인 결과를 쓸 수 있으면 쓰고, 아니면 지금 확인한다. 직접 확인한 쌍도 입력 중 확인에 반영해
   * 확인 모달에서 돌아왔을 때 같은 쌍을 자동으로 다시 묻지 않게 한다.
   */
  async function lookupForSubmit(name: string, phone: string, signal: AbortSignal) {
    const reused = await readForSubmit(name, phone, signal);
    if (reused) return reused;
    try {
      const result = await findDuplicateCustomers(name, phone, signal);
      if (!signal.aborted) {
        queryClient.setQueryData(duplicateHintKey(scope, name, phone), result);
        markAsked(`${name}\u0000${phone}`);
      }
      return result;
    } catch (caught) {
      if (!signal.aborted) markAsked(`${name}\u0000${phone}`);
      throw caught;
    }
  }

  const items = isCurrent && query.data ? query.data.items : [];
  const isOverlapped = isCurrent && query.data?.otherManagerOverlap === true;
  return { items, isOverlapped, lookupForSubmit };
}

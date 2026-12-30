"use client";

import { useQuery } from "@tanstack/react-query";
import { flatRateContractKey, readFlatRateContract } from "../api/flat-rate-contract.api";

export function flatRateContractStatusKey(quoteId: string | undefined) {
  return [...flatRateContractKey, quoteId ?? "none"];
}

/**
 * 유료 정액 계약과 정상 요금 첫 결제의 진행 상태. 카드 등록이나 결제를 마치고 돌아오면 단계가 바뀌므로
 * 화면에 들어올 때마다 서버에서 다시 읽는다.
 */
export function useFlatRateContract(quoteId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: flatRateContractStatusKey(quoteId),
    queryFn: () => readFlatRateContract(quoteId),
    retry: false,
    staleTime: 0,
    enabled,
  });
}

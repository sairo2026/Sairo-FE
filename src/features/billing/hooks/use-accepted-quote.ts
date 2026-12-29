"use client";

import { skipToken, useQuery, type QueryClient } from "@tanstack/react-query";
import { readAcceptedQuoteId, writeAcceptedQuoteId } from "../api/flat-rate-contract.api";

const acceptedQuoteKey = ["billing", "accepted-flat-rate-quote"] as const;

/**
 * 마지막으로 수락한 견적 번호. 수락 응답이 오기 전에 화면을 떠났다가 돌아와도 새 견적으로 바뀌도록 화면 밖에 둔다.
 * 화면 상태로만 두면 돌아온 화면이 이전 견적을 계속 보여 다른 금액으로 계약할 수 있다.
 */
export function useAcceptedQuoteId(): string | undefined {
  return useQuery<string>({
    queryKey: acceptedQuoteKey,
    queryFn: skipToken,
    initialData: () => (typeof window === "undefined" ? undefined : readAcceptedQuoteId()),
    staleTime: Infinity,
    gcTime: Infinity,
  }).data;
}

export function rememberAcceptedQuote(client: QueryClient, quoteId: string): void {
  writeAcceptedQuoteId(quoteId);
  client.setQueryData(acceptedQuoteKey, quoteId);
}

/** 화면이 다시 그려지기 전이라 이전 견적이 보이는 동안에는 그 견적으로 계약하지 않게 한다. */
export function isReplacedQuote(client: QueryClient, quoteId: string | undefined): boolean {
  const latest = client.getQueryData<string>(acceptedQuoteKey);
  return latest !== undefined && latest !== quoteId;
}

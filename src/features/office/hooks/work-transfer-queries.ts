"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { TransferKind } from "@/lib/api/contracts/work-transfer.schema";
import { fetchTransferPreview, listDelegations, listTransferItems } from "../api/work-transfer.api";
import type { DelegationStatus } from "../api/work-transfer.api";

export const transferKeys = {
  /** 담당이 바뀌면 미리보기·항목·위임 목록을 함께 다시 받는다. */
  all: ["office", "work-transfer"] as const,
  preview: (from: number) => ["office", "work-transfer", "preview", from] as const,
  items: (from: number, kind: TransferKind) =>
    ["office", "work-transfer", "items", from, kind] as const,
  delegations: (status: DelegationStatus) =>
    ["office", "work-transfer", "delegations", status] as const,
};

export function useTransferPreview(fromMembershipId: number) {
  return useQuery({
    queryKey: transferKeys.preview(fromMembershipId),
    queryFn: ({ signal }) => fetchTransferPreview(fromMembershipId, signal),
    staleTime: 0,
  });
}

export function useTransferItems(fromMembershipId: number, targetType: TransferKind) {
  return useInfiniteQuery({
    queryKey: transferKeys.items(fromMembershipId, targetType),
    queryFn: ({ pageParam, signal }) =>
      listTransferItems({ fromMembershipId, targetType, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasNext ? (last.nextCursor ?? undefined) : undefined),
    staleTime: 0,
  });
}

export function useDelegations(status: DelegationStatus) {
  return useInfiniteQuery({
    queryKey: transferKeys.delegations(status),
    queryFn: ({ pageParam, signal }) => listDelegations({ status, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasNext ? (last.nextCursor ?? undefined) : undefined),
    staleTime: 0,
  });
}

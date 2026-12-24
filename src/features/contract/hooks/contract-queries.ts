"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchProperty, listPropertySlice } from "@/features/property/api/property.api";
import type { PropertyListParams } from "@/features/property/api/property.api";
import { propertyKeys } from "@/features/property/hooks/property-queries";
import {
  fetchContract,
  listContracts,
  listRevisions,
  listStatusHistory,
} from "../api/contract.api";
import { listFees, listFollowups, listSchedules } from "../api/contract-extra.api";
import type { ContractListParams } from "../api/contract.api";

export const contractKeys = {
  all: ["contract"] as const,
  list: (params: ContractListParams) => ["contract", "list", params] as const,
  detail: (contractId: number) => ["contract", "detail", contractId] as const,
  revisions: (contractId: number) => ["contract", "revisions", contractId] as const,
  history: (contractId: number, page: number, size: number) =>
    ["contract", "history", contractId, page, size] as const,
  property: (propertyId: number) => ["contract", "property", propertyId] as const,
  duplicateCandidates: ["contract", "duplicate-candidates"] as const,
  customerOptions: ["contract", "customers"] as const,
};

export function useContractList(params: ContractListParams) {
  return useQuery({
    queryKey: contractKeys.list(params),
    queryFn: ({ signal }) => listContracts(params, signal),
  });
}

export function useContract(contractId: number, enabled = true) {
  return useQuery({
    queryKey: contractKeys.detail(contractId),
    queryFn: () => fetchContract(contractId),
    enabled,
  });
}

export function useRevisions(contractId: number, enabled = true) {
  return useQuery({
    queryKey: contractKeys.revisions(contractId),
    queryFn: () => listRevisions(contractId),
    enabled,
  });
}

export function useStatusHistory(contractId: number, page: number, size: number) {
  return useQuery({
    queryKey: contractKeys.history(contractId, page, size),
    queryFn: () => listStatusHistory(contractId, page, size),
  });
}

/**
 * 계약 폼의 매물 고르기 전용 검색이다. 검색어가 바뀌면 이전 요청은 취소된다.
 * 이전 검색어의 값은 남기지 않는다(화면은 방금 성공적으로 받은 현재 검색어의 응답만 보인다).
 */
export function usePropertyChoices(params: PropertyListParams, enabled: boolean) {
  return useQuery({
    queryKey: propertyKeys.slice(params),
    queryFn: ({ signal }) => listPropertySlice(params, signal),
    enabled,
  });
}

export function useContractProperty(propertyId: number | null) {
  return useQuery({
    queryKey: contractKeys.property(propertyId ?? 0),
    queryFn: () => fetchProperty(propertyId ?? 0),
    enabled: propertyId !== null,
  });
}

export const contractExtraKeys = {
  fees: (contractId: number) => ["contract", "fees", contractId] as const,
  schedules: (contractId: number) => ["contract", "schedules", contractId] as const,
  followups: (contractId: number) => ["contract", "followups", contractId] as const,
};

export function useFees(contractId: number) {
  return useQuery({
    queryKey: contractExtraKeys.fees(contractId),
    queryFn: () => listFees(contractId),
  });
}

export function useSchedules(contractId: number) {
  return useQuery({
    queryKey: contractExtraKeys.schedules(contractId),
    queryFn: () => listSchedules(contractId),
  });
}

export function useFollowups(contractId: number) {
  return useQuery({
    queryKey: contractExtraKeys.followups(contractId),
    queryFn: () => listFollowups(contractId),
  });
}

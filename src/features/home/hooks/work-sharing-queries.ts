"use client";

import { useQuery } from "@tanstack/react-query";
import { customerKeys } from "@/features/customer/hooks/customer-queries";
import type { TaskWithScope } from "@/lib/api/contracts/work-sharing.schema";
import { getWorkStatus, listWorkCustomers, lookupTasks } from "../api/work-sharing.api";
import type { WorkCustomerParams } from "../api/work-sharing.api";
import { homeKeys } from "./home-queries";

export const workKeys = {
  /** 업무·담당이 바뀔 때 homeKeys.all과 함께 다시 받는다. */
  status: [...homeKeys.all, "work-status"] as const,
  /** 고객 이름·담당이 바뀔 때 customerKeys.all과 함께 다시 받는다. */
  customers: (params: WorkCustomerParams) => [...customerKeys.all, "work-list", params] as const,
  /** 업무 목록과 함께 다시 받는다. 누군가 맡거나 고치면 version이 올라 새 조회가 된다. */
  lookup: (versions: readonly string[]) =>
    [...homeKeys.taskLists, "work-lookup", versions] as const,
};

/** 다른 화면에서 담당을 바꾸고 돌아와도 이전 건수가 남지 않게 들어올 때마다 새로 받는다. */
export function useWorkStatus() {
  return useQuery({
    queryKey: workKeys.status,
    queryFn: ({ signal }) => getWorkStatus(signal),
    refetchOnMount: "always",
  });
}

export function useWorkCustomers(params: WorkCustomerParams, enabled = true) {
  return useQuery({
    queryKey: workKeys.customers(params),
    queryFn: ({ signal }) => listWorkCustomers(params, signal),
    enabled,
    refetchOnMount: "always",
  });
}

export function useTaskLookup(rows: readonly TaskWithScope[], enabled: boolean) {
  const targets = [...rows].sort((a, b) => a.taskId - b.taskId);
  return useQuery({
    queryKey: workKeys.lookup(targets.map((row) => `${row.taskId}:${row.version}`)),
    queryFn: ({ signal }) =>
      lookupTasks(
        targets.map((row) => row.taskId),
        signal,
      ),
    enabled: enabled && targets.length > 0,
    retry: false,
  });
}

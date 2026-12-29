"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchStaffCoordination } from "../api/staff-coordination.api";

/** visitKeys.all 아래에 두어 조율 화면을 새로 고칠 때 함께 다시 불러온다. */
export const staffCoordinationKeys = {
  detail: (coordinationId: number) => ["visit", "staff-coordination", coordinationId] as const,
};

export function useStaffCoordination(coordinationId: number, enabled: boolean) {
  return useQuery({
    queryKey: staffCoordinationKeys.detail(coordinationId),
    queryFn: ({ signal }) => fetchStaffCoordination(coordinationId, signal),
    enabled,
  });
}

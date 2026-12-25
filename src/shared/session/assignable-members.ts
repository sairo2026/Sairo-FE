"use client";

import { useQuery } from "@tanstack/react-query";
import { OfficeMembershipListResponseSchema } from "@/lib/api/contracts/office.schema";
import { apiFetch, withQuery } from "@/shared/api/client";

export type AssignableMember = { membershipId: number; displayName: string };

const ASSIGNABLE_ROLES: readonly string[] = ["OWNER", "AGENT"];

export const assignableMembersKey = ["office", "assignable-members"] as const;

async function fetchAssignableMembers(): Promise<AssignableMember[]> {
  const response = await apiFetch(
    withQuery("/api/offices/current/memberships", { status: "APPROVED", page: 0, size: 100 }),
    { schema: OfficeMembershipListResponseSchema },
  );
  return response.items
    .filter((item) => ASSIGNABLE_ROLES.includes(item.role))
    .map((item) => ({ membershipId: item.membershipId, displayName: item.displayName }));
}

/** 담당자로 지정할 수 있는 승인된 대표와 직원. */
export function useAssignableMembers() {
  return useQuery({ queryKey: assignableMembersKey, queryFn: fetchAssignableMembers });
}

export type ApprovedMember = { membershipId: number; displayName: string };

export const approvedMembersKey = ["office", "approved-members"] as const;

async function fetchApprovedMembers(): Promise<ApprovedMember[]> {
  const response = await apiFetch(
    withQuery("/api/offices/current/memberships", { status: "APPROVED", page: 0, size: 100 }),
    { schema: OfficeMembershipListResponseSchema },
  );
  return response.items.map((item) => ({
    membershipId: item.membershipId,
    displayName: item.displayName,
  }));
}

/**
 * 업무를 맡고 있는 사람을 찾는 용도로, 역할과 관계없이 승인된 모든 구성원을 돌려준다.
 * 담당자로 지정할 수 있는 사람(useAssignableMembers)과 다르다.
 */
export function useApprovedMembers(enabled = true) {
  return useQuery({ queryKey: approvedMembersKey, queryFn: fetchApprovedMembers, enabled });
}

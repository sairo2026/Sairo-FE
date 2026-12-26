"use client";

import { useQuery } from "@tanstack/react-query";
import { OfficeMembershipListResponseSchema } from "@/lib/api/contracts/office.schema";
import type { OfficeMembershipListResponse } from "@/lib/api/contracts/office.schema";
import { apiFetch, withQuery } from "@/shared/api/client";

export type AssignableMember = { membershipId: number; displayName: string };

const ASSIGNABLE_ROLES: readonly string[] = ["OWNER", "AGENT"];

export const assignableMembersKey = ["office", "assignable-members"] as const;

const MEMBER_PAGE_SIZE = 100;
/** 한 사무소에서 승인 구성원이 이 쪽수를 넘는 일은 없다. 응답이 어긋나도 끝없이 읽지 않게 하는 안전장치다. */
const MAX_MEMBER_PAGES = 20;

/** 승인된 구성원을 모든 쪽에 걸쳐 읽는다. 100명이 넘는 사무소에서도 뒤쪽 구성원이 빠지지 않게 한다. */
async function fetchAllApprovedMemberships() {
  const items: OfficeMembershipListResponse["items"] = [];
  for (let page = 0; page < MAX_MEMBER_PAGES; page += 1) {
    const response = await apiFetch(
      withQuery("/api/offices/current/memberships", {
        status: "APPROVED",
        page,
        size: MEMBER_PAGE_SIZE,
      }),
      { schema: OfficeMembershipListResponseSchema },
    );
    items.push(...response.items);
    if (response.items.length === 0 || items.length >= response.totalElements) break;
  }
  return items;
}

async function fetchAssignableMembers(): Promise<AssignableMember[]> {
  const items = await fetchAllApprovedMemberships();
  return items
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
  const items = await fetchAllApprovedMemberships();
  return items.map((item) => ({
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

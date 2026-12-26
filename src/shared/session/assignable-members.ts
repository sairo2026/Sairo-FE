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
/** 한 번에 읽는 구성원 수의 상한(쪽 크기 x 쪽 상한). 이보다 많으면 `truncated`가 켜진다. */
export const MAX_MEMBER_COUNT = MEMBER_PAGE_SIZE * MAX_MEMBER_PAGES;

export type ApprovedMembershipPages = {
  items: OfficeMembershipListResponse["items"];
  /** 쪽 상한까지 읽고도 서버에 구성원이 더 남아 있다. 이때 items는 앞부분뿐이다. */
  truncated: boolean;
};

/** 승인된 구성원을 모든 쪽에 걸쳐 읽는다. 100명이 넘는 사무소에서도 뒤쪽 구성원이 빠지지 않게 한다. */
async function fetchAllApprovedMemberships(): Promise<ApprovedMembershipPages> {
  const items: OfficeMembershipListResponse["items"] = [];
  let isComplete = false;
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
    if (response.items.length === 0 || items.length >= response.totalElements) {
      isComplete = true;
      break;
    }
  }
  return { items, truncated: !isComplete };
}

async function fetchAssignableMembers(): Promise<AssignableMember[]> {
  const { items } = await fetchAllApprovedMemberships();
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
  const { items } = await fetchAllApprovedMemberships();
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

/** 구성원 목록과 같은 접두("office","memberships")를 써서 구성원 승인·역할 변경 때 함께 새로 받는다. */
export const allApprovedMembershipsKey = ["office", "memberships", "all-approved"] as const;

/**
 * 승인된 구성원 전체(모든 쪽). 대표 이전 후보처럼 역할·계정 연결을 직접 거르는 화면에서 쓴다.
 * 쪽 상한을 넘기면 `truncated`가 true라 화면이 일부만 보인다고 알려야 한다.
 */
export function useAllApprovedMemberships() {
  return useQuery({ queryKey: allApprovedMembershipsKey, queryFn: fetchAllApprovedMemberships });
}

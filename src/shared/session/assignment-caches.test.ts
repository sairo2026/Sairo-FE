import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { customerKeys } from "@/features/customer/hooks/customer-queries";
import { homeKeys } from "@/features/home/hooks/home-queries";
import { officeKeys } from "@/features/office/hooks/office-queries";
import { propertyKeys } from "@/features/property/hooks/property-queries";
import { ASSIGNMENT_CACHE_KEYS, invalidateAssignmentCaches } from "./assignment-caches";
import { approvedMembersKey, assignableMembersKey } from "./assignable-members";

describe("담당 관련 캐시 무효화", () => {
  it("각 기능의 키 맨 앞 조각과 같다", () => {
    expect(ASSIGNMENT_CACHE_KEYS.officeMemberships).toEqual(officeKeys.memberships);
    expect(ASSIGNMENT_CACHE_KEYS.home).toEqual(homeKeys.all);
    expect(ASSIGNMENT_CACHE_KEYS.customers).toEqual(customerKeys.all);
    expect(ASSIGNMENT_CACHE_KEYS.properties).toEqual(propertyKeys.all);
  });

  it("구성원 목록, 두 담당자 쿼리, 업무·홈, 고객, 매물을 모두 낡음으로 표시한다", async () => {
    const client = new QueryClient();
    const keys = [
      officeKeys.membershipList({ status: "APPROVED", page: 0, size: 25 }),
      approvedMembersKey,
      assignableMembersKey,
      homeKeys.tasks({ status: "TODO", page: 0, size: 25 }),
      homeKeys.taskLists,
      customerKeys.list({ page: 0, size: 25 }),
      propertyKeys.slice({ page: 0, size: 25 }),
    ];
    for (const key of keys) client.setQueryData(key, []);
    await invalidateAssignmentCaches(client);
    for (const key of keys) {
      expect(client.getQueryState(key)?.isInvalidated, JSON.stringify(key)).toBe(true);
    }
  });
});

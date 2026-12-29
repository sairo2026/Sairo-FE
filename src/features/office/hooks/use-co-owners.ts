"use client";

import { useQuery } from "@tanstack/react-query";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { fetchCoOwners } from "../api/office-extra.api";
import { officeKeys } from "./office-queries";

/** 구성원이 바뀌면 공동 대표도 끝날 수 있어 구성원 목록과 함께 새로 고친다. */
export const coOwnersKey = [...officeKeys.memberships, "co-owners"] as const;

/** 기능이 없거나 꺼진 서버에서는 값이 null이다. 보조원은 대상이 아니므로 묻지 않는다. */
export function useCoOwners() {
  const { role } = useOfficeAccess();
  const query = useQuery({
    queryKey: coOwnersKey,
    queryFn: async ({ signal }) => {
      const data = await fetchCoOwners(signal);
      return data?.enabled ? data : null;
    },
    enabled: role === "OWNER" || role === "AGENT",
    retry: false,
  });
  return query;
}

/**
 * 화면을 여는 데만 쓰는 판정이다. 요청마다 서버가 권한을 다시 확인한다.
 * 확인 전이거나 확인하지 못하면 권한이 없는 것으로 본다.
 */
export function useOfficeAuthority() {
  const { role } = useOfficeAccess();
  const query = useCoOwners();
  const mine = role === "AGENT" ? (query.data?.myPermissions ?? []) : [];
  return {
    canManageStaff: role === "OWNER" || mine.includes("STAFF"),
    canConsent: role === "OWNER" || mine.includes("CONSENT"),
  };
}

"use client";

import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@/shared/api/client";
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

/** 맡긴 권한을 확인하지 못한 상태. 다시 확인할 수 있을 때만 있다. */
export type AuthorityCheck = { error: unknown; isChecking: boolean; retry: () => void };

/**
 * 화면을 여는 데만 쓰는 판정이다. 요청마다 서버가 권한을 다시 확인한다.
 * 확인 전이거나 확인하지 못하면 권한이 없는 것으로 본다. 다시 받기에 실패하면 전에 받은 권한도 쓰지 않는다.
 * 그 사이 대표가 권한을 거뒀을 수 있기 때문이다. 원래 대표는 이 조회와 관계없이 모두 할 수 있다.
 */
export function useOfficeAuthority() {
  const { role } = useOfficeAccess();
  const query = useCoOwners();
  const isOwner = role === "OWNER";
  const mine = role === "AGENT" && !query.isError ? (query.data?.myPermissions ?? []) : [];
  // 처음부터 실패한 조회는 다시 받는 동안 오류가 비워지므로 실패한 횟수로 이어서 안내한다.
  const isUnconfirmed = query.isError || (query.isPending && query.errorUpdateCount > 0);
  const isDenied = query.error instanceof ApiError && query.error.status === 403;
  const check: AuthorityCheck | null =
    role === "AGENT" && isUnconfirmed && !isDenied
      ? {
          error: query.error,
          isChecking: query.isFetching,
          retry: () => void query.refetch(),
        }
      : null;
  return {
    canManageStaff: isOwner || mine.includes("STAFF"),
    canConsent: isOwner || mine.includes("CONSENT"),
    check,
  };
}

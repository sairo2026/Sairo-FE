"use client";

import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/shared/api/client";
import { MembershipStatusResponseSchema } from "@/lib/api/contracts/office.schema";
import { readShares } from "@/shared/components/work-shares";
import { useOptionalOfficeAccess } from "./office-access-context";
import { recordScopeKey, useRecordScope } from "./record-scope";
import { readTabPrincipalEpoch } from "./session-principal";

export type RecordTarget = "CUSTOMER" | "PROPERTY" | "TASK";

export type RecordPermission = {
  /** full은 제한 없음, edit은 공유받아 수정만 가능, view는 보기만 가능. */
  level: "full" | "edit" | "view" | "checking" | "failed";
  canEdit: boolean;
  /** 담당자 변경·보관·삭제·공유 변경. */
  canManage: boolean;
  /** 업무 범위까지 확인이 끝났는지. 끝나기 전의 full은 아직 바뀔 수 있다. */
  isSettled: boolean;
  retry: () => void;
};

/**
 * 이 기록에서 내가 할 수 있는 일. 업무 범위를 좁힌 사무소의 직원에게만 값이 달라지고, 그 밖에는 언제나 full이다.
 * 단추를 숨기는 데만 쓰며 서버의 권한 검사를 대신하지 않는다.
 */
export function useRecordPermission(
  targetType: RecordTarget,
  targetId: number | null,
  holderMembershipId: number | null | undefined,
): RecordPermission {
  const office = useOptionalOfficeAccess()?.context.officeId ?? null;
  const epoch = readTabPrincipalEpoch("member");
  const scope = useRecordScope();
  const enabled = scope.isNarrowed && targetId !== null;
  const me = useQuery({
    queryKey: [...recordScopeKey, "me", office, epoch],
    queryFn: ({ signal }) =>
      apiFetch("/api/memberships/me", { schema: MembershipStatusResponseSchema, signal }),
    enabled,
    staleTime: 60_000,
  });
  const myId = me.data?.membershipId;
  const isMine = myId !== undefined && myId === holderMembershipId;
  const shares = useQuery({
    queryKey: ["work-shares", epoch, office, targetType, targetId],
    queryFn: ({ signal }) => readShares({ targetType, targetId: targetId ?? 0 }, signal),
    enabled: enabled && myId !== undefined && !isMine,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  function retry() {
    if (me.data === undefined) void me.refetch();
    else void shares.refetch();
  }

  function result(level: RecordPermission["level"]): RecordPermission {
    return {
      level,
      canEdit: level === "full" || level === "edit",
      canManage: level === "full",
      isSettled: scope.isSettled && level !== "checking",
      retry,
    };
  }

  if (!enabled || isMine) return result("full");
  if (me.data === undefined) return result(me.isError && !me.isFetching ? "failed" : "checking");
  if (shares.data === undefined) {
    return result(shares.isError && !shares.isFetching ? "failed" : "checking");
  }
  const mine = shares.data.find((item) => item.membershipId === myId);
  return result(mine?.canEdit === true ? "edit" : "view");
}

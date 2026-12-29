"use client";

import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { apiFetch, withQuery } from "@/shared/api/client";
import { MembershipStatusResponseSchema } from "@/lib/api/contracts/office.schema";
import { readShares } from "@/shared/components/work-shares";
import { useOptionalOfficeAccess } from "./office-access-context";
import { recordScopeKey, useRecordScope } from "./record-scope";
import { readTabPrincipalEpoch } from "./session-principal";

const VisibleRecordsSchema = z.object({ items: z.array(z.object({ targetId: z.number() })) });

/**
 * 연결된 고객·매물 가운데 상세를 열 수 있는 기록인지 답한다. 이름이 가려지지 않는 곳에서 링크를 걸지 정할 때 쓴다.
 * 업무 범위를 좁힌 사무소의 직원에게만 서버에 묻고, 확인하지 못한 기록은 열 수 없는 것으로 본다.
 */
export function useCanOpenRecords(
  targetType: "CUSTOMER" | "PROPERTY",
  targetIds: readonly number[],
): (targetId: number) => boolean {
  const office = useOptionalOfficeAccess()?.context.officeId ?? null;
  const scope = useRecordScope();
  const ids = [...new Set(targetIds)].sort((a, b) => a - b).join(",");
  const visible = useQuery({
    queryKey: [
      ...recordScopeKey,
      "visible",
      office,
      readTabPrincipalEpoch("member"),
      targetType,
      ids,
    ],
    queryFn: ({ signal }) =>
      apiFetch(withQuery("/api/work/lookup", { targetType, ids }), {
        schema: VisibleRecordsSchema,
        cache: "no-store",
        signal,
      }),
    enabled: scope.isNarrowed && ids !== "",
  });
  if (scope.isChecking || scope.failed) return () => false;
  if (!scope.isNarrowed) return () => true;
  if (visible.isError || visible.isFetching) return () => false;
  return (targetId) => visible.data?.items.some((item) => item.targetId === targetId) === true;
}

export type RecordTarget = "CUSTOMER" | "PROPERTY" | "TASK";

export type RecordPermission = {
  /** full은 제한 없음, edit은 공유받아 수정만 가능, view는 보기만 가능. */
  level: "full" | "edit" | "view" | "checking" | "failed";
  canEdit: boolean;
  /** 담당자 변경·보관·삭제·공유 변경. */
  canManage: boolean;
  /** 확인이 끝난 뒤에도 실패한 경우에는 수정·관리를 허용하지 않는다. */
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
    if (scope.failed) scope.retry();
    else if (me.isError || me.data === undefined) void me.refetch();
    else void shares.refetch();
  }

  function result(level: RecordPermission["level"]): RecordPermission {
    return {
      level,
      canEdit: level === "full" || level === "edit",
      canManage: level === "full",
      isSettled: targetId === null || (scope.isSettled && level !== "checking"),
      retry,
    };
  }

  // 새로 만들 때는 지킬 기존 기록이 없다. 범위를 확인하지 못해도 막지 않고 서버 판단에 맡긴다.
  if (targetId === null) return result("full");
  if (scope.isChecking) return result("checking");
  if (scope.failed) return result("failed");
  if (!enabled) return result("full");
  if (me.isFetching || me.isPending) return result("checking");
  if (me.isError || me.data === undefined) return result("failed");
  if (isMine) return result("full");
  if (shares.isFetching || shares.isPending) return result("checking");
  if (shares.isError || shares.data === undefined) return result("failed");
  const mine = shares.data.find((item) => item.membershipId === myId);
  return result(mine?.canEdit === true ? "edit" : "view");
}

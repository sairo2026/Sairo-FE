"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { TaskWithScope, WorkLookupItem } from "@/lib/api/contracts/work-sharing.schema";
import { ApiError } from "@/shared/api/client";
import { useIdempotencyKeyHolder } from "@/shared/api/idempotency-key";
import { useLaunchAvailability } from "@/shared/components/feedback/launch-availability";
import { isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { claimTask, lookupTasks, recallTask } from "../api/work-sharing.api";
import { describeWorkFailure, needsWorkLookup, workActionsOf } from "../model/work-scope";
import type { WorkAction, WorkOutcome } from "../model/work-scope";
import { homeKeys, useMyMembership } from "./home-queries";
import { useTaskLookup } from "./work-sharing-queries";

/**
 * 공유 업무 API를 제공하는 서버에서, 대표와 직원에게만 공유 업무 기능을 연다.
 * 확인에 실패하면 버튼이 말없이 사라지지 않도록 오류와 다시 확인할 방법을 함께 돌려준다.
 */
function useWorkSharing() {
  const { role } = useOfficeAccess();
  const allowed = role === "OWNER" || role === "AGENT";
  const availability = useLaunchAvailability({ enabled: allowed });
  return {
    canShare: allowed && availability.isSuccess && availability.data.workSharingAvailable === true,
    availabilityError: allowed && availability.isError ? availability.error : null,
    isChecking: availability.isFetching,
    recheck: () => void availability.refetch(),
  };
}

/**
 * 업무 목록의 맡기·반납·회수. 서버는 업무 version으로 동시 요청을 가르므로 목록에서 받은 version을 그대로 보내고,
 * 어떤 결과든 목록을 다시 받는다. 실패하면 그 업무의 현재 담당자를 다시 물어 안내에 쓴다.
 */
export function useWorkActions(
  rows: readonly TaskWithScope[],
  onOutcome: (outcome: WorkOutcome) => void,
) {
  const queryClient = useQueryClient();
  const { role, isReadOnly } = useOfficeAccess();
  const { canShare, availabilityError, isChecking, recheck } = useWorkSharing();
  const targets = canShare ? rows.filter(needsWorkLookup) : [];
  const lookup = useTaskLookup(targets, canShare);
  const me = useMyMembership(canShare && targets.length > 0);
  const [epoch] = useState(() => readTabPrincipalEpoch("member"));
  const [pending, setPending] = useState<{ taskId: number; action: WorkAction } | null>(null);
  // 화면이 다시 그려지기 전의 연타도 막는다.
  const sending = useRef(false);
  const keys = useIdempotencyKeyHolder();
  const myId = me.isSuccess ? me.data.membershipId : undefined;

  function lookupOf(row: TaskWithScope): WorkLookupItem | undefined {
    return lookup.data?.find((item) => item.targetId === row.taskId);
  }

  function actionsOf(row: TaskWithScope): WorkAction[] {
    if (isReadOnly || !canShare || myId === undefined) return [];
    return workActionsOf(row, lookupOf(row), { membershipId: myId, isOwner: role === "OWNER" });
  }

  async function run(action: WorkAction, row: TaskWithScope, nameOf: (id: number) => string) {
    if (sending.current || isReadOnly || myId === undefined) return;
    if (epoch !== readTabPrincipalEpoch("member")) {
      onOutcome({ tone: "error", text: "로그인한 계정이 바뀌었습니다. 화면을 새로 열어 주세요." });
      return;
    }
    sending.current = true;
    setPending({ taskId: row.taskId, action });
    let outcome: WorkOutcome;
    try {
      const key = keys.keyFor({ action, taskId: row.taskId, version: row.version });
      const send = action === "claim" ? claimTask : recallTask;
      const result = await send(row.taskId, row.version, key);
      keys.discard();
      const assignee = result.items[0]?.assigneeMembershipId;
      const owner =
        assignee === undefined
          ? ""
          : assignee === myId
            ? " 이제 내가 담당자입니다."
            : ` 지금 담당자는 ${nameOf(assignee)}입니다.`;
      outcome = {
        tone: "done",
        text:
          action === "claim"
            ? `'${row.title}' 업무를 맡았습니다.`
            : `'${row.title}' 업무를 ${action === "return" ? "반납했습니다" : "회수했습니다"}.${owner}`,
      };
    } catch (error) {
      // 결과를 모르는 요청은 같은 키로 다시 보낼 수 있게 키를 남기고, 서버가 거절한 요청의 키는 버린다.
      if (!isWriteOutcomeUnknown(error)) keys.discard();
      const mayHaveChanged =
        isWriteOutcomeUnknown(error) || (error instanceof ApiError && error.status === 409);
      const now = mayHaveChanged
        ? await lookupTasks([row.taskId]).then(
            (items) => items.find((item) => item.targetId === row.taskId) ?? null,
            () => undefined,
          )
        : undefined;
      outcome = describeWorkFailure(action, row.title, error, now, myId);
    }
    sending.current = false;
    setPending(null);
    // 요청하는 사이 계정이 바뀌었으면 이전 계정의 업무 이름을 새 화면에 남기지 않는다.
    if (epoch !== readTabPrincipalEpoch("member")) return;
    void queryClient.invalidateQueries({ queryKey: homeKeys.all });
    onOutcome(outcome);
  }

  return {
    canShare,
    availabilityError,
    isChecking,
    recheck,
    lookupOf,
    actionsOf,
    run,
    pending,
    /** 배정자·참여자나 내 번호를 확인하지 못해 맡기·회수 버튼을 보이지 못한다. */
    isFailed:
      targets.length > 0 &&
      ((lookup.isError && !lookup.isFetching) || (me.isError && !me.isFetching)),
    retry: () => {
      if (lookup.isError) void lookup.refetch();
      if (me.isError) void me.refetch();
    },
  };
}

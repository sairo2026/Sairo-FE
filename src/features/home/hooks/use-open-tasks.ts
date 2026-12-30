"use client";

import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { TaskWithScope } from "@/lib/api/contracts/work-sharing.schema";
import { useIdempotencyKeyHolder } from "@/shared/api/idempotency-key";
import { isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { useWorkFeature } from "@/shared/session/work-features";
import {
  listOpenTasks,
  offerTask,
  putBackTask,
  takeTask,
  withdrawTask,
} from "../api/open-tasks.api";
import {
  describeOpenTaskDone,
  describeOpenTaskFailure,
  openTaskActionsOf,
} from "../model/open-task";
import type { OpenTaskAction, OpenTaskState, OpenTaskTarget } from "../model/open-task";
import type { WorkOutcome } from "../model/work-scope";
import { homeKeys, useMyMembership } from "./home-queries";

/** 업무가 바뀌어 homeKeys.all을 다시 받을 때 함께 다시 받는다. */
export const openTasksKey = [...homeKeys.all, "open-tasks"] as const;

/** 다른 구성원이 방금 맡았을 수 있어 들어올 때마다 다시 받는다. */
export function useOpenTaskList() {
  return useInfiniteQuery({
    queryKey: openTasksKey,
    queryFn: ({ pageParam, signal }) => listOpenTasks(pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasNext ? (last.nextCursor ?? undefined) : undefined),
    staleTime: 0,
    refetchOnMount: "always",
  });
}

/** 업무 올리기·내리기·맡기·다시 올리기. 기능을 제공하는 서버에서 대표와 직원에게만 연다. */
export function useOpenTaskActions(onOutcome: (outcome: WorkOutcome) => void) {
  const queryClient = useQueryClient();
  const { role, isReadOnly } = useOfficeAccess();
  const allowed = role === "OWNER" || role === "AGENT";
  const feature = useWorkFeature("openTasks");
  const isOn = allowed && feature.status === "on";
  const me = useMyMembership(isOn);
  const myId = me.isSuccess ? me.data.membershipId : undefined;
  const [epoch] = useState(() => readTabPrincipalEpoch("member"));
  const [pending, setPending] = useState<{ taskId: number; action: OpenTaskAction } | null>(null);
  // 화면이 다시 그려지기 전의 연타도 막는다.
  const sending = useRef(false);
  const keys = useIdempotencyKeyHolder();

  /** 기능이 없는 서버에서는 올린 업무라는 표시도 쓰지 않는다. 확인하지 못한 동안에는 표시만 하고 버튼은 두지 않는다. */
  function stateOf(row: TaskWithScope): OpenTaskState | null {
    return feature.status === "off" ? null : (row.openTask ?? null);
  }

  function actionsOf(row: TaskWithScope): OpenTaskAction[] {
    if (!isOn || isReadOnly || myId === undefined) return [];
    return openTaskActionsOf(row, { membershipId: myId, isOwner: role === "OWNER" });
  }

  function send(action: OpenTaskAction, { taskId, version }: OpenTaskTarget) {
    if (action === "offer") return offerTask(taskId, version);
    if (action === "withdraw") return withdrawTask(taskId, version);
    if (action === "putBack") return putBackTask(taskId, version);
    return takeTask(taskId, version, keys.keyFor({ taskId, version }));
  }

  async function run(action: OpenTaskAction, target: OpenTaskTarget) {
    if (sending.current || !isOn || isReadOnly) return;
    if (epoch !== readTabPrincipalEpoch("member")) {
      onOutcome({ tone: "error", text: "로그인한 계정이 바뀌었습니다. 화면을 새로 열어 주세요." });
      return;
    }
    sending.current = true;
    setPending({ taskId: target.taskId, action });
    let outcome: WorkOutcome;
    try {
      await send(action, target);
      keys.discard();
      outcome = { tone: "done", text: describeOpenTaskDone(action, target.title) };
    } catch (error) {
      // 결과를 모르는 요청은 같은 키로 다시 보낼 수 있게 키를 남기고, 서버가 거절한 요청의 키는 버린다.
      if (!isWriteOutcomeUnknown(error)) keys.discard();
      outcome = describeOpenTaskFailure(action, target.title, error);
    }
    // 요청하는 사이 계정이 바뀌었으면 이전 계정의 업무 이름을 새 화면에 남기지 않는다.
    if (epoch === readTabPrincipalEpoch("member")) {
      onOutcome(outcome);
      // 이전 목록의 버튼을 다시 누르지 않도록 새 목록을 받을 때까지 잠근다.
      await queryClient.invalidateQueries({ queryKey: homeKeys.all });
    }
    sending.current = false;
    setPending(null);
  }

  return {
    isOn,
    myId,
    stateOf,
    actionsOf,
    run,
    pending,
    /** 제공 여부나 내 번호를 확인하지 못해 버튼을 보이지 못한다. */
    isFailed: allowed && (feature.status === "failed" || (isOn && me.isError && !me.isFetching)),
    retry: () => {
      if (feature.status === "failed") feature.retry();
      if (me.isError) void me.refetch();
    },
  };
}

export type OpenTaskActions = ReturnType<typeof useOpenTaskActions>;

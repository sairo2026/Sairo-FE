"use client";

import type { TaskWithScope, WorkLookupItem } from "@/lib/api/contracts/work-sharing.schema";
import { Button } from "@/shared/components/ui/button";
import { OPEN_TASK_ACTION_LABEL, openTaskText } from "../model/open-task";
import type { OpenTaskAction, OpenTaskState } from "../model/open-task";
import type { WorkAction } from "../model/work-scope";

const ACTION_LABEL: Record<WorkAction, string> = {
  claim: "내가 맡기",
  return: "반납",
  recall: "회수",
};

function scopeText(row: TaskWithScope): string {
  if (row.scope === "SHARED") {
    if (row.status !== "TODO") return "공유";
    return row.claimed ? "공유 · 담당 정해짐" : "공유 · 맡을 사람 없음";
  }
  if (row.scope === "ASSIGNED") {
    return row.assignedByName ? `${row.assignedByName}님이 배정` : "배정받은 업무";
  }
  return row.scope === "PERSONAL" ? "개인" : "-";
}

/** 업무 한 줄의 배정·공유 상태와 지금 할 수 있는 동작. */
export function TaskWorkCell({
  row,
  lookup,
  actions,
  pendingAction,
  disabled,
  onAction,
  openTask = null,
  openActions = [],
  pendingOpenAction = null,
  onOpenAction,
}: {
  row: TaskWithScope;
  lookup: WorkLookupItem | undefined;
  actions: readonly WorkAction[];
  pendingAction: WorkAction | null;
  disabled: boolean;
  onAction: (action: WorkAction) => void;
  /** 맡을 사람을 구하려고 올린 업무의 상태. 서버는 이런 업무도 개인 업무로 알려 준다. */
  openTask?: OpenTaskState | null;
  openActions?: readonly OpenTaskAction[];
  pendingOpenAction?: OpenTaskAction | null;
  onOpenAction?: (action: OpenTaskAction) => void;
}) {
  const members = (lookup?.sharedMembers ?? []).flatMap((item) => (item.name ? [item.name] : []));
  return (
    <div className="flex flex-col items-start gap-2 leading-normal">
      <span>{(openTask && openTaskText(openTask)) ?? scopeText(row)}</span>
      {openTask?.openedByName ? (
        <span className="text-caption text-ink-2">올린 사람 {openTask.openedByName}</span>
      ) : null}
      {members.length > 0 ? (
        <span className="text-caption text-ink-2">참여 {members.join(", ")}</span>
      ) : null}
      {row.originName && !openTask ? (
        <span className="text-caption text-ink-2">처음 담당 {row.originName}</span>
      ) : null}
      {actions.length > 0 ? (
        <span className="flex flex-wrap gap-2">
          {actions.map((action) => (
            <Button
              key={action}
              size="sm"
              variant="outlined"
              aria-label={`업무 ${row.title} ${ACTION_LABEL[action]}`}
              isLoading={pendingAction === action}
              disabled={disabled}
              onClick={() => onAction(action)}
            >
              {ACTION_LABEL[action]}
            </Button>
          ))}
        </span>
      ) : null}
      {openActions.length > 0 ? (
        <span className="flex flex-wrap gap-2">
          {openActions.map((action) => (
            <Button
              key={action}
              size="sm"
              variant="outlined"
              aria-label={`업무 ${row.title} ${OPEN_TASK_ACTION_LABEL[action]}`}
              isLoading={pendingOpenAction === action}
              disabled={disabled}
              onClick={() => onOpenAction?.(action)}
            >
              {OPEN_TASK_ACTION_LABEL[action]}
            </Button>
          ))}
        </span>
      ) : null}
    </div>
  );
}

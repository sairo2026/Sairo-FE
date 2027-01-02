"use client";

import type { TaskWithScope } from "@/lib/api/contracts/work-sharing.schema";
import { Button } from "@/shared/components/ui/button";
import type { OpenTaskActions } from "../hooks/use-open-tasks";
import { OPEN_TASK_ACTION_LABEL, openTaskText } from "../model/open-task";
import type { OpenTaskAction } from "../model/open-task";

function guideOf(state: string | undefined): string {
  if (state === "WAITING") {
    return "대표와 소속공인중개사 중 먼저 맡은 사람이 담당자가 됩니다. 담당자를 바꾸거나 공동 담당자를 정하면 더 이상 다른 구성원이 맡을 수 없습니다.";
  }
  if (state === "CLAIMED") {
    return "다시 올리면 담당자가 올린 사람으로 돌아갑니다. 담당자를 바꾸거나 공동 담당자를 정하면 다시 올릴 수 없습니다.";
  }
  return "사무소에 올려 두면 대표와 소속공인중개사 중 먼저 맡은 사람이 담당자가 됩니다. 그때까지 담당자는 그대로입니다.";
}

/** 업무 창에서 맡을 사람을 구하거나 올린 업무를 내린다. 할 수 있는 일이 없고 올린 업무도 아니면 보이지 않는다. */
export function OpenTaskSection({
  task,
  openTasks,
  isDirty,
  disabled,
  onAction,
}: {
  task: TaskWithScope;
  openTasks: Pick<OpenTaskActions, "stateOf" | "actionsOf">;
  /** 저장하지 않은 입력이 있다. 동작을 하면 창이 닫혀 입력이 사라지므로 먼저 저장하게 한다. */
  isDirty: boolean;
  disabled: boolean;
  onAction: (action: OpenTaskAction) => void;
}) {
  const state = openTasks.stateOf(task);
  const actions = openTasks.actionsOf(task);
  if (!state && actions.length === 0) return null;
  return (
    <section
      aria-label="맡을 사람 구하기"
      className="flex flex-col items-start gap-3 rounded-control border border-line p-4"
    >
      {state ? <p className="text-body text-ink">{openTaskText(state) ?? "올린 업무"}</p> : null}
      <p className="text-caption text-ink-2">{guideOf(state?.state)}</p>
      {actions.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {actions.map((action) => (
            <Button
              key={action}
              size="sm"
              variant="outlined"
              disabled={disabled || isDirty}
              onClick={() => onAction(action)}
            >
              {OPEN_TASK_ACTION_LABEL[action]}
            </Button>
          ))}
        </div>
      ) : null}
      {isDirty && actions.length > 0 ? (
        <p role="status" className="text-caption text-ink-2">
          고친 내용을 먼저 저장해 주세요. 저장한 뒤 업무를 다시 열면 누를 수 있습니다.
        </p>
      ) : null}
    </section>
  );
}

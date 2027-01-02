"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { OpenTaskItem } from "@/lib/api/contracts/open-task.schema";
import { isTemporaryFailure } from "@/shared/api/error-kind";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Button } from "@/shared/components/ui/button";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SecondaryLink } from "@/shared/components/ui/secondary-link";
import { formatSeoulDate, formatSeoulDateTime } from "@/shared/lib/format";
import { settleFocus } from "@/shared/lib/settle-focus";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useOpenTaskActions, useOpenTaskList } from "../hooks/use-open-tasks";
import { describeWorkError } from "../model/messages";
import { OPEN_TASK_ACTION_LABEL } from "../model/open-task";
import type { OpenTaskAction } from "../model/open-task";
import type { WorkOutcome } from "../model/work-scope";
import { OpenTaskDialog } from "./open-task-dialog";

/** 맡을 사람을 정하지 않고 사무소에 올려 둔 업무. 먼저 맡은 사람이 담당자가 된다. */
export function OpenTasksScreen() {
  const { role, isReadOnly } = useOfficeAccess();
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<WorkOutcome>();
  const noticeRef = useRef<HTMLDivElement>(null);
  const query = useOpenTaskList();
  const actions = useOpenTaskActions(setNotice);
  const { myId, pending } = actions;

  useEffect(() => {
    // 누른 버튼이 목록과 함께 사라지므로 결과 안내로 포커스를 옮긴다.
    if (notice) settleFocus({ force: noticeRef.current, fallbacks: [] });
  }, [notice]);

  // 권한이 바뀐 것처럼 내용이 더는 맞지 않을 수 있는 오류에서는 이미 받은 목록도 보이지 않는다.
  const tasks =
    query.data && (!query.isError || isTemporaryFailure(query.error))
      ? query.data.pages.flatMap((page) => page.items)
      : undefined;

  function actionsFor(task: OpenTaskItem): OpenTaskAction[] {
    if (isReadOnly || myId === undefined) return [];
    if (task.openedByMembershipId === myId) return ["withdraw"];
    return role === "OWNER" ? ["take", "withdraw"] : ["take"];
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="맡을 사람을 기다리는 업무"
        description="먼저 맡은 사람이 담당자가 됩니다. 맡는 사람이 나올 때까지 담당자는 올린 사람입니다."
        descriptionSize="caption"
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <SecondaryLink href="/tasks">업무 목록</SecondaryLink>
            <Button onClick={() => setCreating(true)} disabled={isReadOnly}>
              + 업무 올리기
            </Button>
          </div>
        }
      />
      {notice ? (
        <div ref={noticeRef} tabIndex={-1} className="outline-none">
          {notice.tone === "error" ? (
            <FormAlert>{notice.text}</FormAlert>
          ) : (
            <FormNotice>{notice.text}</FormNotice>
          )}
        </div>
      ) : null}
      {actions.isFailed ? (
        <FormAlert>
          내 정보를 확인하지 못해 맡기 버튼을 보이지 못했습니다.{" "}
          <button type="button" className="underline clickable-link" onClick={actions.retry}>
            다시 확인
          </button>
        </FormAlert>
      ) : null}
      {query.isError ? (
        <div className="flex flex-col items-start gap-3">
          <FormAlert>
            {describeWorkError(query.error, "올린 업무를 불러오지 못했습니다.")}
          </FormAlert>
          <Button
            variant="outlined"
            size="sm"
            isLoading={query.isFetching}
            onClick={() =>
              void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())
            }
          >
            다시 불러오기
          </Button>
        </div>
      ) : null}
      {query.isPending ? <PageSkeleton label="올린 업무를 불러오는 중입니다." /> : null}
      {tasks?.length === 0 && !query.isError ? (
        <EmptyState
          title="맡을 사람을 기다리는 업무가 없습니다"
          description="누가 맡을지 정하지 않은 일을 올려 두면 먼저 맡은 사람이 담당자가 됩니다."
        />
      ) : null}
      {tasks && tasks.length > 0 ? (
        <ul aria-label="맡을 사람을 기다리는 업무" className="flex flex-col gap-3">
          {tasks.map((task) => (
            <li key={task.taskId}>
              <OpenTaskCard
                task={task}
                actions={actionsFor(task)}
                pendingAction={pending?.taskId === task.taskId ? pending.action : null}
                disabled={pending !== null}
                onAction={(action) => {
                  setNotice(undefined);
                  void actions.run(action, task);
                }}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {query.hasNextPage && !query.isError ? (
        <Button
          variant="ghost"
          className="self-center"
          isLoading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          더 보기
        </Button>
      ) : null}
      {creating ? (
        <OpenTaskDialog
          onClose={() => setCreating(false)}
          onCreated={(title) =>
            setNotice({
              tone: "done",
              text: `'${title}' 업무를 올렸습니다. 대표와 소속공인중개사가 맡을 수 있습니다.`,
            })
          }
        />
      ) : null}
    </div>
  );
}

function OpenTaskCard({
  task,
  actions,
  pendingAction,
  disabled,
  onAction,
}: {
  task: OpenTaskItem;
  actions: readonly OpenTaskAction[];
  pendingAction: OpenTaskAction | null;
  disabled: boolean;
  onAction: (action: OpenTaskAction) => void;
}) {
  const related = [
    { id: task.relatedCustomerId, name: task.relatedCustomerName, base: "/customers" },
    { id: task.relatedPropertyId, name: task.relatedPropertyName, base: "/properties" },
  ].filter((item) => item.id !== null);
  return (
    <article className="flex flex-wrap items-start justify-between gap-4 rounded-card-flat border border-line bg-white p-5">
      <div className="flex min-w-0 flex-1 basis-60 flex-col gap-2">
        <h2 className="min-w-0 break-words text-body font-semibold text-ink">{task.title}</h2>
        <p className="text-caption text-ink-2">
          예정일 {formatSeoulDate(task.dueDate)}
          {task.dueTime ? ` ${task.dueTime.slice(0, 5)}` : ""}
        </p>
        <p className="text-caption text-ink-2">
          {task.openedByName ? `${task.openedByName}님이 ` : ""}
          {formatSeoulDateTime(task.openedAt)}에 올림
        </p>
        {related.length > 0 ? (
          <p className="flex min-w-0 flex-wrap gap-x-3 text-caption">
            {related.map((item) => (
              <Link
                key={item.base}
                href={`${item.base}/${item.id}`}
                className="min-w-0 break-words font-semibold text-primary underline-offset-4 clickable-link"
              >
                {item.name ?? (item.base === "/customers" ? "관련 고객" : "관련 매물")}
              </Link>
            ))}
          </p>
        ) : null}
      </div>
      {actions.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {actions.map((action) => (
            <Button
              key={action}
              variant="outlined"
              size="sm"
              aria-label={`${task.title} ${OPEN_TASK_ACTION_LABEL[action]}`}
              isLoading={pendingAction === action}
              disabled={disabled}
              onClick={() => onAction(action)}
            >
              {OPEN_TASK_ACTION_LABEL[action]}
            </Button>
          ))}
        </div>
      ) : null}
    </article>
  );
}

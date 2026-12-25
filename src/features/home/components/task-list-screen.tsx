"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Chip } from "@/shared/components/ui/chip";
import { DataTable } from "@/shared/components/ui/data-table";
import type { PageSize } from "@/shared/components/ui/data-table";
import { PageHeader } from "@/shared/components/ui/page-header";
import { formatSeoulDate } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { FormNotice } from "@/shared/components/feedback/form-frame";
import { SelectField } from "@/shared/components/ui/select-field";
import { useApprovedMembers } from "@/shared/session/assignable-members";
import { useMyMembership, useTasks } from "../hooks/home-queries";
import {
  TASK_SOURCE_LABEL,
  TASK_STATUS_LABEL,
  TASK_STATUS_TONE,
  taskContractHref,
} from "../model/labels";
import { describeWorkError } from "../model/messages";
import { TaskDialog } from "./task-dialog";
import type { TaskItem, TaskReassignment } from "./task-dialog";

const MINE = "me";

const FILTERS = [
  { key: "TODO", label: "미완료" },
  { key: "DONE", label: "완료" },
  { key: "", label: "전체" },
] as const;

export function TaskListScreen() {
  const { role, isReadOnly } = useOfficeAccess();
  const [status, setStatus] = useState<string>("TODO");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<PageSize>(25);
  const [selected, setSelected] = useState<TaskItem | null>(null);
  const [creating, setCreating] = useState(false);
  // "" 전체, ME 내 업무, 그 밖에는 구성원 번호다.
  const [assignee, setAssignee] = useState("");
  const [notice, setNotice] = useState<string>();
  // 본인 업무만 보는 계정은 서버가 본인 업무만 주고, 다른 담당자를 물으면 403을 돌려준다.
  const canFilterAssignee = role !== "DEPUTY";
  const members = useApprovedMembers(canFilterAssignee);
  // 내 번호는 '내 업무'를 골랐을 때만 받는다. 번호를 받기 전에는 조건 없이 목록을 부르지 않는다.
  const wantsMine = canFilterAssignee && assignee === MINE;
  const me = useMyMembership(wantsMine);
  const assigneeId = !canFilterAssignee
    ? undefined
    : wantsMine
      ? me.data?.membershipId
      : assignee === ""
        ? undefined
        : Number(assignee);
  const waitingForMe = wantsMine && assigneeId === undefined;
  const query = useTasks(
    {
      status: status === "" ? undefined : status,
      assigneeMembershipId: assigneeId,
      page: page - 1,
      size,
    },
    !waitingForMe,
  );
  const meFailed = waitingForMe && me.isError;

  const assigneeOptions = [
    { value: "", label: "전체 담당자" },
    { value: MINE, label: "내 업무" },
    ...(members.data ?? []).map((item) => ({
      value: String(item.membershipId),
      label: item.displayName,
    })),
  ];

  // 업무 창에서 최신 내용을 다시 불러온다. 지금 보기 조건에 그 업무가 없으면 창을 닫고 이유를 알린다.
  async function reloadSelected(taskId: number) {
    const result = await query.refetch();
    const row = result.data?.items.find((item) => item.taskId === taskId);
    if (row) {
      setSelected(row);
      return;
    }
    setSelected(null);
    setNotice(
      "이 업무가 삭제되었거나 지금 보기 조건(상태·담당자·쪽)에서 보이지 않아 창을 닫았습니다. 목록에서 다시 확인해 주세요.",
    );
  }

  function reassigned(change: TaskReassignment) {
    const hidden = assigneeId !== undefined && assigneeId !== change.assigneeMembershipId;
    const done = change.isCreated
      ? `'${change.title}' 업무를 ${change.assigneeName}님에게 배정했습니다.`
      : `'${change.title}' 업무의 담당자를 ${change.assigneeName}님으로 바꿨습니다.`;
    setNotice(
      `${done}${hidden ? " 지금 선택한 담당자의 목록에서는 이 업무가 보이지 않습니다." : ""}`,
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="업무"
        description="직접 만든 업무와 방문·잔금·만기에서 자동으로 만들어진 업무를 봅니다."
        actions={
          <Button onClick={() => setCreating(true)} disabled={isReadOnly}>
            + 업무 만들기
          </Button>
        }
      />
      {role === "DEPUTY" ? <FormNotice>본인이 담당자인 업무만 보입니다.</FormNotice> : null}
      {notice ? <FormNotice>{notice}</FormNotice> : null}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div role="group" aria-label="업무 상태" className="flex gap-2">
          {FILTERS.map((item) => (
            <Chip
              key={item.label}
              isSelected={status === item.key}
              onClick={() => {
                setStatus(item.key);
                setPage(1);
                setNotice(undefined);
              }}
            >
              {item.label}
            </Chip>
          ))}
        </div>
        {canFilterAssignee ? (
          <SelectField
            layout="inline"
            label="담당자"
            value={assignee}
            options={assigneeOptions}
            onValueChange={(value) => {
              setAssignee(value);
              setPage(1);
              setNotice(undefined);
            }}
          />
        ) : null}
      </div>
      <DataTable
        caption="업무 목록"
        // 내 번호를 받기 전에는 같은 조건의 낡은 전체 목록이 남아 있어도 보이지 않는다.
        rows={waitingForMe ? [] : (query.data?.items ?? [])}
        getRowId={(row) => String(row.taskId)}
        totalCount={waitingForMe ? 0 : (query.data?.totalElements ?? 0)}
        page={page}
        pageSize={size}
        onPageChange={setPage}
        onPageSizeChange={(next) => {
          setSize(next);
          setPage(1);
        }}
        isLoading={waitingForMe ? !meFailed : query.isPending}
        errorMessage={
          meFailed
            ? "내 정보를 확인하지 못해 내 업무를 불러오지 못했습니다."
            : query.isError
              ? describeWorkError(query.error, "업무를 불러오지 못했습니다.")
              : undefined
        }
        onRetry={() => void (meFailed ? me.refetch() : query.refetch())}
        emptyMessage={
          assignee !== "" ? "선택한 담당자의 업무가 없습니다." : "표시할 업무가 없습니다."
        }
        columns={[
          {
            key: "title",
            header: "제목",
            render: (row) => (
              <button
                type="button"
                aria-label={`업무 ${row.title} 열기`}
                onClick={() => setSelected(row)}
                className="text-left font-semibold text-ink hover:text-primary hover:underline"
              >
                {row.title}
              </button>
            ),
          },
          { key: "assignee", header: "담당자", render: (row) => row.assigneeName },
          {
            key: "due",
            header: "예정일",
            render: (row) =>
              `${formatSeoulDate(row.dueDate)}${row.dueTime ? ` ${row.dueTime.slice(0, 5)}` : ""}`,
          },
          {
            key: "source",
            header: "구분",
            render: (row) => {
              const label = TASK_SOURCE_LABEL[row.sourceType] ?? row.sourceType;
              const href = taskContractHref(row.sourceType, row.sourceId);
              return href ? (
                <Link
                  href={href}
                  aria-label={`업무 ${row.title}의 계약 보기`}
                  className="font-semibold text-primary underline-offset-4 clickable-link"
                >
                  {label}
                </Link>
              ) : (
                label
              );
            },
          },
          {
            key: "status",
            header: "상태",
            render: (row) => (
              <Badge tone={TASK_STATUS_TONE[row.status] ?? "gray"}>
                {TASK_STATUS_LABEL[row.status] ?? row.status}
              </Badge>
            ),
          },
        ]}
      />
      <TaskDialog
        isOpen={creating}
        task={null}
        onClose={() => setCreating(false)}
        onReassigned={reassigned}
      />
      <TaskDialog
        isOpen={selected !== null}
        task={selected}
        onClose={() => setSelected(null)}
        onReload={reloadSelected}
        onReassigned={reassigned}
      />
    </div>
  );
}

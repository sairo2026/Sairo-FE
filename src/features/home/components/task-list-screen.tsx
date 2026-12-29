"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Chip } from "@/shared/components/ui/chip";
import { DataTable, readPageSize } from "@/shared/components/ui/data-table";
import type { PageSize } from "@/shared/components/ui/data-table";
import { SliceNotice } from "@/shared/components/ui/slice-notice";
import { PageHeader } from "@/shared/components/ui/page-header";
import { formatSeoulDate } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { isFreshQuery } from "@/shared/lib/query-fresh";
import { settleFocus } from "@/shared/lib/settle-focus";
import { useApprovedMembers } from "@/shared/session/assignable-members";
import { useCursorTrail } from "@/shared/hooks/use-cursor-trail";
import { SLICE_RESET_NOTICE } from "@/shared/lib/slice-navigation";
import { isCursorRejected } from "@/shared/lib/slice-paging";
import { useWorkFeature } from "@/shared/session/work-features";
import { useMyMembership, useTaskList } from "../hooks/home-queries";
import {
  TASK_SOURCE_LABEL,
  TASK_STATUS_LABEL,
  TASK_STATUS_TONE,
  taskContractHref,
} from "../model/labels";
import { describeWorkError } from "../model/messages";
import { judgeTaskReload } from "../model/task-reload";
import type { TaskReload } from "../model/task-reload";
import { EMPTY_TASK_FILTER, countTaskFilter, readTaskFilter } from "../model/task-filter";
import type { TaskFilterValues } from "../model/task-filter";
import { TaskDialog } from "./task-dialog";
import type { TaskItem, TaskReassignment } from "./task-dialog";
import { TaskFilterPanel } from "./task-filter-panel";

const MINE = "me";

const FILTERS = [
  { key: "TODO", label: "미완료" },
  { key: "DONE", label: "완료" },
  { key: "", label: "전체" },
] as const;

/** 뒤로 가기로 되살리는 목록 상태 */
export type TaskListState = {
  status: string;
  assignee: string;
  size: number;
  page: number;
  /** 상세 조건 목록에서 지나온 쪽 */
  trail: string;
} & TaskFilterValues;

export const TASK_LIST_DEFAULTS: TaskListState = {
  status: "TODO",
  assignee: "",
  size: 25,
  page: 1,
  trail: "",
  ...EMPTY_TASK_FILTER,
};

export function TaskListScreen({
  restored = TASK_LIST_DEFAULTS,
  onStateChange,
}: {
  /** 뒤로 가기로 돌아왔을 때의 조건과 쪽. 처음 그릴 때만 쓴다. */
  restored?: TaskListState;
  /** 상세 조건 기능이 있는 서버에서만 부른다. */
  onStateChange?: (state: TaskListState) => void;
}) {
  const { role, isReadOnly } = useOfficeAccess();
  const [status, setStatus] = useState<string>(() =>
    FILTERS.some((item) => item.key === restored.status) ? restored.status : "TODO",
  );
  const [page, setPage] = useState(restored.page);
  const [size, setSize] = useState<PageSize>(() => readPageSize(restored.size));
  // 상세 조건은 서버에 기능이 있을 때만 쓴다. 없거나 확인하지 못하면 기존 목록 그대로 둔다.
  const filterStatus = useWorkFeature("listFilters").status;
  const canFilter = filterStatus === "on";
  const [detail, setDetail] = useState(() => readTaskFilter(restored));
  const hasDetail = countTaskFilter(detail) > 0;
  const isFiltering = hasDetail && canFilter;
  // 되살린 상세 조건이 있으면 기능을 확인할 때까지 조건 없는 목록을 먼저 보이지 않는다.
  const waitingForFeature = hasDetail && filterStatus === "checking";
  const [selected, setSelected] = useState<TaskItem | null>(null);
  const [creating, setCreating] = useState(false);
  // "" 전체, ME 내 업무, 그 밖에는 구성원 번호다.
  const [assignee, setAssignee] = useState(() =>
    restored.assignee === MINE || /^[1-9]\d{0,14}$/.test(restored.assignee)
      ? restored.assignee
      : "",
  );
  const [notice, setNotice] = useState<string>();
  const noticeRef = useRef<HTMLDivElement>(null);
  // 안내는 창이 닫힌 뒤에 포커스를 받는다. 창이 열려 있는 동안 옮기면 닫히며 되돌려져 사라진다.
  const noticeFocusPending = useRef(false);
  // 업무 창이 어떤 경로로 닫혀도(저장·완료·삭제·취소·소실) 한곳에서 포커스를 정리한다.
  const focusPending = useRef(false);
  const lastOpenedTaskId = useRef<number | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  // 본인 업무만 보는 계정은 서버가 본인 업무만 주고, 다른 담당자를 물으면 403을 돌려준다.
  const canFilterAssignee = role !== "DEPUTY";
  const members = useApprovedMembers(canFilterAssignee);
  // 내 번호는 '내 업무'를 골랐을 때만 받는다. 번호를 새로 받기 전(받는 중·실패 뒤 포함)에는
  // 캐시에 남은 이전 번호로 조건을 만들지 않고, 조건 없이 목록을 부르지도 않는다.
  const wantsMine = canFilterAssignee && assignee === MINE;
  const me = useMyMembership(wantsMine);
  const meFresh = isFreshQuery(me);
  const assigneeId = !canFilterAssignee
    ? undefined
    : wantsMine
      ? meFresh
        ? me.data.membershipId
        : undefined
      : assignee === ""
        ? undefined
        : Number(assignee);
  const waitingForMe = wantsMine && assigneeId === undefined;
  const meFailed = waitingForMe && me.isError && !me.isFetching;
  const params = {
    status: status === "" ? undefined : status,
    assigneeMembershipId: assigneeId,
    page: page - 1,
    size,
  };
  const criteria = {
    status: params.status,
    assigneeMembershipId: assigneeId,
    sourceType: detail.source || undefined,
    q: detail.q || undefined,
    dueFrom: detail.dueFrom || undefined,
    dueTo: detail.dueTo || undefined,
  };
  const sort = detail.sort || "dueDate,asc";
  // 내 번호를 받는 동안 조건이 잠시 달라져도 쌓인 쪽을 버리지 않도록 고른 값으로 묶는다.
  const trail = useCursorTrail(JSON.stringify([status, assignee, detail, size]), restored.trail);
  const savedTrail = isFiltering ? trail.saved : hasDetail ? restored.trail : "";
  useEffect(() => {
    if (!canFilter) return;
    onStateChange?.({ status, assignee, size, page, ...detail, trail: savedTrail });
  }, [canFilter, status, assignee, size, page, detail, savedTrail, onStateChange]);
  const sliceParams = isFiltering ? { criteria, sort, cursor: trail.cursor, size } : null;
  const query = useTaskList(params, sliceParams, !waitingForMe && !waitingForFeature);
  // 창을 연 채 조건이 흔들려도(내 번호 재확인 등) 복구 요청과 판정은 요청한 때의 조건에만 묶는다.
  const paramsKey = JSON.stringify([params, sliceParams]);
  const paramsKeyRef = useRef(paramsKey);
  useEffect(() => {
    paramsKeyRef.current = paramsKey;
  }, [paramsKey]);
  // 행·건수·빈 결과 안내는 지금 조건으로 막 받은 성공 응답일 때만 쓴다. 캐시에 남은 이전 응답이나
  // 저장 뒤 다시 받는 중인 응답은 불러오는 중으로 둔다.
  const fresh = !waitingForMe && !waitingForFeature && isFreshQuery(query);
  const queryFailed = !waitingForMe && query.isError && !query.isFetching;
  // 재배정·완료·삭제·복구 재조회로 현재 쪽이 없어지면 서버는 items가 빈 채 totalElements만 돌려준다.
  // 그 응답으로 빈 안내와 '총 N건'을 함께 보이지 않고, 남은 마지막 쪽으로 옮겨 다시 받는다.
  const total = fresh ? query.data.totalElements : undefined;
  const lastPage = total === undefined ? 1 : Math.max(1, Math.ceil(total / size));
  const pageGone =
    fresh && query.data.items.length === 0 && total !== undefined && total > 0 && page > lastPage;
  const listFresh = fresh && !pageGone;
  if (pageGone) setPage(lastPage);
  const rows = listFresh ? query.data.items : [];
  const totalCount = listFresh ? total : undefined;
  const nextCursor = listFresh ? query.data.nextCursor : undefined;
  // 서버가 이어 보던 위치를 거절하면 첫 쪽부터 다시 읽는다.
  if (isFiltering && trail.page > 1 && queryFailed && isCursorRejected(query.error)) {
    trail.restart();
  }
  const { refetch } = query;
  const { wasRejected } = trail;
  useEffect(() => {
    if (wasRejected) void refetch({ cancelRefetch: false });
  }, [wasRejected, refetch]);
  const isLoading = waitingForMe ? !meFailed : !listFresh && !queryFailed;

  const membersFresh = isFreshQuery(members);
  const membersFailed = canFilterAssignee && members.isError && !members.isFetching;
  const assigneeOptions = [
    { value: "", label: "전체 담당자" },
    { value: MINE, label: "내 업무" },
    ...(membersFresh ? members.data : []).map((item) => ({
      value: String(item.membershipId),
      label: item.displayName,
    })),
  ];
  // 구성원 목록을 다시 받는 중에도 고른 담당자는 선택칸에서 사라지지 않게 한다.
  if (assignee !== "" && !assigneeOptions.some((item) => item.value === assignee)) {
    assigneeOptions.push({ value: assignee, label: "선택한 담당자" });
  }

  // 업무 창에서 최신 내용을 다시 불러온다. 재조회가 성공했을 때만 삭제·조건 제외로 판정하고,
  // 성공 응답에서 그 업무가 없으면 창을 닫고 이유를 알린다.
  async function reloadSelected(taskId: number, knownVersion: number): Promise<TaskReload> {
    // 내 번호를 확인하지 못해 담당자 조건이 정해지지 않았으면 비활성 쿼리를 대신 실행하지 않는다.
    if (waitingForMe || waitingForFeature) return { status: "failed" };
    const requestedKey = paramsKey;
    const result = await query.refetch();
    if (paramsKeyRef.current !== requestedKey) return { status: "failed" };
    const judged = judgeTaskReload(result, taskId, knownVersion);
    if (judged.status === "gone") {
      closeSelected();
      noticeFocusPending.current = true;
      setNotice(
        "이 업무가 삭제되었거나 지금 보기 조건(상태·담당자·쪽)에서 보이지 않아 창을 닫았습니다. 목록에서 다시 확인해 주세요.",
      );
    }
    return judged;
  }

  function closeSelected() {
    focusPending.current = true;
    setSelected(null);
  }

  function closeCreating() {
    focusPending.current = true;
    setCreating(false);
  }

  // 창이 닫힌 뒤 목록 결과가 정해지면 포커스를 정리한다. 안내가 있으면 안내로, 없으면 눌렀던 행으로,
  // 그 행이 사라졌으면(완료·삭제·필터 제외) 목록 영역으로 옮겨 포커스가 문서 맨 위로 떨어지지 않게 한다.
  const dialogOpen = selected !== null || creating;
  const listSettled = listFresh || queryFailed || meFailed;
  useEffect(() => {
    if (!focusPending.current || dialogOpen || !listSettled) return;
    focusPending.current = false;
    const force = noticeFocusPending.current ? noticeRef.current : null;
    noticeFocusPending.current = false;
    settleFocus({
      force,
      fallbacks: [
        () =>
          tableRef.current?.querySelector<HTMLElement>(
            `button[data-task-id="${lastOpenedTaskId.current}"]`,
          ),
        () => tableRef.current,
      ],
    });
  }, [dialogOpen, listSettled, notice]);

  function reassigned(change: TaskReassignment) {
    const hidden = assigneeId !== undefined && assigneeId !== change.assigneeMembershipId;
    const done = change.isCreated
      ? `'${change.title}' 업무를 ${change.assigneeName}님에게 배정했습니다.`
      : `'${change.title}' 업무의 담당자를 ${change.assigneeName}님으로 바꿨습니다.`;
    noticeFocusPending.current = true;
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
      {notice ? (
        <div ref={noticeRef} tabIndex={-1} className="outline-none">
          <FormNotice>{notice}</FormNotice>
        </div>
      ) : null}
      {membersFailed ? (
        <FormAlert>
          구성원 목록을 불러오지 못해 담당자로 걸러 볼 수 없습니다.{" "}
          <button
            type="button"
            className="underline clickable-link"
            onClick={() => void members.refetch()}
          >
            구성원 목록 다시 불러오기
          </button>
        </FormAlert>
      ) : null}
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
          <MemberSelectField
            searchableMembers={membersFresh ? members.data : []}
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
      {canFilter ? (
        <TaskFilterPanel
          applied={detail}
          hidesContracts={role === "DEPUTY"}
          onApply={(values) => {
            setDetail(values);
            setPage(1);
            setNotice(undefined);
          }}
        />
      ) : null}
      <SliceNotice
        message={isFiltering && wasRejected ? SLICE_RESET_NOTICE : undefined}
        onDismiss={trail.first}
      />
      <div ref={tableRef} tabIndex={-1} className="outline-none">
        <DataTable
          caption="업무 목록"
          rows={rows}
          getRowId={(row) => String(row.taskId)}
          totalCount={totalCount}
          page={isFiltering ? trail.page : page}
          pageSize={size}
          onPageChange={isFiltering ? (target) => trail.changePage(target, nextCursor) : setPage}
          hasNext={isFiltering ? Boolean(nextCursor) : undefined}
          paging={isFiltering ? trail.paging : undefined}
          onPageSizeChange={(next) => {
            setSize(next);
            setPage(1);
          }}
          isLoading={isLoading}
          errorMessage={
            meFailed
              ? "내 정보를 확인하지 못해 내 업무를 불러오지 못했습니다."
              : queryFailed
                ? describeWorkError(query.error, "업무를 불러오지 못했습니다.")
                : undefined
          }
          onRetry={() => void (meFailed ? me.refetch() : query.refetch())}
          emptyMessage={
            isFiltering
              ? trail.page > 1
                ? "조건에 맞는 업무가 더 없습니다."
                : "조건에 맞는 업무가 없습니다. 조건을 바꿔 주세요."
              : assignee !== ""
                ? "선택한 담당자의 업무가 없습니다."
                : "표시할 업무가 없습니다."
          }
          columns={[
            {
              key: "title",
              header: "제목",
              render: (row) => (
                <button
                  type="button"
                  aria-label={`업무 ${row.title} 열기`}
                  data-task-id={row.taskId}
                  onClick={() => {
                    lastOpenedTaskId.current = row.taskId;
                    setSelected(row);
                  }}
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
      </div>
      <TaskDialog isOpen={creating} task={null} onClose={closeCreating} onReassigned={reassigned} />
      <TaskDialog
        isOpen={selected !== null}
        task={selected}
        onClose={closeSelected}
        onReload={reloadSelected}
        onReassigned={reassigned}
      />
    </div>
  );
}

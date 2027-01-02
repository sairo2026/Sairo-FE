"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { TaskWithScope } from "@/lib/api/contracts/work-sharing.schema";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Chip } from "@/shared/components/ui/chip";
import { FilterNotices } from "@/shared/components/ui/filter-notices";
import { readPageSize } from "@/shared/components/ui/data-table";
import type { PageSize } from "@/shared/components/ui/data-table";
import { ArrangedTable } from "@/shared/view-preferences/arranged-table";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { SliceNotice } from "@/shared/components/ui/slice-notice";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SecondaryLink } from "@/shared/components/ui/secondary-link";
import { SearchField } from "@/shared/components/ui/search-field";
import { submittedTerm } from "@/shared/hooks/use-entity-search";
import { formatSeoulDate } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { ApiError } from "@/shared/api/client";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { WaitButton } from "@/shared/components/feedback/wait-button";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { isFreshQuery } from "@/shared/lib/query-fresh";
import { settleFocus } from "@/shared/lib/settle-focus";
import { useApprovedMembers } from "@/shared/session/assignable-members";
import { useCursorTrail } from "@/shared/hooks/use-cursor-trail";
import { SLICE_RESET_NOTICE } from "@/shared/lib/slice-navigation";
import { isCursorRejected } from "@/shared/lib/slice-paging";
import { useWorkFeature } from "@/shared/session/work-features";
import { useMyMembership, useTaskList } from "../hooks/home-queries";
import { useOpenTaskActions } from "../hooks/use-open-tasks";
import { useWorkActions } from "../hooks/use-work-actions";
import {
  TASK_SOURCE_LABEL,
  TASK_STATUS_LABEL,
  TASK_STATUS_TONE,
  taskContractHref,
} from "../model/labels";
import { describeWorkError } from "../model/messages";
import { OPEN_TASKS_PATH } from "../model/open-task";
import type { OpenTaskAction, OpenTaskTarget } from "../model/open-task";
import { judgeTaskReload } from "../model/task-reload";
import type { TaskReload } from "../model/task-reload";
import {
  EMPTY_TASK_FILTER,
  countTaskFilter,
  isContractSource,
  allowsImportanceSort,
  IMPORTANCE_SORT,
  readTaskFilter,
} from "../model/task-filter";
import {
  MINE,
  TASK_LIST_DEFAULTS,
  VIEW_FILTERS,
  readMemberFilter,
  readWorkView,
} from "../model/work-scope";
import type { TaskListState, WorkAction, WorkOutcome } from "../model/work-scope";
import { SharedTaskDialog } from "./shared-task-dialog";
import { TaskDialog } from "./task-dialog";
import { importanceBadge } from "../model/importance";
import type { TaskItem, TaskReassignment } from "./task-dialog";
import { TaskFilterPanel } from "./task-filter-panel";
import { TaskWorkCell } from "./task-work-cell";

const FILTERS = [
  { key: "TODO", label: "미완료" },
  { key: "DONE", label: "완료" },
  { key: "", label: "전체" },
] as const;

/** 요청할 구성원 번호. 내 번호를 아직 모르면 waiting이고, 그동안은 조건 없이 목록을 부르지 않는다. */
function resolveMember(value: string, myId: number | undefined) {
  if (value === "") return { id: undefined, waiting: false };
  if (value === MINE) return { id: myId, waiting: myId === undefined };
  return { id: Number(value), waiting: false };
}

function badgeOf(row: TaskItem) {
  const badge = importanceBadge(row.importance);
  return badge ? (
    <Badge tone={badge.tone} className="h-7 px-2.5 text-caption">
      {badge.label}
    </Badge>
  ) : null;
}

export function TaskListScreen({
  restored = TASK_LIST_DEFAULTS,
  onStateChange,
}: {
  /** 뒤로 가기로 돌아왔거나 다른 화면이 넘긴 조건. 처음 그릴 때만 쓴다. */
  restored?: TaskListState;
  onStateChange?: (state: TaskListState) => void;
}) {
  const { role, isReadOnly } = useOfficeAccess();
  const [status, setStatus] = useState<string>(
    () => FILTERS.find((item) => item.key === restored.status)?.key ?? TASK_LIST_DEFAULTS.status,
  );
  const [page, setPage] = useState(restored.page);
  const [size, setSize] = useState<PageSize>(() => readPageSize(restored.size));
  // 상세 조건은 서버에 기능이 있을 때만 쓴다. 없거나 확인하지 못하면 기존 목록 그대로 둔다.
  const { status: filterStatus, retry: recheckFilter } = useWorkFeature("listFilters");
  const canFilter = filterStatus === "on";
  const importanceStatus = useWorkFeature("taskImportance").status;
  const isDeputy = role === "DEPUTY";
  const [filter, setFilter] = useState(() => readTaskFilter(restored, isDeputy));
  const { values: detail, dropped } = filter;
  // 조건을 하나라도 뺐으면 그 조건으로 이어 보던 위치도 쓰지 않는다.
  const [restoredTrail] = useState(() => (dropped.length > 0 ? "" : restored.trail));
  const hasDetail = countTaskFilter(detail) > 0;
  const isFiltering = hasDetail && canFilter;
  const [selected, setSelected] = useState<TaskItem | null>(null);
  const [creating, setCreating] = useState(false);
  // "" 전체, ME 내 업무, 그 밖에는 구성원 번호다.
  const [assignee, setAssignee] = useState(() => readMemberFilter(restored.assignee));
  const [view, setView] = useState(() => readWorkView(restored.view));
  // 공유 업무에서만 쓰는 참여자 조건. 값의 뜻은 담당자와 같다.
  const [participant, setParticipant] = useState(() => readMemberFilter(restored.participant));
  function dropConditions(labels: readonly string[], values: Partial<typeof detail> = {}) {
    setFilter((current) => ({
      values: { ...current.values, ...values },
      dropped: [...current.dropped, ...labels],
    }));
  }
  // 역할에 맞지 않는 조건은 보내지 않고 주소에서도 지운다. 화면을 띄운 채 역할이 바뀌어도 같다.
  if (isDeputy && isContractSource(detail.source)) {
    const checked = readTaskFilter(detail, true);
    dropConditions(checked.dropped, checked.values);
  }
  if (isDeputy && (assignee !== "" || participant !== "")) {
    setAssignee("");
    setParticipant("");
    dropConditions([
      ...(assignee !== "" ? ["담당자"] : []),
      ...(participant !== "" ? ["참여자"] : []),
    ]);
  }
  if (importanceStatus === "off" && detail.sort === IMPORTANCE_SORT) {
    dropConditions(["순서(지금 쓸 수 없는 기능)"], { sort: "" });
  } else if (detail.sort === IMPORTANCE_SORT && !allowsImportanceSort(status, view)) {
    dropConditions(
      [
        status === "TODO"
          ? "순서(중요도 높은 순은 개인 업무나 배정 업무만 볼 때 쓸 수 없음)"
          : "순서(중요도 높은 순은 미완료에서만 쓸 수 있음)",
      ],
      { sort: "" },
    );
  }
  // 기능이 없는 서버에서는 상세 조건을 쓸 수 없으므로 주소에도 남기지 않는다.
  if (role !== null && filterStatus === "off" && hasDetail) {
    dropConditions(["상세 조건 전체(지금 쓸 수 없는 기능)"], EMPTY_TASK_FILTER);
  }
  // 되살린 상세 조건이 있으면 기능을 확인할 때까지, 역할에 따라 달라지는 조건이 있으면 역할을 알 때까지
  // 조건 없는 목록을 먼저 보이지 않는다. 그동안 조건은 주소에 그대로 둔다.
  const waitingForAccess =
    role === null
      ? hasDetail || assignee !== "" || participant !== ""
      : hasDetail && filterStatus === "checking";
  // 검색어에는 고객 이름이나 전화번호가 들어갈 수 있어 주소에는 남기지 않는다.
  const [draftKeyword, setDraftKeyword] = useState(restored.keyword);
  const [keyword, setKeyword] = useState(restored.keyword.trim());
  const [sharing, setSharing] = useState(false);
  const [confirming, setConfirming] = useState<{ action: WorkAction; row: TaskWithScope } | null>(
    null,
  );
  const [puttingBack, setPuttingBack] = useState<OpenTaskTarget | null>(null);
  const [notice, setNoticeState] = useState<WorkOutcome>();
  const noticeRef = useRef<HTMLDivElement>(null);
  // 안내는 창이 닫힌 뒤에 포커스를 받는다. 창이 열려 있는 동안 옮기면 닫히며 되돌려져 사라진다.
  const noticeFocusPending = useRef(false);
  // 업무 창이 어떤 경로로 닫혀도(저장·완료·삭제·취소·소실) 한곳에서 포커스를 정리한다.
  const focusPending = useRef(false);
  const lastOpenedTaskId = useRef<number | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  // 본인 업무만 보는 계정은 서버가 본인 업무만 주고, 다른 담당자를 물으면 403을 돌려준다.
  const canFilterAssignee = role !== null && !isDeputy;
  const members = useApprovedMembers(canFilterAssignee);
  // 내 번호는 '내 업무'를 골랐을 때만 받는다. 번호를 새로 받기 전(받는 중·실패 뒤 포함)에는
  // 캐시에 남은 이전 번호로 조건을 만들지 않고, 조건 없이 목록을 부르지도 않는다.
  const canFilterParticipant = canFilterAssignee && view === "SHARED";
  const wantsMine =
    canFilterAssignee && (assignee === MINE || (canFilterParticipant && participant === MINE));
  const me = useMyMembership(wantsMine);
  const meFresh = isFreshQuery(me);
  const myId = meFresh ? me.data.membershipId : undefined;
  const assigneeFilter = resolveMember(canFilterAssignee ? assignee : "", myId);
  const participantFilter = resolveMember(canFilterParticipant ? participant : "", myId);
  const assigneeId = assigneeFilter.id;
  const waitingForMe = assigneeFilter.waiting || participantFilter.waiting;
  const meFailed = waitingForMe && me.isError && !me.isFetching;
  const params = {
    status: status === "" ? undefined : status,
    assigneeMembershipId: assigneeId,
    view: view === "" ? undefined : view,
    participantMembershipId: participantFilter.id,
    q: keyword === "" ? undefined : keyword,
    page: page - 1,
    size,
  };
  const criteria = {
    status: params.status,
    assigneeMembershipId: assigneeId,
    view: params.view,
    participantMembershipId: params.participantMembershipId,
    q: params.q,
    sourceType: detail.source || undefined,
    dueFrom: detail.dueFrom || undefined,
    dueTo: detail.dueTo || undefined,
  };
  const sort = detail.sort || "dueDate,asc";
  // 내 번호를 받는 동안 조건이 잠시 달라져도 쌓인 쪽을 버리지 않도록 고른 값으로 묶는다.
  const trail = useCursorTrail(
    JSON.stringify([status, view, assignee, participant, keyword, detail, size]),
    restoredTrail,
  );
  const savedTrail = isFiltering ? trail.saved : hasDetail ? restoredTrail : "";
  useEffect(() => {
    onStateChange?.({
      status,
      view,
      assignee,
      participant,
      keyword,
      size,
      page,
      ...detail,
      trail: savedTrail,
    });
  }, [status, view, assignee, participant, keyword, size, page, detail, savedTrail, onStateChange]);
  const sliceParams = isFiltering ? { criteria, sort, cursor: trail.cursor, size } : null;
  const query = useTaskList(params, sliceParams, !waitingForMe && !waitingForAccess);
  // 창을 연 채 조건이 흔들려도(내 번호 재확인 등) 복구 요청과 판정은 요청한 때의 조건에만 묶는다.
  const paramsKey = JSON.stringify([params, sliceParams]);
  const paramsKeyRef = useRef(paramsKey);
  useEffect(() => {
    paramsKeyRef.current = paramsKey;
  }, [paramsKey]);
  // 행·건수·빈 결과 안내는 지금 조건으로 막 받은 성공 응답일 때만 쓴다. 캐시에 남은 이전 응답이나
  // 저장 뒤 다시 받는 중인 응답은 불러오는 중으로 둔다.
  const fresh = !waitingForMe && !waitingForAccess && isFreshQuery(query);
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

  function setNotice(text: string | undefined) {
    setNoticeState(text === undefined ? undefined : { tone: "done", text });
  }

  function showOutcome(outcome: WorkOutcome) {
    // 누른 버튼이 목록과 함께 사라지므로 결과 안내로 포커스를 옮긴다.
    noticeFocusPending.current = true;
    focusPending.current = true;
    setNoticeState(outcome);
  }

  const openTasks = useOpenTaskActions(showOutcome);
  // 올린 업무를 맡은 것은 공유 업무의 맡기·반납과 다른 요청이므로 그쪽 버튼을 만들지 않는다.
  const work = useWorkActions(
    rows.filter((row) => openTasks.stateOf(row) === null),
    showOutcome,
  );

  function applyKeyword(value: string) {
    const next = value.trim();
    if (next === keyword) return;
    setKeyword(next);
    setPage(1);
    setNotice(undefined);
  }

  const membersFresh = isFreshQuery(members);
  const membersFailed = canFilterAssignee && members.isError && !members.isFetching;
  const memberOptions = (membersFresh ? members.data : []).map((item) => ({
    value: String(item.membershipId),
    label: item.displayName,
  }));
  // 구성원 목록을 다시 받는 중에도 고른 사람은 선택칸에서 사라지지 않게 한다.
  function withChosen(options: typeof memberOptions, value: string, label: string) {
    return value === "" || options.some((item) => item.value === value)
      ? options
      : [...options, { value, label }];
  }
  const assigneeOptions = withChosen(
    [{ value: "", label: "전체 담당자" }, { value: MINE, label: "내 업무" }, ...memberOptions],
    assignee,
    "선택한 담당자",
  );
  const participantOptions = withChosen(
    [
      { value: "", label: "전체 참여자" },
      { value: MINE, label: "내가 참여한 업무" },
      ...memberOptions,
    ],
    participant,
    "선택한 참여자",
  );

  function memberName(membershipId: number): string {
    const found = members.data?.find((item) => item.membershipId === membershipId);
    return found ? `${found.displayName}님` : "이전 담당자";
  }

  function startWork(action: WorkAction, row: TaskWithScope) {
    setNotice(undefined);
    // 맡기는 바로 반납할 수 있어 한 번에 처리하고, 다른 사람에게 알림이 가는 되돌리기만 확인을 받는다.
    if (action === "claim") void work.run(action, row, memberName);
    else setConfirming({ action, row });
  }

  function startOpenTask(action: OpenTaskAction, row: OpenTaskTarget) {
    setNotice(undefined);
    // 다시 올리면 올린 사람에게 알림이 가고 담당자가 바뀌므로 확인을 받는다.
    if (action === "putBack") setPuttingBack(row);
    else void openTasks.run(action, row);
  }

  // 업무 창에서 최신 내용을 다시 불러온다. 재조회가 성공했을 때만 삭제·조건 제외로 판정하고,
  // 성공 응답에서 그 업무가 없으면 창을 닫고 이유를 알린다.
  async function reloadSelected(taskId: number, knownVersion: number): Promise<TaskReload> {
    // 내 번호를 확인하지 못해 담당자 조건이 정해지지 않았으면 비활성 쿼리를 대신 실행하지 않는다.
    if (waitingForMe || waitingForAccess) return { status: "failed" };
    const requestedKey = paramsKey;
    const result = await query.refetch();
    if (paramsKeyRef.current !== requestedKey) return { status: "failed" };
    const judged = judgeTaskReload(result, taskId, knownVersion);
    if (judged.status === "gone") {
      closeSelected();
      noticeFocusPending.current = true;
      setNotice(
        "이 업무가 삭제되었거나 지금 보기 조건(구분·상태·담당자·검색어·쪽)에서 보이지 않아 창을 닫았습니다. 목록에서 다시 확인해 주세요.",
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
  const dialogOpen =
    selected !== null || creating || sharing || confirming !== null || puttingBack !== null;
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
          <div className="flex flex-wrap items-center gap-3">
            {openTasks.isOn ? (
              <SecondaryLink href={OPEN_TASKS_PATH}>맡을 사람을 기다리는 업무</SecondaryLink>
            ) : null}
            {work.canShare ? (
              <Button variant="outlined" onClick={() => setSharing(true)} disabled={isReadOnly}>
                공유 업무 만들기
              </Button>
            ) : null}
            <Button onClick={() => setCreating(true)} disabled={isReadOnly}>
              + 업무 만들기
            </Button>
          </div>
        }
      />
      {isDeputy ? <FormNotice>본인이 담당자인 업무만 보입니다.</FormNotice> : null}
      {notice ? (
        <div ref={noticeRef} tabIndex={-1} className="outline-none">
          {notice.tone === "error" ? (
            <FormAlert>{notice.text}</FormAlert>
          ) : (
            <FormNotice>{notice.text}</FormNotice>
          )}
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
      {work.availabilityError ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line bg-surface px-4 py-3 text-caption text-ink">
          <p role="alert">
            공유 업무를 쓸 수 있는지 확인하지 못해 공유 업무 만들기·맡기·반납·회수를 잠시 쓸 수
            없습니다.
          </p>
          <WaitButton
            waitSeconds={
              work.availabilityError instanceof ApiError
                ? (work.availabilityError.retryAfterSeconds ?? 0)
                : 0
            }
            error={work.availabilityError}
            busy={work.isChecking}
            label="다시 확인"
            busyLabel="확인 중"
            onClick={work.recheck}
          />
        </div>
      ) : null}
      {work.isFailed ? (
        <FormAlert>
          공유·배정 정보를 불러오지 못해 맡기와 회수 버튼을 보이지 못했습니다.{" "}
          <button type="button" className="underline clickable-link" onClick={work.retry}>
            공유·배정 정보 다시 불러오기
          </button>
        </FormAlert>
      ) : null}
      {openTasks.isFailed && rows.some((row) => row.openTask) ? (
        <FormAlert>
          올린 업무를 처리할 수 있는지 확인하지 못해 맡기와 다시 올리기 버튼을 보이지 못했습니다.{" "}
          <button type="button" className="underline clickable-link" onClick={openTasks.retry}>
            다시 확인
          </button>
        </FormAlert>
      ) : null}
      <SearchField
        label="업무 검색"
        placeholder="업무 제목이나 메모로 찾기"
        value={draftKeyword}
        onValueChange={setDraftKeyword}
        onSearch={() => applyKeyword(submittedTerm(draftKeyword))}
        onAutoSearch={applyKeyword}
      />
      <div role="group" aria-label="업무 구분" className="flex flex-wrap gap-2">
        {VIEW_FILTERS.map((item) => (
          <Chip
            key={item.label}
            emphasis="subtle"
            isSelected={view === item.key}
            onClick={() => {
              setView(item.key);
              setPage(1);
              setNotice(undefined);
            }}
          >
            {item.label}
          </Chip>
        ))}
      </div>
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
        {canFilterParticipant ? (
          <MemberSelectField
            searchableMembers={membersFresh ? members.data : []}
            layout="inline"
            label="참여자"
            value={participant}
            options={participantOptions}
            onValueChange={(value) => {
              setParticipant(value);
              setPage(1);
              setNotice(undefined);
            }}
          />
        ) : null}
      </div>
      <FilterNotices
        dropped={dropped}
        onDismiss={() => setFilter({ values: detail, dropped: [] })}
        isUnchecked={hasDetail && filterStatus === "failed"}
        onRecheck={recheckFilter}
      />
      {canFilter ? (
        <TaskFilterPanel
          key={role}
          applied={detail}
          allowsImportanceSort={importanceStatus === "on" && allowsImportanceSort(status, view)}
          hidesContracts={isDeputy}
          onApply={(values) => {
            setFilter({ values, dropped: [] });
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
        <ArrangedTable
          viewKey="tasks.table"
          fixedKeys={["title"]}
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
              : keyword !== ""
                ? "검색어와 맞는 업무가 없습니다. 검색어나 조건을 바꿔 보세요."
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
                  className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-left font-semibold text-ink hover:text-primary hover:underline"
                >
                  {row.title}
                  {importanceStatus === "on" ? badgeOf(row) : null}
                </button>
              ),
            },
            { key: "assignee", header: "담당자", render: (row) => row.assigneeName },
            {
              key: "scope",
              header: "배정·공유",
              render: (row) => (
                <TaskWorkCell
                  row={row}
                  lookup={work.lookupOf(row)}
                  actions={work.actionsOf(row)}
                  pendingAction={work.pending?.taskId === row.taskId ? work.pending.action : null}
                  disabled={work.pending !== null || openTasks.pending !== null}
                  onAction={(action) => startWork(action, row)}
                  openTask={openTasks.stateOf(row)}
                  // 새로 올리기는 줄마다 두지 않고 업무 창에서만 한다.
                  openActions={openTasks.actionsOf(row).filter((action) => action !== "offer")}
                  pendingOpenAction={
                    openTasks.pending?.taskId === row.taskId ? openTasks.pending.action : null
                  }
                  onOpenAction={(action) => startOpenTask(action, row)}
                />
              ),
            },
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
                const label = TASK_SOURCE_LABEL[row.sourceType] ?? "업무";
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
      <ConfirmDialog
        isOpen={confirming !== null}
        title={
          confirming?.action === "return" ? "업무를 반납하시겠습니까?" : "업무를 회수하시겠습니까?"
        }
        message={
          confirming === null ? null : confirming.action === "return" ? (
            <p>
              ‘{confirming.row.title}’ 업무가 내가 맡기 전 담당자에게 돌아갑니다. 다른 참여자가 다시
              맡을 수 있습니다.
            </p>
          ) : (
            <p>
              ‘{confirming.row.title}’ 업무를 {confirming.row.assigneeName}님에게서 회수해 바로 전
              담당자에게 돌려줍니다. 바로 전 담당자가 지금 맡을 수 없으면 내가 담당자가 됩니다.
            </p>
          )
        }
        confirmLabel={confirming?.action === "return" ? "반납" : "회수"}
        guardConfirm
        onConfirm={() => {
          const target = confirming;
          setConfirming(null);
          if (target) void work.run(target.action, target.row, memberName);
        }}
        onCancel={() => setConfirming(null)}
      />
      <ConfirmDialog
        isOpen={puttingBack !== null}
        title="업무를 다시 올리시겠습니까?"
        message={
          <p>
            ‘{puttingBack?.title}’ 업무의 담당자가 올린 사람으로 돌아가고 다른 구성원이 맡을 수
            있습니다. 올린 사람이 지금 구성원이 아니면 내가 담당자가 됩니다.
          </p>
        }
        confirmLabel="다시 올리기"
        guardConfirm
        onConfirm={() => {
          const target = puttingBack;
          setPuttingBack(null);
          if (target) void openTasks.run("putBack", target);
        }}
        onCancel={() => setPuttingBack(null)}
      />
      {sharing ? (
        <SharedTaskDialog
          onClose={() => {
            focusPending.current = true;
            setSharing(false);
          }}
          onCreated={(title, count) => {
            noticeFocusPending.current = true;
            setNotice(`'${title}' 공유 업무를 만들었습니다. 나를 포함해 ${count}명이 함께 봅니다.`);
          }}
        />
      ) : null}
      <TaskDialog isOpen={creating} task={null} onClose={closeCreating} onReassigned={reassigned} />
      <TaskDialog
        isOpen={selected !== null}
        task={selected}
        onClose={closeSelected}
        onReload={reloadSelected}
        onReassigned={reassigned}
        openTasks={openTasks}
        onOpenTaskAction={(action, task) => {
          closeSelected();
          startOpenTask(action, task);
        }}
      />
    </div>
  );
}

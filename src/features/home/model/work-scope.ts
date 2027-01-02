import { WORK_VIEWS } from "@/lib/api/contracts/work-sharing.schema";
import type {
  TaskWithScope,
  WorkLookupItem,
  WorkView,
} from "@/lib/api/contracts/work-sharing.schema";
import { ApiError } from "@/shared/api/client";
import { isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { describeWorkError } from "./messages";
import { EMPTY_TASK_FILTER } from "./task-filter";
import type { TaskFilterValues } from "./task-filter";

export const VIEW_FILTERS: ReadonlyArray<{ key: WorkView | ""; label: string }> = [
  { key: "", label: "전체 업무" },
  { key: "PERSONAL", label: "개인 업무" },
  { key: "ASSIGNED", label: "배정 업무" },
  { key: "SHARED", label: "공유 업무" },
];

/** 담당자·참여자 조건에서 '나'를 뜻하는 값. 그 밖에는 구성원 번호이고 빈 값은 전체다. */
export const MINE = "me";

/** 뒤로 가기로 되살리는 업무 목록 상태. 업무 현황에서 넘어올 때도 같은 주소 항목을 쓴다. */
export type TaskListState = {
  status: string;
  view: string;
  assignee: string;
  participant: string;
  keyword: string;
  size: number;
  page: number;
  /** 상세 조건 목록에서 지나온 쪽 */
  trail: string;
} & TaskFilterValues;

export const TASK_LIST_DEFAULTS: TaskListState = {
  status: "TODO",
  view: "",
  assignee: "",
  participant: "",
  keyword: "",
  size: 25,
  page: 1,
  trail: "",
  ...EMPTY_TASK_FILTER,
};

/** 뒤로 가기로 되살리는 공유받은 고객 목록 상태. */
export type SharedCustomersState = {
  sharedWith: string;
  manager: string;
  keyword: string;
  size: number;
  page: number;
};

export const SHARED_CUSTOMERS_DEFAULTS: SharedCustomersState = {
  sharedWith: MINE,
  manager: "",
  keyword: "",
  size: 25,
  page: 1,
};

/** 주소에서 온 구성원 조건을 확인한다. 번호나 '나'가 아니면 전체로 본다. */
export function readMemberFilter(value: string): string {
  return value === MINE || /^[1-9]\d{0,15}$/.test(value) ? value : "";
}

/** 주소에서 온 업무 구분을 확인한다. 서버가 모르는 값이면 전체로 본다. */
export function readWorkView(value: string): WorkView | "" {
  return WORK_VIEWS.find((item) => item === value) ?? "";
}

export function memberTasksHref(membershipId: number): string {
  return `/tasks?assignee=${membershipId}`;
}

export function memberSharedTasksHref(membershipId: number): string {
  return `/tasks?view=SHARED&participant=${membershipId}`;
}

/** claim은 공유 업무를 내가 맡기, return은 내가 맡은 공유 업무를 놓기, recall은 배정한 사람이나 대표가 되돌리기다. */
export type WorkAction = "claim" | "return" | "recall";

/** 배정자나 참여자를 더 물어봐야 할 행인지. 자동 업무와 끝난 업무는 맡거나 되돌릴 수 없다. */
export function needsWorkLookup(row: TaskWithScope): boolean {
  if (row.status !== "TODO" || row.sourceType !== "MANUAL") return false;
  return row.shared === true || typeof row.assignedByMembershipId === "number";
}

/**
 * 서버가 받아 줄 동작만 고른다. 맡기는 참여자만, 되돌리기는 배정한 사람과 대표만 할 수 있다.
 * 스스로 담당을 가져온 업무는 되돌릴 배정이 아니므로 버튼을 두지 않는다.
 */
export function workActionsOf(
  row: TaskWithScope,
  lookup: WorkLookupItem | undefined,
  viewer: { membershipId: number; isOwner: boolean },
): WorkAction[] {
  if (!lookup || !needsWorkLookup(row)) return [];
  if (lookup.assigneeMembershipId !== row.assigneeMembershipId) return [];
  const actions: WorkAction[] = [];
  const isClaimed = lookup.action === "CLAIM";
  const joins = lookup.sharedMembers.some((item) => item.membershipId === viewer.membershipId);
  if (lookup.shared && !isClaimed && joins) actions.push("claim");
  if (isClaimed && lookup.assigneeMembershipId === viewer.membershipId) actions.push("return");
  else if (isClaimed && viewer.isOwner) actions.push("recall");
  const isAssigned = lookup.action === "ASSIGN" || lookup.action === "HANDOVER";
  if (
    isAssigned &&
    lookup.assignedByMembershipId !== lookup.assigneeMembershipId &&
    (viewer.isOwner || lookup.assignedByMembershipId === viewer.membershipId)
  ) {
    actions.push("recall");
  }
  return actions;
}

export type WorkOutcome = { tone: "done" | "error"; text: string };

function nameOf(name: string | null | undefined): string {
  return name ? `${name}님` : "다른 구성원";
}

/**
 * 맡기·반납·회수가 그대로 끝나지 않았을 때의 안내. 서버의 409 본문에는 누가 맡았는지 들어 있지 않아,
 * 실패 직후 다시 조회한 현재 상태(now)로 가른다. now가 undefined면 조회하지 못한 것이고 null이면 업무가 없는 것이다.
 */
export function describeWorkFailure(
  action: WorkAction,
  title: string,
  error: unknown,
  now: WorkLookupItem | null | undefined,
  myMembershipId: number,
): WorkOutcome {
  const task = `'${title}' 업무`;
  const isUnknown = isWriteOutcomeUnknown(error);
  const isConflict = error instanceof ApiError && error.status === 409;
  const isMissing = error instanceof ApiError && error.status === 404;
  if (isMissing || ((isConflict || isUnknown) && now === null)) {
    return { tone: "error", text: `${task}가 삭제되어 처리할 수 없습니다.` };
  }
  if ((isConflict || isUnknown) && now) {
    const isMine = now.assigneeMembershipId === myMembershipId;
    if (action === "claim" && now.action === "CLAIM") {
      return isMine
        ? { tone: "done", text: `${task}는 이미 내가 맡고 있습니다.` }
        : {
            tone: "error",
            text: `${nameOf(now.assigneeName)}이 ${task}를 먼저 맡았습니다. 목록을 새로 불러왔습니다.`,
          };
    }
    if (action !== "claim" && now.action === "RECALL") {
      return {
        tone: "done",
        text: `${task}는 이미 되돌려졌습니다. 지금 담당자는 ${nameOf(now.assigneeName)}입니다.`,
      };
    }
  }
  if (isUnknown) {
    return {
      tone: "error",
      text: `${task}의 처리 결과를 확인하지 못했습니다. 새로 불러온 목록에서 담당자를 확인하고, 바뀌지 않았으면 다시 눌러 주세요.`,
    };
  }
  if (isConflict) {
    if (error.code === "VERSION_CONFLICT") {
      return {
        tone: "error",
        text: `그사이 ${task}의 내용이 바뀌었습니다. 새로 불러온 목록에서 담당자를 확인한 뒤 다시 눌러 주세요.`,
      };
    }
    return {
      tone: "error",
      text:
        action === "claim"
          ? `${task}가 완료되었거나 더 이상 공유 업무가 아니어서 맡을 수 없습니다.`
          : `${task}가 완료되었거나 담당자가 바뀌어 되돌릴 수 없습니다. 담당자를 바꾸려면 업무를 열어 고쳐 주세요.`,
    };
  }
  if (error instanceof ApiError && error.code === "FORBIDDEN") {
    return {
      tone: "error",
      text:
        action === "claim"
          ? "이 공유 업무의 참여자만 맡을 수 있습니다."
          : "이 업무를 배정한 사람과 대표만 되돌릴 수 있습니다.",
    };
  }
  return {
    tone: "error",
    text: describeWorkError(
      error,
      action === "claim" ? "업무를 맡지 못했습니다." : "업무를 되돌리지 못했습니다.",
    ),
  };
}

import type { TaskWithScope } from "@/lib/api/contracts/work-sharing.schema";
import { ApiError } from "@/shared/api/client";
import { isWriteOutcomeUnknown, withWriteReference } from "@/shared/lib/write-outcome";
import { describeWorkError } from "./messages";
import type { WorkOutcome } from "./work-scope";

export const OPEN_TASKS_PATH = "/tasks/open";

/** offer는 업무를 올리기, withdraw는 내리기, take는 내가 맡기, putBack은 맡은 업무를 다시 올리기다. */
export type OpenTaskAction = "offer" | "withdraw" | "take" | "putBack";

export const OPEN_TASK_ACTION_LABEL: Record<OpenTaskAction, string> = {
  offer: "맡을 사람 구하기",
  withdraw: "올린 업무 내리기",
  take: "내가 맡기",
  putBack: "다시 올리기",
};

export type OpenTaskState = NonNullable<TaskWithScope["openTask"]>;
export type OpenTaskTarget = { taskId: number; version: number; title: string };
export type OpenTaskViewer = { membershipId: number; isOwner: boolean };

/** 서버가 받아 줄 동작만 고른다. 올리기·내리기·다시 올리기는 담당자 본인과 대표만 할 수 있다. */
export function openTaskActionsOf(row: TaskWithScope, viewer: OpenTaskViewer): OpenTaskAction[] {
  if (row.status !== "TODO" || row.sourceType !== "MANUAL" || row.shared === true) return [];
  const isMine = row.assigneeMembershipId === viewer.membershipId;
  const canManage = isMine || viewer.isOwner;
  if (!row.openTask) return row.openTask === null && canManage ? ["offer"] : [];
  if (row.openTask.state === "WAITING") {
    return [...(isMine ? [] : (["take"] as const)), ...(canManage ? (["withdraw"] as const) : [])];
  }
  return row.openTask.state === "CLAIMED" && canManage ? ["putBack"] : [];
}

/** 업무 목록의 배정·공유 칸 문구. 모르는 상태면 null이고 기존 구분을 그대로 보인다. */
export function openTaskText(state: OpenTaskState): string | null {
  if (state.state === "WAITING") return "맡을 사람을 기다리는 중";
  if (state.state !== "CLAIMED") return null;
  return state.claimedByName ? `올린 업무 · ${state.claimedByName}님이 맡음` : "올린 업무 · 맡음";
}

export function describeOpenTaskDone(action: OpenTaskAction, title: string): string {
  const task = `'${title}' 업무`;
  if (action === "offer") {
    return `${task}를 올렸습니다. 맡는 사람이 나올 때까지 담당자는 그대로입니다.`;
  }
  if (action === "withdraw") return `${task}를 내렸습니다. 담당자는 그대로입니다.`;
  if (action === "take") return `${task}를 맡았습니다. 이제 내가 담당자입니다.`;
  return `${task}를 다시 올렸습니다. 다른 구성원이 맡을 수 있습니다.`;
}

const REFUSED: Record<OpenTaskAction, string> = {
  offer: "이미 올렸거나 완료되었거나 함께 맡는 사람이 있어 올릴 수 없습니다.",
  withdraw: "이미 내렸거나 다른 구성원이 맡아 내릴 수 없습니다.",
  take: "이미 내렸거나 완료되어 맡을 수 없습니다.",
  putBack: "완료되었거나 담당자가 바뀌어 다시 올릴 수 없습니다.",
};

const FALLBACK: Record<OpenTaskAction, string> = {
  offer: "업무를 올리지 못했습니다.",
  withdraw: "업무를 내리지 못했습니다.",
  take: "업무를 맡지 못했습니다.",
  putBack: "업무를 다시 올리지 못했습니다.",
};

/** 끝나지 않은 동작의 안내. 부르는 쪽은 어떤 결과든 목록을 다시 불러온다. */
export function describeOpenTaskFailure(
  action: OpenTaskAction,
  title: string,
  error: unknown,
): WorkOutcome {
  const task = `'${title}' 업무`;
  if (isWriteOutcomeUnknown(error)) {
    return {
      tone: "error",
      text: withWriteReference(
        `${task}의 처리 결과를 확인하지 못했습니다. 목록을 새로 불러왔으니 담당자를 확인하고, 바뀌지 않았으면 다시 눌러 주세요.`,
        error,
      ),
    };
  }
  if (error instanceof ApiError) {
    if (error.code === "TASK_ALREADY_CLAIMED") {
      return {
        tone: "error",
        text: `${task}: 다른 구성원이 먼저 맡은 업무입니다. 목록을 새로 불러왔습니다.`,
      };
    }
    if (error.code === "VERSION_CONFLICT") {
      return {
        tone: "error",
        text: `그사이 ${task}의 내용이 바뀌었습니다. 새로 불러온 목록에서 확인한 뒤 다시 눌러 주세요.`,
      };
    }
    if (error.code === "INVALID_TRANSITION") {
      return { tone: "error", text: `${task}는 ${REFUSED[action]}` };
    }
    if (error.status === 404) {
      return { tone: "error", text: `${task}가 삭제되어 처리할 수 없습니다.` };
    }
    if (error.code === "FORBIDDEN") {
      return {
        tone: "error",
        text:
          action === "take"
            ? "승인된 대표와 소속공인중개사만 업무를 맡을 수 있습니다."
            : "지금 담당자와 대표만 할 수 있습니다.",
      };
    }
  }
  return { tone: "error", text: describeWorkError(error, FALLBACK[action]) };
}

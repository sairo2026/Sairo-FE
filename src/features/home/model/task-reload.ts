import type { TaskListResponse } from "@/lib/api/contracts/work.schema";

type TaskRow = TaskListResponse["items"][number];

/** 충돌 뒤 목록을 다시 받아 얻은 판정. 성공 응답일 때만 updated·gone·unchanged로 가른다. */
export type TaskReload =
  | { status: "updated"; task: TaskRow }
  | { status: "gone" }
  | { status: "unchanged" }
  | { status: "failed" };

/**
 * 목록 재조회 결과로 업무의 최신 상태를 가른다. 재조회가 실패했으면 쿼리에 남은 이전 캐시 행을
 * 믿지 않고 failed로 돌려, 화면이 충돌 잠금을 그대로 유지하게 한다. 삭제·조건 제외는 성공 응답에서만 판정한다.
 */
export function judgeTaskReload(
  result: {
    isSuccess: boolean;
    isFetching: boolean;
    isPlaceholderData?: boolean;
    data?: Pick<TaskListResponse, "items">;
  },
  taskId: number,
  knownVersion: number,
): TaskReload {
  if (
    !result.isSuccess ||
    result.isFetching ||
    result.isPlaceholderData ||
    result.data === undefined
  ) {
    return { status: "failed" };
  }
  const row = result.data.items.find((item) => item.taskId === taskId);
  if (!row) return { status: "gone" };
  if (row.version === knownVersion) return { status: "unchanged" };
  return { status: "updated", task: row };
}

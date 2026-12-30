import {
  OpenTaskListResponseSchema,
  OpenTaskStateResponseSchema,
} from "@/lib/api/contracts/open-task.schema";
import type { OpenTaskCreateRequest } from "@/lib/api/contracts/open-task.schema";
import { apiFetch, withQuery } from "@/shared/api/client";

function changeOpenTask(
  path: string,
  method: "POST" | "DELETE",
  version: number,
  idempotencyKey?: string,
) {
  return apiFetch(path, {
    method,
    headers: { "If-Match": String(version) },
    idempotencyKey,
    schema: OpenTaskStateResponseSchema,
  });
}

export function listOpenTasks(cursor: string | undefined, signal?: AbortSignal) {
  return apiFetch(withQuery("/api/tasks/open", { cursor, size: 25 }), {
    schema: OpenTaskListResponseSchema,
    signal,
  });
}

export function createOpenTask(request: OpenTaskCreateRequest, idempotencyKey: string) {
  return apiFetch("/api/tasks/open", {
    method: "POST",
    body: request,
    idempotencyKey,
    schema: OpenTaskStateResponseSchema,
  });
}

/** 이미 있는 업무를 올린다. */
export function offerTask(taskId: number, version: number) {
  return changeOpenTask(`/api/tasks/${taskId}/open`, "POST", version);
}

/** 올린 업무를 내린다. 담당자는 그대로다. */
export function withdrawTask(taskId: number, version: number) {
  return changeOpenTask(`/api/tasks/${taskId}/open`, "DELETE", version);
}

export function takeTask(taskId: number, version: number, idempotencyKey: string) {
  return changeOpenTask(`/api/tasks/${taskId}/take`, "POST", version, idempotencyKey);
}

/** 맡은 업무를 다시 올린다. 담당자는 올린 사람으로 돌아간다. */
export function putBackTask(taskId: number, version: number) {
  return changeOpenTask(`/api/tasks/${taskId}/put-back`, "POST", version);
}

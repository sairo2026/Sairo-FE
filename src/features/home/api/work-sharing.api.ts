import type { PageSize } from "@/lib/api/contracts/pagination";
import {
  SharedTaskCreateResponseSchema,
  WorkChangeResultSchema,
  WorkCustomerListResponseSchema,
  WorkLookupResponseSchema,
  WorkStatusResponseSchema,
} from "@/lib/api/contracts/work-sharing.schema";
import type { SharedTaskCreateRequest } from "@/lib/api/contracts/work-sharing.schema";
import { apiFetch, withQuery } from "@/shared/api/client";

export type WorkCustomerParams = {
  managingMembershipId?: number;
  sharedWithMembershipId?: number;
  q?: string;
  page: number;
  size: PageSize;
};

export function getWorkStatus(signal?: AbortSignal) {
  return apiFetch("/api/offices/current/work-status", { schema: WorkStatusResponseSchema, signal });
}

export function listWorkCustomers(params: WorkCustomerParams, signal?: AbortSignal) {
  return apiFetch(withQuery("/api/work/customers", { ...params }), {
    schema: WorkCustomerListResponseSchema,
    signal,
  });
}

export function createSharedTask(request: SharedTaskCreateRequest, idempotencyKey: string) {
  return apiFetch("/api/tasks/shared", {
    method: "POST",
    body: request,
    idempotencyKey,
    schema: SharedTaskCreateResponseSchema,
  });
}

export function claimTask(taskId: number, version: number, idempotencyKey: string) {
  return apiFetch(`/api/tasks/${taskId}/claim`, {
    method: "POST",
    headers: { "If-Match": String(version) },
    idempotencyKey,
    schema: WorkChangeResultSchema,
  });
}

/** 배정을 되돌린다. 공유 업무를 맡은 사람이 스스로 놓을 때도 같은 요청을 쓴다. */
export function recallTask(taskId: number, version: number, idempotencyKey: string) {
  return apiFetch("/api/work/recall", {
    method: "POST",
    body: { items: [{ targetType: "TASK", targetId: taskId, version }] },
    idempotencyKey,
    schema: WorkChangeResultSchema,
  });
}

/** 업무의 현재 담당자·배정자·참여자. 한 번에 100건까지 물을 수 있고, 없는 업무는 결과에서 빠진다. */
export async function lookupTasks(taskIds: readonly number[], signal?: AbortSignal) {
  const response = await apiFetch(
    withQuery("/api/work/lookup", { targetType: "TASK", ids: taskIds.join(",") }),
    { schema: WorkLookupResponseSchema, cache: "no-store", signal },
  );
  return response.items;
}

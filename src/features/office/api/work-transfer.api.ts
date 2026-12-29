import {
  DelegationListResponseSchema,
  DelegationReturnResponseSchema,
  TransferItemsResponseSchema,
  TransferPreviewResponseSchema,
  WorkTransferResponseSchema,
} from "@/lib/api/contracts/work-transfer.schema";
import type { TransferKind, WorkTransferRequest } from "@/lib/api/contracts/work-transfer.schema";
import { apiFetch, withQuery } from "@/shared/api/client";

export type DelegationStatus = "ACTIVE" | "RETURNED";

export function fetchTransferPreview(fromMembershipId: number, signal?: AbortSignal) {
  return apiFetch(withQuery("/api/work/handover/preview", { fromMembershipId }), {
    schema: TransferPreviewResponseSchema,
    signal,
  });
}

export function listTransferItems(
  params: { fromMembershipId: number; targetType: TransferKind; cursor?: string },
  signal?: AbortSignal,
) {
  return apiFetch(withQuery("/api/work/handover/items", { ...params, size: 100 }), {
    schema: TransferItemsResponseSchema,
    signal,
  });
}

export function transferWork(request: WorkTransferRequest, idempotencyKey: string) {
  return apiFetch("/api/work/handover/transfer", {
    method: "POST",
    body: request,
    idempotencyKey,
    schema: WorkTransferResponseSchema,
  });
}

export function listDelegations(
  params: { status: DelegationStatus; cursor?: string },
  signal?: AbortSignal,
) {
  return apiFetch(withQuery("/api/work/handover/delegations", { ...params, size: 25 }), {
    schema: DelegationListResponseSchema,
    signal,
  });
}

/** 한 번에 100건까지 돌려받는다. */
export function returnDelegation(delegationId: number, idempotencyKey: string) {
  return apiFetch(`/api/work/handover/delegations/${delegationId}/return`, {
    method: "POST",
    idempotencyKey,
    schema: DelegationReturnResponseSchema,
  });
}

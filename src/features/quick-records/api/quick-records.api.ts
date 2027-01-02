import { apiFetch, withQuery } from "@/shared/api/client";
import {
  CustomerDefaultsSchema,
  PendingRecordPageSchema,
  QuickCustomerSchema,
  QuickPropertySchema,
} from "./wire";
import type { CustomerDefaultsRequest, QuickCustomerRequest, QuickPropertyRequest } from "./wire";

export function fetchCustomerDefaults(signal?: AbortSignal) {
  return apiFetch("/api/quick-records/customer-defaults", {
    schema: CustomerDefaultsSchema,
    signal,
  });
}

/** 처음 정할 때는 version이 없어 If-Match를 보내지 않는다. */
export function saveCustomerDefaults(request: CustomerDefaultsRequest, version: number | null) {
  return apiFetch("/api/quick-records/customer-defaults", {
    method: "PUT",
    body: request,
    headers: version === null ? undefined : { "If-Match": String(version) },
    schema: CustomerDefaultsSchema,
  });
}

export function createQuickCustomer(
  request: QuickCustomerRequest,
  idempotencyKey: string,
  signal?: AbortSignal,
) {
  return apiFetch("/api/quick-records/customers", {
    method: "POST",
    body: request,
    idempotencyKey,
    signal,
    schema: QuickCustomerSchema,
  });
}

export function createQuickProperty(
  request: QuickPropertyRequest,
  idempotencyKey: string,
  signal?: AbortSignal,
) {
  return apiFetch("/api/quick-records/properties", {
    method: "POST",
    body: request,
    idempotencyKey,
    signal,
    schema: QuickPropertySchema,
  });
}

export function listPendingRecords(
  params: { mine: boolean; cursor?: string },
  signal?: AbortSignal,
) {
  return apiFetch(
    withQuery("/api/quick-records", {
      mine: params.mine ? true : undefined,
      cursor: params.cursor,
      size: 25,
    }),
    { schema: PendingRecordPageSchema, signal },
  );
}

export function completeQuickRecord(quickRecordId: number) {
  return apiFetch<undefined>(`/api/quick-records/${quickRecordId}/complete`, { method: "POST" });
}

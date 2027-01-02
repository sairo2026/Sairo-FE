import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  OpsBillingReconciliationListResponseSchema,
  OpsBillingReconciliationResolveResponseSchema,
  OpsInternalTestOfficeListSchema,
  OpsInternalTestOfficeSchema,
  OpsRefundExecuteResponseSchema,
  OpsRefundReprocessResponseSchema,
  OpsRefundReviewResponseSchema,
} from "@/lib/api/contracts/ops.schema";
import type {
  OpsBillingReconciliationResolveRequest,
  RefundManualResolveRequest,
  RefundReopenRequest,
  RefundRequestReviewRequest,
} from "@/lib/api/contracts/ops.schema";
import { apiFetch } from "@/shared/api/client";
import { opsKeys, opsPath } from "../api/ops-api";
import { OpsRefundDetailWireSchema, OpsRefundListWireSchema } from "./refund-wire";
import type { OpsListParams } from "../api/ops-api";
import { OpsInvoiceDetailWireSchema, OpsInvoiceListWireSchema } from "./invoice-wire";

const SCOPE = "billing";
const INTERNAL_TEST_OFFICES_PATH = "/api/ops/billing/internal-test-offices";
const internalTestOfficesKey = opsKeys.scope(SCOPE, "internal-test-offices");

export function useInternalTestOffices() {
  return useQuery({
    queryKey: internalTestOfficesKey,
    queryFn: ({ signal }) =>
      apiFetch(INTERNAL_TEST_OFFICES_PATH, { schema: OpsInternalTestOfficeListSchema, signal }),
  });
}

export function useClassifyInternalTestOffice() {
  const client = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: ({ officeId, reason }: { officeId: number; reason: string }) =>
      apiFetch(`${INTERNAL_TEST_OFFICES_PATH}/${officeId}/classify`, {
        method: "POST",
        body: { reason },
        retry: false,
        schema: OpsInternalTestOfficeSchema.refine(
          (office) => office.officeId === officeId && office.internalTest,
        ),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: internalTestOfficesKey });
    },
  });
}

export function useInvoiceList(params: OpsListParams) {
  return useQuery({
    queryKey: opsKeys.scope(SCOPE, "invoices", params),
    queryFn: () =>
      apiFetch(opsPath("/api/ops/billing/invoices", params), {
        schema: OpsInvoiceListWireSchema,
      }),
  });
}

export function useInvoiceDetail(invoiceId: number | null) {
  return useQuery({
    queryKey: opsKeys.scope(SCOPE, "invoice", invoiceId),
    enabled: invoiceId !== null,
    queryFn: () =>
      apiFetch(`/api/ops/billing/invoices/${invoiceId}`, {
        schema: OpsInvoiceDetailWireSchema,
      }),
  });
}

export function useRefundList(params: OpsListParams) {
  return useQuery({
    queryKey: opsKeys.scope(SCOPE, "refunds", params),
    queryFn: () =>
      apiFetch(opsPath("/api/ops/refund-requests", params), {
        schema: OpsRefundListWireSchema,
      }),
  });
}

export function useRefundDetail(refundId: number) {
  return useQuery({
    queryKey: opsKeys.scope(SCOPE, "refund", refundId),
    queryFn: () =>
      apiFetch(`/api/ops/refund-requests/${refundId}`, { schema: OpsRefundDetailWireSchema }),
  });
}

export function useRefundActions(refundId: number) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: opsKeys.scope(SCOPE) });
  return {
    review: useMutation({
      mutationFn: (body: RefundRequestReviewRequest) =>
        apiFetch(`/api/ops/refund-requests/${refundId}/review`, {
          method: "POST",
          body,
          schema: OpsRefundReviewResponseSchema,
        }),
      onSuccess: refresh,
    }),
    execute: useMutation({
      mutationFn: () =>
        apiFetch(`/api/ops/refund-requests/${refundId}/execute`, {
          method: "POST",
          schema: OpsRefundExecuteResponseSchema,
        }),
      onSuccess: refresh,
    }),
    reopen: useMutation({
      mutationFn: (body: RefundReopenRequest) =>
        apiFetch(`/api/ops/refund-requests/${refundId}/reopen`, {
          method: "POST",
          body,
          schema: OpsRefundReprocessResponseSchema,
        }),
      onSuccess: refresh,
    }),
    resolveManually: useMutation({
      mutationFn: (body: RefundManualResolveRequest) =>
        apiFetch(`/api/ops/refund-requests/${refundId}/resolve-manually`, {
          method: "POST",
          body,
          schema: OpsRefundReprocessResponseSchema,
        }),
      onSuccess: refresh,
    }),
  };
}

export function useReconciliationList(params: OpsListParams) {
  return useQuery({
    queryKey: opsKeys.scope(SCOPE, "reconciliation", params),
    queryFn: () =>
      apiFetch(opsPath("/api/ops/billing/reconciliation", params), {
        schema: OpsBillingReconciliationListResponseSchema,
      }),
  });
}

export function useResolveReconciliation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { entryId: number; body: OpsBillingReconciliationResolveRequest }) =>
      apiFetch(`/api/ops/billing/reconciliation/${input.entryId}/resolve`, {
        method: "POST",
        body: input.body,
        schema: OpsBillingReconciliationResolveResponseSchema,
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: opsKeys.scope(SCOPE) }),
    // 거절됐다면 기록이 그사이 바뀌었을 수 있어 목록을 새로 읽는다. 거절 이유는 조회를 기다리지 않고 보인다.
    onError: () => void client.invalidateQueries({ queryKey: opsKeys.scope(SCOPE) }),
  });
}

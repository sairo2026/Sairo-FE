import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { apiFetch } from "@/shared/api/client";
import { opsKeys, opsPath } from "../api/ops-api";

const instant = z.iso.datetime({ offset: true });
const originalSource = z.enum([
  "APP_RECEIPT",
  "WRITTEN_EXTRACT",
  "SUPPORT_EXTRACT",
  "SERVICE_AMOUNT_SNAPSHOT",
  "APPROVED_CALENDAR_VERSION",
]);
const retentionClass = z.enum(["TRANSACTION", "COMPLAINT", "BUSINESS_DOCUMENTED"]);
const metadata = z.object({
  id: z.uuid(),
  kind: z.enum(["RECEIPT", "DECISION", "CALENDAR"]),
  source: originalSource,
  occurredAt: instant,
  recordedAt: instant,
  recordedBy: z.number().int().positive(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  retentionClass,
  retentionDueAt: instant,
});
const originalsSchema = z.object({
  items: z.array(metadata),
  page: z.number().int().nonnegative(),
  size: z.number().int().positive(),
  totalElements: z.number().int().nonnegative(),
});
const originalContentSchema = z.object({ original: metadata, sourceExtract: z.string() });

export type WithdrawalOriginal = z.infer<typeof metadata>;
export type WithdrawalOriginalContent = z.infer<typeof originalContentSchema>;
type RegisterOriginal = {
  source: z.infer<typeof originalSource>;
  occurredAt?: string;
  sourceExtract?: string;
  retentionClass: z.infer<typeof retentionClass>;
  businessRetentionDueAt?: string;
  minimizationConfirmed: boolean;
};

function originalsPath(refundId: number) {
  return `/api/ops/refund-requests/${refundId}/legal-withdrawal/originals`;
}

export function useWithdrawalOriginals(refundId: number, page: number, enabled: boolean) {
  const size = 25;
  return useQuery({
    queryKey: opsKeys.scope("billing", "withdrawal-originals", refundId, page),
    queryFn: ({ signal }) =>
      apiFetch(opsPath(originalsPath(refundId), { page, size }), {
        cache: "no-store",
        retry: false,
        signal,
        schema: originalsSchema,
      }),
    enabled,
    gcTime: 0,
    retry: false,
  });
}

export function readWithdrawalOriginal(refundId: number, id: string, signal: AbortSignal) {
  return apiFetch(`${originalsPath(refundId)}/${encodeURIComponent(id)}`, {
    cache: "no-store",
    retry: false,
    signal,
    schema: originalContentSchema,
  });
}

export function useRegisterWithdrawalOriginal(refundId: number) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: RegisterOriginal) =>
      apiFetch(originalsPath(refundId), {
        method: "POST",
        cache: "no-store",
        retry: false,
        schema: metadata,
        body,
      }),
    gcTime: 0,
    onSettled: () =>
      client.invalidateQueries({
        queryKey: opsKeys.scope("billing", "withdrawal-originals", refundId),
      }),
  });
}

export function useConfirmWithdrawalOriginals(refundId: number) {
  return useMutation({
    mutationFn: (body: { determinationId: number; digests: string[] }) =>
      apiFetch(`${originalsPath(refundId)}/review`, {
        method: "POST",
        cache: "no-store",
        retry: false,
        body,
      }),
    gcTime: 0,
  });
}

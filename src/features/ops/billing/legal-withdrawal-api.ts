import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { apiFetch } from "@/shared/api/client";
import { opsKeys } from "../api/ops-api";

const amount = z.number().int().nonnegative();
export const WITHDRAWAL_CHANNEL_LABELS = {
  APP: "서비스 화면",
  WRITTEN: "서면",
  CUSTOMER_SUPPORT: "고객지원",
};
export const WITHDRAWAL_DECISION_LABELS = {
  FULL: "전액 환급",
  DIVISIBLE_UNPROVIDED: "미제공 부분 환급",
  NOT_APPLICABLE: "법정 환급 대상 아님",
};
export const withdrawalEvidenceSchema = z.object({
  channel: z.enum(["APP", "WRITTEN", "CUSTOMER_SUPPORT"]),
  effectiveDate: z.iso.date(),
  receiptEvidenceId: z.uuid(),
  decision: z.enum(["FULL", "DIVISIBLE_UNPROVIDED", "NOT_APPLICABLE"]),
  decisionEvidenceId: z.uuid(),
  refundDueDate: z.iso.date().nullable(),
  calendarEvidenceId: z.uuid().nullable(),
  providedAmount: amount.nullable(),
  unprovidedAmount: amount.positive().nullable(),
});

const withdrawalCaseSchema = z.object({
  refundId: z.number().int().positive(),
  assigneeOperatorId: z.number().int().positive().nullable(),
  appReceivedAt: z.iso.datetime({ offset: true }),
  evidence: z
    .object({
      id: z.number().int().positive(),
      operatorId: z.number().int().positive(),
      recordedAt: z.iso.datetime({ offset: true }),
      determination: withdrawalEvidenceSchema,
    })
    .nullable(),
  pgRequestStartedAt: z.iso.datetime({ offset: true }).nullable(),
  refundConfirmedAt: z.iso.datetime({ offset: true }).nullable(),
  refundStatus: z.string(),
});

export type WithdrawalCase = z.infer<typeof withdrawalCaseSchema>;
export type WithdrawalEvidence = z.infer<typeof withdrawalEvidenceSchema>;

function path(refundId: number) {
  return `/api/ops/refund-requests/${refundId}/legal-withdrawal`;
}

export function useLegalWithdrawal(refundId: number, enabled: boolean) {
  return useQuery({
    queryKey: opsKeys.scope("billing", "legal-withdrawal", refundId),
    queryFn: ({ signal }) =>
      apiFetch(path(refundId), { schema: withdrawalCaseSchema, cache: "no-store", signal }),
    enabled,
  });
}

export function useLegalWithdrawalActions(refundId: number) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: opsKeys.scope("billing") });
  return {
    assign: useMutation({
      mutationFn: (assigneeOperatorId: number) =>
        apiFetch(`${path(refundId)}/assignment`, {
          method: "POST",
          body: { assigneeOperatorId },
          cache: "no-store",
          schema: withdrawalCaseSchema,
          retry: false,
        }),
      onSettled: refresh,
    }),
    record: useMutation({
      mutationFn: (body: WithdrawalEvidence) =>
        apiFetch(`${path(refundId)}/evidence`, {
          method: "POST",
          body,
          cache: "no-store",
          schema: withdrawalCaseSchema,
          retry: false,
        }),
      onSettled: refresh,
    }),
  };
}

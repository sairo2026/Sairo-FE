import { z } from "zod";
import { ApiError, apiFetch } from "@/shared/api/client";

const followupPlanWire = z.object({
  contractId: z.number(),
  extendedTasksEnabled: z.boolean(),
  settlementStatus: z.string(),
  balanceDateMismatch: z.boolean(),
  items: z.array(
    z.object({
      kind: z.string(),
      sequenceNo: z.number().nullable().optional(),
      dueDate: z.iso.date().nullable().optional(),
      daysLeft: z.number().nullable().optional(),
      state: z.string(),
      taskId: z.number().nullable().optional(),
      taskStatus: z.string().nullable().optional(),
    }),
  ),
  settlementMonths: z
    .object({
      agreedFee: z.string().nullable().optional(),
      leaseMaturity: z.string().nullable().optional(),
    })
    .optional(),
});
export type FollowupPlan = z.infer<typeof followupPlanWire>;

/** 일정 조회가 없는 이전 서버는 404로 답한다. 계약은 이미 화면에 열려 있으므로 이때는 일정만 보이지 않게 한다. */
export async function fetchFollowupPlan(
  contractId: number,
  signal?: AbortSignal,
): Promise<FollowupPlan | null> {
  try {
    return await apiFetch(`/api/contracts/${contractId}/followup-plan`, {
      schema: followupPlanWire,
      signal,
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

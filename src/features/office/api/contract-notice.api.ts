import { z } from "zod";
import { ApiError, apiFetch } from "@/shared/api/client";

const PATH = "/api/offices/current/contract-notice-timings";

const contractNoticeTimingsWire = z.object({
  enabled: z.boolean(),
  items: z.array(
    z.object({
      kind: z.string(),
      leadDays: z.array(z.number().int()),
      defaultLeadDays: z.array(z.number().int()),
      custom: z.boolean(),
      /** 지금 실제로 알림이 가는 종류인지. */
      active: z.boolean(),
      minItems: z.number().int(),
      maxItems: z.number().int(),
      maxLeadDays: z.number().int(),
    }),
  ),
  /** 법정 기한. 서버에 날짜 기준이 없으면 basisDefined가 false이고 알림은 가지 않는다. */
  statutoryDeadlines: z.array(z.object({ kind: z.string(), basisDefined: z.boolean() })).optional(),
});
export type ContractNoticeTimings = z.infer<typeof contractNoticeTimingsWire>;
export type ContractNoticeTiming = ContractNoticeTimings["items"][number];

/** 이 기능이 없는 이전 서버는 404로 답한다. 꺼진 기능과 같이 null로 본다. */
export async function fetchContractNoticeTimings(
  signal?: AbortSignal,
): Promise<ContractNoticeTimings | null> {
  try {
    const timings = await apiFetch(PATH, { schema: contractNoticeTimingsWire, signal });
    return timings.enabled ? timings : null;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/** 대표만 바꾼다. null이면 기본값으로 되돌리고 빈 배열이면 그 알림을 받지 않는다. */
export function updateContractNoticeTiming(kind: string, leadDays: number[] | null) {
  return apiFetch(`${PATH}/${encodeURIComponent(kind)}`, {
    method: "PUT",
    body: { leadDays },
    schema: contractNoticeTimingsWire,
  });
}

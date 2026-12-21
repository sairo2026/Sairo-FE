import { z } from "zod";
import { apiFetch } from "./client";

export type CountJobKind = "customers" | "properties";

export const COUNT_JOB_STATUSES = [
  "QUEUED",
  "RUNNING",
  "SUCCEEDED",
  "FAILED",
  "CANCELED",
  "EXPIRED",
] as const;
export type CountJobStatus = (typeof COUNT_JOB_STATUSES)[number];

/**
 * 정확한 건수 작업. 같은 사무소·종류·조건의 작업은 하나를 함께 쓴다(deduplicated).
 * totalElements와 countedAt은 SUCCEEDED에서만 오고, elapsedMs는 항상, pollAfterMs는 다시 물을 때까지의 힌트다.
 * 알 수 없는 선택 필드가 와도 오류로 만들지 않는다.
 */
export const CountJobSchema = z.object({
  jobId: z.union([z.string().min(1), z.number().int().nonnegative()]).transform(String),
  status: z.enum(COUNT_JOB_STATUSES),
  totalElements: z.number().int().nonnegative().optional().catch(undefined),
  countedAt: z.iso.datetime({ offset: true }).optional().catch(undefined),
  elapsedMs: z.number().nonnegative().optional().catch(undefined),
  pollAfterMs: z.number().positive().optional().catch(undefined),
  deduplicated: z.boolean().optional().catch(undefined),
});
export type CountJob = z.infer<typeof CountJobSchema>;

function jobsPath(kind: CountJobKind) {
  return `/api/${kind}/count-jobs`;
}

export function startCountJob(kind: CountJobKind, criteria: object, signal?: AbortSignal) {
  return apiFetch(jobsPath(kind), {
    method: "POST",
    body: { criteria },
    cache: "no-store",
    schema: CountJobSchema,
    signal,
  });
}

export function fetchCountJob(kind: CountJobKind, jobId: string, signal?: AbortSignal) {
  return apiFetch(`${jobsPath(kind)}/${encodeURIComponent(jobId)}`, {
    cache: "no-store",
    schema: CountJobSchema,
    signal,
  });
}

/** 종료된 작업의 취소는 서버가 멱등으로 받는다. 화면을 떠나는 중에도 보내도록 keepalive를 쓴다. */
export function cancelCountJob(
  kind: CountJobKind,
  jobId: string,
  options?: { keepalive?: boolean },
) {
  return apiFetch(`${jobsPath(kind)}/${encodeURIComponent(jobId)}`, {
    method: "DELETE",
    cache: "no-store",
    keepalive: options?.keepalive,
  });
}

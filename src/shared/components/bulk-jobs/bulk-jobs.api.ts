import { z } from "zod";
import { apiFetch, withQuery } from "@/shared/api/client";

export type BulkJobKind =
  "PROPERTY_ACTIVATE" | "PROPERTY_ASSIGN" | "PROPERTY_CATEGORY" | "CUSTOMER_ASSIGN";

export type BulkJobSelection =
  | { type: "IMPORT_BATCH"; batchId: number }
  | { type: "FILTER"; property: object }
  | { type: "FILTER"; customer: object }
  | { type: "ITEMS"; items: Array<{ id: number; version: number }> };

export type BulkJobRequest = {
  kind: BulkJobKind;
  selection: BulkJobSelection;
  managingMembershipId?: number;
  categoryId?: number;
  onlyUnassigned?: boolean;
};

/** 화면이 본 항목을 골라 보낼 때 한 번에 보낼 수 있는 수 */
export const BULK_JOB_MAX_ITEMS = 1_000;

const JobSchema = z.object({
  jobId: z.number(),
  kind: z.string(),
  status: z.string(),
  total: z.number(),
  processed: z.number(),
  succeeded: z.number(),
  unchanged: z.number(),
  failed: z.number(),
  unprocessed: z.number(),
  failureReason: z.string().nullish(),
  cancellable: z.boolean().optional().default(false),
  retryable: z.boolean().optional().default(false),
  createdByMembershipId: z.number().nullish(),
  createdAt: z.string(),
  finishedAt: z.string().nullish(),
});
export type BulkJob = z.infer<typeof JobSchema>;

const JobListSchema = z.object({ items: z.array(JobSchema), hasNext: z.boolean() });

const PreviewSchema = z.object({
  total: z.number(),
  maxItems: z.number().optional(),
  breakdown: z.array(z.object({ reason: z.string(), count: z.number() })),
});
export type BulkJobPreview = z.infer<typeof PreviewSchema>;

const JobItemsSchema = z.object({
  items: z.array(
    z.object({
      itemNo: z.number(),
      targetType: z.string(),
      targetId: z.number(),
      name: z.string().nullish(),
      result: z.string(),
      reason: z.string().nullish(),
    }),
  ),
  nextCursor: z.string().min(1).nullish(),
});
export type BulkJobItem = z.infer<typeof JobItemsSchema>["items"][number];
export type BulkJobItemResult = "PENDING" | "SUCCEEDED" | "UNCHANGED" | "FAILED";

export function listBulkJobs(signal?: AbortSignal) {
  return apiFetch(withQuery("/api/bulk-jobs", { page: 0, size: 25 }), {
    cache: "no-store",
    schema: JobListSchema,
    signal,
  });
}

export function fetchBulkJob(jobId: number, signal?: AbortSignal) {
  return apiFetch(`/api/bulk-jobs/${jobId}`, { cache: "no-store", schema: JobSchema, signal });
}

export function listBulkJobItems(
  jobId: number,
  { result, cursor }: { result: BulkJobItemResult; cursor?: string },
  signal?: AbortSignal,
) {
  return apiFetch(withQuery(`/api/bulk-jobs/${jobId}/items`, { result, cursor, size: 25 }), {
    cache: "no-store",
    schema: JobItemsSchema,
    signal,
  });
}

/** 저장하지 않고 대상 건수만 센다. */
export function previewBulkJob(request: BulkJobRequest, signal?: AbortSignal) {
  return apiFetch("/api/bulk-jobs/preview", {
    method: "POST",
    body: request,
    cache: "no-store",
    schema: PreviewSchema,
    signal,
  });
}

export function createBulkJob(request: BulkJobRequest, idempotencyKey: string) {
  return apiFetch("/api/bulk-jobs", {
    method: "POST",
    body: request,
    idempotencyKey,
    schema: JobSchema,
  });
}

export function cancelBulkJob(jobId: number) {
  return apiFetch(`/api/bulk-jobs/${jobId}/cancel`, { method: "POST", schema: JobSchema });
}

export function retryBulkJob(jobId: number) {
  return apiFetch(`/api/bulk-jobs/${jobId}/retry`, { method: "POST", schema: JobSchema });
}

const ReassignResultSchema = z.object({ changed: z.number(), unchanged: z.number() });

/** 일괄 작업이 없는 서버에서 쓰는 담당자 변경. 한 건이라도 실패하면 아무것도 바뀌지 않는다. */
export const REASSIGN_MAX_ITEMS = 100;

export function reassignWork(
  request: {
    toMembershipId: number;
    items: Array<{ targetType: "CUSTOMER" | "PROPERTY"; targetId: number; version: number }>;
  },
  idempotencyKey: string,
) {
  return apiFetch("/api/work/reassign", {
    method: "POST",
    body: request,
    idempotencyKey,
    schema: ReassignResultSchema,
  });
}

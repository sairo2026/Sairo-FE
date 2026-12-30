import { z } from "zod";
import { apiFetch, withQuery } from "@/shared/api/client";

export type BulkJobKind =
  "PROPERTY_ACTIVATE" | "PROPERTY_ASSIGN" | "PROPERTY_CATEGORY" | "CUSTOMER_ASSIGN";

const BULK_JOB_KINDS: readonly string[] = [
  "PROPERTY_ACTIVATE",
  "PROPERTY_ASSIGN",
  "PROPERTY_CATEGORY",
  "CUSTOMER_ASSIGN",
] satisfies BulkJobKind[];

export function isBulkJobKind(kind: string): kind is BulkJobKind {
  return BULK_JOB_KINDS.includes(kind);
}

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
  managingMembershipId: z.number().nullish(),
  categoryId: z.number().nullish(),
  /** 담당자가 비어 있는 매물만 채우는 작업인지. 알려 주지 않는 서버에서는 빠져 있다. */
  onlyUnassigned: z.boolean().nullish(),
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

const PropertyStateSchema = z.object({
  version: z.number(),
  registrationStage: z.string(),
  categoryId: z.number(),
  categoryName: z.string(),
  address: z.string().nullish(),
  managingMembershipId: z.number().nullish(),
  managingMemberName: z.string().nullish(),
  deletedAt: z.string().nullish(),
});

const CustomerStateSchema = z.object({
  version: z.number(),
  managingMembershipId: z.number().nullish(),
  deletedAt: z.string().nullish(),
  status: z.string().nullish(),
});

/** 충돌한 대상의 지금 내용. 여기서 읽은 version으로만 새 작업을 만든다. */
export type BulkTargetState = {
  version: number;
  managingMembershipId?: number | null;
  managingMemberName?: string | null;
  registrationStage?: string;
  categoryId?: number;
  categoryName?: string;
  address?: string | null;
  isArchived: boolean;
  isMerged: boolean;
};

export async function fetchBulkTargetState(
  targetType: string,
  targetId: number,
  signal?: AbortSignal,
): Promise<BulkTargetState> {
  if (targetType === "CUSTOMER") {
    const { version, managingMembershipId, deletedAt, status } = await apiFetch(
      `/api/customers/${targetId}`,
      { cache: "no-store", schema: CustomerStateSchema, signal },
    );
    return {
      version,
      managingMembershipId,
      isArchived: Boolean(deletedAt),
      isMerged: status === "MERGED",
    };
  }
  const { deletedAt, ...state } = await apiFetch(`/api/properties/${targetId}`, {
    cache: "no-store",
    schema: PropertyStateSchema,
    signal,
  });
  return { ...state, isArchived: Boolean(deletedAt), isMerged: false };
}

const CategoryListSchema = z.object({
  items: z.array(z.object({ categoryId: z.number(), name: z.string() })),
});

export function listBulkCategories(signal?: AbortSignal) {
  return apiFetch("/api/property-categories", { schema: CategoryListSchema, signal });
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

import { z } from "zod";
import { ApiError } from "@/shared/api/api-error";
import { apiFetch, withQuery } from "@/shared/api/client";

/** 가져온 매물을 서버가 끝까지 활성 등록하는 작업. 화면을 닫아도 이어지고 건수 제한이 없다. */
const BASE = "/api/property-activations";
const id = z.number().int().positive();
const count = z.number().int().nonnegative();
const reasons = z.array(z.object({ reason: z.string(), count })).default([]);

const JobSchema = z.object({
  activationId: id,
  kind: z.string(),
  status: z.string(),
  stopReason: z.string().nullish(),
  sessionId: id.nullish(),
  batchId: id.nullish(),
  files: count,
  finishedFiles: count,
  waitingFiles: count,
  addedFiles: count.default(0),
  // 세는 동안에는 null이다.
  total: count.nullish(),
  processed: count,
  succeeded: count,
  unchanged: count,
  failed: count,
  reasons,
  cancellable: z.boolean(),
  undoable: z.boolean(),
  waitingUntil: z.string().nullish(),
  /** 이미 하고 있던 작업을 돌려받았는지. 그러면 담당자는 처음 시작할 때 정한 값이다. */
  alreadyRunning: z.boolean().default(false),
  managingMembershipId: id.nullish(),
});
export type ActivationJob = z.infer<typeof JobSchema>;

const PreviewSchema = z.object({
  waitingFiles: count,
  total: count,
  ready: count,
  unassigned: count,
  unresolvedManagers: count.default(0),
  managerIssues: reasons,
  reasons,
  suggestedManager: z.object({ membershipId: id, name: z.string() }).nullish(),
  activeActivationId: id.nullish(),
});
export type ActivationPreview = z.infer<typeof PreviewSchema>;

const ItemsSchema = z.object({
  items: z.array(
    z.object({
      propertyId: id,
      name: z.string(),
      result: z.string(),
      reason: z.string().nullish(),
    }),
  ),
  nextCursor: z.string().nullish(),
});
export type ActivationJobItems = z.infer<typeof ItemsSchema>;

/** 묶음 전체이거나 파일 하나. */
export type ActivationScope = { sessionId: number } | { batchId: number };
export type ActivationManagers = {
  /** 담당자가 비어 있던 매물에 넣을 사람. */
  managingMembershipId?: number;
  /** 파일에 적힌 담당자를 찾지 못한 매물에 넣을 사람. 고르지 않으면 임시저장으로 남는다. */
  unresolvedManagerMembershipId?: number;
};

const body = (scope: ActivationScope, managers: ActivationManagers) => ({
  scope:
    "sessionId" in scope
      ? { type: "IMPORT_SESSION", sessionId: scope.sessionId }
      : { type: "IMPORT_BATCH", batchId: scope.batchId },
  ...managers,
});

export const activationJobsKey = (officeId: number | null, scope: ActivationScope) =>
  ["migration", "property-activation-jobs", officeId, scope] as const;

export const isActivationJobActive = (job: Pick<ActivationJob, "status">) =>
  job.status === "WAITING" || job.status === "RUNNING";

/** 이 묶음이나 파일의 가장 최근 작업. 이 기능이 없거나 꺼진 서버면 null, 아직 시작한 적이 없으면 undefined를 담는다. */
export async function fetchLatestActivationJob(
  scope: ActivationScope,
  signal?: AbortSignal,
): Promise<{ job: ActivationJob | undefined } | null> {
  try {
    // 첫 항목만 쓰지만 서버의 목록은 25, 50, 100개만 받는다.
    const list = await apiFetch(withQuery(BASE, { ...scope, page: 0, size: 25 }), {
      cache: "no-store",
      retry: false,
      signal,
      schema: z.object({ items: z.array(JobSchema) }),
    });
    return { job: list.items[0] };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/** 저장하지 않고 대상과 빠질 이유를 센다. */
export function previewActivationJob(scope: ActivationScope, managers: ActivationManagers) {
  return apiFetch(`${BASE}/preview`, {
    method: "POST",
    body: body(scope, managers),
    retry: false,
    schema: PreviewSchema,
  });
}

/** 같은 묶음에서 이미 하고 있으면 새로 만들지 않고 그 작업을 돌려받는다. */
export function startActivationJob(scope: ActivationScope, managers: ActivationManagers) {
  return apiFetch(BASE, {
    method: "POST",
    body: { ...body(scope, managers), afterImport: true },
    retry: false,
    schema: JobSchema,
  });
}

export function changeActivationJob(activationId: number, action: "cancel" | "undo") {
  return apiFetch(`${BASE}/${activationId}/${action}`, {
    method: "POST",
    retry: false,
    schema: JobSchema,
  });
}

export function fetchFailedActivations(
  activationId: number,
  reason: string,
  cursor: string | undefined,
  signal?: AbortSignal,
) {
  return apiFetch(
    withQuery(`${BASE}/${activationId}/items`, { result: "FAILED", reason, cursor, size: 50 }),
    { cache: "no-store", signal, schema: ItemsSchema },
  );
}

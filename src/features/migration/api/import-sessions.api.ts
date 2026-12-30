import { z } from "zod";
import { ApiError, apiFetch, withQuery } from "@/shared/api/client";
import { ImportUploadSchema } from "./import-uploads.api";
import type { ImportUpload } from "./import-uploads.api";
import { ImportBatchItemSchema } from "./wire";

const base = "/api/import-sessions";

const SessionSummarySchema = z.object({
  files: z.number(),
  waitingMapping: z.number(),
  ready: z.number(),
  executing: z.number(),
  completed: z.number(),
  failed: z.number(),
  cancelled: z.number(),
  /** 줄 수는 끝난 파일 기준이다. 도는 중인 파일의 진행은 files[].batch에 있다. */
  rows: z.number(),
  succeededRows: z.number(),
  failedRows: z.number(),
  skippedRows: z.number(),
});
export type ImportSessionSummary = z.infer<typeof SessionSummarySchema>;

const SessionListItemSchema = z.object({
  sessionId: z.number(),
  name: z.string().nullish(),
  /** IDLE 또는 RUNNING. 모르는 값이 와도 화면이 깨지지 않게 문자열로 받는다. */
  status: z.string(),
  /** EXECUTE 또는 RETRY. 끝난 뒤에도 마지막 값이 남고, 한 번도 실행하지 않았으면 null이다. */
  runMode: z.string().nullish(),
  /** 지금 보는 사람이 파일을 더할 수 있는지. 이 값을 보내지 않으면 더해 보고 서버의 답을 따른다. */
  canAddFiles: z.boolean().nullish(),
  stoppedReason: z.string().nullish(),
  stoppedBatchId: z.number().nullish(),
  createdAt: z.string(),
  updatedAt: z.string(),
  summary: SessionSummarySchema,
});
export type ImportSessionListItem = z.infer<typeof SessionListItemSchema>;

const SessionFileSchema = z.object({
  /** 열 연결을 마치기 전이면 null이다. */
  sourceSystem: z.string().nullish(),
  selectedSheetName: z.string().nullish(),
  batch: ImportBatchItemSchema,
});
export type ImportSessionFile = z.infer<typeof SessionFileSchema>;

export const ImportSessionSchema = SessionListItemSchema.extend({
  files: z.array(SessionFileSchema),
  // 큰 파일 올리기 목록. 읽을 수 없는 항목 때문에 묶음 전체를 못 보게 하지 않고 그 항목만 뺀다.
  uploads: z
    .array(z.unknown())
    .nullish()
    .transform((items): ImportUpload[] =>
      (items ?? []).flatMap((item) => {
        const parsed = ImportUploadSchema.safeParse(item);
        return parsed.success ? [parsed.data] : [];
      }),
    ),
});
export type ImportSession = z.infer<typeof ImportSessionSchema>;

const SessionListSchema = z.object({
  items: z.array(SessionListItemSchema),
  page: z.number(),
  size: z.number(),
  hasNext: z.boolean(),
});

const MappingApplySchema = z.object({
  applied: z.array(z.number()),
  skipped: z.array(z.object({ batchId: z.number(), reason: z.string() })),
});
export type MappingApplyResult = z.infer<typeof MappingApplySchema>;

export function listImportSessions(page: number, signal?: AbortSignal) {
  return apiFetch(withQuery(base, { page, size: 25 }), {
    schema: SessionListSchema,
    cache: "no-store",
    signal,
  });
}

export function fetchImportSession(sessionId: number, signal?: AbortSignal) {
  return apiFetch(`${base}/${sessionId}`, {
    schema: ImportSessionSchema,
    cache: "no-store",
    signal,
  });
}

/** 묶음이 열 연결을 마친 파일을 차례대로 실행하는 중이라, 지금 열 연결을 마치면 확인 없이 실행된다. */
export class SessionRunningError extends Error {}

/** 준비된 파일을 차례대로 실행하는 중인지. 다시 처리하는 중이면 새로 준비된 파일은 실행하지 않는다. */
export function runsReadyFiles(session: Pick<ImportSession, "status" | "runMode">): boolean {
  return session.status === "RUNNING" && session.runMode !== "RETRY";
}

/**
 * 열 연결을 저장하기 직전에 묶음이 실행 중이 아닌지 확인한다. 서버는 실행 중인 묶음에서 새로 준비된 파일도
 * 이어서 실행하고, 실행할 파일을 골라 받지 않으므로 화면이 먼저 막는다. 묶음을 받지 않는 서버(404)는 해당하지 않는다.
 */
export async function assertSessionAcceptsMapping(sessionId: number): Promise<void> {
  try {
    if (runsReadyFiles(await fetchImportSession(sessionId))) throw new SessionRunningError();
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return;
    throw error;
  }
}

/** 응답을 못 받았을 때 같은 이름과 같은 키로 다시 부르면 처음 만든 묶음을 돌려받는다. */
export function createImportSession(request: { name: string; idempotencyKey: string }) {
  const { name, idempotencyKey } = request;
  return apiFetch(base, {
    method: "POST",
    body: name ? { name } : {},
    idempotencyKey,
    schema: z.object({ sessionId: z.number().int().positive() }),
  });
}

/** 아직 실행하지 않은 파일을 묶음에서만 뺀다. 올린 파일은 가져오기 이력에 남는다. */
export function removeImportSessionFile(request: { sessionId: number; batchId: number }) {
  return apiFetch(`${base}/${request.sessionId}/files/${request.batchId}`, { method: "DELETE" });
}

export function applyImportSessionMapping(request: { sessionId: number; batchId: number }) {
  return apiFetch(`${base}/${request.sessionId}/mapping`, {
    method: "POST",
    body: { batchId: request.batchId },
    schema: MappingApplySchema,
    timeoutMs: 30_000,
  });
}

export type SessionAction = "execute" | "retry-failed" | "stop";

/**
 * 묶음의 지금 상태를 돌려준다. 응답을 못 받은 실행과 다시 시도는 같은 키로 다시 부른다.
 * 멈추기는 여러 번 눌러도 결과가 같아 키를 받지 않는다.
 */
export function runImportSessionAction(request: {
  sessionId: number;
  action: SessionAction;
  managingMembershipId?: number;
  idempotencyKey?: string;
}) {
  const { managingMembershipId } = request;
  return apiFetch(`${base}/${request.sessionId}/${request.action}`, {
    method: "POST",
    idempotencyKey: request.action === "stop" ? undefined : request.idempotencyKey,
    schema: ImportSessionSchema,
    ...(request.action === "execute"
      ? { body: managingMembershipId === undefined ? {} : { managingMembershipId } }
      : {}),
  });
}

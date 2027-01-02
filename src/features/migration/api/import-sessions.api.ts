import { z } from "zod";
import { ApiError, apiFetch, withQuery } from "@/shared/api/client";
import { ImportUploadSchema } from "./import-uploads.api";
import type { ImportUpload } from "./import-uploads.api";
import { SESSION_MAX_FILES } from "../model/labels";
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
  /** 실행할 때마다 달라지는 값. 멈추기가 사용자가 본 실행에만 걸리게 한다. 이전 서버는 보내지 않는다. */
  runGeneration: z.number().nullish(),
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
  /** 묶음 하나에 넣고 한 번에 실행할 수 있는 파일 수. 보내지 않는 서버는 200개다. */
  sessionMaxFiles: z
    .number()
    .int()
    .positive()
    .nullish()
    .transform((value) => value ?? SESSION_MAX_FILES),
  /** 파일이 더 있으면 다음 쪽을 읽을 때 붙일 값. */
  nextFileAfter: z.number().nullish(),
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

/** 이보다 많은 쪽이 오면 서버의 이어 읽기가 끝나지 않는 것으로 본다. */
const MAX_FILE_PAGES = 100;

/**
 * 묶음과 파일을 모두 읽는다. 파일은 서버가 나누어 준다. 일부만 읽은 목록으로는 실행할 파일을 세지 않으므로,
 * 읽는 사이 묶음이 바뀌었으면 처음부터 다시 읽고, 그래도 맞지 않으면 실패로 둔다.
 */
export async function fetchImportSession(
  sessionId: number,
  signal?: AbortSignal,
): Promise<ImportSession> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const session = await completeImportSession(await readPage(sessionId, null, signal), signal);
    if (session) return session;
  }
  throw new Error("묶음의 파일 목록을 끝까지 읽지 못했습니다.");
}

function readPage(sessionId: number, fileAfter: number | null, signal?: AbortSignal) {
  return apiFetch(withQuery(`${base}/${sessionId}`, fileAfter === null ? {} : { fileAfter }), {
    schema: ImportSessionSchema,
    cache: "no-store",
    signal,
  });
}

/** 서버가 알린 파일 수만큼 겹치지 않게 모두 왔는지. */
export function hasEveryFile(session: ImportSession): boolean {
  const ids = new Set(session.files.map(({ batch }) => batch.batchId));
  return ids.size === session.files.length && ids.size === session.summary.files;
}

/** 첫 쪽에 이어 남은 파일을 붙인다. 읽는 사이 묶음이 바뀌었거나 빠진 파일이 있으면 null이다. */
async function completeImportSession(
  first: ImportSession,
  signal?: AbortSignal,
): Promise<ImportSession | null> {
  const files = [...first.files];
  let after = first.nextFileAfter ?? null;
  for (let page = 1; after !== null; page += 1) {
    if (page > MAX_FILE_PAGES) return null;
    const next = await readPage(first.sessionId, after, signal);
    // 실행 중에는 파일마다 시각이 바뀐다. 그때는 실행할 파일을 세지 않으므로 파일 수만 맞춘다.
    const moved = first.status !== "RUNNING" && next.updatedAt !== first.updatedAt;
    if (
      moved ||
      next.sessionId !== first.sessionId ||
      next.status !== first.status ||
      next.summary.files !== first.summary.files
    ) {
      return null;
    }
    files.push(...next.files);
    const following = next.nextFileAfter ?? null;
    if (following !== null && following <= after) return null;
    after = following;
  }
  const session = { ...first, files, nextFileAfter: null };
  return hasEveryFile(session) ? session : null;
}

/** 묶음이 확인받은 파일을 차례대로 실행하는 중이라, 지금 열 연결을 바꾸면 그 파일부터 실행이 멈출 수 있다. */
export class SessionRunningError extends Error {}

/** 확인받은 파일을 차례대로 실행하는 중인지. 다시 처리하는 중이면 열 연결을 바꿀 수 있는 파일은 목록에 없다. */
export function runsReadyFiles(session: Pick<ImportSession, "status" | "runMode">): boolean {
  return session.status === "RUNNING" && session.runMode !== "RETRY";
}

/**
 * 열 연결을 저장하기 직전에 묶음이 실행 중이 아닌지 확인한다. 실행할 파일이 도중에 바뀌면 서버는 그 파일부터
 * 멈추는데, 이 파일이 실행 목록에 있는지는 알려 주지 않으므로 화면이 먼저 막는다. 묶음을 받지 않는 서버(404)는 해당하지 않는다.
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

/** 사용자가 확인한 파일과 그때 화면에 보인 버전. 서버는 이 목록만 실행하고 하나라도 다르면 모두 실행하지 않는다. */
export type ConfirmedFile = { batchId: number; version: number };

export type RunAction = "execute" | "retry-failed";
export type SessionAction = RunAction | "stop";

/** 묶음의 지금 상태를 돌려준다. 응답을 못 받았으면 같은 목록과 같은 키로 다시 부른다. */
export function runImportSession(request: {
  sessionId: number;
  action: RunAction;
  files: ConfirmedFile[];
  managingMembershipId?: number;
  idempotencyKey: string;
}) {
  const { sessionId, action, files, managingMembershipId, idempotencyKey } = request;
  return apiFetch(`${base}/${sessionId}/${action}`, {
    method: "POST",
    idempotencyKey,
    schema: ImportSessionSchema,
    body: { ...(managingMembershipId === undefined ? {} : { managingMembershipId }), files },
  });
}

/**
 * 다음 파일부터 멈춘다. 여러 번 눌러도 결과가 같아 키를 받지 않는다.
 * runGeneration은 누른 때 화면에 보이던 값이다. 그사이 시작한 다른 실행은 서버가 409로 거절하고 계속한다.
 */
export function stopImportSession(request: { sessionId: number; runGeneration?: number | null }) {
  const { sessionId, runGeneration } = request;
  return apiFetch(`${base}/${sessionId}/stop`, {
    method: "POST",
    schema: ImportSessionSchema,
    ...(runGeneration === null || runGeneration === undefined ? {} : { body: { runGeneration } }),
  });
}

const ChangedFileSchema = z.object({ batchId: z.number(), reason: z.string() });
export type ChangedFile = z.infer<typeof ChangedFileSchema>;

/** 서버가 409로 알려 준, 확인한 것과 달라진 파일. 읽을 수 없는 항목은 뺀다. */
export function changedFilesOf(error: unknown): ChangedFile[] {
  if (!(error instanceof ApiError) || error.status !== 409) return [];
  return (error.details.changedFiles ?? []).flatMap((item) => {
    const parsed = ChangedFileSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

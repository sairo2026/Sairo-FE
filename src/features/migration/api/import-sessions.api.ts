import { z } from "zod";
import { apiFetch, withQuery } from "@/shared/api/client";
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

export function createImportSession(name: string) {
  return apiFetch(base, {
    method: "POST",
    body: name ? { name } : {},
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

/** 응답 본문은 쓰지 않는다. 실행 상태는 부른 뒤 묶음을 다시 읽어 확인한다. */
export function runImportSessionAction(request: {
  sessionId: number;
  action: SessionAction;
  managingMembershipId?: number;
}) {
  const { managingMembershipId } = request;
  return apiFetch(`${base}/${request.sessionId}/${request.action}`, {
    method: "POST",
    ...(request.action === "execute"
      ? { body: managingMembershipId === undefined ? {} : { managingMembershipId } }
      : {}),
  });
}

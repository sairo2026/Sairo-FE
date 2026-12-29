import { http, HttpResponse } from "msw";
import type { ImportUpload } from "@/features/migration/api/import-uploads.api";
import { errorResponse, mockErrors } from "../error-responses";
import {
  advanceExecution,
  buildMockBatch,
  denied,
  findBatch,
  isRetryable,
  migrationState,
  toListItem,
} from "./migration";
import type { MockBatch } from "./migration";

const NOW = "2026-12-29T18:00:00+09:00";
const TARGET_ORDER = ["CUSTOMER", "PROPERTY", "CONTRACT"];
const EDITABLE = ["UPLOADED", "MAPPING", "PREVIEW"];

type MockSession = {
  sessionId: number;
  name: string | null;
  status: "IDLE" | "RUNNING";
  stoppedReason: string | null;
  stoppedBatchId: number | null;
  batchIds: number[];
};

type MockUpload = ImportUpload & { sha256: string; ticks: number };

type ImportSessionState = {
  sessions: MockSession[];
  uploads: MockUpload[];
  nextSessionId: number;
  nextUploadId: number;
  /** 머리글이 다르다고 볼 파일 이름. 열 연결 적용에서 빠진다. */
  mismatchedHeaders: string[];
};

function initialState(): ImportSessionState {
  return { sessions: [], uploads: [], nextSessionId: 7, nextUploadId: 31, mismatchedHeaders: [] };
}

export const importSessionState: ImportSessionState = initialState();

export function resetImportSessionState() {
  Object.assign(importSessionState, initialState());
}

/** 묶음·큰 파일 올리기·실행 상태를 모두 주는 새 서버로 바꾼다. */
export function enableMockImportSessions() {
  migrationState.sessions = true;
  migrationState.liveStatus = true;
  migrationState.monthlyLimitUnlimited = true;
  migrationState.largeUpload = {
    partBytes: 3 * 1024 * 1024,
    maxBytes: 200 * 1024 * 1024,
    maxRows: 1_000_000,
    extensions: ["csv", "xlsx"],
  };
}

export function addMockSession(overrides: Partial<MockSession> = {}): MockSession {
  const session: MockSession = {
    sessionId: importSessionState.nextSessionId,
    name: null,
    status: "IDLE",
    stoppedReason: null,
    stoppedBatchId: null,
    batchIds: [],
    ...overrides,
  };
  importSessionState.nextSessionId = session.sessionId + 1;
  importSessionState.sessions.unshift(session);
  return session;
}

/** 묶음에 파일을 넣는다. mapped면 열 연결을 마친 파일이다. */
export function addMockSessionFile(
  session: MockSession,
  overrides: Parameters<typeof buildMockBatch>[0] = {},
  mapped = false,
): MockBatch {
  const batch = buildMockBatch({ batchId: migrationState.nextBatchId, ...overrides });
  migrationState.nextBatchId = Math.max(migrationState.nextBatchId, batch.detail.batchId) + 1;
  batch.mappingSaved = mapped;
  if (mapped && batch.detail.status === "UPLOADED") batch.detail.status = "MAPPING";
  migrationState.batches.unshift(batch);
  session.batchIds.push(batch.detail.batchId);
  return batch;
}

export function addMockUpload(overrides: Partial<MockUpload> = {}): MockUpload {
  const upload: MockUpload = {
    uploadId: importSessionState.nextUploadId,
    sessionId: 7,
    fileName: "고객.csv",
    targetType: "CUSTOMER",
    status: "UPLOADING",
    size: 7 * 1024 * 1024,
    partBytes: 3 * 1024 * 1024,
    partCount: 3,
    receivedParts: [],
    totalRows: null,
    totalFiles: null,
    createdFiles: 0,
    createdRows: 0,
    failureCode: null,
    retryable: false,
    expiresAt: "2026-12-30T18:00:00+09:00",
    sha256: "",
    ticks: 0,
    ...overrides,
  };
  importSessionState.nextUploadId = upload.uploadId + 1;
  importSessionState.uploads.push(upload);
  return upload;
}

function filesOf(session: MockSession): MockBatch[] {
  return session.batchIds.flatMap((id) => findBatch(String(id)) ?? []);
}

function isReady(batch: MockBatch): boolean {
  return EDITABLE.includes(batch.detail.status) && batch.mappingSaved;
}

function start(batch: MockBatch, unprocessed = migrationState.previewRowCount) {
  const total = migrationState.previewRowCount;
  batch.detail.status = "EXECUTING";
  batch.detail.counts = {
    total,
    succeeded: total - unprocessed,
    failed: 0,
    skippedDuplicate: 0,
    unprocessed,
  };
  batch.executeTicks = 0;
  batch.detail.version += 1;
}

function startNext(session: MockSession) {
  const next = filesOf(session)
    .filter(isReady)
    .sort(
      (a, b) =>
        TARGET_ORDER.indexOf(a.detail.targetType) - TARGET_ORDER.indexOf(b.detail.targetType),
    )[0];
  if (next) start(next);
  else session.status = "IDLE";
}

/** 묶음을 읽을 때마다 도는 파일을 조금씩 진행시키고, 끝나면 다음 파일로 넘어간다. */
function advance(session: MockSession) {
  const executing = filesOf(session).find(({ detail }) => detail.status === "EXECUTING");
  if (executing) advanceExecution(executing);
  else if (session.status === "RUNNING") startNext(session);
}

function advanceUpload(upload: MockUpload) {
  if (upload.status !== "SPLITTING") return;
  upload.ticks += 1;
  if (upload.ticks < 2) return;
  const session = importSessionState.sessions.find((item) => item.sessionId === upload.sessionId);
  const stem = upload.fileName.replace(/\.[^.]+$/, "");
  upload.totalRows = 15_000;
  upload.totalFiles = 2;
  upload.createdFiles = 2;
  upload.createdRows = 15_000;
  upload.status = "COMPLETED";
  upload.expiresAt = null;
  if (!session) return;
  for (const [range, rowCount] of [
    ["2-10001행", 10_000],
    ["10002-15001행", 5_000],
  ] as const) {
    addMockSessionFile(session, {
      fileName: `${stem} ${range}.csv`,
      targetType: upload.targetType,
      rowCount,
    });
  }
}

function toUpload(upload: MockUpload): ImportUpload {
  const body: Partial<MockUpload> = { ...upload };
  delete body.sha256;
  delete body.ticks;
  return body as ImportUpload;
}

function toSession(session: MockSession) {
  const files = filesOf(session);
  const count = (...statuses: string[]) =>
    files.filter(({ detail }) => statuses.includes(detail.status)).length;
  const finished = files.filter(({ detail }) => ["COMPLETED", "FAILED"].includes(detail.status));
  const sum = (key: "total" | "succeeded" | "failed" | "skippedDuplicate") =>
    finished.reduce((total, { detail }) => total + (detail.counts?.[key] ?? 0), 0);
  return {
    sessionId: session.sessionId,
    name: session.name,
    status: session.status,
    runMode: "EXECUTE",
    stoppedReason: session.stoppedReason,
    stoppedBatchId: session.stoppedBatchId,
    createdAt: NOW,
    updatedAt: NOW,
    summary: {
      files: files.length,
      waitingMapping: files.filter(
        (batch) => EDITABLE.includes(batch.detail.status) && !batch.mappingSaved,
      ).length,
      ready: files.filter(isReady).length,
      executing: count("EXECUTING"),
      completed: count("COMPLETED"),
      failed: count("FAILED"),
      cancelled: count("CANCELLED"),
      rows: sum("total"),
      succeededRows: sum("succeeded"),
      failedRows: sum("failed"),
      skippedRows: sum("skippedDuplicate"),
    },
  };
}

function findSession(id: string | readonly string[] | undefined) {
  return importSessionState.sessions.find((item) => String(item.sessionId) === String(id));
}

function findUpload(id: string | readonly string[] | undefined) {
  return importSessionState.uploads.find((item) => String(item.uploadId) === String(id));
}

/** 권한과 기능이 없으면 그 응답을, 쓸 수 있으면 null을 돌려준다. */
function unavailable() {
  return denied() ?? (migrationState.sessions ? null : mockErrors.notFound());
}

function conflict() {
  return errorResponse(409, "INVALID_TRANSITION", "지금 상태에서는 할 수 없습니다.");
}

export const importSessionHandlers = [
  http.get("/api/import-sessions", ({ request }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const url = new URL(request.url);
    const page = Number(url.searchParams.get("page") ?? 0);
    const size = Number(url.searchParams.get("size") ?? 25);
    const all = importSessionState.sessions;
    return HttpResponse.json({
      items: all.slice(page * size, (page + 1) * size).map(toSession),
      page,
      size,
      hasNext: all.length > (page + 1) * size,
    });
  }),

  http.post("/api/import-sessions", async ({ request }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const { name } = (await request.json()) as { name?: string };
    const session = addMockSession({ name: name ?? null });
    return HttpResponse.json({ ...toSession(session), files: [], uploads: [] }, { status: 201 });
  }),

  http.get("/api/import-sessions/:sessionId", ({ params }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const session = findSession(params.sessionId);
    if (!session) return mockErrors.notFound();
    advance(session);
    return HttpResponse.json({
      ...toSession(session),
      files: filesOf(session).map((batch) => ({
        sourceSystem: batch.mappingSaved ? "샘플원장" : null,
        selectedSheetName: batch.selectedSheetName,
        batch: toListItem(batch),
      })),
      uploads: importSessionState.uploads
        .filter(({ sessionId }) => sessionId === session.sessionId)
        .map(toUpload),
    });
  }),

  http.delete("/api/import-sessions/:sessionId/files/:batchId", ({ params }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const session = findSession(params.sessionId);
    const batch = findBatch(params.batchId);
    if (!session || !batch) return mockErrors.notFound();
    if (!EDITABLE.includes(batch.detail.status)) return conflict();
    session.batchIds = session.batchIds.filter((id) => id !== batch.detail.batchId);
    return new HttpResponse(null, { status: 204 });
  }),

  http.post("/api/import-sessions/:sessionId/mapping", async ({ params, request }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const session = findSession(params.sessionId);
    const { batchId } = (await request.json()) as { batchId: number };
    const source = findBatch(String(batchId));
    if (!session || !source) return mockErrors.notFound();
    const applied: number[] = [];
    const skipped: Array<{ batchId: number; reason: string }> = [];
    for (const batch of filesOf(session)) {
      if (batch === source) continue;
      const reason =
        batch.detail.targetType !== source.detail.targetType
          ? "TYPE_MISMATCH"
          : !EDITABLE.includes(batch.detail.status)
            ? "NOT_EDITABLE"
            : importSessionState.mismatchedHeaders.includes(batch.detail.fileName)
              ? "HEADER_MISMATCH"
              : null;
      if (reason) {
        skipped.push({ batchId: batch.detail.batchId, reason });
        continue;
      }
      batch.mappingSaved = true;
      batch.mapping = source.mapping;
      batch.detail.status = "MAPPING";
      batch.detail.version += 1;
      applied.push(batch.detail.batchId);
    }
    return HttpResponse.json({ applied, skipped });
  }),

  http.post("/api/import-sessions/:sessionId/execute", ({ params }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const session = findSession(params.sessionId);
    if (!session) return mockErrors.notFound();
    if (session.status === "RUNNING" || !filesOf(session).some(isReady)) return conflict();
    session.status = "RUNNING";
    session.stoppedReason = null;
    session.stoppedBatchId = null;
    startNext(session);
    return HttpResponse.json(toSession(session));
  }),

  http.post("/api/import-sessions/:sessionId/retry-failed", ({ params }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const session = findSession(params.sessionId);
    if (!session) return mockErrors.notFound();
    const targets = filesOf(session).filter(isRetryable);
    if (session.status === "RUNNING" || targets.length === 0) return conflict();
    for (const batch of targets) {
      const counts = batch.detail.counts;
      if (!counts) continue;
      batch.detail.counts = {
        ...counts,
        succeeded: counts.succeeded + counts.failed + counts.unprocessed,
        failed: 0,
        unprocessed: 0,
      };
      batch.failedRows = [];
      batch.detail.status = "COMPLETED";
      batch.detail.failureReason = null;
      batch.detail.version += 1;
    }
    return HttpResponse.json(toSession(session));
  }),

  http.post("/api/import-sessions/:sessionId/stop", ({ params }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const session = findSession(params.sessionId);
    if (!session) return mockErrors.notFound();
    if (session.status !== "RUNNING") return conflict();
    session.status = "IDLE";
    session.stoppedReason = "STOPPED";
    return HttpResponse.json(toSession(session));
  }),

  http.post("/api/import-batches", async ({ request }) => {
    const sessionId = new URL(request.url).searchParams.get("sessionId");
    // 묶음이 아닌 지금의 업로드는 원래 처리기가 받는다.
    if (sessionId === null) return undefined;
    const blocked = unavailable();
    if (blocked) return blocked;
    const session = findSession(sessionId);
    if (!session) return mockErrors.notFound();
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    const batch = addMockSessionFile(session, {
      fileName: file && typeof file !== "string" ? file.name : "업로드한 파일.csv",
      targetType: String(form?.get("targetType") ?? "CUSTOMER"),
    });
    const { detail } = batch;
    return HttpResponse.json(
      {
        batchId: detail.batchId,
        status: detail.status,
        fileName: detail.fileName,
        sheets: batch.sheets,
        selectedSheetName: batch.selectedSheetName,
        officeId: 12,
        createdAt: detail.createdAt,
        updatedAt: detail.updatedAt,
        version: detail.version,
      },
      { status: 201 },
    );
  }),

  http.post("/api/import-uploads", async ({ request }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const limits = migrationState.largeUpload;
    if (!limits) return mockErrors.notFound();
    const body = (await request.json()) as {
      fileName: string;
      size: number;
      sha256: string;
      targetType: string;
      sessionId?: number;
    };
    if (body.size > limits.maxBytes) {
      return errorResponse(413, "FILE_TOO_LARGE", "파일이 너무 큽니다.");
    }
    if (!/^[0-9a-f]{64}$/.test(body.sha256)) return mockErrors.validation([]);
    const ongoing = importSessionState.uploads.find(
      (item) =>
        ["UPLOADING", "SPLITTING"].includes(item.status) &&
        item.sha256 === body.sha256 &&
        item.size === body.size &&
        item.targetType === body.targetType,
    );
    if (ongoing) return HttpResponse.json(toUpload(ongoing), { status: 201 });
    if (
      importSessionState.uploads.filter(({ status }) => ["UPLOADING", "SPLITTING"].includes(status))
        .length >= 2
    ) {
      return mockErrors.rateLimited(60);
    }
    const upload = addMockUpload({
      sessionId: body.sessionId ?? addMockSession().sessionId,
      fileName: body.fileName,
      targetType: body.targetType,
      size: body.size,
      sha256: body.sha256,
      partBytes: limits.partBytes,
      partCount: Math.ceil(body.size / limits.partBytes),
    });
    return HttpResponse.json(toUpload(upload), { status: 201 });
  }),

  http.get("/api/import-uploads/:uploadId", ({ params }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const upload = findUpload(params.uploadId);
    if (!upload) return mockErrors.notFound();
    advanceUpload(upload);
    return HttpResponse.json(toUpload(upload));
  }),

  http.put("/api/import-uploads/:uploadId/parts/:index", ({ params }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const upload = findUpload(params.uploadId);
    if (!upload) return mockErrors.notFound();
    const index = Number(params.index);
    if (upload.status !== "UPLOADING") return conflict();
    if (!Number.isInteger(index) || index < 0 || index >= upload.partCount) {
      return mockErrors.validation([]);
    }
    if (!upload.receivedParts.includes(index)) upload.receivedParts.push(index);
    return new HttpResponse(null, { status: 204 });
  }),

  http.post("/api/import-uploads/:uploadId/complete", ({ params }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const upload = findUpload(params.uploadId);
    if (!upload) return mockErrors.notFound();
    if (upload.status === "UPLOADING" || (upload.status === "FAILED" && upload.retryable)) {
      if (upload.receivedParts.length < upload.partCount) return conflict();
      upload.status = "SPLITTING";
      upload.failureCode = null;
      upload.retryable = false;
      upload.ticks = 0;
    }
    return HttpResponse.json(toUpload(upload));
  }),

  http.delete("/api/import-uploads/:uploadId", ({ params }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const upload = findUpload(params.uploadId);
    if (!upload) return mockErrors.notFound();
    if (upload.status === "COMPLETED") return conflict();
    upload.status = "CANCELLED";
    upload.expiresAt = null;
    return new HttpResponse(null, { status: 204 });
  }),
];

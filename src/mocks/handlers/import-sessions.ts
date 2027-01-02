import { http, HttpResponse } from "msw";
import type { ImportUpload } from "@/features/migration/api/import-uploads.api";
import { errorResponse, mockErrors } from "../error-responses";
import {
  advanceExecution,
  buildMockBatch,
  denied,
  findBatch,
  isManaged,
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
  runMode: "EXECUTE" | "RETRY" | null;
  /** 실행을 시작할 때마다 1씩 오른다. null이면 이 값을 모르는 이전 서버다. */
  runGeneration: number | null;
  /** 지금 보는 사람이 만든 묶음인지. */
  mine: boolean;
  updates: number;
  stoppedReason: string | null;
  stoppedBatchId: number | null;
  batchIds: number[];
  /** 확인받아 실행하는 목록에서 아직 시작하지 않은 파일. 시험이 상태만 바꿨으면 null이고 준비된 파일을 모두 실행한다. */
  runFiles: FileVersion[] | null;
};

type FileVersion = { batchId: number; version: number };

type MockUpload = ImportUpload & {
  receivedParts: number[];
  sha256: string;
  ticks: number;
  /** 자료가 든 시트. 비어 있으면 시트가 하나인 파일로 본다. */
  filledSheets: string[];
};

type ImportSessionState = {
  sessions: MockSession[];
  uploads: MockUpload[];
  nextSessionId: number;
  nextUploadId: number;
  /** 머리글이 다르다고 볼 파일 이름. 열 연결 적용에서 빠진다. */
  mismatchedHeaders: string[];
  /** 받은 Idempotency-Key와 그때의 내용, 만든 묶음이나 올리기의 번호. */
  receipts: Map<string, { content: string; id: number }>;
  /** 요청은 처리하고 응답만 잃게 할 횟수. */
  lostResponses: number;
  /** 큰 파일의 상태를 몇 번 읽으면 나누기가 끝나는지. Infinity면 시험이 바꿀 때까지 나누는 중이다. */
  splitReads: number;
};

function initialState(): ImportSessionState {
  return {
    sessions: [],
    uploads: [],
    nextSessionId: 7,
    nextUploadId: 31,
    mismatchedHeaders: [],
    receipts: new Map(),
    lostResponses: 0,
    splitReads: 2,
  };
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
    maxBytes: 50 * 1024 * 1024,
    maxRows: 1_000_000,
    extensions: ["csv", "xlsx"],
  };
}

export function addMockSession(overrides: Partial<MockSession> = {}): MockSession {
  const session: MockSession = {
    sessionId: importSessionState.nextSessionId,
    name: null,
    status: "IDLE",
    runMode: null,
    runGeneration: 0,
    mine: true,
    updates: 0,
    stoppedReason: null,
    stoppedBatchId: null,
    batchIds: [],
    runFiles: null,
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
  batch.detail.sessionId = session.sessionId;
  if (mapped && batch.detail.status === "UPLOADED") batch.detail.status = "MAPPING";
  migrationState.batches.unshift(batch);
  session.batchIds.push(batch.detail.batchId);
  return batch;
}

/** 이름에 "여러시트"가 든 큰 파일에 있다고 볼 시트. */
export const MOCK_FILLED_SHEETS = ["고객", "예전 고객 자료 보관용으로 따로 옮겨 둔 아주 긴 시트"];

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
    selectedSheetName: null,
    sheetNames: null,
    sha256: "",
    ticks: 0,
    filledSheets: [],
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
  return EDITABLE.includes(batch.detail.status) && batch.mappingSaved && !isManaged(batch);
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

const typeOrder = (batch: MockBatch | undefined) =>
  TARGET_ORDER.indexOf(batch?.detail.targetType ?? "");

/** 확인받은 목록의 다음 파일을 시작한다. 확인한 뒤 바뀌었거나 묶음에서 빠졌으면 저장하지 않고 거기서 멈춘다. */
function startNext(session: MockSession) {
  const list =
    session.runFiles ??
    filesOf(session)
      .filter(isReady)
      .map(({ detail }) => ({ batchId: detail.batchId, version: detail.version }));
  const [next, ...rest] = [...list].sort(
    (a, b) =>
      typeOrder(findBatch(String(a.batchId))) - typeOrder(findBatch(String(b.batchId))) ||
      a.batchId - b.batchId,
  );
  if (!next) {
    session.status = "IDLE";
    session.runFiles = null;
    return;
  }
  const batch = filesOf(session).find(({ detail }) => detail.batchId === next.batchId);
  if (!batch || batch.detail.version !== next.version || !isReady(batch)) {
    session.status = "IDLE";
    session.runFiles = null;
    session.stoppedReason = "FILE_CHANGED";
    session.stoppedBatchId = next.batchId;
    session.updates += 1;
    return;
  }
  if (session.runFiles) session.runFiles = rest;
  start(batch);
}

/** 묶음을 읽을 때마다 도는 파일을 조금씩 진행시키고, 끝나면 다음 파일로 넘어간다. */
function advance(session: MockSession) {
  const executing = filesOf(session).find(({ detail }) => detail.status === "EXECUTING");
  if (executing) advanceExecution(executing);
  else if (session.status === "RUNNING") startNext(session);
}

const chosenSheet = (upload: MockUpload) => upload.selectedSheetName ?? "";

function advanceUpload(upload: MockUpload) {
  if (upload.status !== "SPLITTING") return;
  upload.ticks += 1;
  if (upload.ticks < importSessionState.splitReads) return;
  if (upload.filledSheets.length > 1 && !upload.filledSheets.includes(chosenSheet(upload))) {
    upload.status = "FAILED";
    upload.failureCode = "SHEET_REQUIRED";
    upload.retryable = true;
    upload.sheetNames = upload.filledSheets;
    return;
  }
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
  delete body.filledSheets;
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
    runMode: session.runMode,
    ...(session.runGeneration === null ? {} : { runGeneration: session.runGeneration }),
    canAddFiles: session.mine && files.length < 200,
    stoppedReason: session.stoppedReason,
    stoppedBatchId: session.stoppedBatchId,
    createdAt: NOW,
    updatedAt: new Date(new Date(NOW).getTime() + session.updates * 1000).toISOString(),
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

/** 묶음을 진행시키지 않고 지금 상태 그대로의 응답을 만든다. */
export function mockSessionDetail(session: MockSession) {
  return {
    ...toSession(session),
    files: filesOf(session).map((batch) => ({
      sourceSystem: batch.mappingSaved ? "샘플원장" : null,
      selectedSheetName: batch.selectedSheetName,
      batch: toListItem(batch),
    })),
    // 묶음 응답의 목록에는 받은 조각을 넣지 않는다.
    uploads: importSessionState.uploads
      .filter(({ sessionId }) => sessionId === session.sessionId)
      .slice(-20)
      .map((upload) => ({ ...toUpload(upload), receivedParts: undefined })),
  };
}

/** 같은 키로 받은 요청이면 처음 만든 것의 번호를, 처음 받은 키면 null을, 내용이 다르면 400을 돌려준다. */
function replay(
  request: Request,
  content: unknown,
): number | ReturnType<typeof errorResponse> | null {
  const key = request.headers.get("Idempotency-Key");
  const receipt = key ? importSessionState.receipts.get(key) : undefined;
  if (!receipt) return null;
  return receipt.content === JSON.stringify(content)
    ? receipt.id
    : mockErrors.validation([
        { field: "Idempotency-Key", code: "NOT_ALLOWED", message: "다른 내용에 쓴 번호입니다." },
      ]);
}

function remember(request: Request, content: unknown, id: number) {
  const key = request.headers.get("Idempotency-Key");
  if (key) importSessionState.receipts.set(key, { content: JSON.stringify(content), id });
}

/** 요청을 처리한 뒤 돌려주는 응답. lostResponses가 남아 있으면 응답이 닿지 않은 것처럼 끊는다. */
function answer(body: Record<string, unknown>, status = 200) {
  if (importSessionState.lostResponses > 0) {
    importSessionState.lostResponses -= 1;
    return HttpResponse.error();
  }
  return HttpResponse.json(body, { status });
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

const isPositive = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) > 0;

/** 실행할 파일 목록을 읽는다. 없거나 잘못됐으면 어느 칸이 틀렸는지 400으로 돌려준다. */
async function readRunFiles(
  request: Request,
): Promise<{ files: FileVersion[]; managingMembershipId: number | null } | Response> {
  const text = await request.text();
  const body = (text ? JSON.parse(text) : {}) as {
    files?: Array<Partial<FileVersion> | null> | null;
    managingMembershipId?: number;
  };
  const invalid = (field: string, code: string) =>
    mockErrors.validation([{ field, code, message: "파일 목록을 확인해 주세요." }]);
  if (!body.files?.length) return invalid("files", "REQUIRED");
  if (body.files.length > 200) return invalid("files", "OUT_OF_RANGE");
  const files: FileVersion[] = [];
  for (const file of body.files) {
    const batchId = file?.batchId;
    const version = file?.version;
    if (!isPositive(batchId) || files.some((known) => known.batchId === batchId)) {
      return invalid("files[].batchId", "INVALID_VALUE");
    }
    if (!isPositive(version)) return invalid("files[].version", "INVALID_VALUE");
    files.push({ batchId, version });
  }
  return {
    files: files.sort((a, b) => a.batchId - b.batchId),
    managingMembershipId: body.managingMembershipId ?? null,
  };
}

/** 목록이 묶음의 지금 상태와 다르면 그 응답을, 모두 맞으면 null을 돌려준다. */
function refuseFiles(
  session: MockSession,
  files: FileVersion[],
  isRunnable: (batch: MockBatch) => boolean,
) {
  if (session.status === "RUNNING") return conflict();
  const inSession = new Map(filesOf(session).map((batch) => [batch.detail.batchId, batch]));
  if (files.some(({ batchId }) => !inSession.has(batchId))) return mockErrors.notFound();
  const changedFiles = files.flatMap(({ batchId, version }) => {
    const batch = inSession.get(batchId);
    if (batch?.detail.version !== version) return [{ batchId, reason: "VERSION_CHANGED" }];
    return isRunnable(batch) ? [] : [{ batchId, reason: "NOT_RUNNABLE" }];
  });
  if (changedFiles.length === 0) return null;
  const versionChanged = changedFiles.some(({ reason }) => reason === "VERSION_CHANGED");
  return errorResponse(
    409,
    versionChanged ? "VERSION_CONFLICT" : "INVALID_TRANSITION",
    "확인한 파일이 바뀌었습니다.",
    { changedFiles },
  );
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
    const content = ["create", name ?? null];
    const first = replay(request, content);
    if (first instanceof Response) return first;
    const session = findSession(String(first)) ?? addMockSession({ name: name ?? null });
    remember(request, content, session.sessionId);
    return answer(mockSessionDetail(session), 201);
  }),

  http.get("/api/import-sessions/:sessionId", ({ params }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const session = findSession(params.sessionId);
    if (!session) return mockErrors.notFound();
    advance(session);
    return HttpResponse.json(mockSessionDetail(session));
  }),

  http.delete("/api/import-sessions/:sessionId/files/:batchId", ({ params }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const session = findSession(params.sessionId);
    const batch = findBatch(params.batchId);
    if (!session || !batch) return mockErrors.notFound();
    if (!EDITABLE.includes(batch.detail.status)) return conflict();
    session.batchIds = session.batchIds.filter((id) => id !== batch.detail.batchId);
    batch.detail.sessionId = null;
    batch.detail.version += 1;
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

  http.post("/api/import-sessions/:sessionId/execute", async ({ params, request }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const session = findSession(params.sessionId);
    if (!session) return mockErrors.notFound();
    const body = await readRunFiles(request);
    if (body instanceof Response) return body;
    const content = ["execute", session.sessionId, body];
    const first = replay(request, content);
    if (first instanceof Response) return first;
    if (first !== null) return HttpResponse.json(mockSessionDetail(session));
    const refused = refuseFiles(session, body.files, isReady);
    if (refused) return refused;
    remember(request, content, session.sessionId);
    session.status = "RUNNING";
    session.runMode = "EXECUTE";
    if (session.runGeneration !== null) session.runGeneration += 1;
    session.runFiles = body.files;
    session.updates += 1;
    session.stoppedReason = null;
    session.stoppedBatchId = null;
    startNext(session);
    return answer(mockSessionDetail(session));
  }),

  http.post("/api/import-sessions/:sessionId/retry-failed", async ({ params, request }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const session = findSession(params.sessionId);
    if (!session) return mockErrors.notFound();
    const body = await readRunFiles(request);
    if (body instanceof Response) return body;
    const content = ["retry-failed", session.sessionId, body.files];
    const first = replay(request, content);
    if (first instanceof Response) return first;
    if (first !== null) return HttpResponse.json(mockSessionDetail(session));
    const refused = refuseFiles(session, body.files, isRetryable);
    if (refused) return refused;
    const targets = filesOf(session).filter(({ detail }) =>
      body.files.some(({ batchId }) => batchId === detail.batchId),
    );
    remember(request, content, session.sessionId);
    session.runMode = "RETRY";
    if (session.runGeneration !== null) session.runGeneration += 1;
    session.updates += 1;
    session.stoppedReason = null;
    session.stoppedBatchId = null;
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
    return answer(mockSessionDetail(session));
  }),

  http.post("/api/import-sessions/:sessionId/stop", async ({ params, request }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const session = findSession(params.sessionId);
    if (!session) return mockErrors.notFound();
    if (session.status !== "RUNNING") return conflict();
    const text = await request.text();
    const seen = text ? (JSON.parse(text) as { runGeneration?: number }).runGeneration : undefined;
    if (session.runGeneration !== null && seen !== undefined && seen !== session.runGeneration)
      return errorResponse(409, "VERSION_CONFLICT", "그사이 다른 실행이 시작됐습니다.");
    session.status = "IDLE";
    session.runFiles = null;
    session.stoppedReason = "STOPPED";
    session.updates += 1;
    return HttpResponse.json(mockSessionDetail(session));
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
    const fileName = file && typeof file !== "string" ? file.name : "업로드한 파일.csv";
    const targetType = String(form?.get("targetType") ?? "CUSTOMER");
    const content = ["file", session.sessionId, fileName, targetType];
    const first = replay(request, content);
    if (first instanceof Response) return first;
    const batch = findBatch(String(first)) ?? addMockSessionFile(session, { fileName, targetType });
    remember(request, content, batch.detail.batchId);
    const { detail } = batch;
    return answer(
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
      201,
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
      confirmDuplicate?: boolean;
    };
    const first = replay(request, body);
    if (first instanceof Response) return first;
    const started = first === null ? undefined : findUpload(String(first));
    if (started) return HttpResponse.json(toUpload(started), { status: 201 });
    if (body.size > limits.maxBytes) {
      return errorResponse(413, "FILE_TOO_LARGE", "파일이 너무 큽니다.");
    }
    if (!/^[0-9a-f]{64}$/.test(body.sha256)) return mockErrors.validation([]);
    const ongoing = importSessionState.uploads.find(
      (item) =>
        // 서버는 아직 받는 중인 올리기만 이어 준다. 나누기 시작한 뒤에는 새 올리기를 만든다.
        item.status === "UPLOADING" &&
        item.sha256 === body.sha256 &&
        item.size === body.size &&
        item.targetType === body.targetType,
    );
    if (ongoing) {
      remember(request, body, ongoing.uploadId);
      return HttpResponse.json(toUpload(ongoing), { status: 201 });
    }
    const existing = importSessionState.uploads.findLast(
      (item) =>
        item.sha256 === body.sha256 &&
        item.sessionId === body.sessionId &&
        item.targetType === body.targetType &&
        (["SPLITTING", "COMPLETED"].includes(item.status) || item.createdFiles || item.retryable),
    );
    if (existing && !body.confirmDuplicate) {
      return errorResponse(409, "IMPORT_UPLOAD_ALREADY_EXISTS", "이미 올린 파일입니다.", {
        existingUploadId: existing.uploadId,
      });
    }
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
      filledSheets: body.fileName.includes("여러시트") ? MOCK_FILLED_SHEETS : [],
    });
    remember(request, body, upload.uploadId);
    return answer(toUpload(upload), 201);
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

  http.post("/api/import-uploads/:uploadId/complete", async ({ params, request }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const upload = findUpload(params.uploadId);
    if (!upload) return mockErrors.notFound();
    const text = await request.text();
    const { sheetName } = (text ? JSON.parse(text) : {}) as { sheetName?: string };
    const started = upload.status === "SPLITTING" || upload.status === "COMPLETED";
    if (started && sheetName && sheetName !== upload.selectedSheetName) return conflict();
    if (upload.status === "UPLOADING" || (upload.status === "FAILED" && upload.retryable)) {
      if (upload.receivedParts.length < upload.partCount) return conflict();
      if (upload.failureCode === "SHEET_REQUIRED" && !sheetName) {
        return mockErrors.validation([
          { field: "sheetName", code: "REQUIRED", message: "가져올 시트를 골라 주세요." },
        ]);
      }
      if (sheetName) upload.selectedSheetName = sheetName;
      upload.status = "SPLITTING";
      upload.failureCode = null;
      upload.retryable = false;
      upload.ticks = 0;
    }
    return answer(toUpload(upload));
  }),

  http.delete("/api/import-uploads/:uploadId", ({ params }) => {
    const blocked = unavailable();
    if (blocked) return blocked;
    const upload = findUpload(params.uploadId);
    if (!upload) return mockErrors.notFound();
    if (upload.status === "COMPLETED" || upload.status === "SPLITTING") return conflict();
    upload.status = "CANCELLED";
    upload.expiresAt = null;
    return new HttpResponse(null, { status: 204 });
  }),
];

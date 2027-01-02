import { z } from "zod";
import { ApiContractError, ApiError, ApiNetworkError, apiFetch } from "@/shared/api/client";
import { UPLOAD_MAX_BYTES } from "@/shared/lib/upload-limit";
import { Sha256 } from "@/shared/lib/sha256";
import { extensionOf } from "../model/labels";
import { assertImportUploadAccess } from "./migration.api";

const base = "/api/import-uploads";

export const ImportUploadSchema = z.object({
  uploadId: z.number().int().positive(),
  sessionId: z.number().int().positive(),
  fileName: z.string(),
  targetType: z.string(),
  status: z.string(),
  size: z.number(),
  partBytes: z.number().int().positive(),
  partCount: z.number().int().positive(),
  /** 받은 조각 번호. 묶음 응답의 목록에는 없으므로 필요하면 올리기 상태를 따로 읽는다. */
  receivedParts: z.array(z.number()).nullish(),
  /** 서버가 파일을 한 번 다 읽기 전에는 null이다. */
  totalRows: z.number().nullish(),
  totalFiles: z.number().nullish(),
  createdFiles: z.number().nullish(),
  createdRows: z.number().nullish(),
  failureCode: z.string().nullish(),
  retryable: z.boolean().nullish(),
  /** 가져올 시트. 고르지 않았는데 자료가 든 시트가 여럿이면 failureCode가 SHEET_REQUIRED이고 sheetNames에서 골라야 한다. */
  selectedSheetName: z.string().nullish(),
  sheetNames: z.array(z.string()).nullish(),
  expiresAt: z.string().nullish(),
});
export type ImportUpload = z.infer<typeof ImportUploadSchema>;

/** 같은 파일을 다른 묶음에서 올리던 중이다. 그 묶음에서 이어 올려야 한다. */
export class OtherSessionUploadError extends Error {
  constructor(readonly sessionId: number) {
    super("Upload belongs to another import session");
  }
}

/** 고른 뒤 파일이 지워지거나 바뀌어 더는 읽을 수 없다. */
export class UnreadableFileError extends Error {}

export async function fetchImportUpload(uploadId: number, signal?: AbortSignal) {
  const result = await apiFetch(`${base}/${uploadId}`, {
    schema: ImportUploadSchema,
    cache: "no-store",
    signal,
  });
  if (result.uploadId !== uploadId) throw new ApiContractError(base, ["uploadId"]);
  return result;
}

/** 자료가 든 시트가 여럿이라 하나를 골라야 나눌 수 있는 올리기인지. */
export function needsSheet(upload: ImportUpload): boolean {
  return upload.status === "FAILED" && upload.failureCode === "SHEET_REQUIRED";
}

/**
 * 다 받은 조각을 나누기 시작하고 지금 상태를 돌려준다. 여러 번 불러도 한 번만 나누므로 결과를 모르면 다시 불러도 된다.
 * 시트를 골라야 하는 올리기는 고른 이름을 함께 보낸다. 받은 조각은 다시 보내지 않는다.
 */
export async function completeImportUpload(
  source: ImportUpload,
  { sheetName, signal }: { sheetName?: string; signal?: AbortSignal } = {},
) {
  const { uploadId } = source;
  const result = await apiFetch(`${base}/${uploadId}/complete`, {
    method: "POST",
    body: sheetName === undefined ? undefined : { sheetName },
    signal,
    timeoutMs: 30_000,
    schema: ImportUploadSchema,
  });
  if (
    result.uploadId !== uploadId ||
    result.sessionId !== source.sessionId ||
    extensionOf(result.fileName) !== extensionOf(source.fileName) ||
    result.size !== source.size ||
    result.targetType !== source.targetType
  ) {
    throw new ApiContractError(base, ["upload"]);
  }
  return result;
}

/** 서버가 이미 파일을 나누고 있어 취소하지 않았다. */
export class AlreadySplittingError extends Error {}

/**
 * 올리기를 취소한다. 화면에는 올리는 중으로 보여도 서버는 나누기를 시작했을 수 있고, 그때 취소하면 일부 파일만 묶음에 남으므로
 * 먼저 상태를 읽어 나누는 중이면 취소하지 않는다.
 */
export async function cancelImportUpload(uploadId: number) {
  const { status } = await fetchImportUpload(uploadId);
  if (status === "SPLITTING") throw new AlreadySplittingError();
  return apiFetch(`${base}/${uploadId}`, { method: "DELETE" });
}

async function readBytes(file: File, start: number, end: number): Promise<Uint8Array> {
  try {
    return new Uint8Array(await file.slice(start, end).arrayBuffer());
  } catch {
    throw new UnreadableFileError();
  }
}

export async function hashFile(
  file: File,
  chunkBytes: number,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
): Promise<string> {
  const hash = new Sha256();
  for (let offset = 0; offset < file.size; offset += chunkBytes) {
    signal.throwIfAborted();
    const end = Math.min(file.size, offset + chunkBytes);
    hash.update(await readBytes(file, offset, end));
    onProgress(Math.floor((end / file.size) * 100));
    // 계산이 이어지는 동안에도 화면이 눌리도록 조각마다 한 번씩 자리를 내준다.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  signal.throwIfAborted();
  return hash.hex();
}

function isTransient(error: unknown): boolean {
  if (error instanceof ApiNetworkError) return error.kind !== "aborted";
  return (
    error instanceof ApiError &&
    (error.status === 408 || error.status >= 500) &&
    error.retryable !== false
  );
}

function waitFor(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, milliseconds);
    signal.addEventListener("abort", abort, { once: true });
  });
}

/** 같은 조각은 다시 보내도 되므로 잠깐 끊긴 연결은 이 간격으로 두 번 더 보낸다. 그래도 안 되면 사용자가 이어 올린다. */
export const PART_RETRY_DELAYS_MS = [1_000, 3_000];

/** 서버가 자리가 없다고 할 때(429) 알려 준 시간만큼 기다린 합이 이만큼을 넘으면 멈추고 알린다. 받은 조각은 서버에 남는다. */
const MAX_BUSY_WAIT_SECONDS = 180;

async function sendPart(
  upload: ImportUpload,
  file: File,
  index: number,
  signal: AbortSignal,
  onWaiting: (waiting: boolean) => void,
) {
  const start = index * upload.partBytes;
  const body = file.slice(
    start,
    Math.min(file.size, start + upload.partBytes),
    "application/octet-stream",
  );
  let attempt = 0;
  let waited = 0;
  for (;;) {
    signal.throwIfAborted();
    try {
      await apiFetch(`${base}/${upload.uploadId}/parts/${index}`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body,
        signal,
        timeoutMs: 180_000,
      });
      return;
    } catch (error) {
      const busy =
        error instanceof ApiError && error.status === 429 ? (error.retryAfterSeconds ?? 0) : 0;
      if (busy > 0 && waited + busy <= MAX_BUSY_WAIT_SECONDS) {
        waited += busy;
        onWaiting(true);
        await waitFor(busy * 1000, signal);
        onWaiting(false);
        continue;
      }
      const delay = PART_RETRY_DELAYS_MS[attempt];
      if (delay === undefined || !isTransient(error)) throw error;
      attempt += 1;
      await waitFor(delay, signal);
    }
  }
}

/** 같은 내용의 올리기가 이미 있어 서버가 새로 접수하지 않았는지. */
export function isExistingUpload(error: unknown): error is ApiError {
  return error instanceof ApiError && error.code === "IMPORT_UPLOAD_ALREADY_EXISTS";
}

/** waiting은 서버가 받을 자리가 없다고 해 기다리는 중이다. */
export type LargeUploadStep = { phase: "checking" | "sending" | "waiting"; percent: number };

/**
 * 큰 파일을 조각으로 올리고 나누기를 시작시킨다. 나누는 동안의 상태는 돌려준 번호로 따로 읽는다.
 * 시작 응답을 못 받았으면 같은 idempotencyKey로 다시 부른다. 서버가 처음 시작한 올리기를 돌려준다.
 * uploadId가 있으면 이미 시작한 올리기를 이어 간다. 그 번호의 상태부터 읽으므로, 나누기까지 끝난 파일을 새로 올리지 않는다.
 */
export async function sendLargeFile(request: {
  file: File;
  targetType: string;
  sessionId: number;
  chunkBytes: number;
  checkLimits: () => Promise<void>;
  asStaff: boolean;
  signal: AbortSignal;
  idempotencyKey: string;
  /** 서버가 이미 있다고 알린 그 올리기를 사용자가 안내에서 보고도 새로 올리겠다고 골랐는지. */
  acceptsExisting?: (uploadId: number | undefined) => boolean;
  uploadId?: number;
  sha256?: string;
  onHashed: (sha256: string) => void;
  /** 새 올리기를 접수하기 바로 전에 부른다. 여기서 던지면 접수하지 않는다. */
  beforeStart?: () => Promise<void>;
  onUpload: (upload: ImportUpload) => void;
  onProgress: (step: LargeUploadStep) => void;
}): Promise<ImportUpload> {
  const { file, signal } = request;
  if (
    !Number.isSafeInteger(request.chunkBytes) ||
    request.chunkBytes <= 0 ||
    request.chunkBytes > UPLOAD_MAX_BYTES
  ) {
    throw new ApiContractError(base, ["partBytes"]);
  }
  await assertImportUploadAccess(request);
  await request.checkLimits();
  signal.throwIfAborted();
  let upload: ImportUpload;
  if (request.uploadId !== undefined) {
    upload = await fetchImportUpload(request.uploadId, signal);
  } else {
    let { sha256 } = request;
    if (sha256 === undefined) {
      sha256 = await hashFile(file, request.chunkBytes, signal, (percent) =>
        request.onProgress({ phase: "checking", percent }),
      );
      request.onHashed(sha256);
    }
    await request.beforeStart?.();
    signal.throwIfAborted();
    const start = (confirmDuplicate: boolean) =>
      apiFetch(base, {
        method: "POST",
        body: {
          fileName: file.name,
          size: file.size,
          sha256,
          targetType: request.targetType,
          sessionId: request.sessionId,
          ...(confirmDuplicate ? { confirmDuplicate } : {}),
        },
        // 확인한 접수는 내용이 다른 요청이라 번호도 다르다. 늘 같은 번호에서 만들어 응답을 놓친 뒤에도 같은 접수로 이어진다.
        idempotencyKey: confirmDuplicate
          ? `${request.idempotencyKey}-confirmed`
          : request.idempotencyKey,
        signal,
        timeoutMs: 30_000,
        schema: ImportUploadSchema,
      });
    upload = await start(false).catch((error: unknown) => {
      if (isExistingUpload(error) && request.acceptsExisting?.(error.details.existingUploadId)) {
        return start(true);
      }
      throw error;
    });
  }
  signal.throwIfAborted();
  if (upload.sessionId !== request.sessionId) throw new OtherSessionUploadError(upload.sessionId);
  // 재조회 때 다른 접수나 더 큰 조각을 받은 경우 전송·완료를 모두 보류한다.
  const parts = upload.receivedParts ?? [];
  if (
    (request.uploadId !== undefined && request.uploadId !== upload.uploadId) ||
    upload.targetType !== request.targetType ||
    extensionOf(upload.fileName) !== extensionOf(file.name) ||
    upload.size !== file.size ||
    upload.partBytes !== request.chunkBytes ||
    upload.partCount !== Math.ceil(file.size / upload.partBytes) ||
    new Set(parts).size !== parts.length ||
    parts.some((index) => !Number.isInteger(index) || index < 0 || index >= upload.partCount)
  ) {
    throw new ApiContractError(base, ["upload"]);
  }
  request.onUpload(upload);
  // 다른 창이 같은 올리기를 먼저 끝냈거나 앞선 완료 응답을 놓쳤으면 서버는 더 받지 않는다(409). 아직 받는 중일 때의 409만 내용이 다른 것이다.
  const settled = async (error: unknown) => {
    if (!(error instanceof ApiError) || error.status !== 409) throw error;
    const latest = await fetchImportUpload(upload.uploadId, signal);
    if (latest.status === "UPLOADING" || latest.sessionId !== upload.sessionId) throw error;
    return latest;
  };

  if (upload.status === "UPLOADING") {
    const received = new Set(upload.receivedParts ?? []);
    const report = (waiting = false) =>
      request.onProgress({
        phase: waiting ? "waiting" : "sending",
        percent: Math.floor((received.size / upload.partCount) * 100),
      });
    report();
    for (let index = 0; index < upload.partCount; index += 1) {
      if (received.has(index)) continue;
      try {
        await sendPart(upload, file, index, signal, report);
      } catch (error) {
        return await settled(error);
      }
      received.add(index);
      report();
    }
  }
  // 시트를 골라야 하는 올리기는 사용자가 고르기 전에 나누기를 부르지 않는다. 상태 목록이 고르게 한다.
  if (
    upload.status === "UPLOADING" ||
    (upload.status === "FAILED" && upload.retryable === true && !needsSheet(upload))
  ) {
    await assertImportUploadAccess(request);
    await request.checkLimits();
    signal.throwIfAborted();
    return completeImportUpload(upload, { signal }).catch(settled);
  }
  return upload;
}

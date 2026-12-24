import {
  ImportBatchListResponseSchema,
  ImportBatchStatusResponseSchema,
  ImportCancelResponseSchema,
  ImportExecuteResponseSchema,
  ImportMappingConfirmResponseSchema,
  ImportRetryFailedResponseSchema,
  ImportSheetSelectResponseSchema,
} from "@/lib/api/contracts/migration.schema";
import { fetchUploadSubprocessingStatus } from "@/features/subprocessing/api/subprocessing-consent.api";
import { apiFetch, withQuery } from "@/shared/api/client";
import { fetchLaunchAvailability } from "@/shared/api/launch-availability";
import {
  BatchDetailWireSchema,
  ImportRowResultsSchema,
  ImportRowSchema,
  MappingSuggestionWireSchema,
  PreservationResponseSchema,
  PreviewWireSchema,
} from "./wire";
import type { MappingConfirmWire } from "./wire";
import { ApiError } from "@/shared/api/api-error";

export type PageParams = { page: number; size: number };

export function listImportBatches(signal?: AbortSignal) {
  return apiFetch("/api/import-batches", {
    schema: ImportBatchListResponseSchema,
    cache: "no-store",
    signal,
  });
}

export class ImportUploadAccessError extends Error {
  constructor(readonly reason: "unavailable" | "closed" | "office" | "consent") {
    super("Import upload preflight rejected");
  }
}

export async function uploadImportFile(
  request: { file: File; targetType: string; signal?: AbortSignal; idempotencyKey?: string },
  onUploadProgress?: (loaded: number, total: number) => void,
) {
  const { signal } = request;
  const [availability, office] = await Promise.all([
    fetchLaunchAvailability(signal),
    fetchUploadSubprocessingStatus(signal),
  ]).catch(() => {
    signal?.throwIfAborted();
    throw new ImportUploadAccessError("unavailable");
  });
  signal?.throwIfAborted();
  if (!availability.customerIntake) throw new ImportUploadAccessError("closed");
  if (!office.canManage) throw new ImportUploadAccessError("office");
  if (office.restricted || (office.enabled && !office.open)) {
    throw new ImportUploadAccessError("consent");
  }
  const form = new FormData();
  form.append("file", request.file);
  form.append("targetType", request.targetType);
  return apiFetch("/api/import-batches", {
    method: "POST",
    body: form,
    signal: request.signal,
    onUploadProgress,
    idempotencyKey: request.idempotencyKey,
    timeoutMs: 180_000,
    retry: false,
    schema: ImportBatchStatusResponseSchema,
  });
}

export function fetchImportBatch(batchId: number) {
  return apiFetch(`/api/import-batches/${batchId}`, {
    schema: BatchDetailWireSchema,
    cache: "no-store",
  });
}

export function selectImportSheet(request: {
  batchId: number;
  sheetName: string;
  version: number;
}) {
  return apiFetch(`/api/import-batches/${request.batchId}/sheet`, {
    method: "PUT",
    headers: { "If-Match": String(request.version) },
    body: { sheetName: request.sheetName },
    schema: ImportSheetSelectResponseSchema,
  });
}

/**
 * 대량 반입의 느린 조회(매핑 제안·미리보기)는 시간 초과 뒤 다시 보내지 않는다. 서버가 계산을 끝내지 못한
 * 채 같은 요청이 겹쳐 부하를 늘리지 않게 한다. 502·503·504와 연결 실패만 짧게 다시 보내고,
 * 429는 다시 보내지 않고 기다리라는 안내를 보인다.
 */
export const SLOW_IMPORT_READ_RETRY = { onTimeout: false } as const;

/**
 * 대량 반입의 매핑 제안·매핑 저장·미리보기는 서버가 15초 안에 답하면 성공으로 본다(SD-088).
 * 공용 10초 제한으로 끊지 않도록 전송 여유를 두고 30초까지 기다린다.
 */
export const IMPORT_SLOW_TIMEOUT_MS = 30_000;

export function fetchMappingSuggestion(batchId: number) {
  return apiFetch(`/api/import-batches/${batchId}/mapping-suggestion`, {
    schema: MappingSuggestionWireSchema,
    cache: "no-store",
    timeoutMs: IMPORT_SLOW_TIMEOUT_MS,
    retry: SLOW_IMPORT_READ_RETRY,
  });
}

export async function fetchVersionedMappingSuggestion(batchId: number) {
  const { version } = await fetchImportBatch(batchId);
  const suggestion = await fetchMappingSuggestion(batchId);
  const current = await fetchImportBatch(batchId);
  if (version !== current.version) {
    throw new ApiError(409, {
      code: "VERSION_CONFLICT",
      message: "매핑을 불러오는 동안 배치가 변경되었습니다.",
      currentVersion: current.version,
    });
  }
  return { suggestion, batch: current };
}

export function confirmImportMapping(request: {
  batchId: number;
  version: number;
  body: MappingConfirmWire;
}) {
  return apiFetch(`/api/import-batches/${request.batchId}/mapping`, {
    method: "PUT",
    headers: { "If-Match": String(request.version) },
    body: request.body,
    schema: ImportMappingConfirmResponseSchema,
    timeoutMs: IMPORT_SLOW_TIMEOUT_MS,
  });
}

/**
 * 열별 보존 현황(대표만). 보존 기능이 없는 구버전 서버(경로 없음 404, 405)만 null이라 화면이 보존 현황을 그리지 않는다.
 * 보존 기능이 있는 서버의 일시 오류(500·시간 초과·네트워크 단절)와 권한 오류(403)는 던져서
 * 호출한 쪽이 '확인 실패'로 다루게 한다. 실패를 구버전 서버로 오인해 완료로 보이게 하지 않는다.
 */
export async function fetchImportPreservation(batchId: number, signal?: AbortSignal) {
  try {
    return await apiFetch(`/api/import-batches/${batchId}/preservation`, {
      schema: PreservationResponseSchema,
      cache: "no-store",
      signal,
      // 서버가 원본 파일을 다시 읽어 대사하므로 큰 파일은 미리보기처럼 오래 걸린다. 기본 10초에서 끊어
      // 정상 응답을 조회 실패로 보이게 하지 않고, 시간 초과 뒤에는 같은 계산을 반복시키지 않는다.
      timeoutMs: IMPORT_SLOW_TIMEOUT_MS,
      retry: SLOW_IMPORT_READ_RETRY,
    });
  } catch (caught) {
    if (caught instanceof ApiError && [404, 405].includes(caught.status)) return null;
    throw caught;
  }
}

export const PREVIEW_TIMEOUT_MS = IMPORT_SLOW_TIMEOUT_MS;

export function fetchImportPreview(request: { batchId: number } & PageParams) {
  return apiFetch(
    withQuery(`/api/import-batches/${request.batchId}/preview`, {
      page: request.page,
      size: request.size,
    }),
    // 대량 반입 중에는 서버가 미리보기를 10초 가까이 계산한다. 기본 10초에서 끊고 다시 보내면
    // 같은 계산을 반복시키므로 미리보기만 30초까지 기다린다.
    {
      schema: PreviewWireSchema,
      cache: "no-store",
      timeoutMs: PREVIEW_TIMEOUT_MS,
      retry: SLOW_IMPORT_READ_RETRY,
    },
  );
}

/**
 * 사용자가 확인한 미리보기의 배치 버전을 If-Match로 보낸다. 그 사이 다른 탭·사용자가 매핑을 바꿨으면
 * 서버가 충돌(409)로 거절해, 화면에서 본 것과 다른 매핑으로 이전이 실행되지 않는다.
 */
export function executeImport(request: { batchId: number; version: number }) {
  return apiFetch(`/api/import-batches/${request.batchId}/execute`, {
    method: "POST",
    headers: { "If-Match": String(request.version) },
    schema: ImportExecuteResponseSchema,
  });
}

export function cancelImport(batchId: number) {
  return apiFetch(`/api/import-batches/${batchId}/cancel`, {
    method: "POST",
    schema: ImportCancelResponseSchema,
  });
}

export function retryFailedImport(batchId: number) {
  return apiFetch(`/api/import-batches/${batchId}/retry-failed`, {
    method: "POST",
    schema: ImportRetryFailedResponseSchema,
  });
}

export type RowOutcome = "SUCCEEDED" | "FAILED" | "SKIPPED";

export function fetchImportRows(request: { batchId: number; outcome: RowOutcome } & PageParams) {
  return apiFetch(
    withQuery(`/api/import-batches/${request.batchId}/rows`, {
      outcome: request.outcome,
      page: request.page,
      size: request.size,
    }),
    { schema: ImportRowResultsSchema },
  );
}

export function correctImportRow(request: {
  batchId: number;
  rowNumber: number;
  values: Record<string, string>;
}) {
  return apiFetch(`/api/import-batches/${request.batchId}/rows/${request.rowNumber}/correction`, {
    method: "PUT",
    body: { values: request.values },
    schema: ImportRowSchema,
  });
}

export function failedRowsCsvUrl(batchId: number): string {
  return `/api/import-batches/${batchId}/failed-rows.csv`;
}

/** 실패한 줄 파일을 받지 못했을 때의 원인. 서버 문장은 읽지 않고 상태 번호와 연결 여부만 쓴다. */
export class FailedRowsDownloadError extends Error {
  constructor(
    readonly reason: "status" | "not-csv" | "network",
    readonly status?: number,
  ) {
    super("failed-rows-download");
    this.name = "FailedRowsDownloadError";
  }
}

/**
 * 실패한 줄 CSV를 받아 원본 바이트 그대로 돌려준다(UTF-8 BOM 보존을 위해 글자로 해석하지 않는다).
 * 링크 이동이 아니라 요청으로 받는 이유: 시연의 모의 서버는 주소창 이동을 가로채지 못해 HTML 페이지가 .htm 파일로 저장됐다.
 * 응답이 CSV가 아니면(HTML·JSON 오류 페이지 등) 파일로 저장하지 않도록 오류로 알린다.
 */
export async function fetchFailedRowsCsv(batchId: number): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(failedRowsCsvUrl(batchId), { credentials: "include" });
  } catch {
    throw new FailedRowsDownloadError("network");
  }
  if (!response.ok) throw new FailedRowsDownloadError("status", response.status);
  const type = (response.headers.get("content-type") ?? "").toLowerCase();
  if (!type.startsWith("text/csv")) throw new FailedRowsDownloadError("not-csv");
  return response.blob();
}

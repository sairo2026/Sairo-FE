import {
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
  ImportBatchListWireSchema,
  ImportReconciliationSchema,
  ImportRowResultsSchema,
  ContractEndDatesSchema,
  ImportRowSchema,
  MappingSuggestionWireSchema,
  PreservationResponseSchema,
  PreviewWireSchema,
} from "./wire";
import type { MappingConfirmWire } from "./wire";
import { ApiError } from "@/shared/api/api-error";
import { fetchImportPermission, reportImportForbidden } from "./import-permission";

export type PageParams = { page: number; size: number };

export function listImportBatches(signal?: AbortSignal) {
  return apiFetch("/api/import-batches", {
    schema: ImportBatchListWireSchema,
    cache: "no-store",
    signal,
  });
}

export class ImportUploadAccessError extends Error {
  constructor(readonly reason: "unavailable" | "closed" | "office" | "staff" | "consent") {
    super("Import upload preflight rejected");
  }
}

/** 파일을 보내기 직전에 접수 여부·권한·필수 동의를 다시 확인한다. 하나라도 맞지 않으면 파일을 보내지 않는다. */
export async function assertImportUploadAccess(request: {
  signal?: AbortSignal;
  asStaff?: boolean;
}): Promise<void> {
  const { signal } = request;
  const [availability, office, permission] = await Promise.all([
    fetchLaunchAvailability(signal),
    fetchUploadSubprocessingStatus(signal),
    request.asStaff ? fetchImportPermission("me", signal) : undefined,
  ]).catch(() => {
    signal?.throwIfAborted();
    throw new ImportUploadAccessError("unavailable");
  });
  signal?.throwIfAborted();
  if (!availability.customerIntake) throw new ImportUploadAccessError("closed");
  if (request.asStaff ? !permission?.allowed : !office.canManage) {
    if (request.asStaff) reportImportForbidden();
    throw new ImportUploadAccessError(request.asStaff ? "staff" : "office");
  }
  if (office.restricted || (office.enabled && !office.open)) {
    throw new ImportUploadAccessError("consent");
  }
}

export async function uploadImportFile(
  request: {
    file: File;
    targetType: string;
    signal?: AbortSignal;
    idempotencyKey?: string;
    asStaff?: boolean;
    /** 여러 파일 묶음에 넣을 때만 보낸다. */
    sessionId?: number;
  },
  onUploadProgress?: (loaded: number, total: number) => void,
) {
  await assertImportUploadAccess(request);
  const form = new FormData();
  form.append("file", request.file);
  form.append("targetType", request.targetType);
  return apiFetch(withQuery("/api/import-batches", { sessionId: request.sessionId }), {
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
 * 열별 보존 현황(대표만). 실패는 모두 던진다. 호출한 쪽이 '확인 실패'로 다뤄 완료로 보이게 하지 않는다.
 * 구 서버 폴백은 없다(404·405도 던진다). 운영 BE는 경로가 없을 때의 404와 배치를 못 찾았을 때의 404가
 * 같은 코드(RESOURCE_NOT_FOUND)·같은 문구라 구별할 수 없고, 보존 조회 경로가 있는 BE(1390fcc7 이상)만 운영한다.
 * 서버가 호출마다 원본 파일을 다시 읽어 대사하므로 30초까지 기다리고, 시간 초과·연결 오류·502/503/504 뒤에도
 * 자동으로 다시 보내지 않는다(같은 계산을 겹쳐 시키지 않는다). 다시 확인은 사용자가 버튼으로 한다.
 */
export function fetchImportPreservation(batchId: number, signal?: AbortSignal) {
  return apiFetch(`/api/import-batches/${batchId}/preservation`, {
    schema: PreservationResponseSchema,
    cache: "no-store",
    signal,
    timeoutMs: IMPORT_SLOW_TIMEOUT_MS,
    retry: false,
  });
}

/** 원본 파일과 저장 결과를 비교한다. 서버가 원본 파일을 다시 읽으므로 오래 걸릴 수 있다. */
export function fetchImportReconciliation(batchId: number, signal?: AbortSignal) {
  return apiFetch(`/api/import-batches/${batchId}/reconciliation`, {
    schema: ImportReconciliationSchema,
    cache: "no-store",
    signal,
    timeoutMs: IMPORT_SLOW_TIMEOUT_MS,
    retry: false,
  });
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
export function executeImport(request: {
  batchId: number;
  version: number;
  managingMembershipId?: number;
}) {
  return apiFetch(
    withQuery(`/api/import-batches/${request.batchId}/execute`, {
      managingMembershipId: request.managingMembershipId,
    }),
    {
      method: "POST",
      retry: false,
      headers: { "If-Match": String(request.version) },
      schema: ImportExecuteResponseSchema,
    },
  );
}

/** 확인 창을 열 때 본 배치 버전을 If-Match로 보낸다. 그 뒤 재처리로 늘어난 자료까지 지우지 않게 서버가 거절한다. */
export function cancelImport(batchId: number, version: number) {
  return apiFetch(`/api/import-batches/${batchId}/cancel`, {
    method: "POST",
    retry: false,
    headers: { "If-Match": String(version) },
    schema: ImportCancelResponseSchema,
  });
}

export function retryFailedImport(
  batchId: number,
  version?: number,
  managingMembershipId?: number,
) {
  return apiFetch(
    withQuery(`/api/import-batches/${batchId}/retry-failed`, { managingMembershipId }),
    {
      method: "POST",
      retry: false,
      ...(version === undefined ? {} : { headers: { "If-Match": String(version) } }),
      schema: ImportRetryFailedResponseSchema,
    },
  );
}

/**
 * 실행 중인 가져오기를 멈춘다. 저장한 줄은 그대로 남는다. 옛 서버에는 이 경로가 없어 404가 온다.
 * version은 확인을 받을 때 본 값이다. 그사이 끝나고 다시 시작한 실행은 서버가 409로 거절하고 계속한다.
 */
export function stopImport(batchId: number, version?: number) {
  return apiFetch(`/api/import-batches/${batchId}/stop`, {
    method: "POST",
    retry: false,
    ...(version === undefined ? {} : { headers: { "If-Match": String(version) } }),
    schema: ImportExecuteResponseSchema,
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

/** 고른 줄에 만기일(매매는 잔금일)을 실제 종료일로 적어 둔다. 저장만 하므로 이어서 다시 처리해야 계약이 만들어진다. */
export function applyTermEndDates(batchId: number, rowNumbers: number[]) {
  return apiFetch(`/api/import-batches/${batchId}/rows/contract-end-dates`, {
    method: "POST",
    body: { source: "TERM", rowNumbers },
    schema: ContractEndDatesSchema,
  });
}

export type FailedRowsPurpose = "report" | "retry";

export function failedRowsCsvUrl(batchId: number, purpose: FailedRowsPurpose = "report"): string {
  const url = `/api/import-batches/${batchId}/failed-rows.csv`;
  return purpose === "retry" ? `${url}?retry=true` : url;
}

/** 실패한 줄 파일을 받지 못했을 때의 원인. 서버 문장은 읽지 않고 상태 번호와 연결 여부만 쓴다. */
export class FailedRowsDownloadError extends Error {
  constructor(
    readonly reason: "status" | "not-csv" | "timeout" | "network" | "retry-unavailable",
    readonly status?: number,
  ) {
    super("failed-rows-download");
    this.name = "FailedRowsDownloadError";
  }
}

/** 서버가 파일 이름을 주지 않았거나 쓸 수 없을 때 저장하는 이름. 서버가 보내는 기본 이름과 같다. */
export const FAILED_ROWS_DEFAULT_FILE_NAME = "이전_실패한_줄.csv";

const FILE_NAME_MAX_STEM = 100;
/** 따옴표 없는 매개변수 값으로 쓸 수 있는 HTTP 토큰(RFC 9110). */
const HTTP_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
/** filename*의 확장 값(RFC 8187): 문자셋'언어'값. 값은 퍼센트 인코딩 또는 허용된 기호·영숫자만 쓴다(퍼센트 인코딩이 깨졌는지는 풀 때 따로 본다). */
const EXT_VALUE = /^([A-Za-z0-9!#$%&+\-^_`{}~]+)'([A-Za-z0-9-]*)'([A-Za-z0-9!#$%&+\-.^_`|~]+)$/;
/** 윈도우가 장치 이름으로 예약해 파일로 저장할 수 없는 이름(확장자가 붙어도 마찬가지). */
const WINDOWS_RESERVED_NAME =
  /^(?:con|conin\$|conout\$|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])$/i;

function trimTrailingDotsAndSpaces(value: string): string {
  let end = value.length;
  while (end > 0 && (value[end - 1] === "." || value[end - 1] === " ")) end -= 1;
  return value.slice(0, end);
}

function sanitizeFileName(raw: string): string {
  const lastSegment = raw.split(/[\\/]/).pop() ?? "";
  const cleaned = trimTrailingDotsAndSpaces(
    lastSegment
      // 제어 문자와 글자 방향을 바꾸는 보이지 않는 문자(확장자 위장 방지)
      .replace(
        /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g,
        "",
      )
      // 윈도우에서 파일 이름으로 쓸 수 없는 문자
      .replace(/[<>:"|?*]/g, "")
      .trim(),
  );
  const stem = (/\.csv$/i.test(cleaned) ? cleaned.slice(0, -4) : cleaned).replace(/^\.+/, "");
  const trimmedStem = Array.from(stem).slice(0, FILE_NAME_MAX_STEM).join("").trim();
  if (trimmedStem === "") return "";
  if (WINDOWS_RESERVED_NAME.test((trimmedStem.split(".")[0] ?? "").trim())) return "";
  return `${trimmedStem}.csv`;
}

/**
 * Content-Disposition의 매개변수를 따옴표 밖의 세미콜론으로만 나누어 읽는다(앞의 disposition 종류는 토큰인지만 본다).
 * 파일 이름과 무관한 매개변수는 같은 이름이 여러 번 나오면 첫 값만 쓴다. 따옴표 안의 값은 \" 와 \\ 만 풀어 준다.
 * 따옴표가 짝이 맞지 않거나 filename 값의 따옴표 문법이 틀리면 헤더 전체를 믿을 수 없다고 보고 null을 돌려준다(복구를 시도하지 않는다).
 */
function parseDispositionParams(header: string): Map<string, string> | null {
  const params = new Map<string, string>();
  const segments: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < header.length; index += 1) {
    const char = header[index] ?? "";
    if (quoted && char === "\\" && index + 1 < header.length) {
      current += char + (header[index + 1] ?? "");
      index += 1;
      continue;
    }
    if (char === '"') quoted = !quoted;
    // 따옴표 밖의 쉼표는 헤더 값 여러 개가 합쳐진 것이므로 믿지 않는다.
    if (char === "," && !quoted) return null;
    if (char === ";" && !quoted) {
      segments.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  if (quoted) return null;
  segments.push(current);
  // 첫 조각은 disposition 종류(attachment·inline 같은 토큰)여야 한다.
  if (!HTTP_TOKEN.test((segments[0] ?? "").trim())) return null;
  for (const segment of segments.slice(1)) {
    const equals = segment.indexOf("=");
    if (equals < 0) continue;
    const key = segment.slice(0, equals).trim().toLowerCase();
    let value = segment.slice(equals + 1).trim();
    const isFileNameKey = key === "filename" || key === "filename*";
    // 따옴표 없는 filename은 HTTP 토큰이어야 한다(공백·쉼표·따옴표가 섞이면 헤더를 믿지 않는다).
    // filename*(RFC 8187 확장 값)은 따옴표로 감쌀 수 없다.
    if (key === "filename" && !value.startsWith('"') && !HTTP_TOKEN.test(value)) return null;
    if (key === "filename*" && value.includes('"')) return null;
    if (value.startsWith('"')) {
      const closing = /^"((?:[^"\\]|\\.)*)"$/.exec(value);
      // 따옴표 값 전체가 문법에 맞지 않으면(뒤에 글자가 남음) 파일 이름 매개변수일 때 헤더를 믿지 않는다.
      if (!closing) {
        if (isFileNameKey) return null;
        continue;
      }
      value = (closing[1] ?? "").replace(/\\(["\\])/g, "$1");
    }
    // filename·filename*이 두 번 나오면 어느 쪽도 믿지 않는다(RFC 6266: 같은 매개변수는 한 번만).
    if (isFileNameKey && params.has(key)) return null;
    if (key !== "" && !params.has(key)) params.set(key, value);
  }
  return params;
}

/**
 * 응답의 Content-Disposition에서 저장할 파일 이름을 안전하게 읽는다.
 * filename*(UTF-8 퍼센트 인코딩)을 먼저, 없으면 filename을 쓴다. 경로·제어 문자와 윈도우 예약 이름은 쓰지 않고
 * .csv 확장자를 보장하며, 읽을 수 없으면 기본 이름을 돌려준다.
 */
export function failedRowsFileName(contentDisposition: string | null): string {
  if (!contentDisposition) return FAILED_ROWS_DEFAULT_FILE_NAME;
  const params = parseDispositionParams(contentDisposition);
  if (!params) return FAILED_ROWS_DEFAULT_FILE_NAME;
  const extended = params.get("filename*");
  if (extended !== undefined) {
    const parts = EXT_VALUE.exec(extended);
    // 문법(문자셋'언어'값)이 틀리거나 빈 확장 값은 헤더를 믿지 않는다. UTF-8이 아닌 문자셋은 읽지 않고 filename을 본다.
    if (!parts) return FAILED_ROWS_DEFAULT_FILE_NAME;
    if (/^utf-?8$/i.test((parts[1] ?? "").trim())) {
      try {
        const decoded = sanitizeFileName(decodeURIComponent(parts[3] ?? ""));
        // 문법이 맞고 풀렸는데 쓸 수 있는 이름이 남지 않으면 헤더를 믿지 않는다.
        return decoded !== "" ? decoded : FAILED_ROWS_DEFAULT_FILE_NAME;
      } catch {
        // 잘못된 퍼센트 인코딩이면 filename을 본다.
      }
    }
  }
  const plain = params.get("filename");
  if (plain !== undefined) {
    const fileName = sanitizeFileName(plain);
    if (fileName !== "") return fileName;
  }
  return FAILED_ROWS_DEFAULT_FILE_NAME;
}

/**
 * 실패한 줄 CSV를 받아 원본 바이트 그대로 돌려준다(UTF-8 BOM 보존을 위해 글자로 해석하지 않는다).
 * 저장할 파일 이름은 서버가 알려 준 이름을 안전하게 걸러 쓴다.
 * 링크 이동이 아니라 요청으로 받는 이유: 시연의 모의 서버는 주소창 이동을 가로채지 못해 HTML 페이지가 .htm 파일로 저장됐다.
 * 응답이 CSV가 아니면(HTML·JSON 오류 페이지 등) 파일로 저장하지 않도록 오류로 알린다.
 */
export async function fetchFailedRowsCsv(
  batchId: number,
  purpose: FailedRowsPurpose = "report",
  signal?: AbortSignal,
): Promise<{ blob: Blob; fileName: string }> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  if (signal?.aborted) cancel();
  const timeout = setTimeout(cancel, 60_000);
  try {
    const response = await fetch(failedRowsCsvUrl(batchId, purpose), {
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    });
    if (response.status === 403) reportImportForbidden();
    if (!response.ok) throw new FailedRowsDownloadError("status", response.status);
    const type = (response.headers.get("content-type") ?? "").toLowerCase();
    if (type.split(";")[0]?.trim() !== "text/csv") throw new FailedRowsDownloadError("not-csv");
    const fileName = failedRowsFileName(response.headers.get("content-disposition"));
    // 구 서버는 retry 쿼리를 무시하고 확인용 보조 열 3개가 있는 파일을 보낸다.
    if (purpose === "retry" && fileName !== "이전_재업로드.csv") {
      throw new FailedRowsDownloadError("retry-unavailable");
    }
    const blob = await response.blob();
    controller.signal.throwIfAborted();
    if (!blob.size) throw new FailedRowsDownloadError("not-csv");
    return { blob, fileName };
  } catch (error) {
    if (error instanceof FailedRowsDownloadError) throw error;
    throw new FailedRowsDownloadError(
      controller.signal.aborted && !signal?.aborted ? "timeout" : "network",
    );
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", cancel);
  }
}

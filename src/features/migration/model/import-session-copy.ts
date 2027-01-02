import { ApiError } from "@/shared/api/client";
import { subjectParticle } from "@/shared/lib/korean";
import { OtherSessionUploadError, UnreadableFileError } from "../api/import-uploads.api";
import type { ImportUpload } from "../api/import-uploads.api";
import { listImportBatches, ImportUploadAccessError } from "../api/migration.api";
import type { LargeUploadLimits } from "../api/wire";
import { extensionOf, IMPORT_ACCEPTED_EXTENSIONS, IMPORT_MAX_FILE_BYTES } from "./labels";
import {
  IMPORT_COPY,
  describeExecutionError,
  describeMigrationError,
  exceededLimit,
} from "./messages";

export const SESSION_NAME_MAX = 100;

export function sessionTitle(name: string | null | undefined): string {
  return name?.trim() ? name : "이름 없는 묶음";
}

/** 실행이 도중에 멈춘 이유. 모르는 값이면 이유를 지어내지 않고 멈췄다는 사실만 알린다. */
const STOPPED_REASON: Record<string, string> = {
  PERMISSION_REVOKED: "가져오기 권한이 없어져 다음 파일부터 멈췄습니다.",
  FILE_DELETED: "원본 파일이 지워져 멈췄습니다. 그 파일을 묶음에서 빼거나 다시 올려 주세요.",
  FILE_CHANGED: "확인한 뒤 파일이 바뀌어 그 파일부터 저장하지 않고 멈췄습니다.",
  CANNOT_START: "파일의 상태가 바뀌어 멈췄습니다. 파일별 상태를 확인해 주세요.",
  STOPPED: "요청에 따라 다음 파일부터 멈췄습니다.",
  INTERRUPTED: "일부 줄을 처리하지 못한 파일이 있습니다. 파일별 결과에서 남은 줄을 확인해 주세요.",
  OFFICE_WRITE_RESTRICTED: "사무소가 읽기만 가능한 상태라 멈췄습니다. 이용 상태를 확인해 주세요.",
  SUBPROCESSING_CONSENT_REQUIRED: "필수 동의가 없어 멈췄습니다. 대표가 동의 상태를 확인해 주세요.",
};

export function stoppedReasonText(reason: string, fileName?: string): string {
  const text = STOPPED_REASON[reason] ?? "실행이 도중에 멈췄습니다. 파일별 상태를 확인해 주세요.";
  return `${fileName ? `${fileName} · ` : ""}${text} 이미 저장한 자료는 그대로 있습니다.`;
}

const MAPPING_SKIP_REASON: Record<string, string> = {
  HEADER_MISMATCH: "열 이름이 달라 직접 연결해야 합니다.",
  TYPE_MISMATCH: "자료 종류가 다릅니다.",
  NOT_EDITABLE: "이미 실행했거나 지금은 바꿀 수 없습니다.",
};

export function mappingSkipReason(reason: string): string {
  return MAPPING_SKIP_REASON[reason] ?? "적용하지 못했습니다. 파일을 열어 확인해 주세요.";
}

const UPLOAD_FAILURE: Record<string, string> = {
  CONTENT_MISMATCH: "받은 내용이 원본과 달라 중단했습니다. 파일을 다시 선택해 올려 주세요.",
  UNSUPPORTED_FILE: "읽을 수 없는 파일입니다. XLSX나 CSV로 다시 저장해 올려 주세요.",
  ENCRYPTED_FILE: "암호가 걸린 파일입니다. 암호를 풀고 다시 올려 주세요.",
  TOO_LARGE: "자동 분할 범위를 넘었습니다. 원본을 보관하고 이전 지원을 요청해 주세요.",
  XLSX_TOO_LARGE:
    "XLSX 안의 자료가 너무 커서 나누지 못했습니다. 엑셀에서 가져올 시트를 CSV로 저장한 뒤 그 파일을 올려 주세요.",
  SHEET_REQUIRED:
    "자료가 든 시트가 여러 개라 나누지 않았습니다. 받은 내용은 그대로 있으니 가져올 시트를 골라 이어서 나눠 주세요.",
  NO_ROWS: "가져올 자료 줄이 없습니다. 파일 내용을 확인해 주세요.",
  PERMISSION_REVOKED: "가져오기 권한이 없어져 멈췄습니다. 대표에게 권한을 확인해 주세요.",
  OFFICE_WRITE_RESTRICTED: "사무소가 읽기만 가능한 상태라 멈췄습니다. 이용 상태를 확인해 주세요.",
  SUBPROCESSING_CONSENT_REQUIRED: "필수 동의가 없어 멈췄습니다. 대표가 동의 상태를 확인해 주세요.",
  EXPIRED: "보관 시간이 지나 받은 내용을 지웠습니다. 파일을 다시 선택해 올려 주세요.",
  INTERNAL_ERROR: "파일을 나누는 중 문제가 생겼습니다. 이미 만든 파일은 그대로 있습니다.",
};

/** 시트를 골라야 하지만 서버가 받은 내용으로 이어서 할 수 없다고 할 때. */
export const SHEET_REUPLOAD =
  "자료가 든 시트가 여러 개라 나누지 못했고, 받은 내용으로는 이어서 할 수 없습니다. 올리기를 취소한 뒤 가져올 시트만 남긴 파일을 다시 선택해 올려 주세요.";

export function uploadFailureText(code: string | null | undefined): string {
  return (
    (code && UPLOAD_FAILURE[code]) || "파일을 나누지 못했습니다. 잠시 뒤 상태를 확인해 주세요."
  );
}

/** 일부만 만들어 묶음에 넣은 원본이면 만든 만큼을 "파일 12개 중 5개"처럼 돌려준다. */
export function partlyCreated({ createdFiles, totalFiles }: ImportUpload): string | undefined {
  if (!createdFiles || createdFiles === totalFiles) return undefined;
  return totalFiles ? `파일 ${totalFiles}개 중 ${createdFiles}개` : `파일 ${createdFiles}개`;
}

/** 서버는 내용이 조금이라도 다르면 다른 원본으로 받아 처음부터 만든다. 그래서 같은 파일인지가 아니라 자료가 겹치는지로 나눠 안내한다. */
const OVERLAP_GUIDE =
  "같은 자료를 고쳐 처음부터 다시 올릴 때는 앞서 만든 파일을 아래 파일 목록에서 먼저 빼야 두 번 들어가지 않습니다. 이미 실행해 뺄 수 없으면 아직 가져오지 못한 줄만 담아 올려 주세요. 다른 시트처럼 겹치지 않는 자료면 앞서 만든 파일을 빼지 말고 올려 주세요.";

/** 멈춘 원본의 파일이 묶음에 남아 있을 때. 서버는 다시 올린 원본을 처음부터 만들어 같은 자료가 두 번 들어간다. */
export function leftoverText(upload: ImportUpload): string | undefined {
  if (!upload.createdFiles || (upload.status !== "FAILED" && upload.status !== "CANCELLED")) {
    return undefined;
  }
  const made = partlyCreated(upload);
  if (!made) return `파일 ${upload.createdFiles}개가 모두 묶음에 들어 있으니 다시 올리지 마세요.`;
  return upload.status === "FAILED" && upload.retryable === true
    ? `${made}만 묶음에 넣었습니다. 이어서 나누면 남은 파일만 만듭니다.`
    : `${made}만 묶음에 들어 있습니다. ${OVERLAP_GUIDE}`;
}

/**
 * 멈춘 뒤 이름과 크기가 같은 파일을 끝까지 올렸는지. 내용이 같은지는 알 수 없으므로 앞선 안내를 숨기지 않고 이 사실을 덧붙인다.
 * 같은 엑셀에서 다른 시트를 가져온 것이면 앞서 만든 파일을 빼면 안 되므로 덧붙이지 않는다.
 */
function laterCopyText(uploads: ImportUpload[], upload: ImportUpload): string {
  const copied = uploads.some(
    (other) =>
      other.status === "COMPLETED" &&
      other.uploadId > upload.uploadId &&
      other.fileName === upload.fileName &&
      other.size === upload.size &&
      other.targetType === upload.targetType &&
      (!upload.selectedSheetName || other.selectedSheetName === upload.selectedSheetName),
  );
  if (!copied) return "";
  return upload.createdFiles
    ? " 뒤에 이름과 크기가 같은 파일을 끝까지 올렸습니다. 같은 원본이면 앞서 만든 파일을 묶음에서 빼야 같은 자료가 두 번 들어가지 않습니다."
    : " 뒤에 이름과 크기가 같은 파일을 끝까지 올렸습니다. 같은 원본이면 이 안내는 지나쳐도 됩니다.";
}

/** 지금 실행하면 자료가 일부라도 빠지는 원본이면 그 까닭. */
export function unfinishedText(uploads: ImportUpload[], upload: ImportUpload): string | undefined {
  const made = partlyCreated(upload);
  if (upload.status === "UPLOADING") return "아직 다 올리지 않았습니다.";
  if (upload.status === "SPLITTING") {
    return `아직 나누고 있습니다${made ? `(${made} 준비)` : ""}.`;
  }
  if (upload.status !== "FAILED" && upload.status !== "CANCELLED") return undefined;
  const later = laterCopyText(uploads, upload);
  if (made) return `${made}만 준비됐습니다.${later}`;
  return upload.status === "FAILED" && !upload.createdFiles
    ? `묶음에 넣지 못했습니다.${later}`
    : undefined;
}

/**
 * 다시 올리면 자료가 두 번 들어갈 수 있는, 앞서 올린 같은 원본. 서버는 끝난 원본의 내용 지문을 주지 않아 이름과 크기로 견준다.
 * 큰 파일은 바이트까지 크기가 같으면 이름만 바꾼 같은 파일일 수 있다.
 */
export function earlierUpload(
  uploads: ImportUpload[],
  {
    file,
    target,
    large,
    accepted = [],
  }: { file: File; target: string; large: boolean; accepted?: number[] },
): ImportUpload | undefined {
  const same = uploads.filter(
    (upload) =>
      !accepted.includes(upload.uploadId) &&
      upload.size === file.size &&
      upload.targetType === target &&
      (large || upload.fileName === file.name),
  );
  return (
    same.find(({ status }) => status === "COMPLETED") ??
    same.find(({ status }) => status === "SPLITTING") ??
    same.find((upload) => leftoverText(upload) !== undefined || upload.retryable === true)
  );
}

export function earlierUploadText(upload: ImportUpload, fileName: string): string {
  const which =
    upload.fileName === fileName
      ? "이름과 크기가 같은 파일"
      : `크기가 같은 파일(${upload.fileName})`;
  if (upload.status === "COMPLETED" || (leftoverText(upload) && !partlyCreated(upload))) {
    return `${which}을 이 묶음에 이미 넣었습니다. 같은 파일일 수 있습니다. 같은 자료를 그대로 또 올리는 것이면 이 줄을 빼 주세요. ${OVERLAP_GUIDE}`;
  }
  const twice = "다시 올리면 처음부터 만들어 같은 자료가 두 번 들어갈 수 있습니다.";
  // 다른 창이나 기기에서 올리는 중이다. 그쪽이 끝나면 같은 자료가 묶음에 들어온다.
  if (upload.status === "UPLOADING") {
    return `${which}을 다른 곳에서 지금 올리고 있습니다. 함께 올리면 같은 자료가 두 번 들어갈 수 있습니다. 같은 파일이면 빼 주세요.`;
  }
  if (upload.status === "SPLITTING") {
    return `${which}을 지금 나누고 있습니다. ${twice} 같은 파일이면 빼 주세요.`;
  }
  const made = partlyCreated(upload);
  const stopped = made
    ? `${which}이 앞서 ${made}만 묶음에 들어간 채 멈췄습니다.`
    : `${which}을 앞서 올렸는데 나누다가 멈췄습니다.`;
  return `${stopped} ${twice} ${
    upload.status === "FAILED" && upload.retryable === true
      ? "이 줄은 빼고, 큰 파일 올리기에서 이어서 나눠 주세요."
      : OVERLAP_GUIDE
  }`;
}

export const ALREADY_SPLITTING =
  "이미 파일을 나누고 있어 취소하지 않았습니다. 나누기가 끝난 뒤 필요 없는 파일을 묶음에서 빼 주세요.";

function fileSizeLabel(bytes: number): string {
  const mib = 1024 * 1024;
  return bytes % mib === 0 ? String(bytes / mib) + "MiB" : bytes.toLocaleString("ko-KR") + "바이트";
}

function splitLimit(extension: string, limits: LargeUploadLimits | null): number | null {
  if (
    !limits ||
    !limits.extensions.some((ext) => ext.replace(/^\./, "").toLowerCase() === extension)
  )
    return null;
  if (extension === "xls") {
    return limits.xlsMaxBytes ? Math.min(limits.xlsMaxBytes, limits.maxBytes) : null;
  }
  return extension === "csv" || extension === "xlsx" ? limits.maxBytes : null;
}

export function largeUploadHint(limits: LargeUploadLimits | null): string | null {
  if (!limits) return null;
  const formats = new Map<number, string[]>();
  for (const extension of ["xlsx", "csv", "xls"]) {
    const limit = splitLimit(extension, limits);
    if (limit && limit > IMPORT_MAX_FILE_BYTES) {
      formats.set(limit, [...(formats.get(limit) ?? []), extension.toUpperCase()]);
    }
  }
  if (formats.size === 0) return null;
  const sizes = Array.from(
    formats,
    ([size, names]) => names.join("·") + " " + fileSizeLabel(size),
  ).join(", ");
  return (
    "4MB가 넘으면 원본을 그대로 선택하세요. 여러 파일 묶음에서 자동으로 나누어 전송합니다. 파일별 최대 " +
    sizes +
    ", 자료 " +
    limits.maxRows.toLocaleString("ko-KR") +
    "행까지 가능합니다."
  );
}

/** 서버가 조각 올리기를 받고, 그 형식과 크기 안에 있는 파일인지. */
export function canSplit(
  file: Pick<File, "name" | "size">,
  limits: LargeUploadLimits | null,
): boolean {
  const limit = splitLimit(extensionOf(file.name), limits);
  return limit !== null && file.size > 0 && file.size <= limit;
}

/** 선택한 뒤 기능이 꺼지거나 상한이 달라졌으면 기존 접수도 다시 시작하지 않는다. */
export async function checkSplitLimits(
  file: Pick<File, "name" | "size">,
  partBytes: number,
  signal: AbortSignal,
) {
  const list = await listImportBatches(signal);
  if (
    list.sessions !== true ||
    !list.largeUpload ||
    list.largeUpload.partBytes !== partBytes ||
    !canSplit(file, list.largeUpload)
  ) {
    throw new ImportUploadAccessError("unavailable");
  }
}

/** 나누어 올리면 풀리는 한도인지. 무엇이 넘었는지 알려 주지 않는 서버이면 나누어 올려 보게 한다. */
export function splitHelps(error: unknown): boolean {
  const limit = exceededLimit(error);
  return limit === "" || limit === "rows" || limit === "content";
}

const sessionFullText = (maxFiles: number) =>
  `한 묶음에는 파일을 ${maxFiles.toLocaleString("ko-KR")}개까지 넣을 수 있습니다. 새 묶음을 만들어 주세요.`;

/** 서버가 파일을 더할 수 없다고 알렸을 때 양식 대신 보일 이유. */
export function addClosedReason(fileCount: number, maxFiles: number): string {
  return fileCount >= maxFiles
    ? sessionFullText(maxFiles)
    : "이 묶음을 만든 사람만 파일을 더할 수 있습니다. 새 묶음을 만들어 올려 주세요.";
}

/** 묶음에 넣을 수 없는 파일이면 이유를 돌려준다. */
export function sessionFileProblem(file: File, limits: LargeUploadLimits | null) {
  if (!IMPORT_ACCEPTED_EXTENSIONS.some((item) => file.name.toLowerCase().endsWith(item))) {
    return IMPORT_COPY.extension;
  }
  if (file.size === 0) return IMPORT_COPY.emptyFile;
  if (file.size <= IMPORT_MAX_FILE_BYTES || canSplit(file, limits)) return undefined;
  const extension = extensionOf(file.name);
  const limit = splitLimit(extension, limits);
  return limit && limit > IMPORT_MAX_FILE_BYTES
    ? extension.toUpperCase() +
        " 파일의 자동 분할 한도는 " +
        fileSizeLabel(limit) +
        "입니다. 원본을 보관하고 이전 지원을 요청해 주세요."
    : IMPORT_COPY.tooLarge;
}

/** 같은 접수 번호로 다른 내용을 보냈다는 거절. 서버는 처리한 접수의 번호만 기억하므로 앞선 파일은 접수된 것이다. */
function isReceiptOfOtherContent(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 400 &&
    error.fieldErrors?.some(
      ({ field, code }) => field === "Idempotency-Key" && code === "NOT_ALLOWED",
    ) === true
  );
}

const CONTENT_REJECTIONS = ["ENCRYPTED_FILE_REJECTED", "UNSUPPORTED_FILE_TYPE", "FILE_TOO_LARGE"];

/**
 * 결과를 모르는 앞선 접수까지 결론이 난 거절인지. 파일 내용 때문이면 앞선 요청도 접수될 수 없었다.
 * 권한, 이용 상태, 요청 횟수처럼 접수를 찾아보기 전에 나올 수 있는 거절은 아무것도 알려 주지 않는다.
 */
export function settlesEarlierReceipt(error: unknown): boolean {
  if (error instanceof OtherSessionUploadError || isReceiptOfOtherContent(error)) return true;
  if (!(error instanceof ApiError)) return false;
  const limit = exceededLimit(error);
  return (
    CONTENT_REJECTIONS.includes(error.code) ||
    (limit !== undefined && limit !== "" && limit !== "sessionId") ||
    (error.status === 400 && error.fieldErrors?.some(({ field }) => field === "file") === true)
  );
}

export function describeSessionUploadError(
  error: unknown,
  { large, fileCount, maxFiles }: { large: boolean; fileCount: number; maxFiles: number },
): string {
  if (error instanceof OtherSessionUploadError) {
    return "다른 묶음에서 올리던 파일입니다. 그 묶음을 열어 이어 올리거나 취소한 뒤 다시 올려 주세요.";
  }
  if (error instanceof UnreadableFileError) {
    return "파일을 읽지 못했습니다. 파일이 옮겨졌거나 바뀌었을 수 있으니 다시 선택해 주세요.";
  }
  if (isReceiptOfOtherContent(error)) {
    return "앞서 보낸 같은 이름의 파일은 이미 접수됐고, 지금 파일은 내용이 다릅니다. 아래 파일 목록을 확인한 뒤 지금 파일도 넣으려면 다시 시도해 주세요.";
  }
  if (error instanceof ApiError) {
    if (error.status === 403 && error.code === "FORBIDDEN") {
      return "이 묶음에는 파일을 더할 수 없습니다. 묶음을 만든 사람만 더할 수 있고, 가져오기 권한도 있어야 합니다.";
    }
    if (exceededLimit(error) === "" && fileCount >= maxFiles) return sessionFullText(maxFiles);
    if (large && error.status === 429 && error.retryAfterSeconds) {
      return "올리는 파일이 몰려 잠시 멈췄습니다. 받은 내용은 그대로 있으니 잠시 뒤 다시 시도하면 이어서 올립니다.";
    }
    if (large && error.status === 429) {
      return "사무소에서 이미 큰 파일을 올리고 있습니다. 끝나거나 취소된 뒤 다시 시도해 주세요.";
    }
    if (large && error.status === 409) {
      return "앞서 받은 내용과 달라 이어 올릴 수 없습니다. 올리기를 취소한 뒤 파일을 다시 선택해 주세요.";
    }
    if (large && error.status === 404) {
      return "지금은 큰 파일을 올릴 수 없거나 올리던 파일이 취소되었습니다. 파일을 다시 선택해 주세요.";
    }
    if (large && error.status === 413) {
      return "올릴 수 있는 파일 크기를 넘었습니다. 원본을 보관하고 이전 지원을 요청해 주세요.";
    }
  }
  return describeMigrationError(error, "파일을 올리지 못했습니다.");
}

/**
 * 결과를 모르는 앞선 파일과 같은 파일인지 견주지 못해 보내지 않았을 때.
 * found는 묶음을 다시 읽어 앞서 보낸 이름의 파일을 찾았는지이고, 묶음을 읽지 못했으면 undefined다.
 */
export function earlierFileText(found: boolean | undefined): string {
  if (found === undefined) {
    return "앞서 보낸 파일이 접수됐는지 확인하지 못해 아직 올리지 않았습니다. 잠시 뒤 다시 시도해 주세요.";
  }
  const reason =
    "앞서 접수 결과를 확인하지 못한 파일과 같은 파일인지 알 수 없어 아직 올리지 않았습니다.";
  return found
    ? `${reason} 묶음에 앞서 보낸 이름의 파일이 있습니다. 아래 파일 목록에서 확인해 같은 파일이면 빼고, 다른 파일이면 그대로 올려 주세요.`
    : `${reason} 묶음을 다시 읽었지만 앞서 보낸 파일은 보이지 않습니다. 아직 처리 중일 수 있으니 잠시 뒤 아래 파일 목록을 확인하고, 그래도 없으면 그대로 올려 주세요.`;
}

const CHANGED_REASON: Record<string, (action: string) => string> = {
  VERSION_CHANGED: () => "확인한 뒤 바뀌었습니다.",
  NOT_RUNNABLE: (action) =>
    `지금은 ${action}할 수 없습니다. 파일을 열어 상태를 확인해 주세요.${
      action === "실행" ? " 이 파일을 묶음에서 빼면 나머지를 실행할 수 있습니다." : ""
    }`,
  REMOVED: () => "묶음에서 빠졌습니다.",
  ADDED: () => "확인한 뒤 새로 준비됐습니다.",
};

/** 확인한 것과 달라진 파일의 이유. 모르는 값이면 이유를 지어내지 않는다. */
export function changedFileReason(reason: string, action: string): string {
  return CHANGED_REASON[reason]?.(action) ?? "상태가 바뀌었습니다.";
}

export function tooManyFiles(count: number, action: string, maxFiles: number): string {
  return `${action}할 파일이 ${count}개입니다. 한 번에 ${maxFiles.toLocaleString("ko-KR")}개까지만 ${action}할 수 있어 시작하지 않습니다. 새 묶음으로 나누어 진행해 주세요.`;
}

/** 서버가 확인한 목록을 받지 않았을 때. 하나라도 다르면 서버는 아무 파일도 처리하지 않는다. */
function describeRefusedFiles(error: unknown, action: string): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const nothing = `아무 파일도 ${action}하지 않았습니다.`;
  if (error.status === 404) return `묶음에서 빠진 파일이 있거나 묶음을 찾을 수 없어 ${nothing}`;
  if (error.status === 409 && (error.code === "VERSION_CONFLICT" || error.details.changedFiles)) {
    return `확인한 뒤 바뀌었거나 지금 ${action}할 수 없는 파일이 있어 ${nothing}`;
  }
  if (error.status === 400 && error.fieldErrors?.some(({ field }) => field.startsWith("files"))) {
    return `서버가 파일 목록을 받지 않아 ${nothing}`;
  }
  return undefined;
}

/** 확인한 목록 때문에 거절됐는지. 이때는 아무 파일도 처리하지 않았고 목록을 다시 확인해야 한다. */
export function refusesFiles(error: unknown): boolean {
  return describeRefusedFiles(error, "") !== undefined;
}

export function describeSessionRunError(error: unknown, action: string, label: string): string {
  return describeRefusedFiles(error, action) ?? describeSessionActionError(error, label);
}

function describeSessionActionError(error: unknown, action: string): string {
  if (error instanceof ApiError && error.status === 409) {
    return "이미 실행 중이거나 지금 처리할 파일이 없습니다.";
  }
  return describeExecutionError(error, `${action} 요청을 처리하지 못했습니다.`);
}

export function describeSessionStopError(error: unknown, action: string): string {
  return error instanceof ApiError && error.code === "VERSION_CONFLICT"
    ? "누르는 사이 다른 실행이 시작되어 멈추지 않았습니다. 지금 실행은 계속됩니다."
    : describeSessionActionError(error, action);
}

/** 확인한 대상과 서버의 지금 대상이 달라 보내지 않았을 때. */
export function sessionTargetsChanged(action: string): string {
  return `확인하는 사이 ${action}할 파일이 바뀌어 요청을 보내지 않았습니다.`;
}

/** 요청이 거절된 뒤 묶음을 다시 읽었는지에 따라 덧붙이는 안내. 읽지 못했으면 최신 상태라고 하지 않는다. */
export function refreshedText(state: "checking" | "fresh" | "stale"): string {
  if (state === "checking") return "최신 상태를 확인하고 있습니다.";
  return state === "fresh"
    ? "최신 상태로 바꿨으니 확인하고 다시 눌러 주세요."
    : "화면에는 이전 상태가 보일 수 있습니다.";
}

export const SESSION_ALREADY_RUNNING =
  "묶음이 이미 실행 중이라 요청을 보내지 않았습니다. 아래에서 파일별 상태를 확인해 주세요.";

/** 응답을 못 받은 요청을 다시 확인하니 이미 처리됐고 지금은 멈춰 있을 때. */
export const SESSION_NOT_RUNNING =
  "앞서 보낸 요청은 이미 처리됐고 지금은 실행 중이 아닙니다. 남은 파일을 실행하려면 다시 눌러 주세요.";

export function sessionNotSent(action: string): string {
  return `최신 상태를 확인하지 못해 ${action} 요청을 보내지 않았습니다. 잠시 뒤 다시 눌러 주세요.`;
}

export function sessionOutcomeUnknown(action: string): string {
  return `${subjectParticle(action)} 처리됐는지 확인하지 못했습니다. 다시 누르기 전에 아래 상태를 확인해 주세요.`;
}

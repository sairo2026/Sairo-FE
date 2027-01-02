import { readTabPrincipalEpoch } from "../session/session-principal";
import type { SessionScope } from "../session/session-broadcast";
import { sendFormUpload, type UploadProgress } from "./form-upload";
import { API_ERROR_CODES, ApiErrorBodySchema } from "@/lib/api/contracts/errors";
import type { ZodType } from "zod";
import { ApiContractError, ApiError, ApiNetworkError } from "./api-error";
import { CLIENT_BUILD, CLIENT_BUILD_HEADER } from "./client-build";
import type { ApiErrorInput, FieldErrorItem } from "./api-error";
import { emitApiAuthEvent, getSessionRecoveryHandler, getStepUpHandler } from "./auth-events";

export { ApiContractError, ApiError, ApiNetworkError };
export type { ApiErrorInput as ApiErrorBody, FieldErrorItem };

const CSRF_COOKIE_NAME = "XSRF-TOKEN";
const CSRF_HEADER_NAME = "X-XSRF-TOKEN";
const REQUEST_ID_HEADER = "X-Request-Id";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const RETRYABLE_METHODS = new Set(["GET", "HEAD"]);
const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_RETRY = { attempts: 2, baseDelayMs: 300 };

export function parseCookieValue(cookieHeader: string, name: string): string | null {
  for (const part of cookieHeader.split(";")) {
    const cookie = part.trimStart();
    const separatorIndex = cookie.indexOf("=");
    if (separatorIndex === -1) continue;
    if (cookie.slice(0, separatorIndex) === name) {
      try {
        return decodeURIComponent(cookie.slice(separatorIndex + 1)) || null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

function readCsrfToken(): string | null {
  if (typeof document === "undefined") return null;
  return parseCookieValue(document.cookie, CSRF_COOKIE_NAME);
}

/** 서버는 /api 요청을 한 번 받아야 CSRF 쿠키를 내려준다. 쿠키가 없으면 공개 조회로 먼저 받는다. */
const CSRF_PRIMING_PATH = "/api/terms?context=SIGNUP";
let csrfPriming: Promise<void> | null = null;

export async function ensureCsrfToken(): Promise<string | null> {
  const existing = readCsrfToken();
  if (existing !== null || typeof document === "undefined") return existing;
  csrfPriming ??= fetch(CSRF_PRIMING_PATH, {
    credentials: "include",
    headers: { [REQUEST_ID_HEADER]: createRequestId(), [CLIENT_BUILD_HEADER]: CLIENT_BUILD },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  })
    .then(
      () => undefined,
      () => undefined,
    )
    .finally(() => {
      csrfPriming = null;
    });
  await csrfPriming;
  return readCsrfToken();
}

export function createRequestId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // randomUUID는 https에서만 쓸 수 있다. 멱등 키로도 쓰이므로 그 밖에서도 추측할 수 없는 난수로 만든다.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `req-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

type QueryValue = string | number | boolean | readonly string[] | null | undefined;

/** 값이 없는 항목은 빼고 배열은 쉼표로 이어 쿼리 문자열을 붙인다. */
export function withQuery(path: string, params: Record<string, QueryValue>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    if (typeof value === "object") {
      if (value.length > 0) search.set(key, value.join(","));
      continue;
    }
    search.set(key, String(value));
  }
  const query = search.toString();
  if (query === "") return path;
  return `${path}${path.includes("?") ? "&" : "?"}${query}`;
}

export type RetryOptions = {
  attempts?: number;
  baseDelayMs?: number;
  /**
   * false면 클라이언트 시간 초과 뒤에는 다시 보내지 않는다. 서버가 아직 계산 중일 수 있는 느린 조회에서
   * 같은 계산을 겹쳐 시키지 않기 위해서다. 502·503·504와 연결 실패는 그대로 다시 보낸다.
   */
  onTimeout?: boolean;
};

export type ApiFetchOptions<T = unknown> = Omit<RequestInit, "body" | "signal"> & {
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
  onUploadProgress?: UploadProgress;
  /** 조회(GET, HEAD)에만 적용한다. 변경 요청은 중복 실행을 피하려고 다시 보내지 않는다. */
  retry?: false | RetryOptions;
  /** 성공 응답을 이 스키마로 검증한다. */
  schema?: ZodType<T>;
  idempotencyKey?: string;
  /** 세션 만료와 재동의 전역 처리를 건너뛴다. 접근 상태를 직접 확인하는 요청에 쓴다. */
  skipAuthEvents?: boolean;
  /** 재인증 처리를 건너뛴다. 재인증 요청 자체에 쓴다. */
  skipStepUp?: boolean;
};

/** 503 대기 시간이 비정상적으로 길면 화면이 오래 잠기므로 상한(5분)을 둔다. 양수가 아니면 없는 값으로 본다. */
const MAX_UNAVAILABLE_WAIT_SECONDS = 300;

function sanitizeRetryAfter(status: number, value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return undefined;
  return status === 503 ? Math.min(value, MAX_UNAVAILABLE_WAIT_SECONDS) : value;
}

/** Retry-After는 초 단위 숫자이거나 HTTP 날짜 형식이다. 해석하지 못하면 없는 값으로 본다. */
export function parseRetryAfter(value: string | null, now: number = new Date().getTime()) {
  if (value === null || value.trim() === "") return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds;
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.ceil((at - now) / 1000);
}

/** 본문과 헤더가 서로 다른 대기 시간을 주면 더 긴 쪽을 따른다(서버가 정한 시각보다 일찍 다시 보내지 않는다). */
function longerWait(a: number | undefined, b: number | undefined): number | undefined {
  return a !== undefined && b !== undefined ? Math.max(a, b) : (a ?? b);
}

function buildErrorInput(status: number, parsed: unknown, response: Response): ApiErrorInput {
  const result = ApiErrorBodySchema.safeParse(parsed);
  const retryAfterFallback = sanitizeRetryAfter(
    status,
    status === 429 || status === 502 || status === 503 || status === 504
      ? parseRetryAfter(response.headers.get("Retry-After"))
      : undefined,
  );
  // 배포 중 게이트웨이가 돌려주는 JSON에는 본문에 traceId가 없을 수 있어 헤더도 읽는다.
  const headerTraceId = response.headers.get("X-Trace-Id") ?? undefined;
  if (result.success) {
    return {
      ...result.data,
      traceId: result.data.traceId?.trim() || headerTraceId,
      retryAfterSeconds: longerWait(
        sanitizeRetryAfter(status, result.data.retryAfterSeconds),
        retryAfterFallback,
      ),
    };
  }
  const record = typeof parsed === "object" && parsed !== null ? parsed : {};
  const code = "code" in record && typeof record.code === "string" ? record.code : null;
  const message = "message" in record && typeof record.message === "string" ? record.message : null;
  return {
    code: code ?? API_ERROR_CODES.unknown,
    message: message ?? "요청을 처리하지 못했습니다.",
    traceId: headerTraceId,
    // 본문 전체가 계약과 맞지 않아도 형식이 맞는 재시도 정보는 버리지 않는다.
    retryable:
      "retryable" in record && typeof record.retryable === "boolean" ? record.retryable : undefined,
    retryAfterSeconds: longerWait(
      sanitizeRetryAfter(
        status,
        "retryAfterSeconds" in record && typeof record.retryAfterSeconds === "number"
          ? record.retryAfterSeconds
          : undefined,
      ),
      retryAfterFallback,
    ),
  };
}

function errorName(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "name" in error
    ? String(error.name)
    : undefined;
}

function toNetworkError(error: unknown, requestId: string, callerSignal?: AbortSignal) {
  if (errorName(error) === "TimeoutError") {
    return new ApiNetworkError("timeout", requestId);
  }
  if (callerSignal?.aborted) return new ApiNetworkError("aborted", requestId);
  if (errorName(error) === "AbortError") {
    return new ApiNetworkError("aborted", requestId);
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return new ApiNetworkError("offline", requestId);
  }
  return new ApiNetworkError("network", requestId);
}

function combineSignals(timeoutMs: number, callerSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal;
}

const CLIENT_ONLY_KEYS = new Set([
  "body",
  "headers",
  "signal",
  "method",
  "timeoutMs",
  "onUploadProgress",
  "retry",
  "schema",
  "idempotencyKey",
  "skipAuthEvents",
  "skipStepUp",
]);

/** fetch에 그대로 넘길 수 있는 옵션만 남긴다. */
function toFetchInit(options: ApiFetchOptions<unknown>): RequestInit {
  return Object.fromEntries(
    Object.entries(options).filter(([key]) => !CLIENT_ONLY_KEYS.has(key)),
  ) as RequestInit;
}

async function sendOnce<T>(
  path: string,
  options: ApiFetchOptions<T>,
  requestId: string,
  retried: { stepUp: boolean; recovery: boolean; scope: SessionScope; epoch: number },
): Promise<unknown> {
  const { body, headers, signal, method, timeoutMs, idempotencyKey, skipAuthEvents, skipStepUp } =
    options;
  const isMutating = method !== undefined && !SAFE_METHODS.has(method.toUpperCase());
  const { scope, epoch } = retried;
  const csrfToken = isMutating ? await ensureCsrfToken() : null;
  if (readTabPrincipalEpoch(scope) !== epoch) throw new ApiNetworkError("aborted", requestId);

  const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
  const isBlob = typeof Blob !== "undefined" && body instanceof Blob;
  let response: Response;
  try {
    const requestSignal = combineSignals(timeoutMs ?? DEFAULT_TIMEOUT_MS, signal);
    const requestHeaders: HeadersInit = {
      ...(body !== undefined && !isFormData && !isBlob
        ? { "Content-Type": "application/json" }
        : {}),
      ...(csrfToken !== null ? { [CSRF_HEADER_NAME]: csrfToken } : {}),
      ...(isMutating && idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      [REQUEST_ID_HEADER]: requestId,
      [CLIENT_BUILD_HEADER]: CLIENT_BUILD,
      ...headers,
    };
    if (
      method === "POST" &&
      isFormData &&
      options.onUploadProgress &&
      typeof XMLHttpRequest !== "undefined"
    ) {
      response = await sendFormUpload(
        path,
        body,
        new Headers(requestHeaders),
        requestSignal,
        options.onUploadProgress,
      );
    } else {
      response = await fetch(path, {
        ...toFetchInit(options),
        method,
        credentials: "include",
        signal: requestSignal,
        headers: requestHeaders,
        body: body === undefined || isFormData || isBlob ? body : JSON.stringify(body),
      });
    }
  } catch (error) {
    throw toNetworkError(error, requestId, signal);
  }

  if (!response.ok) {
    const parsed: unknown = await response.json().catch(() => null);
    const error = new ApiError(
      response.status,
      buildErrorInput(response.status, parsed, response),
      requestId,
    );

    // 이전 세션의 오류로 새 사용자에게 재인증을 요구하거나 요청을 다시 보내지 않는다.
    if (readTabPrincipalEpoch(scope) !== epoch) throw error;
    const stepUpHandler = getStepUpHandler();
    if (error.isStepUpRequired && !skipStepUp && !retried.stepUp && stepUpHandler) {
      if ((await stepUpHandler(scope)) && readTabPrincipalEpoch(scope) === epoch) {
        return sendOnce(path, options, requestId, { ...retried, stepUp: true });
      }
      throw error;
    }
    const recoverSession = getSessionRecoveryHandler();
    if (
      error.isSessionExpired &&
      !skipAuthEvents &&
      !retried.recovery &&
      path.startsWith("/api/ops/") &&
      recoverSession &&
      (await recoverSession()) &&
      readTabPrincipalEpoch(scope) === epoch
    ) {
      return sendOnce(path, options, requestId, { ...retried, recovery: true });
    }
    if (!skipAuthEvents && readTabPrincipalEpoch(scope) === epoch) {
      if (error.isSessionExpired) emitApiAuthEvent({ type: "session-expired", error, scope });
      else if (error.isReconsentRequired)
        emitApiAuthEvent({ type: "reconsent-required", error, scope });
      else if (error.isOfficeWriteRestricted)
        emitApiAuthEvent({ type: "office-restricted", error, scope });
      else if (error.isSubprocessingConsentRequired)
        emitApiAuthEvent({ type: "consent-required", error, scope });
    }
    throw error;
  }

  if (response.status === 204) return undefined;
  // 응답 본문을 읽다가 끊기거나 시간이 지나는 경우도 오류로 알려, 서버가 처리했는지 알 수 없는 상태를 숨기지 않는다.
  // 변경 요청은 서버가 이미 응답을 시작한 뒤라 처리되었을 가능성이 있어 "연결하지 못함"이 아니라 결과 미확정(timeout)으로 알린다.
  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    const networkError = toNetworkError(error, requestId, signal);
    const readOnly = RETRYABLE_METHODS.has((options.method ?? "GET").toUpperCase());
    throw readOnly || networkError.kind === "aborted"
      ? networkError
      : new ApiNetworkError("timeout", requestId);
  }
  if (text.length === 0) return undefined;
  // 성공 응답이 JSON이 아니면 서버가 처리했는지 알 수 없다. 계약 위반으로 알려 호출한 화면이 결과 미확정으로 다룰 수 있게 한다.
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiContractError(path, ["응답 본문을 해석하지 못했습니다."]);
  }
}

function isRetryable(error: unknown, retry: RetryOptions): boolean {
  if (error instanceof ApiNetworkError) {
    if (error.kind === "timeout" && retry.onTimeout === false) return false;
    return error.kind !== "aborted";
  }
  // 서버가 다시 보내도 소용없다고 했거나 기다릴 시간을 알려 줬다면 짧은 간격으로 자동 재전송하지 않는다.
  return (
    error instanceof ApiError &&
    RETRYABLE_STATUSES.has(error.status) &&
    error.retryable !== false &&
    !(error.retryAfterSeconds !== undefined && error.retryAfterSeconds > 0)
  );
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function apiFetch<T = unknown>(
  path: string,
  options: ApiFetchOptions<T> = {},
): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const retry =
    options.retry === false || !RETRYABLE_METHODS.has(method)
      ? null
      : { ...DEFAULT_RETRY, ...options.retry };
  const requestId = createRequestId();

  const scope = path.startsWith("/api/ops/") ? "operator" : "member";
  const epoch = readTabPrincipalEpoch(scope);
  let data: unknown;
  for (let attempt = 0; ; attempt += 1) {
    try {
      data = await sendOnce(path, options, requestId, {
        stepUp: false,
        recovery: false,
        scope,
        epoch,
      });
      break;
    } catch (error) {
      if (
        readTabPrincipalEpoch(scope) !== epoch ||
        retry === null ||
        attempt >= retry.attempts ||
        !isRetryable(error, retry)
      )
        throw error;
      await wait(retry.baseDelayMs * 2 ** attempt);
    }
  }

  if (options.schema) {
    const result = options.schema.safeParse(data);
    if (!result.success) {
      throw new ApiContractError(
        path,
        result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
      );
    }
    return result.data;
  }
  return data as T;
}

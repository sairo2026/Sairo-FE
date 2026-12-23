import { ApiError, ApiNetworkError } from "./api-error";

export type ErrorScreenKind =
  | "unauthenticated"
  | "forbidden"
  | "not-found"
  | "rate-limited"
  | "server"
  | "unavailable"
  | "rejected"
  | "network"
  | "timeout";

/** 오류를 어떤 공통 오류 화면으로 보여줄지 정한다. 문자열 메시지가 아니라 상태와 코드로 분기한다. */
export function toErrorScreenKind(error: unknown): ErrorScreenKind {
  if (error instanceof ApiNetworkError) return error.kind === "timeout" ? "timeout" : "network";
  if (error instanceof ApiError) {
    if (error.status === 401) return "unauthenticated";
    if (error.status === 403) return "forbidden";
    if (error.status === 404) return "not-found";
    if (error.status === 429) return "rate-limited";
    // 503은 점검이라고 단정하지 않는다. 서버가 잠시 응답하지 못한다는 사실만 알려 준다.
    if (error.status === 503) return "unavailable";
    // 서버가 응답을 기다리다 끊은 요청은 처리됐는지 알 수 없다. 연결 시간 초과와 같은 안내를 쓴다.
    if (error.status === 408) return "timeout";
    // 입력이나 현재 상태 때문에 거절된 요청은 같은 요청을 다시 보내도 결과가 같다.
    if (error.status >= 400 && error.status < 500) return "rejected";
  }
  return "server";
}

const TRANSIENT_GATEWAY_STATUSES = new Set([502, 503, 504]);

/**
 * 서버가 재시작하는 등 잠시 뒤 다시 보내면 풀리는 오류인지 판정한다. 사용자의 취소는 제외한다.
 * 서버가 다시 보내도 소용없다(retryable=false)고 알린 응답은 자동으로 다시 보내지 않는다.
 */
export function isTransientGatewayError(error: unknown): boolean {
  if (error instanceof ApiNetworkError) return error.kind !== "aborted";
  return (
    error instanceof ApiError &&
    TRANSIENT_GATEWAY_STATUSES.has(error.status) &&
    error.retryable !== false
  );
}

/** 이미 불러온 내용을 유지한 채 안내만 띄워도 되는 일시적인 실패인지 본다. 취소와 서버가 거절한 4xx는 제외한다. */
export function isTemporaryFailure(error: unknown): boolean {
  if (error instanceof ApiNetworkError) return error.kind !== "aborted";
  return (
    error instanceof ApiError &&
    (error.status === 408 || error.status === 429 || error.status >= 500)
  );
}

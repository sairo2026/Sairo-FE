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

const errorIds = new WeakMap<object, number>();
let lastErrorId = 0;

/**
 * 오류 객체마다 다른 번호를 준다. 같은 대기 시간(예: Retry-After 30)을 연달아 받아도 새 실패마다
 * 카운트다운을 처음부터 다시 세도록 컴포넌트 key에 쓴다.
 */
export function errorInstanceId(error: unknown): number {
  if (typeof error !== "object" || error === null) return 0;
  let id = errorIds.get(error);
  if (id === undefined) {
    lastErrorId += 1;
    id = lastErrorId;
    errorIds.set(error, id);
  }
  return id;
}

const errorObservedTimes = new WeakMap<object, number>();

/**
 * 이 오류 객체를 처음 화면에서 본 시각(ms). 화면을 다시 열어도 같은 오류 객체(쿼리 캐시)면 같은 값을 돌려줘서,
 * 서버가 알려 준 대기 시간을 처음부터 다시 세지 않고 남은 시간만 보이게 하는 데 쓴다.
 */
export function errorObservedAt(error: unknown): number {
  if (typeof error !== "object" || error === null) return new Date().getTime();
  let at = errorObservedTimes.get(error);
  if (at === undefined) {
    at = new Date().getTime();
    errorObservedTimes.set(error, at);
  }
  return at;
}

/**
 * 조회가 오류를 받은 실제 시각(예: query.state.errorUpdatedAt)을 알면 그 시각을 처음 본 시각으로 기록한다.
 * 여러 조회가 끝날 때까지 스켈레톤을 보인 화면이 오류를 처음 그리는 시각으로 서버 대기를 늘리지 않게 한다.
 * 이미 기록된 시각이 더 이르면 바꾸지 않는다.
 */
export function noteErrorObservedAt(error: unknown, at: number): void {
  if (typeof error !== "object" || error === null || !(at > 0)) return;
  const known = errorObservedTimes.get(error);
  if (known === undefined || at < known) errorObservedTimes.set(error, at);
}

/** 다시 시도해도 되는 오류인지. 서버가 retryable을 주면 그 값을, 없으면 상태로 판단한다(취소·4xx 거절 제외). */
export function isRetryEligible(error: unknown): boolean {
  if (error instanceof ApiError && error.retryable !== undefined) return error.retryable;
  return isTemporaryFailure(error);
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

/**
 * 서버가 '이 시간 뒤에 다시 보내 달라'(Retry-After)고 한 실패 조회가 아직 그 대기 안에 있는지 본다.
 * 창 활성화·네트워크 재연결·화면 재진입 같은 자동 재조회가 서버의 대기 지시를 앞질러 요청을 보내지 않게 하는 데 쓴다.
 * 조회 상태(오류와 오류 시각)에서만 계산하므로 별도 전역 상태가 없고, 세션 전환으로 캐시가 비워지면 함께 사라진다.
 */
export function isWithinServerWait(
  state: { error: unknown; errorUpdatedAt: number },
  now: number = new Date().getTime(),
): boolean {
  const { error } = state;
  if (!(error instanceof ApiError)) return false;
  const seconds = error.retryAfterSeconds ?? 0;
  return seconds > 0 && now < state.errorUpdatedAt + seconds * 1000;
}

/** 이미 불러온 내용을 유지한 채 안내만 띄워도 되는 일시적인 실패인지 본다. 취소와 서버가 거절한 4xx는 제외한다. */
export function isTemporaryFailure(error: unknown): boolean {
  if (error instanceof ApiNetworkError) return error.kind !== "aborted";
  return (
    error instanceof ApiError &&
    (error.status === 408 || error.status === 429 || error.status >= 500)
  );
}

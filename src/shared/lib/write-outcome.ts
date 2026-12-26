import { ApiContractError, ApiError, ApiNetworkError } from "@/shared/api/api-error";
import { isSupportReference } from "./error-reference";

/**
 * 저장 요청이 서버에서 처리됐는지 알 수 없는 실패인지 가른다.
 * 연결 끊김·시간 초과·응답을 읽다 끊김, 서버 오류(5xx, 408), 성공 응답을 해석하지 못한 경우가 해당한다.
 * 이때 서버는 저장을 이미 끝냈을 수 있어, 같은 내용을 그대로 다시 보내면 중복으로 만들어질 수 있다.
 * 400·403·409처럼 서버가 요청을 분명히 거절한 응답은 저장되지 않았으므로 여기에 넣지 않는다.
 */
export function isWriteOutcomeUnknown(error: unknown): boolean {
  if (error instanceof ApiNetworkError || error instanceof ApiContractError) return true;
  return error instanceof ApiError && (error.status === 408 || error.status >= 500);
}

/** 서버가 알려 준 추적 번호가 있으면 문의할 때 쓰도록 문구 끝에 붙인다. */
export function withWriteReference(message: string, error: unknown): string {
  return error instanceof ApiError && isSupportReference(error.traceId)
    ? `${message} (오류 참조번호: ${error.traceId})`
    : message;
}

/**
 * 저장 결과를 알 수 없을 때의 안내. 인터넷이나 서버 문제로 단정하지 않고, 다시 저장하기 전에
 * 이미 저장되었는지 확인할 곳을 알려 준다. `where`는 '업무 목록'처럼 '~에서'가 붙는 이름이다.
 */
export function describeWriteOutcomeUnknown(where: string, error?: unknown): string {
  return withWriteReference(
    `저장 결과를 확인하지 못했습니다. 같은 내용을 다시 저장하기 전에 ${where}에서 이미 저장되었는지 먼저 확인해 주세요.`,
    error,
  );
}

import { ApiError } from "@/shared/api/client";
import { withWriteReference } from "@/shared/lib/write-outcome";
import {
  describeAuthError,
  fieldErrorMap,
  isApiCode,
  isApiStatus,
} from "@/shared/lib/api-messages";

export { fieldErrorMap, isApiCode, isApiStatus };

const MESSAGE_BY_CODE: Record<string, string> = {
  CANDIDATE_LIMIT_EXCEEDED:
    "후보 매물은 자기 사무소 매물과 허용받은 매물을 합쳐 20개까지 고를 수 있습니다.",
  CANDIDATE_NOT_ALLOWED:
    "신청 권한이 없는 매물이 포함되어 있습니다. 허용이 없거나 회수된 매물은 후보로 고를 수 없습니다.",
  PERIOD_TOO_LONG: "방문 가능 기간은 오늘부터 30일 안으로 정해 주세요.",
  CUSTOMER_ARCHIVED: "보관된 고객은 선택할 수 없습니다. 고객을 복원한 뒤 다시 시도해 주세요.",
  DEPUTY_VISIT_LOCKED: "지금은 이 방문 업무를 진행할 수 없습니다. 고객지원에 문의해 주세요.",
  INVALID_TRANSITION:
    "지금 상태에서는 처리할 수 없습니다. 화면을 새로 고쳐 현재 상태를 확인해 주세요.",
  SCHEDULE_CONFLICT:
    "담당자나 고객, 매물의 방문 일정이 겹칩니다. 시간이나 담당자를 바꾼 뒤 다시 시도해 주세요.",
  TIME_OUT_OF_RANGE:
    "출입승인이 없거나 허용된 시간 범위를 벗어난 구성입니다. 승인과 시간을 확인해 주세요.",
  PRIMARY_APPROVER_EXISTS:
    "같은 기간에 유효한 대표 승인자 출입승인이 이미 있습니다. 공동 승인자로 등록하거나 기간을 바꿔 주세요.",
  IMPACT_NOT_ACKNOWLEDGED:
    "이미 확정된 방문에 영향이 있습니다. 영향을 확인한 뒤 다시 저장해 주세요.",
  APPROVER_READ_ONLY:
    "공동 승인자는 조건을 입력하거나 신청을 선택할 수 없고 읽기만 할 수 있습니다.",
  NOTICE_VERSION_CHANGED:
    "개인정보 안내가 바뀌었습니다. 화면을 새로 고쳐 안내를 확인한 뒤 다시 시도해 주세요.",
  VISIT_REQUEST_INVALID_STATE:
    "이미 처리되었거나 희망 시작 시각이 지난 신청입니다. 목록을 새로 불러와 다른 신청을 선택해 주세요.",
  APPLY_GRANT_INACTIVE:
    "이 매물의 신청 허용이 회수되었거나 만료되어 신청할 수 없습니다. 허용한 사무소에 문의해 주세요.",
  APPLY_GRANT_DUPLICATE_ACTIVE: "같은 대상에게 적용 중인 허용이 이미 있습니다.",
  APPLY_GRANT_TARGET_INVALID:
    "허용할 수 없는 대상입니다. 자기 사무소이거나 인증이 끝나지 않은 사무소, 승인된 대표·소속공인중개사가 아닌 중개사는 고를 수 없습니다.",
  VISIT_REQUEST_DUPLICATE_ACTIVE:
    "이 후보 매물에는 신청 대기 중인 신청이 이미 있습니다. 철회한 뒤 다시 신청해 주세요.",
  APPROVER_CONDITION_EXPIRED:
    "승인자 조건의 적용 기간이 끝났습니다. 승인자가 조건을 다시 등록한 뒤 신청해 주세요.",
  APPROVER_CONDITION_MISSING:
    "승인자 조건이 아직 등록되지 않았습니다. 승인자가 조건을 등록한 뒤 신청해 주세요.",
  VISIT_REVIEW_WINDOW_CLOSED:
    "평가 입력 기한이 지났거나 완료된 방문이 아니어서 평가를 입력할 수 없습니다.",
  VISIT_REVIEW_LOCKED:
    "이의가 접수되었거나 수정 횟수를 모두 사용해 더 이상 바꿀 수 없는 평가입니다.",
  VISIT_REVIEW_DISPUTE_EXISTS: "이 평가에는 이미 이의가 접수되었습니다. 지원 문의로 연락해 주세요.",
  VISIT_REVIEW_DISPUTE_WINDOW_CLOSED: "마지막 입력 시각부터 30일이 지나 이의를 낼 수 없습니다.",
  SENSITIVE_DATA_DETECTED:
    "주민등록번호나 전체 계좌번호는 입력할 수 없습니다. 해당 내용을 지워 주세요.",
  PREFERRED_BROKER_LIMIT_EXCEEDED:
    "선호 중개사는 최대 5명까지 지정할 수 있습니다. 한 명을 해제한 뒤 다시 지정해 주세요.",
  PREFERRED_BROKER_DUPLICATE: "이미 선호 중개사로 지정한 중개사입니다.",
  APPROVER_CLAIM_NOT_ALLOWED:
    "인증을 진행할 수 없는 번호입니다. 번호를 확인하거나 링크를 다시 열어 주세요.",
  VERIFICATION_CODE_INVALID: "인증번호가 맞지 않습니다. 다시 확인해 주세요.",
  TOKEN_EXPIRED: "인증번호 유효 시간이 지났습니다. 인증번호를 다시 받아 주세요.",
  TOKEN_INVALID: "사용할 수 없는 인증번호입니다. 인증번호를 다시 받아 주세요.",
  APPROVER_APPROVAL_ALREADY_LINKED: "이미 다른 계정에 연결된 출입승인입니다.",
  BULK_LIMIT_EXCEEDED: "한 번에 최대 20개 출입승인까지 적용할 수 있습니다.",
  PUBLIC_LINK_EXPIRED: "링크가 만료되었습니다. 방문을 조율하는 사무소에 새 링크를 요청해 주세요.",
  PUBLIC_LINK_NOT_FOUND: "링크가 잘못되었거나 만료되었습니다. 받은 링크를 다시 확인해 주세요.",
  VERSION_CONFLICT: "다른 사용자가 먼저 수정했습니다. 최신 내용을 불러온 뒤 다시 시도해 주세요.",
  FORBIDDEN: "이 작업을 할 권한이 없습니다.",
  RESOURCE_NOT_FOUND: "대상을 찾을 수 없습니다.",
};

export function describeVisitError(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.status !== 429 && error.status < 500) {
    const known = MESSAGE_BY_CODE[error.code];
    if (known) return known;
  }
  return describeAuthError(error, fallback);
}

/**
 * 링크 발급·재발급의 응답을 받지 못했을 때의 안내. 링크 주소는 발급 응답에만 있어 놓치면 다시 볼 수 없고,
 * 재발급은 이전 링크를 바로 쓸 수 없게 만든다. 그래서 상태를 먼저 확인하고 재발급은 한 번만 하도록 알린다.
 */
export function describeLinkIssueOutcomeUnknown(isReissue: boolean, error?: unknown): string {
  const lead = isReissue
    ? "링크 재발급 결과를 확인하지 못했습니다. 새 링크가 이미 만들어졌다면 이전 링크는 사용할 수 없고, 새 링크 주소는 다시 볼 수 없습니다."
    : "링크 발급 결과를 확인하지 못했습니다. 링크가 이미 만들어졌을 수 있지만 주소는 다시 볼 수 없습니다.";
  return withWriteReference(
    `${lead} 링크 상태를 새로 불러왔으니 확인한 뒤, 새 링크를 받지 못했다면 ‘링크 재발급’을 한 번만 눌러 주세요.`,
    error,
  );
}

export function describeRequestQuota(error: unknown): string | undefined {
  if (!(error instanceof ApiError) || error.code !== "VISIT_REQUEST_QUOTA_EXCEEDED") {
    return undefined;
  }
  if (error.details.quotaScope === "APPROVAL") {
    return "이 매물의 신청 대기 한도에 도달했습니다. 신청을 철회하거나 다른 신청이 종결되기를 기다려 주세요.";
  }
  const current = error.details.current;
  const suffix = typeof current === "number" ? ` (현재 ${current}건)` : "";
  return `동시에 진행할 수 있는 신청 한도에 도달했습니다${suffix}. 진행 중인 신청을 철회하거나 종결되기를 기다려 주세요.`;
}

export function violatedRuleCodes(error: unknown): string[] {
  if (!(error instanceof ApiError) || error.code !== "APPROVER_CONDITION_VIOLATED") return [];
  return error.details.violatedRules ?? [];
}

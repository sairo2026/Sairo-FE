import type { SubprocessingStatus } from "../api/subprocessing-consent.api";

/** 제한 중에도 쓸 수 있는 업무의 한국어 표시. 이 파일이 화면과 403 안내가 함께 쓰는 유일한 원본이다. */
const TASK_GROUPS: readonly { label: string; codes: readonly string[] }[] = [
  { label: "조회", codes: ["VIEW"] },
  { label: "자료 내보내기", codes: ["EXPORT"] },
  { label: "자료 반환", codes: ["RETURN"] },
  { label: "권리 요청·정정·삭제", codes: ["PRIVACY_REQUEST", "CORRECTION", "DELETION"] },
  { label: "링크 폐기·재발급", codes: ["LINK_REVOKE", "LINK_REISSUE"] },
  { label: "방문 취소", codes: ["VISIT_CANCEL"] },
  { label: "동의 철회", codes: ["CONSENT_WITHDRAWAL"] },
  { label: "구독 결제 해지", codes: ["SUBSCRIPTION_BILLING"] },
  { label: "재위탁 동의 화면", codes: ["CONSENT_SCREEN"] },
  { label: "지원 문의", codes: ["SUPPORT_INQUIRY"] },
  { label: "기존 링크로 받은 고객·승인자 응답", codes: ["EXISTING_LINK_RESPONSE"] },
];

/** 서버가 허용 업무 코드를 내려 주지 않는 화면(동의 상태 조회)에서 쓰는 기본 안내. */
export const DEFAULT_ALLOWED_TASKS: readonly string[] = [
  "조회",
  "자료 내보내기",
  "권리 요청·정정·삭제",
  "링크 폐기·재발급·연장",
  "방문 취소",
  "동의 철회",
  "구독 결제 해지",
  "지원 문의",
  "기존 링크로 받은 고객·승인자 응답",
];

/**
 * 서버가 준 허용 업무 코드를 표시 문구로 바꾼다. 코드가 없거나 하나도 알아볼 수 없으면 기본 안내를 쓴다.
 * 알 수 없는 코드는 새 업무가 추가된 것일 수 있어 조용히 건너뛴다.
 */
export function allowedTaskLabels(codes?: readonly string[] | null): readonly string[] {
  if (!codes || codes.length === 0) return DEFAULT_ALLOWED_TASKS;
  const known = new Set(codes);
  const labels = TASK_GROUPS.filter((group) => group.codes.some((code) => known.has(code))).map(
    (group) => group.label,
  );
  return labels.length > 0 ? labels : DEFAULT_ALLOWED_TASKS;
}

/** 서버가 지금 새 개인정보 저장 제한 중이라고 알려 준 경우에만 true다. 그 밖의 값으로 짐작하지 않는다. */
export function isRestricted(
  status: SubprocessingStatus | undefined,
): status is SubprocessingStatus {
  return status !== undefined && status.enabled && status.restricted;
}

export const RESTRICTION_HEADLINE = "새 개인정보 저장과 새 방문 링크 발송이 제한 중입니다.";
export const RESTRICTION_REASON =
  "필수 재위탁 동의가 없어 제한되었습니다. 필수 동의가 기록되면 제한이 풀립니다.";
export const ALLOWED_TASKS_TITLE = "제한 중에도 쓸 수 있는 업무";

/** 제한 안내에 덧붙이는 서버 날짜 문장. 이행 기간 종료일은 이행 기간 안내가 따로 보여 준다. */
export function describeRestrictionDates(status: SubprocessingStatus): string[] {
  return status.effectiveOn
    ? [`${status.effectiveOn} 이후 승인된 사무소는 필수 동의 전까지 제한됩니다.`]
    : [];
}

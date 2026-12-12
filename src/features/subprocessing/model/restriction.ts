import type { SubprocessingStatus } from "../api/subprocessing-consent.api";

/**
 * BE가 403 본문과 제한 규칙에 쓰는 허용 업무 코드 전체(OfficeWriteRestrictionInterceptor.ALLOWED_TASKS).
 * 화면의 기본 목록은 이 전체 코드를 아래 표시 규칙으로 바꾼 결과이며, 표시 문구는 이 파일에서만 정한다.
 */
export const SERVER_ALLOWED_TASK_CODES: readonly string[] = [
  "VIEW",
  "EXPORT",
  "RETURN",
  "PRIVACY_REQUEST",
  "CORRECTION",
  "DELETION",
  "LINK_REVOKE",
  "LINK_REISSUE",
  "VISIT_CANCEL",
  "CONSENT_WITHDRAWAL",
  "SUBSCRIPTION_BILLING",
  "CONSENT_SCREEN",
  "SUPPORT_INQUIRY",
  "EXISTING_LINK_RESPONSE",
];

/**
 * 제한 중에도 쓸 수 있는 업무의 표시 규칙. 서비스 안내(문서 17)의 항목 중 서버가 실제로 허용하는 코드만 담는다.
 * 링크 연장은 서버가 응답에서 LINK_EXTEND를 명시할 때만 안내한다.
 */
const TASK_GROUPS: readonly {
  label: string;
  codes: readonly string[];
  parts?: readonly string[];
  prefix?: string;
}[] = [
  { label: "조회", codes: ["VIEW"] },
  { label: "자료 내보내기", codes: ["EXPORT"] },
  { label: "자료 반환", codes: ["RETURN"] },
  {
    label: "권리 요청·정정·삭제",
    codes: ["PRIVACY_REQUEST", "CORRECTION", "DELETION"],
    parts: ["권리 요청", "정정", "삭제"],
  },
  {
    label: "링크 폐기·재발급",
    codes: ["LINK_REVOKE", "LINK_REISSUE"],
    parts: ["폐기", "재발급"],
    prefix: "링크 ",
  },
  { label: "링크 연장", codes: ["LINK_EXTEND"] },
  { label: "방문 취소", codes: ["VISIT_CANCEL"] },
  { label: "동의 철회", codes: ["CONSENT_WITHDRAWAL"] },
  { label: "재위탁 동의 화면", codes: ["CONSENT_SCREEN"] },
  { label: "구독·결제·해지", codes: ["SUBSCRIPTION_BILLING"] },
  { label: "지원 문의", codes: ["SUPPORT_INQUIRY"] },
  { label: "기존 링크로 받은 고객·승인자 응답", codes: ["EXISTING_LINK_RESPONSE"] },
];

function labelsOf(codes: readonly string[]): readonly string[] {
  const known = new Set(codes);
  return TASK_GROUPS.flatMap(({ label, codes, parts, prefix = "" }) => {
    if (!codes.some((code) => known.has(code))) return [];
    if (!parts) return [label];
    return [prefix + parts.filter((_, index) => known.has(codes[index])).join("·")];
  });
}

/** 서버가 허용 업무 코드를 내려 주지 않는 화면(동의 상태 조회)에서 쓰는 기본 목록. 서버 코드 전체를 바꾼 결과다. */
export const DEFAULT_ALLOWED_TASKS: readonly string[] = labelsOf(SERVER_ALLOWED_TASK_CODES);

/**
 * 서버가 허용 업무 목록을 생략했을 때만 기본 목록을 쓴다.
 * 알 수 없는 코드는 새 업무가 추가된 것일 수 있어 조용히 건너뛴다.
 */
export function allowedTaskLabels(codes?: readonly string[] | null): readonly string[] {
  return codes ? labelsOf(codes) : DEFAULT_ALLOWED_TASKS;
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

/**
 * 제한 안내에 덧붙이는 서버 날짜 문장. 이 사무소가 왜 제한됐는지는 FE가 알 수 없으므로 시행일 사실만 적는다.
 * 이행 기간 종료일은 이행 기간 안내가 따로 보여 준다.
 */
export function describeRestrictionDates(status: SubprocessingStatus): string[] {
  return status.effectiveOn ? [`신규 승인 사무소 제한 시행일은 ${status.effectiveOn}입니다.`] : [];
}

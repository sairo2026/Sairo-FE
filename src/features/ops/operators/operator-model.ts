import { ApiError } from "@/shared/api/client";
import { countCodePoints } from "@/shared/lib/format";
import type { OpsStatusMap } from "../components/common/ops-status-badge";
import { describeOpsError } from "../model/ops-errors";

export const OPERATOR_STATUS: OpsStatusMap = {
  ACTIVE: { label: "활성", tone: "green" },
  DISABLED: { label: "비활성", tone: "gray" },
};

export const INVITATION_STATUS: OpsStatusMap = {
  PENDING: { label: "대기", tone: "blue" },
  ACCEPTED: { label: "수락", tone: "green" },
  EXPIRED: { label: "만료", tone: "gray" },
  CANCELLED: { label: "취소", tone: "red" },
};

export const INVITATION_VALID_HOURS = 72;

export const OPERATOR_DISPLAY_NAME_MAX = 50;

// BE의 String.strip()과 정규식 \s는 서로 다른 공백 문자를 대상으로 한다.
const JAVA_WHITESPACE = String.raw`[\t-\r\u001c-\u0020\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]`;
const DISPLAY_NAME_EDGES = new RegExp("^" + JAVA_WHITESPACE + "+|" + JAVA_WHITESPACE + "+$", "g");
const HTML_MARKUP = /<[\t-\r ]*[/!?]?[\t-\r ]*[a-zA-Z]|<[\t-\r ]*[/!?]/;

export function validateOperatorDisplayName(value: string) {
  const name = value.replace(DISPLAY_NAME_EDGES, "");
  if (!name) return { error: "표시 이름을 입력해 주세요." };
  if (countCodePoints(name) > OPERATOR_DISPLAY_NAME_MAX) {
    return { error: `표시 이름은 ${OPERATOR_DISPLAY_NAME_MAX}자 이하로 입력해 주세요.` };
  }
  if (HTML_MARKUP.test(name)) return { error: "HTML은 입력할 수 없습니다." };
  return { name };
}

/**
 * 감사 이력 행위 종류의 한글 이름. 서버(BE)가 감사 기록을 남기는 코드를 모두 담는다.
 * 코드가 늘면 여기에 더한다. audit-labels.test.ts가 알려진 코드의 누락을 막는다.
 */
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  ANNOUNCEMENT_CREATED: "공지 작성",
  ANNOUNCEMENT_ENDED: "공지 종료",
  ANNOUNCEMENT_PUBLISHED: "공지 게시",
  ANNOUNCEMENT_REVIEW_SUBMITTED: "공지 검토 요청",
  ANNOUNCEMENT_REVISED: "공지 수정",
  ANNOUNCEMENT_SCHEDULED: "공지 게시 예약",
  ARCHIVE_GRANT_ISSUED: "보관 권한 발급",
  ARCHIVE_GRANT_TRANSFERRED: "보관 권한 이전",
  AUTHORITY_REQUEST_CLOSED: "수사기관 요청 종결",
  AUTHORITY_REQUEST_RECORDED: "수사기관 요청 기록",
  BUSINESS_CALENDAR_UPDATED: "영업일 달력 변경",
  COMPANY_INQUIRY_TEST_RECORDED: "문의 수신 시험 기록",
  COMPANY_SERVICE_INFO_CREATED: "회사 정보 등록",
  DELETION_QUEUE_CANCELLED: "파기 대상 취소",
  DELETION_QUEUE_EXCLUDED: "파기 대상 제외",
  DELETION_QUEUE_HOLD_REQUESTED: "보존 예외 요청",
  DELETION_QUEUE_EXECUTED: "파기 실행",
  DELETION_QUEUE_PREVIEWED: "파기 미리보기",
  DELETION_QUEUE_VERIFIED: "파기 검증",
  FILE_RETENTION_HELD: "원본 파일 삭제 보류",
  FILE_RETENTION_RELEASED: "원본 파일 보류 해제",
  ENTERPRISE_LEAD_ASSIGNED: "기업 도입 문의 담당 배정",
  ENTERPRISE_LEAD_CLOSED: "기업 도입 문의 종결",
  ENTERPRISE_LEAD_CONSULTATION_STARTED: "기업 도입 상담 시작",
  ENTERPRISE_LEAD_CONTRACTED: "기업 도입 계약 체결",
  ENTERPRISE_LEAD_REOPENED: "기업 도입 문의 재개",
  ENTERPRISE_LEAD_VIEWED: "기업 도입 문의 조회",
  ENTERPRISE_QUOTE_ISSUED: "기업 도입 견적 발행",
  GUEST_PRIVACY_INTAKE_CLOSED: "비회원 권리 요청 종결",
  GUEST_PRIVACY_INTAKE_CONVERTED: "비회원 권리 요청 전환",
  IMPORT_SUPPORT_DELIVERED: "이전 지원 납품",
  IMPORT_SUPPORT_EXECUTED: "이전 지원 실행",
  IMPORT_SUPPORT_MAPPING_SAVED: "이전 지원 매핑 저장",
  IMPORT_SUPPORT_QUOTED: "이전 지원 견적 제시",
  IMPORT_SUPPORT_REJECTED: "이전 지원 거절",
  IMPORT_SUPPORT_REVIEW_SUBMITTED: "이전 지원 검수 요청",
  IMPORT_SUPPORT_STARTED: "이전 지원 시작",
  IMPORT_SUPPORT_VIEWED: "이전 지원 조회",
  INCIDENT_CREATED: "장애·사고 등록",
  INCIDENT_UPDATED: "장애·사고 변경",
  INTEGRATION_CHECKED: "연동 점검",
  INTEGRATION_UPDATED: "연동 설정 변경",
  KAKAO_UNLINK_RETRY_REQUESTED: "카카오 연결 해제 재시도 요청",
  MEMBER_EMERGENCY_SUSPENDED: "회원 긴급 정지",
  OFFICE_CHANGE_APPROVED: "사무소 변경 승인",
  OFFICE_CHANGE_REJECTED: "사무소 변경 반려",
  OFFICE_EVIDENCE_DOWNLOAD_URL_ISSUED: "사무소 증빙 내려받기 주소 발급",
  OFFICE_REGISTRATION_APPROVED: "사무소 인증 승인",
  OFFICE_REGISTRATION_CHECKLIST_UPDATED: "사무소 인증 점검표 변경",
  OFFICE_REGISTRATION_REJECTED: "사무소 인증 반려",
  OFFICE_REGISTRATION_SUPPLEMENT_REQUESTED: "사무소 인증 보완 요청",
  OFFICE_REVOKED: "사무소 인증 회수",
  OPERATOR_BOOTSTRAP_INVITATION_CREATED: "최초 운영자 초대 생성",
  OPERATOR_DISABLED: "운영자 비활성화",
  OPERATOR_DISPLAY_NAME_CHANGED: "운영자 표시 이름 변경",
  OPERATOR_ENABLED: "운영자 재활성화",
  OPERATOR_INVITATION_ACCEPTED: "운영자 초대 수락",
  OPERATOR_INVITATION_CANCELLED: "운영자 초대 취소",
  OPERATOR_INVITATION_CREATED: "운영자 초대 생성",
  OPERATOR_INVITATION_EXPIRED: "운영자 초대 만료",
  OPERATOR_ROLE_GRANTED: "운영자 역할 배정",
  OPERATOR_ROLE_REVOKED: "운영자 역할 회수",
  OWNER_TRANSFER_APPROVED: "대표 이전 승인",
  POLICY_DOCUMENT_CREATED: "정책 문서 작성",
  POLICY_DOCUMENT_PUBLISHED: "정책 문서 게시",
  POLICY_DOCUMENT_REVIEW_SUBMITTED: "정책 문서 검토 요청",
  PRICE_CHANGE_NOTICES_CREATED: "가격 변경 안내 생성",
  PRICE_SCHEDULE_APPROVED: "요금표 승인",
  PRICE_SCHEDULE_CREATED: "요금표 작성",
  PRIVACY_INCIDENT_CREATED: "개인정보 사고 등록",
  PRIVACY_INCIDENT_EVIDENCE_UPDATED: "개인정보 사고 증빙 변경",
  PRIVACY_REQUEST_PROCESSED: "개인정보 요청 처리",
  PRIVACY_REQUEST_VIEWED: "개인정보 요청 조회",
  PROMOTION_CAMPAIGN_ACTIVATED: "프로모션 캠페인 활성화",
  LAUNCH_PROMOTION_TARGET_PROPOSED: "출시 프로모션 특별 대상 제안",
  LAUNCH_PROMOTION_TARGET_APPROVED: "출시 프로모션 특별 대상 승인",
  LAUNCH_PAID_PROMOTION_POLICY_PROPOSED: "출시 유료 프로모션 정책 제안",
  LAUNCH_PAID_PROMOTION_POLICY_APPROVED: "출시 유료 프로모션 정책 승인",
  LAUNCH_PAID_PROMOTION_CONTRACT_WITHDRAWN: "출시 유료 프로모션 계약 철회",
  SPECIAL_PROMOTION_ISSUANCE_PROPOSED: "특별 무료 혜택 발급 중지·재개 제안",
  SPECIAL_PROMOTION_ISSUANCE_APPROVED: "특별 무료 혜택 발급 중지·재개 승인",
  REPRESENTATIVE_DECISION: "대표 단독 결정",
  OPERATOR_REPRESENTATIVE_GRANTED: "대표 권한 지정",
  OPERATOR_REPRESENTATIVE_REVOKED: "대표 권한 회수",
  OPERATOR_REPRESENTATIVE_ASSIGNED_BY_MIGRATOR: "대표 권한 최초 지정(마이그레이터)",
  PROMOTION_CAMPAIGN_CREATED: "프로모션 캠페인 작성",
  PROMOTION_CAMPAIGN_ENDED: "프로모션 캠페인 종료",
  PROMOTION_GRANTED: "프로모션 부여",
  PROMOTION_PERIOD_RECONCILED: "프로모션 기간 대사",
  PROMOTION_RECONCILIATION_CANCELLED: "프로모션 대사 취소",
  PROMOTION_REVOKED: "프로모션 회수",
  PROVIDER_CONTRACT_COPY_REGISTERED: "위탁 계약서 사본 등록",
  RAW_ACCESS_APPROVED: "원문 접근 승인",
  RAW_ACCESS_DOWNLOADED: "원문 파일 다운로드",
  RAW_ACCESS_EXECUTED: "원문 접근 실행",
  RAW_ACCESS_INVALIDATED: "원문 접근 무효 처리",
  RAW_ACCESS_REJECTED: "원문 접근 거절",
  RAW_ACCESS_REQUESTED: "원문 접근 요청",
  RAW_ACCESS_REVOKED: "원문 접근 회수",
  RAW_ACCESS_VIEWED: "원문 조회",
  RECONCILIATION_RESOLVED: "대사 차이 해결",
  REFUND_APPROVED: "환불 승인",
  REFUND_EXECUTED: "환불 실행",
  REFUND_EXECUTE_BLOCKED: "환불 실행 차단",
  REFUND_EXECUTE_PG_COMPLETED: "환불 실행 PG 취소 완료",
  REFUND_REJECTED: "환불 거절",
  REFUND_REOPENED: "환불 다시 열기",
  REFUND_REOPEN_BLOCKED: "환불 다시 열기 차단",
  REFUND_REOPEN_PG_COMPLETED: "환불 다시 열기 PG 취소 완료",
  REFUND_RESOLVED_MANUALLY: "환불 수동 완료",
  RETENTION_RULE_CHANGED: "보관 규칙 변경",
  RETURN_GRANT_TRANSFERRED: "반환 권한 이전",
  START_CUSTOMER_AGREEMENT_APPROVED: "시작 고객 합의 승인",
  START_CUSTOMER_AGREEMENT_REGISTERED: "시작 고객 합의 등록",
  START_CUSTOMER_AGREEMENT_REVOKED: "시작 고객 합의 회수",
  SUPPORT_ATTACHMENT_DOWNLOADED: "문의 첨부 내려받기",
  SUPPORT_ATTACHMENT_UPLOADED: "문의 첨부 올리기",
  SUPPORT_INQUIRY_ANSWERED: "문의 답변",
  SUPPORT_INQUIRY_ASSIGNED: "문의 담당 배정",
  SUPPORT_INQUIRY_NOTE_ADDED: "문의 내부 메모 작성",
  SUPPORT_INQUIRY_PRIORITY_CHANGED: "문의 우선순위 변경",
  SUPPORT_INQUIRY_VIEWED: "문의 조회",
  SYSTEM_JOB_RERUN: "시스템 작업 재실행",
  TAX_DOCUMENT_AMENDED: "세금 증빙 수정 발급",
  TAX_DOCUMENT_RECORDED: "세금 증빙 기록",
  TERMS_HASH_CHECK_RUN: "약관 해시 점검 실행",
  TRIAL_EVENT_APPROVED: "체험 이벤트 승인",
  TRIAL_EVENT_CREATED: "체험 이벤트 작성",
  TRIAL_EVENT_STOPPED: "체험 이벤트 중지",
  VISIT_REVIEW_DISPUTE_DECIDED: "방문 평가 이의 결정",
  VISIT_REVIEW_REMOVED: "방문 평가 삭제",
};

/** 감사 이력 대상 종류의 한글 이름. */
export function auditActionLabel(code: string): string {
  return (
    (Object.hasOwn(AUDIT_ACTION_LABELS, code) ? AUDIT_ACTION_LABELS[code] : undefined) ??
    "알 수 없는 행위"
  );
}

export const AUDIT_TARGET_LABELS: Record<string, string> = {
  ANNOUNCEMENT: "공지",
  ARCHIVE_GRANT: "보관 권한",
  AUTHORITY_REQUEST: "수사기관 요청",
  BUSINESS_CALENDAR: "영업일 달력",
  COMPANY_SERVICE_INFO: "회사 정보",
  DELETION_QUEUE: "파기 대상",
  FILE_RETENTION: "원본 파일 보관",
  ENTERPRISE_LEAD: "기업 도입 문의",
  GUEST_PRIVACY_INTAKE: "비회원 권리 요청",
  IMPORT_BATCH: "데이터 이전 묶음",
  IMPORT_SUPPORT_REQUEST: "이전 지원 요청",
  INCIDENT: "장애·사고",
  INTEGRATION: "연동",
  INTEGRATION_CONFIG: "연동 설정",
  KAKAO_UNLINK_EVENT: "카카오 연결 해제 이벤트",
  MEMBER: "회원",
  OFFICE: "사무소",
  OFFICE_CHANGE_REQUEST: "사무소 변경 요청",
  OFFICE_REGISTRATION: "인증 신청",
  OPERATOR: "운영자",
  OPERATOR_INVITATION: "운영자 초대",
  OWNER_TRANSFER: "대표 이전",
  POLICY_DOCUMENT: "정책 문서",
  PRICE_SCHEDULE: "요금표",
  PRIVACY_INCIDENT: "개인정보 사고",
  PRIVACY_REQUEST: "개인정보 요청",
  PROMOTION_CAMPAIGN: "프로모션 캠페인",
  LAUNCH_PROMOTION_TARGET: "출시 프로모션 특별 대상",
  LAUNCH_PAID_PROMOTION_POLICY: "출시 유료 프로모션 정책",
  PROMOTION_ISSUANCE_REVISION: "특별 무료 혜택 발급 개정",
  PROMOTION_GRANT: "프로모션 부여",
  PROMOTION_PERIOD: "프로모션 기간",
  RECONCILIATION_ENTRY: "대사 항목",
  REFUND_REQUEST: "환불 신청",
  RETENTION_RULE: "보관 규칙",
  RETURN_GRANT: "반환 권한",
  START_CUSTOMER_AGREEMENT: "시작 고객 합의",
  SUPPORT_INQUIRY: "지원 문의",
  SYSTEM_JOB_RUN: "시스템 작업 실행",
  TAX_DOCUMENT: "세금 증빙",
  TERMS_CATALOG: "약관 목록",
  TRIAL_EVENT: "체험 이벤트",
  VISIT_REVIEW: "방문 평가",
};

export function auditTargetLabel(code: string): string {
  return (
    (Object.hasOwn(AUDIT_TARGET_LABELS, code) ? AUDIT_TARGET_LABELS[code] : undefined) ??
    "알 수 없는 대상"
  );
}

const OPERATOR_MESSAGES: Record<string, string> = {
  INVITATION_ALREADY_PENDING:
    "같은 이메일로 대기 중인 초대가 이미 있습니다. 기존 초대를 취소하거나 만료된 뒤 다시 초대해 주세요.",
  LAST_SECURITY_ADMIN:
    "마지막 활성 보안관리자의 역할은 회수하거나 비활성화할 수 없습니다. 다른 보안관리자를 먼저 지정해 주세요.",
  // LAST_REPRESENTATIVE·REPRESENTATIVE_ROLE_NOT_ASSIGNABLE은 공통 오류 문구(ERROR_CODE_COPY)를 그대로 쓴다.
};

export const OPERATOR_SESSION_EXPIRED_MESSAGE =
  "운영자 로그인이 만료되었습니다. 운영자 로그인을 다시 한 뒤 이 화면에서 다시 시도해 주세요.";

export function describeOperatorError(error: unknown, fallback = "처리하지 못했습니다."): string {
  // 30분 비활동이나 8시간 경과로 세션이 끊기면 서버는 401을 준다. 일반 실패 문구로 삼키면 저장된 것으로 오해한다.
  if (error instanceof ApiError && error.isSessionExpired) return OPERATOR_SESSION_EXPIRED_MESSAGE;
  if (error instanceof ApiError && OPERATOR_MESSAGES[error.code]) {
    return OPERATOR_MESSAGES[error.code] ?? fallback;
  }
  return describeOpsError(error, fallback);
}

/** 서울 날짜(YYYY-MM-DD)의 자정을 오프셋이 붙은 ISO 문자열로 바꾼다. */
export function seoulDayStart(date: string): string | undefined {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date}T00:00:00+09:00` : undefined;
}

/** 종료일은 그 날짜 끝까지 포함하도록 다음 날 자정(제외)으로 보낸다. */
export function seoulNextDayStart(date: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return `${next.toISOString().slice(0, 10)}T00:00:00+09:00`;
}

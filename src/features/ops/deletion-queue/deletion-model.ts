import {
  DeletionQueueListResponseSchema,
  DeletionQueuePreviewResponseSchema,
} from "@/lib/api/contracts/ops.schema";
import type { DeletionQueueDetailResponse } from "@/lib/api/contracts/ops.schema";
import type { OpsStatusMap } from "../components/common/ops-status-badge";

export const DeletionListSchema = DeletionQueueListResponseSchema;
export const DeletionPreviewSchema = DeletionQueuePreviewResponseSchema;
export type DeletionItem = DeletionQueueDetailResponse;

export const STORE_RESULT: OpsStatusMap = {
  PENDING: { label: "대기", tone: "gray" },
  SUCCESS: { label: "성공", tone: "green" },
  FAILED: { label: "실패", tone: "red" },
  EXCLUDED: { label: "제외", tone: "amber" },
};

export type DeletionPhase =
  | "CANCELLED"
  | "PENDING"
  | "PENDING_APPROVAL"
  | "LEGACY_UNVERIFIED"
  | "AWAITING_VERIFICATION"
  | "COMPLETED"
  | "FAILED"
  | "EXCLUDED";

export const DELETION_PHASE: OpsStatusMap = {
  CANCELLED: { label: "취소됨", tone: "gray" },
  PENDING: { label: "실행 대기", tone: "blue" },
  PENDING_APPROVAL: { label: "보존 예외 승인 대기", tone: "amber" },
  LEGACY_UNVERIFIED: { label: "보존 중 · 독립 승인 미확인", tone: "amber" },
  AWAITING_VERIFICATION: { label: "검증 대기", tone: "amber" },
  COMPLETED: { label: "완료", tone: "green" },
  FAILED: { label: "검증 실패", tone: "red" },
  EXCLUDED: { label: "보존 제외", tone: "amber" },
};

export const TARGET_TYPE_LABELS: Record<string, string> = {
  CUSTOMER: "고객",
  PROPERTY: "매물",
  CONTRACT: "계약",
  OFFICE: "사무소",
  MEMBER: "회원",
  OFFICE_DATA: "종료 사무소 업무 데이터",
  GUEST_LINK_INPUT: "비회원 링크 입력",
  APPROVER_PERSONAL: "승인자 개인정보",
  TERMS_AGREEMENT_RETAINED: "약관 동의·철회 기록",
  GUEST_INTAKE_RECORD: "비회원 접수 기록",
  REVIEW_RECORD: "평가·이의 기록",
  MARKETING_NOTICE_DELIVERY: "수신 설정 통지 이력",
  OPS_AUDIT_LOG: "운영자 감사 기록",
  PRIVACY_REQUEST_RECORD: "권리 요청 기록",
  SUPPORT_INQUIRY: "문의 기록",
  BILLING_RECORD: "구독·결제 기록",
  TAX_DOCUMENT: "세금 증빙 기록",
  AUTHORITY_REQUEST: "수사기관 자료 요청 기록",
  PROVIDER_CONTRACT_COPY: "제공사 계약 사본",
};

export const TARGET_TYPE_FILTER_OPTIONS = [
  { value: "", label: "전체 대상" },
  ...Object.entries(TARGET_TYPE_LABELS).map(([value, label]) => ({ value, label })),
];

export function targetTypeLabel(value: string): string {
  return TARGET_TYPE_LABELS[value] ?? value;
}

/**
 * 검증 전에는 실행이 끝났어도 완료로 보이지 않는다.
 * 서버는 실행하면 결과를 비우고, 검증에서 실패하면 결과를 FAILED로 두고 검증 일시는 비운다.
 * 그래서 실행 뒤 결과가 없을 때만 검증 대기이고, 결과가 FAILED이면 검증 일시가 없어도 검증 실패다.
 */
export function phaseOf(item: DeletionItem): DeletionPhase {
  if (item.cancelledAt) return "CANCELLED";
  if (item.holdApprovalStatus === "LEGACY_UNVERIFIED") return "LEGACY_UNVERIFIED";
  if (item.executedAt === null) {
    if (item.result === "EXCLUDED") return "EXCLUDED";
    const expiry = item.holdExpiresAt ? Date.parse(item.holdExpiresAt) : 0;
    return item.holdRequestVersion && expiry > Date.now() ? "PENDING_APPROVAL" : "PENDING";
  }
  if (item.result === "FAILED") return "FAILED";
  if (item.result === "EXCLUDED") return "EXCLUDED";
  if (item.result === null || item.verifiedAt === null) return "AWAITING_VERIFICATION";
  return "COMPLETED";
}

export const VERIFY_RESULT_OPTIONS = [
  { value: "", label: "결과를 선택해 주세요" },
  { value: "SUCCESS", label: "성공" },
  { value: "FAILED", label: "실패" },
  { value: "EXCLUDED", label: "제외(근거 있음)" },
];

export type VerifyKey =
  "storageResult" | "searchIndexResult" | "fileResult" | "temporaryExportResult";

export const VERIFY_FIELDS: { key: VerifyKey; label: string }[] = [
  { key: "storageResult", label: "운영 저장소 결과" },
  { key: "searchIndexResult", label: "검색 색인 결과" },
  { key: "fileResult", label: "파일 결과" },
  { key: "temporaryExportResult", label: "임시 내보내기 결과" },
];

export const EVIDENCE_MAX_LENGTH = 500;
export const REASON_MAX_LENGTH = 500;

export type ExcludeInput = {
  exclusionReason: string;
  approverId: string;
  holdDate: string;
  holdTime: string;
  reviewDate: string;
  reviewTime: string;
};

export type ExcludeErrors = Partial<Record<keyof ExcludeInput, string>>;

export function toSeoulIso(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const iso = `${date}T${time}:00+09:00`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

export function validateExclude(
  input: ExcludeInput,
  operatorId: number,
  now: number,
  existingHoldExpiry?: string | null,
): ExcludeErrors {
  const errors: ExcludeErrors = {};
  if (input.exclusionReason.trim() === "") errors.exclusionReason = "보존 근거를 입력해 주세요.";
  const approver = input.approverId.trim();
  if (approver === "") errors.approverId = "승인자 운영자 번호를 입력해 주세요.";
  else if (!/^[1-9]\d*$/.test(approver)) errors.approverId = "운영자 번호는 숫자로 입력해 주세요.";
  else if (Number(approver) === operatorId) {
    errors.approverId = "승인자는 실행자와 달라야 합니다. 본인은 승인자가 될 수 없습니다.";
  }
  const hold = toSeoulIso(input.holdDate, input.holdTime);
  if (hold === null) errors.holdDate = "보존·분쟁 보류 만료 시각을 입력해 주세요.";
  else if (Date.parse(hold) <= now) errors.holdDate = "만료 시각은 지금 이후여야 합니다.";
  else if (existingHoldExpiry && Date.parse(hold) < Date.parse(existingHoldExpiry)) {
    errors.holdDate = "만료 시각은 기존 보류 만료 시각보다 앞당길 수 없습니다.";
  }
  const review = toSeoulIso(input.reviewDate, input.reviewTime);
  if (review === null) errors.reviewDate = "재검토 예정일을 입력해 주세요.";
  else if (Date.parse(review) <= now) errors.reviewDate = "재검토 예정일은 지금 이후여야 합니다.";
  else if (hold !== null && Date.parse(review) > Date.parse(hold)) {
    errors.reviewDate = "재검토 예정일은 보류 만료 시각 이전이어야 합니다.";
  }
  return errors;
}

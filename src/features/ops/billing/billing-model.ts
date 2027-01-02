import { ApiError } from "@/shared/api/client";
import { fieldErrorSummary } from "@/shared/lib/api-messages";
import type { OpsStatusMap } from "../components/common/ops-status-badge";
import { describeOpsError } from "../model/ops-errors";

export const INVOICE_STATUS: OpsStatusMap = {
  UNBILLED: { label: "청구 전", tone: "gray" },
  PROCESSING: { label: "결제 처리 중", tone: "blue" },
  VERIFYING: { label: "결제 확인 중", tone: "amber" },
  PAID: { label: "결제 완료", tone: "green" },
  FAILED: { label: "결제 실패", tone: "red" },
  PARTIALLY_REFUNDED: { label: "부분 환불", tone: "teal" },
  FULLY_REFUNDED: { label: "전액 환불", tone: "teal" },
  CANCELLED: { label: "취소", tone: "gray" },
};

export const ATTEMPT_RESULT: OpsStatusMap = {
  PROCESSING: { label: "처리 중", tone: "blue" },
  VERIFYING: { label: "PG 확인 중", tone: "amber" },
  SUCCESS: { label: "성공", tone: "green" },
  FAILED: { label: "실패", tone: "red" },
};

export const REFUND_STATUS: OpsStatusMap = {
  RECEIVED: { label: "접수", tone: "blue" },
  REVIEWING: { label: "검토 중", tone: "blue" },
  APPROVED: { label: "승인", tone: "green" },
  REJECTED: { label: "거절", tone: "gray" },
  PROCESSING: { label: "환불 처리 중", tone: "blue" },
  VERIFYING: { label: "PG 확인 중", tone: "amber" },
  COMPLETED: { label: "환불 완료", tone: "green" },
  FAILED: { label: "환불 실패", tone: "red" },
};

export const REFUND_REASON_LABELS: Record<string, string> = {
  CANCELLATION: "해지",
  AUTH_SUSPENSION: "인증 중단",
  DUPLICATE_CHARGE: "중복 결제",
  INCORRECT_CHARGE: "오청구",
  SERVICE_FAILURE: "서비스 장애",
  LATE_APPROVAL: "승인 지연",
  POLICY_COMPENSATION: "정책 외 보상",
  WITHDRAWAL_REQUEST: "이용 취소·청약철회 요청",
  LEGAL_WITHDRAWAL: "법령에 따른 청약철회·환불",
  FIRST_PAYMENT_FULL_REFUND: "첫 결제 전액 환불",
  OTHER: "기타",
};

/** 환불 신청이 걸린 사건의 종류. BE RefundEventType과 값이 같다. */
export const REFUND_EVENT_TYPE_LABELS: Record<string, string> = {
  INVOICE: "청구서",
  SUBSCRIPTION_CANCELLATION: "구독 해지",
  AUTH_SUSPENSION: "인증 중단",
  SERVICE_INCIDENT: "서비스 장애",
  LATE_APPROVAL: "승인 지연",
  POLICY_COMPENSATION: "정책 외 보상",
  USER_REQUEST: "고객 요청",
};

export const RECONCILIATION_STATUS: OpsStatusMap = {
  MATCHED: { label: "일치", tone: "green" },
  AMOUNT_MISMATCH: { label: "금액 불일치", tone: "red" },
  PG_ONLY: { label: "PG에만 존재", tone: "amber" },
  INTERNAL_ONLY: { label: "내부에만 존재", tone: "amber" },
  VERIFYING: { label: "확인 중", tone: "blue" },
};

export const RECONCILIATION_SOURCE_LABELS: Record<string, string> = {
  PG_QUERY: "PG 조회",
  PG_FILE: "PG 파일",
  INTERNAL: "내부 원장",
};

export const REFUND_REVIEWABLE = ["RECEIVED", "REVIEWING"];
export const STEP_UP_NOTICE =
  "이 처리는 고위험 작업이라 실행 전에 5분 이내 재인증이 필요합니다. 되돌릴 수 없고 모든 처리는 감사 로그에 남습니다.";
export const REFUND_RECOVERY_AUDIT_NOTICE =
  "처리한 운영자, 사유, 근거는 감사 로그에 남고 환불 이력에서 확인할 수 있습니다.";
export const BILLING_PRIVACY_NOTICE =
  "카드번호, 계좌번호, 결제키 원문은 이 화면에 표시하지 않습니다.";

export function toOptionalNumber(value: string): number | null {
  return /^\d+$/.test(value) ? Number(value) : null;
}

const BILLING_MESSAGE_BY_CODE: Record<string, string> = {
  ASSIGNEE_NOT_ELIGIBLE: "활성 결제담당 운영자만 담당자로 지정할 수 있습니다.",
  INVALID_TRANSITION:
    "이미 처리되었거나 지금 상태에서는 할 수 없는 처리입니다. 새로 고침해 주세요.",
  SELF_APPROVAL_FORBIDDEN:
    "정책 외 보상은 검토 승인한 운영자가 직접 실행할 수 없습니다. 다른 결제담당이 실행해 주세요.",
  REFUND_VERIFICATION_PENDING:
    "같은 청구서에 처리 중이거나 PG 취소 결과를 확인 중인 환불이 있어 새 취소를 보내지 않았습니다. 그 환불이 끝나거나 결과 확인·수동 완료가 끝난 뒤 다시 실행해 주세요.",
};

/** 결과를 모르는 결제를 해결로 기록하지 못한 이유. 서버가 409 PAYMENT_VERIFYING의 reason으로 알려 준다. */
const HELD_PAYMENT_REASON_COPY: Record<string, string> = {
  TOO_SOON:
    "마지막 결제 요청을 보낸 지 1시간이 지나지 않아 해결로 기록하지 않았습니다. 1시간이 지난 뒤 다시 시도해 주세요.",
  SOURCE_CHANGED:
    "결제할 때 쓴 상점 설정과 지금 설정이 달라 결제 결과를 확인할 수 없습니다. 해결로 기록하지 않았습니다. 상점 설정을 먼저 확인해 주세요.",
  APPROVAL_FOUND:
    "결제사에서 승인된 결제로 확인되어 해결로 기록하지 않았습니다. 다시 청구하지 말고 청구서에 결제가 반영됐는지 확인해 주세요.",
  LOOKUP_UNDETERMINED:
    "결제사에서 결제 결과를 확인하지 못해 해결로 기록하지 않았습니다. 잠시 뒤 다시 시도해 주세요.",
  SENDING:
    "결제 요청을 보내는 중이라 해결로 기록하지 않았습니다. 전송이 끝난 뒤 다시 확인해 주세요.",
  ENTRIES_CHANGED:
    "그사이 대사 기록이 바뀌어 해결로 기록하지 않았습니다. 창을 닫고 새로 불러온 목록에서 바뀐 내용을 확인한 뒤 다시 처리해 주세요.",
  RELEASE_DISABLED:
    "결과를 모르는 결제를 푸는 기능이 꺼져 있어 해결로 기록하지 않았습니다. 다시 청구하지 말고 기능이 켜진 뒤 처리해 주세요.",
  AUTOMATIC_CHARGE_MAY_FOLLOW:
    "해결로 기록하면 자동 결제로 이어질 수 있는 구독이라 해결로 기록하지 않았습니다. 결제 전이거나 종료된 구독만 처리할 수 있으니 개발 담당에게 알려 주세요.",
  INQUIRY_UNFINISHED:
    "앞선 결제 조회가 끝나지 않아 해결로 기록하지 않았습니다. 다시 청구하지 말고 몇 분 뒤 이 항목을 다시 확인해 주세요. 계속되면 개발 담당에게 알려 주세요.",
};

export function describeResolveError(error: unknown): string {
  if (error instanceof ApiError && error.code === "PAYMENT_VERIFYING") {
    const reason = error.reason ?? "";
    return Object.hasOwn(HELD_PAYMENT_REASON_COPY, reason)
      ? (HELD_PAYMENT_REASON_COPY[reason] ?? "")
      : "결제 결과가 아직 확정되지 않아 해결로 기록하지 않았습니다. 다시 청구하지 말고 잠시 뒤 다시 확인해 주세요.";
  }
  return describeBillingError(error, "해결 내용을 저장하지 못했습니다.");
}

export function describeBillingError(error: unknown, fallback = "처리하지 못했습니다."): string {
  if (error instanceof ApiError) {
    const mapped = BILLING_MESSAGE_BY_CODE[error.code];
    if (mapped) return mapped;
  }
  return fieldErrorSummary(error) ?? describeOpsError(error, fallback);
}

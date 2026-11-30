import { z } from "zod";
import {
  OpsSystemJobListResponseSchema,
  OpsSystemJobRerunResponseSchema,
} from "@/lib/api/contracts/ops.schema";
import type { OpsStatusMap } from "../components/common/ops-status-badge";
import type { OpsRole } from "../model/roles";

/**
 * 실행 결과 구분. 실행 수단이 없어 건너뛴 실행은 status가 SUCCESS로 저장되고 errorCode에 사유가 남으며
 * 서버는 outcome을 SKIPPED로 준다(명세 OPS-09 시스템 작업 응답).
 */
const JobOutcomeSchema = z.enum(["RUNNING", "SUCCESS", "SKIPPED", "FAILED"]);
export type JobOutcome = z.infer<typeof JobOutcomeSchema>;

const SystemJobRunWireSchema = OpsSystemJobListResponseSchema.shape.items.element.extend({
  outcome: JobOutcomeSchema.optional(),
});

export const SystemJobListSchema = OpsSystemJobListResponseSchema.extend({
  items: z.array(SystemJobRunWireSchema),
});
export const SystemJobRerunSchema = OpsSystemJobRerunResponseSchema.extend({
  outcome: JobOutcomeSchema.optional(),
});
export type SystemJobRun = z.infer<typeof SystemJobRunWireSchema>;
export type SystemJobRerunResult = z.infer<typeof SystemJobRerunSchema>;

/** 결과 구분을 고른다. 결과 구분이 없는 응답은 서버와 같은 규칙(성공인데 사유 코드가 있으면 건너뜀)으로 정한다. */
export function jobOutcome(run: {
  status: SystemJobRun["status"];
  outcome?: JobOutcome;
  errorCode?: string | null;
}): JobOutcome {
  if (run.outcome) return run.outcome;
  return run.status === "SUCCESS" && run.errorCode ? "SKIPPED" : run.status;
}

const SKIP_REASON_LABELS: Record<string, string> = {
  NOT_CONFIGURED: "실행 수단이 설정되지 않음",
  NO_RECIPIENT: "받을 사람이 없음",
};

/** 건너뛴 사유를 화면값으로 보인다. 모르는 사유는 코드 그대로 보인다. */
export function skipReasonLabel(code: string | null | undefined): string {
  if (!code) return "-";
  const label = SKIP_REASON_LABELS[code];
  return label ? `${label}(${code})` : code;
}

/** 백엔드 작업 이름 형식(소문자로 시작하는 소문자·숫자·하이픈). */
export const JOB_NAME_PATTERN = /^[a-z][a-z0-9-]{0,99}$/;

export const JOB_NAME_LABELS: Record<string, string> = {
  "billing-first-charge": "첫 결제",
  "billing-renewal": "정기 결제",
  "billing-retry": "결제 재시도",
  "billing-reconciliation": "결제 대사",
  "ops-announcement-publish": "공지 발행",
  "ops-integration-check": "외부 연동 점검",
  "retention-sweep": "보관 기간 정리",
  "approver-anonymize": "승인자 개인정보 익명화",
  "legal-link-log-purge": "링크 접속 기록 정리",
  "consent-notice-send": "수신 설정 변경 통지 발송",
  "marketing-reconfirm-scan": "광고성 수신 동의 2년 재확인",
  "tax-document-pending-scan": "세금 증빙 발급 대기 생성",
  "guest-intake-deadline-scan": "비회원 권리 요청 기한 점검",
};

export function jobNameLabel(jobName: string): string {
  return JOB_NAME_LABELS[jobName] ?? "-";
}

export const JOB_STATUS: OpsStatusMap = {
  RUNNING: { label: "진행 중", tone: "blue" },
  SUCCESS: { label: "성공", tone: "green" },
  SKIPPED: { label: "건너뜀", tone: "gray" },
  FAILED: { label: "실패", tone: "red" },
};

export const JOB_STATUS_OPTIONS = [
  { value: "", label: "전체 결과" },
  { value: "RUNNING", label: "진행 중" },
  { value: "SUCCESS", label: "성공" },
  { value: "SKIPPED", label: "건너뜀" },
  { value: "FAILED", label: "실패" },
];

type RerunRole = Extract<OpsRole, "PRIVACY" | "BILLING" | "OPS">;

export const RERUN_ROLE_TABLE: { role: RerunRole; label: string; targets: string }[] = [
  { role: "BILLING", label: "결제담당", targets: "청구 재시도" },
  { role: "OPS", label: "운영담당", targets: "공지 발행, 외부 연동 점검" },
  { role: "PRIVACY", label: "개인정보담당", targets: "보관 기간 정리" },
];

export type RerunBlock = "SUCCESS" | "SKIPPED" | "RUNNING" | "NOT_RERUNNABLE" | "NO_ROLE" | null;

export function rerunBlock(run: SystemJobRun, roles: readonly OpsRole[]): RerunBlock {
  if (jobOutcome(run) === "SKIPPED") return "SKIPPED";
  if (run.status === "SUCCESS") return "SUCCESS";
  if (run.status === "RUNNING") return "RUNNING";
  if (run.rerunRoles.length === 0) return "NOT_RERUNNABLE";
  return run.rerunRoles.some((role) => roles.includes(role as OpsRole)) ? null : "NO_ROLE";
}

export const RERUN_BLOCK_MESSAGE: Record<Exclude<RerunBlock, null>, string> = {
  SUCCESS: "이미 성공한 실행은 다시 실행할 수 없습니다.",
  SKIPPED: "건너뛴 실행은 다시 실행할 수 없습니다.",
  RUNNING: "진행 중인 실행은 다시 실행할 수 없습니다.",
  NOT_RERUNNABLE: "재실행 대상이 아닌 작업입니다.",
  NO_ROLE: "이 작업 종류를 재실행할 수 있는 역할이 아닙니다.",
};

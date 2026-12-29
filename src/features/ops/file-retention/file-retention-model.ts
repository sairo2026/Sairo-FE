import { z } from "zod";
import { ApiError, ApiNetworkError } from "@/shared/api/api-error";
import { formatSeoulDateTime } from "@/shared/lib/format";
import type { OpsStatusMap } from "../components/common/ops-status-badge";
import { describeOpsError } from "../model/ops-errors";

/**
 * 시각은 문자열로만 받는다. 서버는 원본이 아직 쓰이는 중이면 삭제 기한을 무한대로 두며,
 * 이때 응답에 자바스크립트가 읽을 수 없는 먼 미래 시각이 온다.
 */
export const FileRetentionItemSchema = z.object({
  id: z.number(),
  targetType: z.string(),
  targetId: z.number(),
  officeId: z.number().nullish(),
  ruleCode: z.string().nullish(),
  anchorAt: z.string().nullish(),
  dueAt: z.string().nullish(),
  status: z.string(),
  objectCount: z.number().nullish(),
  attemptCount: z.number().nullish(),
  lastAttemptAt: z.string().nullish(),
  lastErrorCode: z.string().nullish(),
  deletedAt: z.string().nullish(),
  holdUntil: z.string().nullish(),
  holdReason: z.string().nullish(),
  /** 보류가 바뀔 때마다 달라지는 값. 아직 주지 않는 서버도 있다. 크기나 순서에는 뜻이 없다. */
  holdVersion: z.number().nullish(),
});
export type FileRetentionItem = z.infer<typeof FileRetentionItemSchema>;

export const FileRetentionListSchema = z.object({
  items: z.array(FileRetentionItemSchema),
  page: z.number(),
  size: z.number(),
  totalElements: z.number(),
});

export const FileRetentionSummarySchema = z.object({
  deleteEnabled: z.boolean(),
  pending: z.number(),
  overdue: z.number(),
  held: z.number(),
  deleted: z.number(),
  oldestOverdueDueAt: z.string().nullish(),
});
export type FileRetentionSummary = z.infer<typeof FileRetentionSummarySchema>;

const TARGET_LABELS: Record<string, string> = {
  REGISTRATION_EVIDENCE: "사무소 인증 증빙",
  IMPORT_SOURCE_FILE: "데이터 이전 원본",
};

export function retentionTargetLabel(value: string): string {
  return TARGET_LABELS[value] ?? "그 밖의 파일";
}

export const TARGET_FILTER_OPTIONS = [
  { value: "", label: "전체 자료" },
  ...Object.entries(TARGET_LABELS).map(([value, label]) => ({ value, label })),
];

export const STATE_FILTER_OPTIONS = [
  { value: "", label: "전체 상태" },
  { value: "PENDING", label: "삭제 전 전체" },
  // 서버의 이 조건은 요약의 "기한 지남"과 달리 보류 중인 대상도 함께 돌려준다.
  { value: "OVERDUE", label: "기한 지남(보류 포함)" },
  { value: "HELD", label: "보류 중" },
  { value: "FAILED", label: "삭제 실패" },
  { value: "DELETED", label: "삭제됨" },
];

export type RetentionPhase = "DELETED" | "HELD" | "FAILED" | "OVERDUE" | "KEEPING" | "UNKNOWN";

export const RETENTION_PHASE: OpsStatusMap = {
  DELETED: { label: "삭제됨", tone: "gray" },
  HELD: { label: "보류 중", tone: "amber" },
  FAILED: { label: "삭제 실패", tone: "red" },
  OVERDUE: { label: "기한 지남", tone: "blue" },
  KEEPING: { label: "보관 중", tone: "green" },
  UNKNOWN: { label: "상태 확인 필요", tone: "gray" },
};

function timeOf(value: string | null | undefined): number | null {
  const time = value ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? null : time;
}

export function isHeld(item: FileRetentionItem, now: number): boolean {
  return item.status === "PENDING" && (timeOf(item.holdUntil) ?? 0) > now;
}

export function isOverdue(item: FileRetentionItem, now: number): boolean {
  const due = timeOf(item.dueAt);
  return item.status === "PENDING" && due !== null && due <= now;
}

export function phaseOf(item: FileRetentionItem, now = new Date().getTime()): RetentionPhase {
  if (item.status === "DELETED") return "DELETED";
  if (item.status !== "PENDING") return "UNKNOWN";
  if (isHeld(item, now)) return "HELD";
  if (item.lastErrorCode) return "FAILED";
  return isOverdue(item, now) ? "OVERDUE" : "KEEPING";
}

export function dueLabel(item: FileRetentionItem): string {
  if (!item.dueAt) return "-";
  // 기한이 없으면(무한대) 원본을 쓰는 업무가 끝난 뒤 서버가 기한을 다시 정한다.
  return timeOf(item.dueAt) === null ? "기한 없음(업무 진행 중)" : formatSeoulDateTime(item.dueAt);
}

const FAILURE_LABELS: Record<string, string> = {
  SHARED_OBJECT_KEY: "다른 자료와 같은 파일을 함께 써서 지우지 않았습니다.",
  OBJECT_STILL_EXISTS: "삭제한 뒤에도 파일이 남아 있습니다.",
  DELETE_TIME_BUDGET_EXCEEDED: "삭제 시간이 초과되었습니다.",
  CLAIM_NOT_VALID: "삭제하는 동안 상태가 바뀌어 멈췄습니다.",
  SOURCE_NO_LONGER_DUE: "삭제하는 동안 보관 기한이 바뀌어 멈췄습니다.",
};

export function failureLabel(code: string): string {
  return FAILURE_LABELS[code] ?? "파일 저장소에서 오류가 났습니다.";
}

/** 보류 사유와 해제 사유의 최대 길이. */
export const REASON_MAX_LENGTH = 500;
export const HOLD_DAYS_MAX = 90;

export function parseHoldDays(value: string): number | null {
  if (!/^\d{1,2}$/.test(value)) return null;
  const days = Number(value);
  return days >= 1 && days <= HOLD_DAYS_MAX ? days : null;
}

const RAW_ACCESS_TARGETS: Record<string, string> = {
  REGISTRATION_EVIDENCE: "OFFICE_REGISTRATION",
  IMPORT_SOURCE_FILE: "IMPORT_BATCH",
};

/** 파일은 여기서 열지 않는다. 승인을 거치는 기존 원문 접근 요청에 대상을 채워 보낸다. */
export function rawAccessHref(item: FileRetentionItem): string | null {
  const targetType = RAW_ACCESS_TARGETS[item.targetType];
  if (item.status === "DELETED" || !targetType) return null;
  const params = new URLSearchParams({ targetType, targetId: String(item.targetId) });
  if (item.officeId) params.set("officeId", String(item.officeId));
  return `/ops/raw-access/new?${params.toString()}`;
}

/** 비교 값(holdVersion)이 없는 서버에서, 보내기 직전에 확인한 보류가 화면에서 본 것과 같은지. latest가 null이면 지금 보류 중이 아니다. */
export function isSameHold(
  seen: FileRetentionItem,
  latest: FileRetentionItem | null,
  now = new Date().getTime(),
): boolean {
  if (latest === null) return !isHeld(seen, now);
  return (
    seen.holdUntil === latest.holdUntil &&
    seen.holdReason === latest.holdReason &&
    seen.dueAt === latest.dueAt
  );
}

/** 보내기 전에 멈춘 이유. UNREADABLE은 최신 상태를 읽지 못한 것, NOT_HELD는 처리할 보류가 없는 것이다. */
type StopReason = "UNREADABLE" | "NOT_HELD";

const STOP_COPY: Record<StopReason, string> = {
  UNREADABLE: "최신 보류 상태를 확인하지 못해 처리하지 않았습니다. 잠시 뒤 다시 시도해 주세요.",
  NOT_HELD:
    "이미 보류가 풀렸거나 끝났거나 삭제된 자료라 처리하지 않았습니다. 창을 닫고 목록에서 상태를 확인해 주세요.",
};

/** 화면이 스스로 멈춘 경우. 서버의 상태는 바뀌지 않았다. */
export class RetentionStoppedError extends Error {
  constructor(readonly reason: StopReason) {
    super(reason);
  }
}

/** 요청이 서버에 닿았는지, 처리됐는지 알 수 없는 실패다. */
function isUnknownResult(error: unknown): boolean {
  if (error instanceof ApiNetworkError) return true;
  return error instanceof ApiError && (error.status === 408 || error.status >= 500);
}

export function describeRetentionError(error: unknown): string {
  if (error instanceof RetentionStoppedError) return STOP_COPY[error.reason];
  if (isUnknownResult(error)) {
    return "처리 결과를 확인하지 못했습니다. 창을 닫고 목록에서 이 자료의 상태를 확인해 주세요.";
  }
  if (error instanceof ApiError && error.code === "INVALID_TRANSITION") {
    return "이미 삭제됐거나 삭제가 진행 중인 자료입니다. 목록에서 상태를 확인해 주세요.";
  }
  if (error instanceof ApiError && error.code === "RESOURCE_NOT_FOUND") {
    return "이미 보류가 풀렸거나 삭제된 자료입니다. 목록에서 상태를 확인해 주세요.";
  }
  return describeOpsError(error);
}

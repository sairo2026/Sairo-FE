import { ApiError } from "@/shared/api/api-error";
import { describeAuthError } from "@/shared/lib/api-messages";
import { isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import type { BulkJob } from "./bulk-jobs.api";

const KIND_LABEL: Record<string, string> = {
  PROPERTY_ACTIVATE: "매물 활성 등록",
  PROPERTY_ASSIGN: "매물 담당자 변경",
  PROPERTY_CATEGORY: "매물 카테고리 변경",
  CUSTOMER_ASSIGN: "고객 담당자 변경",
};

const STATUS_LABEL: Record<string, string> = {
  PENDING: "순서를 기다리는 중",
  RUNNING: "처리하는 중",
  COMPLETED: "처리를 마침",
  CANCELLED: "취소함",
  FAILED: "중간에 멈춤",
};

const FAILURE_COPY: Record<string, string> = {
  PERMISSION_REVOKED:
    "처리하는 사이 이 작업을 할 권한이 없어져 멈췄습니다. 권한을 확인한 뒤 다시 시도해 주세요.",
  OFFICE_WRITE_RESTRICTED:
    "사무소가 읽기만 가능한 상태라 멈췄습니다. 이용 상태를 확인한 뒤 다시 시도해 주세요.",
  SUBPROCESSING_CONSENT_REQUIRED:
    "필수 동의가 없어 멈췄습니다. 대표가 동의한 뒤 다시 시도해 주세요.",
};

const REASON_COPY: Record<string, string> = {
  ALREADY_ACTIVE: "이미 활성인 매물입니다.",
  ALREADY_ASSIGNED: "이미 담당자가 있습니다.",
  ALREADY_IN_CATEGORY: "이미 이 카테고리입니다.",
  ADDRESS_REQUIRED: "주소가 없습니다. 매물에서 주소를 입력한 뒤 목록에서 다시 처리해 주세요.",
  MANAGER_UNAVAILABLE:
    "담당자가 없거나 지금 담당할 수 없는 구성원입니다. 담당자를 바꾼 뒤 목록에서 다시 처리해 주세요.",
  VERSION_CONFLICT:
    "확인한 뒤 내용이 수정됐습니다. 지금 내용을 확인한 뒤 새 작업으로 처리해 주세요.",
  RESOURCE_NOT_FOUND: "지워졌거나 찾을 수 없어 처리하지 않았습니다.",
  PROPERTY_ARCHIVED: "보관된 매물입니다. 복원한 뒤 목록에서 다시 처리해 주세요.",
  CUSTOMER_ARCHIVED: "보관된 고객입니다. 복원한 뒤 목록에서 다시 처리해 주세요.",
  INVALID_TRANSITION:
    "다른 고객과 합쳐졌거나 지금은 바꿀 수 없는 상태입니다. 합친 뒤의 고객에서 바꿔 주세요.",
  INVALID_REQUEST: "저장된 내용 중 확인이 필요한 항목이 있습니다. 상세를 열어 확인해 주세요.",
  TEMPORARY_ERROR: "저장하는 중 오류가 났습니다. 다시 시도해 주세요.",
};

export function bulkJobKindLabel(kind: string): string {
  return KIND_LABEL[kind] ?? "일괄 작업";
}

export function bulkJobUnit(kind: string): "명" | "건" {
  return kind === "CUSTOMER_ASSIGN" ? "명" : "건";
}

export function bulkJobStatusLabel(status: string): string {
  return STATUS_LABEL[status] ?? "상태 확인 필요";
}

export function describeBulkJobFailure(reason: string | null | undefined): string {
  return (
    FAILURE_COPY[reason ?? ""] ??
    "처리하는 중 오류가 나 멈췄습니다. 이미 바뀐 항목은 그대로이며, 남은 항목은 다시 시도할 수 있습니다."
  );
}

export function describeBulkItemReason(reason: string | null | undefined, kind?: string): string {
  if (reason === "MANAGER_UNAVAILABLE" && kind === "PROPERTY_ACTIVATE") {
    return "담당자를 확인해 주세요. 내가 담당하지 않는 매물은 담당자나 대표가 활성화해야 합니다.";
  }
  return REASON_COPY[reason ?? ""] ?? "처리하지 못했습니다. 상세를 열어 확인해 주세요.";
}

export function isActiveBulkJob(job: Pick<BulkJob, "status">): boolean {
  return job.status === "PENDING" || job.status === "RUNNING";
}

/** 목록 조회가 거부된 동안에는 일괄 처리를 새로 보내지 않는다. */
export const BULK_LIST_BLOCKED =
  "목록을 불러오지 못해 지금은 처리할 수 없습니다. 이 창을 닫고 목록을 다시 불러와 주세요.";

/** 일괄 작업을 만들거나 다시 시도할 때의 오류 안내. 결과를 모르면 시작하지 못했다고 단정하지 않는다. */
export function describeBulkJobError(error: unknown, fallback: string): string {
  if (isWriteOutcomeUnknown(error)) {
    return "요청이 처리됐는지 확인하지 못했습니다. 다시 눌러도 같은 작업이 두 번 만들어지지 않습니다.";
  }
  if (error instanceof ApiError) {
    if (error.code === "IMPORT_MANAGED_BY_SUPPORT") {
      return "지금은 사이로 상담팀이 이 자료를 처리하고 있어 바꿀 수 없습니다.";
    }
    if (error.isRateLimited) {
      return "사무소에서 진행 중인 일괄 작업이 이미 2개 있습니다. 하나가 끝난 뒤 다시 시도해 주세요.";
    }
    return describeBulkJobPreviewError(error, fallback);
  }
  return describeAuthError(error, fallback);
}

/** 대상 건수를 세지 못했을 때의 안내. 저장하지 않는 요청이라 처리 여부를 말하지 않는다. */
export function describeBulkJobPreviewError(error: unknown, fallback: string): string {
  if (isWriteOutcomeUnknown(error)) return fallback;
  if (error instanceof ApiError) {
    const selection = error.fieldErrors?.find((item) => item.field === "selection");
    if (selection?.code === "OUT_OF_RANGE") {
      return "한 번에 처리할 수 있는 건수를 넘었습니다. 검색 조건을 좁혀 주세요.";
    }
    if (selection?.code === "REQUIRED") {
      return "조건에 맞는 대상이 없습니다. 목록을 다시 확인해 주세요.";
    }
    if (error.status === 403 && error.code === "FORBIDDEN") return "이 작업을 할 권한이 없습니다.";
    if (error.status === 404) {
      return "고른 담당자나 카테고리를 찾을 수 없습니다. 창을 닫고 다시 골라 주세요.";
    }
  }
  return describeAuthError(error, fallback);
}

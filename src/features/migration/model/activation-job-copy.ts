/** 활성 등록 작업이 매물을 임시저장으로 남기거나 되돌리지 않은 이유. 서버가 새 이유를 보내도 지어내지 않는다. */
const REASON_TEXT: Record<string, string> = {
  ADDRESS_REQUIRED: "주소가 없는 매물",
  ADDRESS_ALREADY_SET: "이미 다른 주소가 있는 매물",
  DUPLICATE_ADDRESS: "같은 주소의 매물이 이미 있는 매물",
  MANAGER_UNAVAILABLE: "담당자가 없거나 지금 담당할 수 없는 매물",
  MANAGER_UNRESOLVED: "파일에 적힌 담당자를 찾지 못한 매물",
  EDIT_NOT_ALLOWED: "담당자나 대표만 바꿀 수 있는 매물",
  VERSION_CONFLICT: "그사이 다른 사람이 고친 매물",
  PROPERTY_ARCHIVED: "보관된 매물",
  RESOURCE_NOT_FOUND: "찾을 수 없는 매물",
  IMPORT_CANCELLED: "가져오기를 취소한 매물",
  INVALID_REQUEST: "입력 내용을 확인해야 하는 매물",
  TEMPORARY_ERROR: "일시적인 오류로 처리하지 못한 매물",
  FOLLOW_UP_EDIT: "활성 등록한 뒤 고친 매물",
  IN_USE: "방문·계약 등에 쓰고 있는 매물",
  NOT_ACTIVATED_HERE: "이 작업으로 등록하지 않은 매물",
  IMPORT_MANAGED_BY_SUPPORT: "이전 지원에 연결된 매물",
};
export const activationJobReason = (reason: string) => REASON_TEXT[reason] ?? "확인이 필요한 매물";

const MANAGER_ISSUE_TEXT: Record<string, string> = {
  MANAGER_NOT_FOUND: "그 이름의 직원이 없음",
  MANAGER_AMBIGUOUS: "이름이 같은 직원이 여럿임",
  MANAGER_UNAVAILABLE: "지금 매물을 담당할 수 없는 직원임",
};
export const activationManagerIssue = (reason: string) =>
  MANAGER_ISSUE_TEXT[reason] ?? "담당자를 확인해야 함";

/** 서버가 작업을 멈춘 이유. 이미 처리한 매물은 모두 그대로 남는다. */
export const ACTIVATION_JOB_STOP_TEXT: Record<string, string> = {
  PERMISSION_REVOKED:
    "시작한 사람의 권한이 바뀌어 멈췄습니다. 권한이 있는 사람이 남은 매물을 다시 등록해 주세요.",
  OFFICE_WRITE_RESTRICTED:
    "지금은 사무소 자료를 읽기만 할 수 있어 멈췄습니다. 이용 상태를 확인한 뒤 남은 매물을 이어서 등록해 주세요.",
  SUBPROCESSING_CONSENT_REQUIRED:
    "필요한 동의가 없어 멈췄습니다. 대표의 동의를 확인한 뒤 남은 매물을 이어서 등록해 주세요.",
  IMPORT_CANCELLED: "가져오기를 취소해 활성 등록도 멈췄습니다.",
  IMPORT_NOT_STARTED:
    "기다리는 동안 가져오기가 시작되지 않아 등록하지 않았습니다. 가져온 뒤 다시 눌러 주세요.",
  IMPORT_NOT_COMPLETED:
    "가져오기가 끝까지 되지 않아 등록하지 않았습니다. 가져오기 결과를 확인한 뒤 다시 눌러 주세요.",
  INTERNAL_ERROR: "서버 문제로 멈췄습니다. 남은 매물을 다시 확인해 이어서 등록해 주세요.",
};

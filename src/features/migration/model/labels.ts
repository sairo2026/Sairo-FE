import type { BadgeTone, SemanticStatus } from "@/shared/components/ui/badge";
import { UPLOAD_MAX_BYTES } from "@/shared/lib/upload-limit";

type Labeled = { label: string; tone: BadgeTone };

export const IMPORT_MAX_FILE_BYTES = UPLOAD_MAX_BYTES;
export const IMPORT_UPLOAD_RECEIPT_WINDOW_MS = 24 * 60 * 60 * 1000;
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

export const IMPORT_ACCEPTED_EXTENSIONS = [".xls", ".xlsx", ".csv"] as const;

export const TARGET_TYPES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "CUSTOMER", label: "고객" },
  { value: "PROPERTY", label: "매물" },
];

/** 서버가 계약을 받을 때만 고를 수 있는 자료 종류. */
export const CONTRACT_TARGET_TYPE = { value: "CONTRACT", label: "계약" } as const;

export function targetTypeLabel(value: string): string {
  if (value === "CONTRACT") return "계약";
  return TARGET_TYPES.find((item) => item.value === value)?.label ?? value;
}

/** group이 있으면 이력의 배지가 모두 같은 크기와 상태 색으로 보인다. */
export const BATCH_STATUS: Record<string, Labeled & { group: SemanticStatus }> = {
  UPLOADED: { label: "업로드됨", tone: "blue", group: "progress" },
  MAPPING: { label: "매핑 중", tone: "blue", group: "progress" },
  PREVIEW: { label: "미리보기", tone: "teal", group: "progress" },
  EXECUTING: { label: "실행 중", tone: "amber", group: "progress" },
  COMPLETED: { label: "완료", tone: "green", group: "success" },
  FAILED: { label: "실패", tone: "red", group: "danger" },
  CANCELLED: { label: "취소", tone: "gray", group: "neutral" },
};

export const SUPPORT_STATUS: Record<string, Labeled> = {
  REQUESTED: { label: "신청", tone: "blue" },
  QUOTED: { label: "견적 도착", tone: "amber" },
  ACCEPTED: { label: "결제 대기", tone: "amber" },
  PAID: { label: "결제 완료", tone: "teal" },
  PROCESSING: { label: "처리 중", tone: "blue" },
  REVIEW: { label: "검수 대기", tone: "amber" },
  APPROVED: { label: "승인", tone: "teal" },
  DELIVERED: { label: "납품 완료", tone: "green" },
  CANCELLED: { label: "취소", tone: "gray" },
  REJECTED: { label: "거절", tone: "red" },
};

export const ENDED_SUPPORT_STATUSES: readonly string[] = ["CANCELLED", "REJECTED"];

export const NOT_CANCELLED_REASONS: Record<string, string> = {
  EXTERNAL_LINK: "외부 연결이 생긴 항목",
  FOLLOW_UP_EDIT: "가져온 뒤 수정된 항목",
  LEGAL_RETENTION: "법정 보존 서류가 생긴 항목",
};

const CONTRACT_NOT_CANCELLED_REASONS: Record<string, string> = {
  FOLLOW_UP_EDIT: "가져온 뒤 고쳤거나 보수, 잔금, 업무 등이 더해진 계약",
  LEGAL_RETENTION: "서류가 등록된 계약",
};

/** 취소되지 않은 이유. 같은 값이라도 계약은 뜻이 달라 따로 적는다. */
export function notCancelledReason(entityType: string, reason: string): string {
  return (
    (entityType === "CONTRACT" ? CONTRACT_NOT_CANCELLED_REASONS[reason] : undefined) ??
    NOT_CANCELLED_REASONS[reason] ??
    "가져온 뒤 바뀌어 취소할 수 없는 항목"
  );
}

export const ENTITY_TYPE_LABEL: Record<string, string> = {
  CUSTOMER: "고객",
  PROPERTY: "매물",
  CONTRACT: "계약",
};

export const EDITABLE_BATCH_STATUSES: readonly string[] = ["UPLOADED", "MAPPING", "PREVIEW"];

export function isActiveSupportLink(status: string | null | undefined): boolean {
  return Boolean(status) && !ENDED_SUPPORT_STATUSES.includes(status as string);
}

export const SUPPORT_STEPS: ReadonlyArray<{ status: string; label: string }> = [
  { status: "REQUESTED", label: "신청" },
  { status: "QUOTED", label: "견적" },
  { status: "ACCEPTED", label: "결제" },
  { status: "PROCESSING", label: "처리" },
  { status: "REVIEW", label: "검수" },
  { status: "APPROVED", label: "승인" },
  { status: "DELIVERED", label: "납품" },
];

export const EXPORT_STATUS: Record<string, Labeled> = {
  PENDING: { label: "생성 중", tone: "amber" },
  PROCESSING: { label: "생성 중", tone: "amber" },
  COMPLETED: { label: "완료", tone: "green" },
  FAILED: { label: "실패", tone: "red" },
  EXPIRED: { label: "만료", tone: "gray" },
  CANCELLED: { label: "취소", tone: "gray" },
};

export const EXPORT_TABLES: ReadonlyArray<{ code: string; label: string }> = [
  { code: "PROPERTY", label: "매물" },
  { code: "CUSTOMER", label: "고객" },
  { code: "CONTRACT", label: "계약" },
  { code: "FEE", label: "수수료" },
  { code: "PAYMENT", label: "잔금·지급" },
  { code: "TASK", label: "업무" },
  { code: "VISIT", label: "방문" },
];

export const TARGET_FIELD_LABEL: Record<string, string> = {
  customerSourceId: "원본 고객 ID",
  customerName: "고객명",
  customerIsCorporation: "법인 여부",
  customerPhone: "연락처",
  customerSecondaryPhone: "보조 연락처",
  customerEmail: "이메일",
  customerMemo: "고객 메모",
  propertySourceId: "원본 매물 ID",
  propertyName: "매물명",
  propertyAddress: "기본주소",
  propertyAddressDetail: "상세주소",
  exclusiveAreaSqm: "전용면적(㎡)",
  supplyAreaSqm: "공급면적(㎡)",
  landAreaSqm: "대지면적(㎡)",
  commonAreaSqm: "공용면적(㎡)",
  grossFloorAreaSqm: "연면적(㎡)",
  moveInDate: "입주 가능일",
  moveInNegotiable: "입주일 협의 가능 여부",
  maintenanceFeeAmount: "관리비 금액",
  maintenanceFeeItems: "관리비 포함 항목",
  occupancyStatus: "점유상태",
  propertyDescription: "매물 설명",
  propertyMemo: "매물 메모",
  propertyBuildingName: "건물명",
  propertyDealType: "거래유형",
  propertySalePrice: "매매가",
  propertyDepositAmount: "보증금",
  propertyMonthlyRentAmount: "월세",
  propertyManagerName: "담당자",
  contractSourceId: "원본 계약 번호",
  contractPropertySourceId: "원본 매물 번호",
  contractPropertyAddress: "매물 주소",
  contractPropertyAddressDetail: "매물 상세주소",
  contractDealType: "거래유형",
  contractSignedDate: "체결일",
  contractBalanceDueDate: "잔금일",
  contractLeaseStartDate: "임대 시작일",
  contractLeaseEndDate: "임대 만기일",
  contractSalePrice: "매매가",
  contractDepositAmount: "보증금",
  contractMonthlyRentAmount: "월세",
  contractEnded: "종료 여부",
  contractEndedDate: "실제 종료일",
  contractSellerName: "매도인·임대인 이름",
  contractSellerPhone: "매도인·임대인 연락처",
  contractSellerSourceId: "매도인·임대인 원본 고객 번호",
  contractBuyerName: "매수인·임차인 이름",
  contractBuyerPhone: "매수인·임차인 연락처",
  contractBuyerSourceId: "매수인·임차인 원본 고객 번호",
  contractMemo: "계약 메모",
};

export function targetFieldLabel(field: string): string {
  return TARGET_FIELD_LABEL[field] ?? field;
}

export const DUPLICATE_JUDGEMENT: Record<string, Labeled> = {
  NEW: { label: "새로 만듦", tone: "green" },
  ALREADY_IMPORTED: { label: "이미 가져옴", tone: "gray" },
  DUPLICATE_IN_FILE: { label: "파일 안 중복", tone: "amber" },
  DUPLICATE_EXISTING: { label: "기존 자료와 중복", tone: "amber" },
};

export const SKIP_REASON_LABEL = {
  alreadyImported: "이미 가져온 자료",
  duplicateInFile: "파일 안에서 겹침",
  duplicateExisting: "기존 고객과 겹침",
} as const;

export const ROW_SKIP_REASON_LABEL: Record<string, string> = {
  ALREADY_IMPORTED: "이미 가져온 자료라 건너뜀",
  DUPLICATE_IN_FILE: "파일 안에서 같은 번호가 먼저 나와 건너뜀",
  DUPLICATE_EXISTING: "사이로에 이미 있는 자료와 겹쳐 건너뜀",
};

export const SUPPORT_POLLING_STATUSES: readonly string[] = [
  "REQUESTED",
  "PAID",
  "PROCESSING",
  "APPROVED",
];

/** 가져온 매물의 활성 등록 상태와 처리 결과. */
export const ACTIVATION_STATUS_TEXT: Record<string, string> = {
  READY: "활성 등록 가능",
  ACTIVATED: "활성 등록 완료",
  ALREADY_ACTIVE: "이미 활성 등록됨",
  ADDRESS_REQUIRED: "주소 필요",
  MANAGER_UNAVAILABLE: "담당자 확인 필요",
  MANAGER_ALREADY_SET: "기존 담당자 유지",
  ADDRESS_ALREADY_SET: "기존 주소 유지",
  VERSION_CONFLICT: "다른 사용자가 수정했습니다. 최신 내용을 확인해 주세요.",
  RESOURCE_NOT_FOUND: "매물을 찾을 수 없습니다.",
  PROPERTY_ARCHIVED: "보관된 매물입니다.",
  INCOMPLETE_FOR_ACTIVATION: "주소와 담당자를 확인해 주세요.",
  INVALID_REQUEST: "입력 내용을 확인해 주세요.",
  DUPLICATE_PROPERTY: "중복 후보를 매물 상세에서 확인해 주세요.",
};

export const ACTIVATION_UNDO_TEXT: Record<string, string> = {
  ALREADY_DRAFT: "이미 임시저장 상태입니다.",
  EDIT_NOT_ALLOWED: "담당자나 대표만 되돌릴 수 있습니다.",
  NOT_ACTIVATED_HERE: "이 가져오기에서 활성 등록한 매물이 아닙니다.",
  VERSION_CONFLICT: "그사이 내용이 바뀌었습니다. 최신 내용을 확인해 주세요.",
  FOLLOW_UP_EDIT: "활성 등록한 뒤 고친 매물이라 되돌릴 수 없습니다.",
  IN_USE: "방문이나 계약 등에 쓰고 있어 되돌릴 수 없습니다.",
  RESOURCE_NOT_FOUND: "매물을 찾을 수 없습니다.",
  PROPERTY_ARCHIVED: "보관된 매물입니다.",
};

/** 담당자를 바꿔 보내도 결과가 같은, 편집 권한이 없는 매물인지. */
export function isActivationEditDenied(item: { status: string; reason?: string | null }): boolean {
  return item.status === "MANAGER_UNAVAILABLE" && item.reason === "EDIT_NOT_ALLOWED";
}

export function activationResultText(item: {
  status: string;
  reason?: string | null;
}): string | undefined {
  return isActivationEditDenied(item)
    ? "이 매물은 담당자나 대표가 활성화해야 합니다. 담당자에게 활성화하거나 매물을 공유해 달라고 요청해 주세요."
    : ACTIVATION_STATUS_TEXT[item.status];
}

/** 목록의 MANAGER_UNAVAILABLE은 담당자 문제와 편집 권한을 나누지 않으므로, 직원에게는 둘 다 알린다. */
export const STAFF_MANAGER_CHECK_TEXT =
  "담당자를 확인해 주세요. 내가 담당하지 않는 매물은 담당자나 대표가 활성화해야 합니다.";

/** 파일에 적힌 담당자가 사무소에 없거나 여럿인 매물. 누구의 매물인지 사람이 정한다. */
export const UNRESOLVED_MANAGER_TEXT =
  "파일에 적힌 담당자를 찾지 못했습니다. 누가 담당할지 골라 주세요.";

/** 묶음의 파일 수 한도를 알려 주지 않는 서버의 한도. */
export const SESSION_MAX_FILES = 200;

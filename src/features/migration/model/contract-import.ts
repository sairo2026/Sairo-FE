import { formatKrw } from "@/shared/lib/format";
import type { OfficeRole } from "@/shared/session/office-access-context";
import { CONTRACT_ENDED_DATE } from "./contract-end";
import { IMPORT_COPY } from "./messages";

/** 이 자료 종류를 볼 수 있는 역할인지. 중개보조원은 대표가 가져오기를 허용해도 계약 자료를 가져오거나 볼 수 없다. */
export function canHandleTarget(role: OfficeRole | null, targetType: string): boolean {
  return targetType !== "CONTRACT" || role === "OWNER" || role === "AGENT";
}

/**
 * 서버가 받는 자료 종류에 계약이 있고, 계약을 다룰 수 있는 역할일 때만 계약을 가져올 수 있다.
 * 자료 종류를 보내지 않는 서버에서는 고객과 매물뿐이다.
 */
export function supportsContractImport(
  list: { targetTypes?: string[] | null } | undefined,
  role: OfficeRole | null,
): boolean {
  return canHandleTarget(role, "CONTRACT") && list?.targetTypes?.includes("CONTRACT") === true;
}

/** 계약을 받는 서버에서만 IMPORT_COPY의 같은 안내 대신 쓴다. */
export const CONTRACT_IMPORT_COPY = {
  ownerDescription: "고객, 매물, 계약 자료를 파일로 옮깁니다.",
  staffDescription:
    "고객, 매물, 계약 자료를 가져옵니다. 직원은 본인이 올린 파일만 확인할 수 있습니다.",
  order:
    "고객, 매물, 계약 순서로 가져와 주세요. 계약은 이미 가져온 매물과 이어져야 저장되며, 이을 매물이 없는 줄은 저장하지 않습니다.",
  sessionOrder:
    "묶음은 고객, 매물, 계약 순서로 실행합니다. 계약은 이미 가져왔거나 같은 묶음에서 먼저 저장한 매물과 이어져야 저장되며, 이을 매물이 없는 줄은 저장하지 않습니다.",
  sessionMissingBefore: (count: number) =>
    `계약보다 먼저 가져와야 할 고객·매물 파일 ${count}개의 열 연결이 남았습니다. 지금 실행하면 이을 매물이 없는 계약 줄은 저장하지 않습니다.`,
  preserveDefaultHint:
    "연결하지 않은 열은 기본으로 '추가 정보로 보존'되어 원본 열 이름과 함께 계약 메모에 남습니다. 남기지 않을 열만 '제외'를 고르고 사유를 선택해 주세요. 계약 메모는 2,000자까지이며, 넘치는 줄은 자르지 않고 오류 행으로 알려 드립니다.",
  cancelConfirm:
    "실행한 가져오기를 취소합니다. 가져온 뒤 고친 계약과 서류나 보수가 붙은 계약은 취소되지 않고 남습니다.",
  noOfferChange: "매물에 등록된 거래 조건은 바꾸지 않습니다.",
} as const;

export function guideWarnings(contracts: boolean): readonly string[] {
  if (!contracts) return IMPORT_COPY.guideWarnings;
  const [, phone, sourceId] = IMPORT_COPY.guideWarnings;
  return [
    "첫 줄은 열 이름으로 두고, 고객명이나 매물명은 꼭 넣어 주세요. 계약은 거래유형, 체결일, 양쪽 당사자 이름이 필요합니다.",
    phone,
    sourceId,
    "사진과 PDF는 표 파일로 가져올 수 없습니다.",
  ];
}

export function fileTips(contracts: boolean): readonly string[] {
  if (!contracts) return IMPORT_COPY.fileTips;
  return [
    `가져올 수 있는 자료는 고객, 매물, 계약입니다. ${CONTRACT_IMPORT_COPY.order}`,
    ...IMPORT_COPY.fileTips.slice(1),
  ];
}

const DEAL_TYPE_FIELDS = ["contractDealType", "propertyDealType"];
const MONEY_FIELDS = [
  "contractSalePrice",
  "contractDepositAmount",
  "contractMonthlyRentAmount",
  "propertySalePrice",
  "propertyDepositAmount",
  "propertyMonthlyRentAmount",
];

const DEAL_TYPE_LABEL: Record<string, string> = { SALE: "매매", JEONSE: "전세", MONTHLY: "월세" };

export function dealTypeLabel(code: string): string {
  return Object.hasOwn(DEAL_TYPE_LABEL, code) ? (DEAL_TYPE_LABEL[code] ?? code) : code;
}

/** 미리보기의 바뀔 값. 거래 조건과 계약 항목만 화면 말로 바꾸고 나머지는 서버가 준 값을 그대로 보인다. */
export function previewValue(field: string, value: string | number | boolean): string {
  if (DEAL_TYPE_FIELDS.includes(field)) return dealTypeLabel(String(value));
  if (field === "contractEnded") {
    if (value === true || value === "true") return "예";
    if (value === false || value === "false") return "아니오";
  }
  if (MONEY_FIELDS.includes(field) && value !== "" && Number.isFinite(Number(value))) {
    return formatKrw(Number(value));
  }
  return String(value);
}

/** 계약과 거래 조건 줄에서 새로 나오는 문제를 푸는 방법. 무엇이 문제인지는 서버가 준 문장이 알려 준다. */
const ROW_CODE_GUIDE: Record<string, string> = {
  PROPERTY_NOT_FOUND: "매물을 먼저 가져왔는지, 원본 매물 번호나 주소가 같은지 확인해 주세요.",
  PROPERTY_AMBIGUOUS: "상세주소나 원본 매물 번호를 적어 매물 하나를 가리켜 주세요.",
  INVALID_DEAL_TYPE: "매매, 전세, 월세 중 하나로 적어 주세요.",
  CONTRACT_VALUE_MISMATCH: "거래유형에 쓰지 않는 금액 칸을 비워 주세요.",
  LEASE_PERIOD_REVERSED: "임대 시작일과 만기일을 확인해 주세요.",
  CUSTOMER_NOT_LINKED: "고객과 이으려면 고객을 먼저 가져오고 원본 고객 번호를 적어 주세요.",
  CONTRACT_END_UNCLEAR:
    "끝난 계약이면 종료 여부에 예와 실제 종료일을, 계속되는 계약이면 종료 여부에 아니오를 적어 주세요. 실행한 뒤 실패한 줄에서도 고칠 수 있습니다.",
  CONTRACT_END_DATE_REQUIRED:
    "실제로 끝난 날짜를 적어 주세요. 실행한 뒤 실패한 줄에서 적거나, 만기일이나 잔금일에 끝난 줄을 직접 골라 그 날짜를 쓸 수도 있습니다.",
  MULTIPLE_DEAL_TYPES: "거래유형마다 줄을 나누거나 하나만 적어 주세요.",
  DEAL_VALUE_MISMATCH: "거래유형에 쓰지 않는 금액 칸을 비워 주세요.",
  MANAGER_NOT_FOUND: "사무소 구성원의 이름과 똑같이 적거나 칸을 비워 주세요.",
  MANAGER_AMBIGUOUS: "이름이 같은 사람이 있습니다. 칸을 비우고 가져온 뒤 담당자를 정해 주세요.",
  MANAGER_UNAVAILABLE: "지금 담당할 수 있는 대표나 중개사 직원의 이름을 적거나 칸을 비워 주세요.",
  PHONE_EXTENSION_SEPARATED: "내선을 뺀 번호로 저장하고, 원본 값은 메모에 남깁니다.",
  AMOUNT_UNIT_UNCLEAR: "금액 칸에 50000원처럼 단위를 함께 적어 주세요.",
};

export function rowCodeGuide(code: string, field?: string | null): string | null {
  // 같은 코드가 금액이 아니라 계속되는 계약에 적힌 종료일을 가리킬 때가 있다.
  if (code === "CONTRACT_VALUE_MISMATCH" && field === CONTRACT_ENDED_DATE) {
    return "계속되는 계약이면 실제 종료일 칸을 비우고, 끝난 계약이면 종료 여부를 예로 고쳐 주세요.";
  }
  return ROW_CODE_GUIDE[code] ?? null;
}

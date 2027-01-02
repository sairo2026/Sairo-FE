import { EXCLUDE_REASON_CODES } from "../api/wire";
import type { ExcludeReasonCode, MappingConfirmWire, MappingSuggestionWire } from "../api/wire";

/** 서버가 '추가 정보로 보존'을 지원할 때 쓰는 대상 항목. 구버전 서버는 모른다. */
export const EXTRA_INFO = "EXTRA_INFO";
/** 화면 안에서만 쓰는 값: 연결하지 않고 사유와 함께 제외한다. 서버로는 "EXCLUDED:사유코드"로 보낸다. */
export const EXCLUDE = "__EXCLUDE__";
/** 연결 안 함(구버전 서버에서는 이전되지 않는다). */
export const UNMAPPED = "";
export const DEFAULT_EXCLUDE_REASON: ExcludeReasonCode = "NOT_NEEDED";

export const EXCLUDE_REASON_LABEL: Record<ExcludeReasonCode, string> = {
  EMPTY: "모든 칸이 비어 있음",
  DUPLICATE: "다른 열과 중복",
  NOT_NEEDED: "가져올 필요 없음",
  SENSITIVE: "민감한 개인정보 열",
};

/**
 * 민감한 열인지. 서버가 mapping-suggestion에서 disposition=EXCLUDED, excludedReason=SENSITIVE로 준 열만 해당한다.
 * FE는 열 제목으로 민감 여부를 스스로 판정하지 않는다(서버 규칙과 어긋나 정상 열을 막을 수 있다).
 * 이런 열은 어떤 항목(보존·메모·설명 포함)에도 연결하지 않고 '제외(민감 사유)'만 허용한다.
 * 서버 정보가 없는 구버전 서버에서는 잠그지 않는다.
 */
export function isSensitiveColumn(data: MappingSuggestionWire, name: string): boolean {
  const column = data.sourceColumns.find((item) => item.name === name);
  return (
    column?.disposition === "EXCLUDED" &&
    (column.excludedReason ?? "").split(":").pop() === "SENSITIVE"
  );
}

/** 서버가 '원본열명: 값'으로 합쳐 저장하는 메모 성격의 항목. 여러 원본 열을 연결할 수 있다. */
const MEMO_TARGETS = ["customerMemo", "propertyMemo", "propertyDescription", "contractMemo"];

/** 매물의 거래 조건과 담당자. 연결하면 메모에 남던 줄이 오류가 될 수 있어 사용자가 고르기 전에는 연결하지 않는다. */
const DEAL_TARGETS = [
  "propertyDealType",
  "propertySalePrice",
  "propertyDepositAmount",
  "propertyMonthlyRentAmount",
  "propertyManagerName",
];

export function isDealTarget(field: string): boolean {
  return DEAL_TARGETS.includes(field);
}

/** 추천이 이 값보다 낮으면 서버가 확인 필요라고 알려 주지 않아도 직접 확인을 요청한다. */
export const CONFIRM_BELOW = 0.8;

const ROW_NUMBER_NAMES = /^(번호|순번|no\.?|#|연번)$/i;

export type MappingState = {
  selection: Record<string, string>;
  excludeReasons: Record<string, ExcludeReasonCode>;
};

/**
 * 서버가 '추가 정보로 보존'을 지원하는지. capabilities.extraInfo === true일 때만 켠다.
 * capabilities가 없거나 false면 구버전 서버라 보존을 지원한다고 표시하지 않고 보내지도 않는다.
 */
export function supportsExtraInfo(data: MappingSuggestionWire): boolean {
  return data.capabilities?.extraInfo === true;
}

/** 사용자가 고를 수 있는 대상 항목(보존·제외는 따로 보여 주므로 뺀다). */
export function selectableFields(data: MappingSuggestionWire) {
  return data.availableTargetFields.filter((field) => field.field !== EXTRA_INFO);
}

const DEAL_FIELDS: ReadonlyArray<readonly [name: string, label: RegExp]> = [
  ["거래유형", /거래\s*유형/],
  ["매매가", /매매\s*가/],
  ["보증금", /보증금/],
  ["월세", /월세/],
  ["담당자", /담당/],
];

/** 매물 파일에서 서버가 연결할 항목을 주지 않는 거래유형·가격·담당자. 항목이 생기면 그 이름만 빠진다. */
export function missingDealFields(data: MappingSuggestionWire): string[] {
  const fields = selectableFields(data);
  if (!fields.some((field) => field.field === "propertyName")) return [];
  return DEAL_FIELDS.filter(([, label]) => !fields.some((field) => label.test(field.label))).map(
    ([name]) => name,
  );
}

/** 화면에서 고를 수 있는 제외 사유. 서버가 알려 준 목록이 있으면 그 안에서만 고른다. */
export function excludeReasonOptions(data: MappingSuggestionWire): ExcludeReasonCode[] {
  const offered = data.capabilities?.excludeReasons;
  if (!offered || offered.length === 0) return [...EXCLUDE_REASON_CODES];
  const known = EXCLUDE_REASON_CODES.filter((code) => offered.includes(code));
  return known.length > 0 ? known : [...EXCLUDE_REASON_CODES];
}

function parseExcludeReason(value: string | null | undefined): ExcludeReasonCode {
  const code = (value ?? "").split(":").pop() ?? "";
  return (EXCLUDE_REASON_CODES as readonly string[]).includes(code)
    ? (code as ExcludeReasonCode)
    : DEFAULT_EXCLUDE_REASON;
}

/** 같은 항목에 여러 원본 열을 연결해도 되는지. 메모 항목만 허용하며, 서버가 목록을 주면 그 안에서만 허용한다. */
export function allowsMultiple(data: MappingSuggestionWire, field: string): boolean {
  if (field === EXTRA_INFO) return supportsExtraInfo(data);
  if (!supportsExtraInfo(data) || !MEMO_TARGETS.includes(field)) return false;
  const declared = data.capabilities?.multiColumnTargets;
  if (Array.isArray(declared)) return declared.includes(field);
  return declared !== false;
}

export function isMemoTarget(field: string): boolean {
  return MEMO_TARGETS.includes(field);
}

/** isSaved는 이 연결이 서버의 추천이 아니라 사용자가 확정해 저장한 것인지다. */
export function initialState(data: MappingSuggestionWire, isSaved = false): MappingState {
  const preserve = supportsExtraInfo(data);
  const selection: Record<string, string> = {};
  const excludeReasons: Record<string, ExcludeReasonCode> = {};
  for (const column of data.sourceColumns) {
    if (preserve && column.disposition === "EXCLUDED") {
      selection[column.name] = EXCLUDE;
      excludeReasons[column.name] = parseExcludeReason(column.excludedReason);
    } else if (isSensitiveColumn(data, column.name)) {
      if (preserve) {
        selection[column.name] = EXCLUDE;
        excludeReasons[column.name] = "SENSITIVE";
      } else {
        selection[column.name] = UNMAPPED;
      }
    } else if (column.mappedTargetField && (isSaved || !isDealTarget(column.mappedTargetField))) {
      selection[column.name] = column.mappedTargetField;
    } else {
      selection[column.name] = preserve ? EXTRA_INFO : UNMAPPED;
    }
  }
  return { selection, excludeReasons };
}

export type RowStatus = "AUTO" | "CONFIRM" | "LINKED" | "MEMO" | "EXTRA" | "EXCLUDED" | "REVIEW";

export const ROW_STATUS_LABEL: Record<RowStatus, string> = {
  AUTO: "자동 추천",
  CONFIRM: "직접 확인 필요",
  LINKED: "연결 완료",
  MEMO: "메모로 보존",
  EXTRA: "추가 정보로 보존",
  EXCLUDED: "제외",
  REVIEW: "검토 필요",
};

/**
 * 현재 선택만으로 상태를 정한다. 추천 점수는 사용자가 추천과 같은 항목을 고른 채 두었을 때만 쓰이고,
 * 다른 항목으로 바꾸면 점수와 무관하게 '연결 완료'가 된다. 점수 자체는 화면에 보이지 않는다.
 */
export function rowStatus(
  data: MappingSuggestionWire,
  columnName: string,
  value: string,
): RowStatus {
  if (value === EXCLUDE) return "EXCLUDED";
  if (value === EXTRA_INFO) return "EXTRA";
  if (value === UNMAPPED) return "REVIEW";
  const suggestion = data.suggestedMappings.find(
    (item) => item.sourceColumn === columnName && item.targetField === value,
  );
  // 거래 조건과 담당자는 사용자가 직접 골라야만 연결되므로 추천을 확인하라고 다시 묻지 않는다.
  if (suggestion && !isDealTarget(value)) {
    const needsConfirmation = suggestion.needsConfirmation ?? suggestion.confidence < CONFIRM_BELOW;
    if (needsConfirmation || isRowNumberLike(columnName, value)) return "CONFIRM";
    return isMemoTarget(value) ? "MEMO" : "AUTO";
  }
  return isMemoTarget(value) ? "MEMO" : "LINKED";
}

/** 단순 행 번호일 수 있는 열을 원본 ID로 연결하려는 경우. */
export function isRowNumberLike(columnName: string, target: string): boolean {
  return ROW_NUMBER_NAMES.test(columnName.trim()) && /SourceId$/.test(target);
}

/** 선택에 따라 열 아래에 보여 줄 확인 안내. */
export function rowHint(columnName: string, value: string, sensitive = false): string | null {
  if (sensitive && value !== UNMAPPED) {
    return value === EXCLUDE
      ? "주민등록번호·카드·계좌·비밀번호 같은 민감한 정보일 수 있어 제외만 할 수 있습니다."
      : "주민등록번호·카드·계좌·비밀번호 같은 민감한 정보일 수 있어 어떤 항목에도 연결하거나 보존할 수 없습니다. 제외를 선택해 주세요.";
  }
  if (isRowNumberLike(columnName, value)) {
    return "단순 행 번호라면 원본 ID로 쓰지 말고 연결하지 않거나 추가 정보로 두세요.";
  }
  if (value === "propertyName") {
    return "이 열이 매물 이름으로 쓰기에 알맞은지 확인하고, 주소·동·호수가 따로 있으면 해당 항목에도 연결해 주세요.";
  }
  return null;
}

export type MappingProblems = {
  sourceSystem?: string;
  mapping?: string;
  /** 보존할 수 없는 민감 제목 열 등 열 단위 문제. */
  excluded?: string;
};

export function validateMapping(
  data: MappingSuggestionWire,
  state: MappingState,
  sourceSystem: string,
  copy: {
    sourceSystemRequired: string;
    requiredFieldMissing: (labels: string) => string;
    duplicateTarget: (label: string) => string;
    sensitiveNotPreserved: (names: string) => string;
  },
): MappingProblems {
  const result: MappingProblems = {};
  if (sourceSystem.trim() === "") result.sourceSystem = copy.sourceSystemRequired;
  const chosen = Object.values(state.selection).filter(
    (value) => value !== UNMAPPED && value !== EXCLUDE && value !== EXTRA_INFO,
  );
  const missing = selectableFields(data)
    .filter((field) => field.required && !chosen.includes(field.field))
    .map((field) => field.label);
  if (missing.length > 0) {
    result.mapping = copy.requiredFieldMissing(missing.join(", "));
    return result;
  }
  const duplicate = selectableFields(data).find(
    (field) =>
      !allowsMultiple(data, field.field) &&
      chosen.filter((value) => value === field.field).length > 1,
  );
  if (duplicate) {
    result.mapping = copy.duplicateTarget(duplicate.label);
    return result;
  }
  const sensitive = Object.entries(state.selection)
    .filter(
      ([name, value]) => isSensitiveColumn(data, name) && value !== EXCLUDE && value !== UNMAPPED,
    )
    .map(([name]) => name);
  if (sensitive.length > 0) result.excluded = copy.sensitiveNotPreserved(sensitive.join(", "));
  return result;
}

export function buildMappingBody(state: MappingState, sourceSystem: string): MappingConfirmWire {
  const mappings = Object.entries(state.selection)
    .filter(([, value]) => value !== UNMAPPED)
    .map(([sourceColumn, value]) => ({
      sourceColumn,
      targetField:
        value === EXCLUDE
          ? `EXCLUDED:${state.excludeReasons[sourceColumn] ?? DEFAULT_EXCLUDE_REASON}`
          : value,
    }));
  return { sourceSystem: sourceSystem.trim(), mappings };
}

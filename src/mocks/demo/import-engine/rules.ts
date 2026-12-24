/**
 * 시연 자료 이전 엔진의 규칙. 서버(BE)의 열 추천·값 정리·중복 판정 규칙을 시연용으로 옮긴 것이다.
 * 근거: RuleBasedHeaderMappingSuggester, ImportRowNormalizer(보존 후보), ImportDuplicateClassifier, ImportFailureDescriber.
 * 시연 전용이며 운영 번들에는 들어가지 않는다.
 */

export type TargetType = "CUSTOMER" | "PROPERTY";

export type TargetField = { field: string; label: string; type: string; required: boolean };

export const CUSTOMER_FIELDS: TargetField[] = [
  { field: "customerSourceId", label: "원본 고객 ID", type: "string", required: false },
  { field: "customerName", label: "고객명", type: "string", required: true },
  { field: "customerIsCorporation", label: "법인 여부", type: "boolean", required: false },
  { field: "customerPhone", label: "연락처", type: "string", required: false },
  { field: "customerSecondaryPhone", label: "보조 연락처", type: "string", required: false },
  { field: "customerEmail", label: "이메일", type: "string", required: false },
  { field: "customerMemo", label: "고객 메모", type: "string", required: false },
];

export const PROPERTY_FIELDS: TargetField[] = [
  { field: "propertySourceId", label: "원본 매물 ID", type: "string", required: false },
  { field: "propertyName", label: "매물명", type: "string", required: true },
  { field: "propertyAddress", label: "기본주소", type: "string", required: false },
  { field: "propertyAddressDetail", label: "상세주소", type: "string", required: false },
  { field: "exclusiveAreaSqm", label: "전용면적(㎡)", type: "number", required: false },
  { field: "supplyAreaSqm", label: "공급면적(㎡)", type: "number", required: false },
  { field: "landAreaSqm", label: "대지면적(㎡)", type: "number", required: false },
  { field: "grossFloorAreaSqm", label: "연면적(㎡)", type: "number", required: false },
  { field: "moveInDate", label: "입주 가능일", type: "date", required: false },
  { field: "moveInNegotiable", label: "입주일 협의 가능 여부", type: "boolean", required: false },
  { field: "maintenanceFeeAmount", label: "관리비 금액", type: "number", required: false },
  { field: "maintenanceFeeItems", label: "관리비 포함 항목", type: "string", required: false },
  { field: "occupancyStatus", label: "점유상태", type: "string", required: false },
  { field: "propertyDescription", label: "매물 설명", type: "string", required: false },
  { field: "propertyMemo", label: "매물 메모", type: "string", required: false },
];

export function fieldsOf(type: TargetType): TargetField[] {
  return type === "CUSTOMER" ? CUSTOMER_FIELDS : PROPERTY_FIELDS;
}

export function fieldLabel(type: TargetType, field: string): string {
  return fieldsOf(type).find((item) => item.field === field)?.label ?? field;
}

export const SOURCE_ID_FIELD: Record<TargetType, string> = {
  CUSTOMER: "customerSourceId",
  PROPERTY: "propertySourceId",
};
export const NAME_FIELD: Record<TargetType, string> = {
  CUSTOMER: "customerName",
  PROPERTY: "propertyName",
};

export const MEMO_TARGETS = ["customerMemo", "propertyMemo", "propertyDescription"];
export const EXCLUDE_CODES = ["EMPTY", "DUPLICATE", "NOT_NEEDED", "SENSITIVE"];
export const MEMO_MAX_LENGTH = 10_000;
export const PRESERVED_BLOCK_TITLE = "[이전 자료 원본 열]";
export const HIDDEN_VALUE = "[저장할 수 없는 정보라 표시하지 않음]";

// ─── 열 추천 ─────────────────────────────────────────────────────────────────

const STRONG: Record<string, string[]> = {
  customerSourceId: [
    "고객번호",
    "고객id",
    "고객코드",
    "고객일련번호",
    "회원번호",
    "고객no",
    "customerid",
    "customerno",
  ],
  customerName: ["고객명", "고객이름", "고객성명", "성명", "법인명", "customername"],
  customerIsCorporation: ["법인여부", "법인구분", "iscorporation"],
  customerPhone: [
    "연락처",
    "전화번호",
    "휴대폰",
    "휴대전화",
    "핸드폰",
    "휴대폰번호",
    "핸드폰번호",
    "연락처1",
    "mobile",
    "phone",
  ],
  customerSecondaryPhone: [
    "보조연락처",
    "보조전화",
    "추가연락처",
    "연락처2",
    "자택번호",
    "집전화",
    "전화번호2",
    "secondaryphone",
  ],
  customerEmail: ["이메일", "이메일주소", "email", "메일주소"],
  customerMemo: ["고객메모", "특이사항", "customermemo"],
  propertySourceId: [
    "매물번호",
    "매물id",
    "매물코드",
    "물건번호",
    "물건id",
    "매물no",
    "propertyid",
    "propertyno",
  ],
  propertyName: ["매물명", "물건명", "건물명", "단지명", "매물이름", "propertyname"],
  propertyAddress: [
    "주소",
    "기본주소",
    "소재지",
    "도로명주소",
    "지번주소",
    "소재지주소",
    "address",
  ],
  propertyAddressDetail: ["상세주소", "동호수", "addressdetail"],
  exclusiveAreaSqm: ["전용면적", "전용면적㎡", "exclusivearea"],
  supplyAreaSqm: ["공급면적", "분양면적", "공급면적㎡", "supplyarea"],
  landAreaSqm: ["대지면적", "토지면적", "landarea"],
  grossFloorAreaSqm: ["연면적", "연면적㎡", "건물면적"],
  moveInDate: ["입주가능일", "입주일", "입주예정일", "입주가능시기", "입주시기", "movein"],
  moveInNegotiable: ["입주협의", "입주일협의", "입주협의가능", "협의여부"],
  maintenanceFeeAmount: ["관리비", "관리비금액", "월관리비"],
  maintenanceFeeItems: ["관리비포함항목", "관리비항목", "관리비포함", "포함항목"],
  occupancyStatus: ["점유상태", "거주상태", "공실여부", "입주상태", "점유"],
  propertyDescription: ["매물설명", "상세설명", "설명", "소개", "propertydescription"],
  propertyMemo: ["매물메모", "특이사항", "propertymemo"],
};

const WEAK: Record<string, string[]> = {
  customerSourceId: ["번호", "id", "no", "seq", "일련번호", "관리번호", "코드"],
  customerName: ["이름", "name", "상호", "성함"],
  customerIsCorporation: ["법인", "개인법인", "구분"],
  customerPhone: ["전화", "tel", "hp"],
  customerSecondaryPhone: ["기타연락처", "자택"],
  customerEmail: ["메일"],
  customerMemo: ["메모", "비고", "참고", "note", "memo"],
  propertySourceId: ["번호", "id", "no", "seq", "일련번호", "관리번호", "코드"],
  propertyName: ["이름", "name", "명칭", "상호"],
  propertyAddress: ["위치"],
  propertyAddressDetail: ["호수", "동호", "호", "상세"],
  exclusiveAreaSqm: ["전용", "전용평수"],
  supplyAreaSqm: ["공급"],
  landAreaSqm: ["대지", "토지", "대지지분"],
  propertyDescription: ["특징"],
  propertyMemo: ["메모", "비고", "참고", "memo", "note"],
};

const UNIT_SUFFIXES = ["만원", "원", "㎡", "평", "m2"];

export type SuggestionReason =
  "EXACT" | "UNIT_STRIPPED" | "CONTAINS" | "SIMILAR" | "WEAK_ALIAS" | "ROW_NUMBER_LIKE";

export type Suggestion = {
  sourceColumn: string;
  targetField: string;
  confidence: number;
  reason: SuggestionReason;
  needsConfirmation: boolean;
};

export function normalizeHeader(value: string): string {
  let out = "";
  for (const ch of value) {
    if (/[\p{L}\p{N}]/u.test(ch) || ch === "㎡") out += ch.toLowerCase();
  }
  return out;
}

function stripUnit(header: string): string {
  for (const suffix of UNIT_SUFFIXES) {
    if (header.endsWith(suffix) && header.length > suffix.length) {
      return header.slice(0, header.length - suffix.length);
    }
  }
  return header;
}

function levenshtein(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}

function score(
  header: string,
  field: string,
): { confidence: number; reason: SuggestionReason } | null {
  const strong = STRONG[field] ?? [];
  const weak = WEAK[field] ?? [];
  if (strong.includes(header)) return { confidence: 0.95, reason: "EXACT" };
  const stripped = stripUnit(header);
  if (stripped !== header && strong.includes(stripped)) {
    return { confidence: 0.9, reason: "UNIT_STRIPPED" };
  }
  if (weak.includes(header) || weak.includes(stripped)) {
    return { confidence: 0.6, reason: "WEAK_ALIAS" };
  }
  let best: { confidence: number; reason: SuggestionReason } | null = null;
  for (const synonym of strong) {
    if (synonym.length < 3) continue;
    if (header.includes(synonym)) {
      if (!best || best.confidence < 0.7) best = { confidence: 0.7, reason: "CONTAINS" };
    } else if (1 - levenshtein(header, synonym) / Math.max(header.length, synonym.length) >= 0.8) {
      if (!best) best = { confidence: 0.6, reason: "SIMILAR" };
    }
  }
  return best;
}

/** 열 이름만 보고 규칙으로 고른 추천. 점수는 AI 정확도가 아니라 이름이 비슷한 정도다. */
export function suggestMappings(
  type: TargetType,
  headers: string[],
  rows: string[][],
): Suggestion[] {
  type Candidate = { index: number; field: string; confidence: number; reason: SuggestionReason };
  const candidates: Candidate[] = [];
  headers.forEach((header, index) => {
    const normalized = normalizeHeader(header);
    if (normalized === "") return;
    for (const target of fieldsOf(type)) {
      const hit = score(normalized, target.field);
      if (hit && hit.confidence >= 0.5) candidates.push({ index, field: target.field, ...hit });
    }
  });
  candidates.sort((a, b) => b.confidence - a.confidence || a.index - b.index);
  const usedColumns = new Set<number>();
  const usedFields = new Set<string>();
  const picked: Candidate[] = [];
  for (const candidate of candidates) {
    if (usedColumns.has(candidate.index) || usedFields.has(candidate.field)) continue;
    usedColumns.add(candidate.index);
    usedFields.add(candidate.field);
    picked.push(candidate);
  }
  picked.sort((a, b) => a.index - b.index);
  return picked.map((candidate) => {
    const sourceColumn = headers[candidate.index] ?? "";
    let reason = candidate.reason;
    // '번호'처럼 약한 이름이면서 값이 1, 2, 3… 순번이면 원본 ID가 아니라 줄 번호일 가능성이 높다.
    if (
      reason === "WEAK_ALIAS" &&
      candidate.field.endsWith("SourceId") &&
      looksLikeRowNumbers(rows.map((row) => row[candidate.index] ?? ""))
    ) {
      reason = "ROW_NUMBER_LIKE";
    }
    return {
      sourceColumn,
      targetField: candidate.field,
      confidence: candidate.confidence,
      reason,
      needsConfirmation: candidate.confidence < 0.9 || reason === "ROW_NUMBER_LIKE",
    };
  });
}

function looksLikeRowNumbers(values: string[]): boolean {
  const filled = values.map((value) => value.trim()).filter((value) => value !== "");
  if (filled.length < 3) return false;
  return filled.every((value, index) => value === String(index + 1));
}

const SENSITIVE_HEADER =
  /주민등록|주민\s*번호|외국인등록|외국인번호|여권|카드\s*번호|cvc|cvv|비밀번호|비번|(?:도어락|현관|출입)\s*번호|패스워드|password|passwd|otp|계좌\s*번호|입금\s*계좌|환불\s*계좌|출금\s*계좌|가상\s*계좌|account\s*(?:no|number)|resident|ssn/i;
const STATUS_HEADER =
  /(?:여부|유무|확인|변경|가능|필요|완료|상태|확인일|변경일|일자|날짜|일시)\s*$/;

/** 값 없이 열 제목만으로 저장할 수 없는 열인지(상태를 묻는 열은 제외). */
export function isSensitiveColumn(title: string): boolean {
  return SENSITIVE_HEADER.test(title) && !STATUS_HEADER.test(title.trim());
}

// ─── 값 정리 ─────────────────────────────────────────────────────────────────

export type Warning = {
  code: string;
  field: string | null;
  message: string;
  severity: "ERROR" | "WARNING";
};

export type NormalizedRow = {
  rowNumber: number;
  sourceValues: Record<string, string | null>;
  values: Record<string, string | number | boolean | null>;
  conversions: Array<{
    field: string;
    sourceValue: string;
    targetValue: string | number;
    ruleCode: string;
  }>;
  warnings: Warning[];
  sourceId: string | null;
  label: string | null;
  /** 연결하지 않아 추가 정보로 보존하는 열과 값(빈 값 제외). */
  extras: Array<{ column: string; value: string }>;
  /** 합친 메모 항목에 연결된 열별 원문(메모 항목 → [열, 값]). */
  memoParts: Record<string, Array<{ column: string; value: string }>>;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AREA = /^(-?\d+(?:\.\d+)?)(평|㎡|m2|m²|sqm|py)?$/i;
const MONEY = /^(-?\d+(?:\.\d+)?)(만원|만|원)?$/;
const DATE_PARTS = /^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})\s*일?$/;
const DATE_COMPACT = /^(\d{4})(\d{2})(\d{2})$/;
const TRUE_VALUES = new Set([
  "true",
  "t",
  "y",
  "yes",
  "1",
  "예",
  "네",
  "맞음",
  "o",
  "법인",
  "가능",
]);
const FALSE_VALUES = new Set([
  "false",
  "f",
  "n",
  "no",
  "0",
  "아니오",
  "아니요",
  "x",
  "개인",
  "불가",
]);
const SQM_PER_PYEONG = 3.305785;

const MAX_LENGTH: Record<string, number> = {
  customerSourceId: 200,
  propertySourceId: 200,
  customerName: 100,
  customerPhone: 30,
  customerSecondaryPhone: 30,
  customerEmail: 254,
  customerMemo: 10_000,
  propertyName: 100,
  propertyAddress: 300,
  propertyAddressDetail: 100,
  maintenanceFeeItems: 500,
  propertyDescription: 10_000,
  propertyMemo: 10_000,
};
const SENSITIVE_CHECKED = new Set([
  "customerName",
  "customerPhone",
  "customerSecondaryPhone",
  "customerEmail",
  "customerMemo",
]);

const FIX: Record<string, string> = {
  REQUIRED_VALUE_MISSING: "칸이 비어 있습니다. 값을 입력해 주세요.",
  RESERVED_SOURCE_ID: "다른 번호로 바꾸거나 칸을 비워 주세요. 비우면 사이로가 번호를 붙입니다.",
  HTML_NOT_ALLOWED: "'<', '>' 같은 태그 문자를 지우고 일반 글자만 입력해 주세요.",
  VALUE_TOO_LONG: "글자 수를 줄여 주세요.",
  SENSITIVE_DATA_DETECTED:
    "이 줄은 이전되지 않습니다. 이 줄의 해당 숫자를 지워 고친 뒤 '실패한 줄 다시 처리'를 눌러 주세요. 파일 전체를 다시 올리지 마세요.",
  PHONE_LEADING_ZERO_MISSING:
    "원본과 대조해 전화번호가 맞으면 올바른 번호로 고치고, 전화번호가 아니면 그 숫자를 지운 뒤 다시 처리해 주세요.",
  INVALID_PHONE_FORMAT: "010-1234-5678 형식의 번호로 고쳐 주세요.",
  INVALID_EMAIL_FORMAT: "name@example.com 형식으로 고쳐 주세요.",
  INVALID_DATE: "2026-01-31 형식의 실제 있는 날짜로 고쳐 주세요.",
  INVALID_NUMBER: "숫자만 입력해 주세요. 단위는 평, ㎡, 만원, 원만 붙일 수 있습니다.",
  OUT_OF_RANGE: "허용 범위 안의 값으로 고쳐 주세요.",
  MOVE_IN_CONFLICT: "입주일 협의 가능 여부를 아니오로 바꾸거나 입주 가능일을 비워 주세요.",
  EXTRA_INFO_TOO_LONG:
    "값이 긴 열을 줄이거나 필요 없는 열을 제외해 주세요. 글자를 자르지 않습니다.",
  EXTRA_INFO_SENSITIVE:
    "앱에서 해당 칸을 고치거나, 원본 파일의 해당 칸을 지우거나 올바른 값으로 바꿔 다시 올려 주세요.",
};

export function fixOf(code: string, label: string | null): string {
  const fix = FIX[code] ?? "값을 확인해 고친 뒤 다시 처리해 주세요. 계속 실패하면 문의해 주세요.";
  return code === "REQUIRED_VALUE_MISSING" && label ? `'${label}' ${fix}` : fix;
}

function clean(value: string | undefined | null): string | null {
  if (value === undefined || value === null) return null;
  const stripped = value.trim();
  return stripped === "" ? null : stripped;
}

function digitsOf(value: string): string {
  return value.replace(/\D/g, "");
}

const RESIDENT_NUMBER = /(?<!\d)\d{6}[- ]?[1-8]\d{6}(?!\d)/;
const DIGIT_RUN = /(?<!\d)\d(?:[\d-]{7,22})\d(?!\d)/g;
const PHONE_LIKE = /^0\d{1,2}-?\d{3,4}-?\d{4}$/;
const SECRET_WORD =
  /(?:비밀번호|비번|(?:도어락|현관|출입|공동현관|키박스|열쇠)\s*(?:번호|코드|비번)|패스워드|password|passwd|cvc|cvv)/i;

/** 주민등록번호·카드·계좌 같은 긴 숫자 묶음이나 비밀번호 표기가 있는지. */
export function looksSensitive(text: string): boolean {
  if (RESIDENT_NUMBER.test(text) || SECRET_WORD.test(text)) return true;
  for (const match of text.matchAll(DIGIT_RUN)) {
    const token = match[0];
    if (PHONE_LIKE.test(token)) continue;
    const digits = token.replace(/-/g, "").length;
    if (digits >= 10 && digits <= 16) return true;
  }
  return false;
}

function missingMobileLeadingZero(raw: string): boolean {
  const value = raw.trim();
  return /^[0-9()\- ]+$/.test(value) && /^1[016789]\d{7,8}$/.test(digitsOf(value));
}

function normalizePhone(raw: string): string | null {
  const match = /^(01[016789])-?(\d{3,4})-?(\d{4})$/.exec(raw.trim());
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

function isContactNumber(raw: string): boolean {
  const value = raw.trim();
  if (value.length > 30 || !/^\+?[0-9()\- ]+$/.test(value)) return false;
  const digits = digitsOf(value).length;
  return digits >= 7 && digits <= 15;
}

const OCCUPANCY: Record<string, string> = {
  vacant: "VACANT",
  공실: "VACANT",
  비어있음: "VACANT",
  owner_occupied: "OWNER_OCCUPIED",
  자가: "OWNER_OCCUPIED",
  자가거주: "OWNER_OCCUPIED",
  소유자거주: "OWNER_OCCUPIED",
  본인거주: "OWNER_OCCUPIED",
  tenant_occupied: "TENANT_OCCUPIED",
  임차: "TENANT_OCCUPIED",
  임차인: "TENANT_OCCUPIED",
  세입자: "TENANT_OCCUPIED",
  임차인거주: "TENANT_OCCUPIED",
  세입자거주: "TENANT_OCCUPIED",
  unknown: "UNKNOWN",
  미상: "UNKNOWN",
  모름: "UNKNOWN",
};

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function validDate(y: number, m: number, d: number): string | null {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

type FieldInput = { raw: string | null; column: string | null };

function normalizeField(
  target: TargetField,
  input: FieldInput,
  isName: boolean,
  out: NormalizedRow,
): void {
  const { field } = target;
  const raw = clean(input.raw);
  if (raw === null) {
    out.values[field] = null;
    if (isName) {
      out.warnings.push({
        code: "REQUIRED_VALUE_MISSING",
        field,
        message: "필수 값이 비어 있습니다.",
        severity: "ERROR",
      });
    }
    return;
  }
  const error = (code: string, message: string) =>
    out.warnings.push({ code, field, message, severity: "ERROR" });
  const warn = (code: string, message: string) =>
    out.warnings.push({ code, field, message, severity: "WARNING" });

  if (target.type === "number") {
    const money = field === "maintenanceFeeAmount";
    const compact = raw.replace(/,/g, "").replace(/\s+/g, "");
    const match = (money ? MONEY : AREA).exec(compact);
    if (!match) {
      error("INVALID_NUMBER", "숫자로 해석할 수 없습니다.");
      out.values[field] = null;
      return;
    }
    let number = Number(match[1]);
    const unit = (match[2] ?? "").toLowerCase();
    const hint = input.column ?? "";
    if (money) {
      if (unit.startsWith("만") || (unit === "" && hint.includes("만원"))) {
        number = Math.round(number * 10_000);
        out.conversions.push({
          field,
          sourceValue: raw,
          targetValue: number,
          ruleCode: "MAN_WON_TO_WON",
        });
      }
      if (number < 0) {
        error("OUT_OF_RANGE", "0 이상이어야 합니다.");
        out.values[field] = null;
        return;
      }
      out.values[field] = Math.round(number);
      return;
    }
    let area = number;
    if (unit === "평" || unit === "py" || (unit === "" && hint.includes("평"))) {
      area = round(number * SQM_PER_PYEONG, 2);
      out.conversions.push({
        field,
        sourceValue: raw,
        targetValue: area,
        ruleCode: "PYEONG_TO_SQM",
      });
    } else if (round(number, 2) !== number) {
      area = round(number, 2);
      warn("AREA_ROUNDED", "소수 둘째 자리까지만 저장합니다.");
    }
    if (area <= 0 || area > 9_999_999_999.99) {
      error("OUT_OF_RANGE", "허용 범위를 벗어난 면적입니다.");
      out.values[field] = null;
      return;
    }
    out.values[field] = area;
    return;
  }

  if (target.type === "date") {
    const value = raw;
    const parts = DATE_PARTS.exec(value) ?? DATE_COMPACT.exec(value);
    if (parts) {
      const date = validDate(Number(parts[1]), Number(parts[2]), Number(parts[3]));
      if (date === null) error("INVALID_DATE", "존재하지 않는 날짜입니다.");
      out.values[field] = date;
      return;
    }
    if (value.length >= 10 && value[4] === "-" && value[7] === "-") {
      const date = validDate(
        Number(value.slice(0, 4)),
        Number(value.slice(5, 7)),
        Number(value.slice(8, 10)),
      );
      if (date === null) error("INVALID_DATE", "존재하지 않는 날짜입니다.");
      out.values[field] = date;
      return;
    }
    error("INVALID_DATE", "날짜 형식을 해석할 수 없습니다.");
    out.values[field] = null;
    return;
  }

  if (target.type === "boolean") {
    const key = raw.toLowerCase();
    if (TRUE_VALUES.has(key)) out.values[field] = true;
    else if (FALSE_VALUES.has(key)) out.values[field] = false;
    else {
      warn("INVALID_BOOLEAN", "참·거짓으로 해석할 수 없어 비워 둡니다.");
      out.values[field] = null;
    }
    return;
  }

  // 글자 항목
  if (field === "occupancyStatus") {
    const mapped = OCCUPANCY[raw.replace(/\s+/g, "").toLowerCase()];
    if (!mapped) warn("UNKNOWN_OCCUPANCY_VALUE", "알 수 없는 점유상태 값이라 미상으로 처리합니다.");
    out.values[field] = mapped ?? "UNKNOWN";
    return;
  }
  out.values[field] = raw;
  if (field.endsWith("SourceId") && raw.toUpperCase().startsWith("SAIRO-AUTO-")) {
    error(
      "RESERVED_SOURCE_ID",
      "사이로가 자동으로 붙이는 번호 형식이라 원본 번호로 쓸 수 없습니다.",
    );
    return;
  }
  const max = MAX_LENGTH[field] ?? 500;
  if (/<[^>]*>/.test(raw)) {
    error("HTML_NOT_ALLOWED", "HTML은 입력할 수 없습니다.");
    return;
  }
  if ([...raw].length > max) {
    error("VALUE_TOO_LONG", `${max}자 이하여야 합니다.`);
    return;
  }
  if (field === "customerPhone" || field === "customerSecondaryPhone") {
    if (missingMobileLeadingZero(raw)) {
      const maybeSensitive = looksSensitive(raw) || digitsOf(raw).length >= 10;
      error(
        "PHONE_LEADING_ZERO_MISSING",
        maybeSensitive
          ? "앞자리 0이 빠진 휴대전화 번호로 보이지만 주민등록번호·카드번호 같은 민감 번호일 수도 있습니다. 원본과 대조해 전화번호가 맞으면 앞에 0이 있는 올바른 번호로 고치고, 전화번호가 아니면 그 숫자를 지워 주세요. 이 줄은 고치기 전에는 이전되지 않습니다."
          : "앞자리 0이 빠진 휴대전화 번호로 보입니다. 원본과 대조해 전화번호가 맞으면 앞에 0이 있는 올바른 번호로 고쳐 주세요. 전화번호가 아니면 열 선택을 확인해 주세요.",
      );
      return;
    }
  }
  if (SENSITIVE_CHECKED.has(field) && looksSensitive(raw)) {
    error(
      "SENSITIVE_DATA_DETECTED",
      "주민등록번호·카드번호 같은 민감 번호가 감지됐습니다. 이런 번호는 사이로에 올리지 마세요. 해당 칸의 숫자를 지워 주세요. 이 줄을 고치기 전에는 이전되지 않습니다.",
    );
    return;
  }
  if (field === "customerPhone" || field === "customerSecondaryPhone") {
    const normalized = normalizePhone(raw);
    if (normalized) out.values[field] = normalized;
    else if (!isContactNumber(raw))
      error("INVALID_PHONE_FORMAT", "전화번호 형식이 올바르지 않습니다.");
    return;
  }
  if (field === "customerEmail" && !EMAIL.test(raw)) {
    error("INVALID_EMAIL_FORMAT", "이메일 형식이 올바르지 않습니다.");
  }
}

export type ColumnPlan = {
  /** 표준 항목 → 연결한 원본 열(메모 항목은 여러 열). */
  byField: Record<string, string[]>;
  /** 연결하지 않고 추가 정보로 보존하는 열. */
  extraColumns: string[];
  /** 제외한 열(사유 코드). */
  excluded: Record<string, string>;
};

/** 매핑 요청과 파일의 열을 맞춰 열마다 처리 방법을 정한다. 요청에 없는 열은 서버가 자동으로 정한다. */
export function planColumns(
  headers: string[],
  rows: string[][],
  mappings: Array<{ sourceColumn: string; targetField: string }>,
): ColumnPlan {
  const plan: ColumnPlan = { byField: {}, extraColumns: [], excluded: {} };
  const handled = new Set<string>();
  for (const item of mappings) {
    if (!headers.includes(item.sourceColumn)) continue;
    handled.add(item.sourceColumn);
    if (item.targetField === "EXTRA_INFO") plan.extraColumns.push(item.sourceColumn);
    else if (item.targetField.startsWith("EXCLUDED:")) {
      plan.excluded[item.sourceColumn] = item.targetField.split(":")[1] ?? "NOT_NEEDED";
    } else {
      (plan.byField[item.targetField] ??= []).push(item.sourceColumn);
    }
  }
  headers.forEach((header, index) => {
    if (handled.has(header)) return;
    const allEmpty = rows.every((row) => (row[index] ?? "").trim() === "");
    if (allEmpty) plan.excluded[header] = "EMPTY";
    else if (isSensitiveColumn(header)) plan.excluded[header] = "SENSITIVE";
    else plan.extraColumns.push(header);
  });
  return plan;
}

/** 한 줄을 서버 규칙으로 정리한다. overrides는 앱에서 고쳐 저장한 값(표준 항목 또는 `extra:열이름`)이다. */
export function normalizeRow(
  type: TargetType,
  headers: string[],
  row: string[],
  rowNumber: number,
  plan: ColumnPlan,
  overrides: Record<string, string> = {},
): NormalizedRow {
  const cell = (column: string): string | null => {
    const key = `extra:${column}`;
    if (key in overrides) return overrides[key] ?? null;
    const index = headers.indexOf(column);
    return index < 0 ? null : (row[index] ?? "");
  };
  const out: NormalizedRow = {
    rowNumber,
    sourceValues: {},
    values: {},
    conversions: [],
    warnings: [],
    sourceId: null,
    label: null,
    extras: [],
    memoParts: {},
  };
  headers.forEach((header, index) => {
    out.sourceValues[header] = clean(row[index]) ?? null;
  });
  for (const target of fieldsOf(type)) {
    const columns = plan.byField[target.field];
    if (!columns) continue;
    const isMemo = MEMO_TARGETS.includes(target.field);
    if (isMemo && columns.length > 1) {
      // 여러 열을 합치는 메모: '원본열명: 값' 줄로 이어 붙인다.
      const parts = columns
        .map((column) => ({ column, value: clean(cell(column)) }))
        .filter((part): part is { column: string; value: string } => part.value !== null);
      out.memoParts[target.field] = parts;
      const merged = parts.map((part) => `${part.column}: ${part.value}`).join("\n");
      normalizeField(target, { raw: merged === "" ? null : merged, column: null }, false, out);
      continue;
    }
    const column = columns[0] as string;
    const override = target.field in overrides ? (overrides[target.field] ?? null) : undefined;
    const raw = override !== undefined ? override : cell(column);
    normalizeField(target, { raw, column }, target.field === NAME_FIELD[type], out);
  }
  if (!(NAME_FIELD[type] in out.values)) {
    out.values[NAME_FIELD[type]] = null;
    out.warnings.push({
      code: "REQUIRED_VALUE_MISSING",
      field: NAME_FIELD[type],
      message: "필수 값이 비어 있습니다.",
      severity: "ERROR",
    });
  }
  // 상세주소가 비어 있고 기본주소가 '101동 1203호'처럼 끝나면 끝부분을 상세주소로 나눈다.
  const address = out.values.propertyAddress;
  if (typeof address === "string" && !out.values.propertyAddressDetail) {
    const split = /^(.*\S)\s+((?:\d+동\s*)?\d+호)$/.exec(address);
    if (split) {
      out.values.propertyAddress = split[1] as string;
      out.values.propertyAddressDetail = split[2] as string;
      out.warnings.push({
        code: "ADDRESS_UNIT_SEPARATED",
        field: "propertyAddressDetail",
        message: "기본주소 끝의 동·호수를 상세주소로 나눴습니다.",
        severity: "WARNING",
      });
    }
  }
  if (out.values.moveInNegotiable === true && out.values.moveInDate) {
    out.warnings.push({
      code: "MOVE_IN_CONFLICT",
      field: "moveInDate",
      message: "입주일 협의이면 입주 가능일을 함께 쓸 수 없습니다.",
      severity: "ERROR",
    });
  }
  for (const column of plan.extraColumns) {
    const value = clean(cell(column));
    if (value === null) continue;
    if (/<[^>]*>/.test(value)) {
      out.warnings.push({
        code: "EXTRA_INFO_HTML",
        field: `extra:${column}`,
        message: `'${column}' 열에 태그 문자가 있어 저장할 수 없습니다.`,
        severity: "ERROR",
      });
    } else if (looksSensitive(value)) {
      out.warnings.push({
        code: "EXTRA_INFO_SENSITIVE",
        field: `extra:${column}`,
        message: `'${column}' 열에서 주민등록번호·카드번호·계좌번호 같은 민감 번호가 감지됐습니다.`,
        severity: "ERROR",
      });
    } else {
      out.extras.push({ column, value });
    }
  }
  const sourceIdField = SOURCE_ID_FIELD[type];
  const sourceId = out.values[sourceIdField];
  out.sourceId = typeof sourceId === "string" ? sourceId : null;
  const name = out.values[NAME_FIELD[type]];
  out.label = typeof name === "string" ? name : null;
  return out;
}

export function hasError(row: NormalizedRow): boolean {
  return row.warnings.some((warning) => warning.severity === "ERROR");
}

/** 미연결 열 보존 블록을 붙인 메모 본문. 기존 메모가 먼저이고 덮어쓰지 않는다. 길이 한도를 넘으면 오류로 알린다. */
export function composeMemo(base: string | null, row: NormalizedRow): string | null {
  const lines = row.extras.map((item) => `${item.column}: ${item.value}`);
  if (lines.length === 0) return base;
  const block = `${PRESERVED_BLOCK_TITLE}\n${lines.join("\n")}`;
  return base ? `${base}\n\n${block}` : block;
}

// ─── 중복 판정 ───────────────────────────────────────────────────────────────

export type Judgement = {
  reason: "ALREADY_IMPORTED" | "DUPLICATE_IN_FILE" | "DUPLICATE_EXISTING" | null;
  matchedId: number | null;
};

function compact(value: unknown): string {
  return value === null || value === undefined
    ? ""
    : String(value).replace(/\s+/g, "").toLowerCase();
}

export function customerKeys(row: NormalizedRow): string[] {
  const name = compact(row.values.customerName);
  if (name === "") return [];
  const keys: string[] = [];
  for (const field of ["customerPhone", "customerSecondaryPhone"]) {
    const phone = digitsOf(String(row.values[field] ?? ""));
    if (phone !== "") keys.push(`${name}|${phone}`);
  }
  return keys;
}

export type DuplicateSession = {
  judge(row: NormalizedRow): Judgement;
  markCreated(row: NormalizedRow): void;
};

/** linked: 이미 이전한 원본 번호 → 사이로 id, existingCustomers: 이름|전화 숫자 → 고객 id. */
export function openDuplicateSession(
  type: TargetType,
  linked: Map<string, number>,
  existingCustomers: Map<string, number>,
): DuplicateSession {
  const createdIds = new Set<string>();
  const createdKeys = new Set<string>();
  return {
    judge(row) {
      if (hasError(row)) return { reason: null, matchedId: null };
      const id = row.sourceId;
      if (id !== null && linked.has(id)) {
        return { reason: "ALREADY_IMPORTED", matchedId: linked.get(id) ?? null };
      }
      if (id !== null && createdIds.has(id))
        return { reason: "DUPLICATE_IN_FILE", matchedId: null };
      if (type === "CUSTOMER") {
        const keys = customerKeys(row);
        for (const key of keys) {
          const match = existingCustomers.get(key);
          if (match !== undefined) return { reason: "DUPLICATE_EXISTING", matchedId: match };
        }
        for (const key of keys) {
          if (createdKeys.has(key)) return { reason: "DUPLICATE_IN_FILE", matchedId: null };
        }
      }
      return { reason: null, matchedId: null };
    },
    markCreated(row) {
      if (row.sourceId !== null) createdIds.add(row.sourceId);
      if (type === "CUSTOMER") for (const key of customerKeys(row)) createdKeys.add(key);
    },
  };
}

/** 사무소별 임대 만기 알림 시점(만기 며칠 전)의 규칙과 표시 문구. 서버 규칙: 1~6개, 각 1~365일 정수. */
export const LEAD_DAYS_MIN = 1;
export const LEAD_DAYS_MAX = 365;
export const LEAD_DAYS_MAX_COUNT = 6;

/** 미리 보여 주는 선택지. 이 밖의 값은 직접 입력으로 더한다. */
export const LEAD_DAY_PRESETS: readonly number[] = [120, 90, 60, 30, 14, 7];

/** 계약 일정(중도금·잔금·입주) 알림에서 미리 보여 주는 선택지. */
export const CONTRACT_NOTICE_PRESETS: readonly number[] = [30, 14, 7, 3, 1];

/** 알림 종류마다 다른 개수와 범위. noun은 "만기 7일 전"의 앞말이다. */
export type LeadDayRule = {
  noun: string;
  min: number;
  max: number;
  minCount: number;
  maxCount: number;
  presets: readonly number[];
};

export const EXPIRY_RULE: LeadDayRule = {
  noun: "만기",
  min: LEAD_DAYS_MIN,
  max: LEAD_DAYS_MAX,
  minCount: 1,
  maxCount: LEAD_DAYS_MAX_COUNT,
  presets: LEAD_DAY_PRESETS,
};

/** 중복을 없애고 큰 값(먼저 알리는 시점)부터 정렬한다. */
export function normalizeLeadDays(days: readonly number[]): number[] {
  return [...new Set(days)].sort((a, b) => b - a);
}

/** 한 시점 표시: "만기 90일 전". */
export function formatLeadDay(day: number, noun = EXPIRY_RULE.noun): string {
  return `${noun} ${day}일 전`;
}

/** 여러 시점 표시: "만기 120일·90일·60일·30일 전". */
export function formatLeadDays(days: readonly number[], noun = EXPIRY_RULE.noun): string {
  return `${noun} ${normalizeLeadDays(days)
    .map((day) => `${day}일`)
    .join("·")} 전`;
}

export function leadDaysCountError(rule: LeadDayRule = EXPIRY_RULE): string {
  return `알림 시점은 최대 ${rule.maxCount}개까지 고를 수 있습니다.`;
}

function rangeError(rule: LeadDayRule): string {
  return `알림 시점은 ${rule.min}일부터 ${rule.max}일 사이의 숫자로 입력해 주세요.`;
}

export const LEAD_DAYS_COUNT_MAX_ERROR = leadDaysCountError();
export const LEAD_DAYS_RANGE_ERROR = rangeError(EXPIRY_RULE);

function isValidDay(day: number, rule: LeadDayRule): boolean {
  return Number.isInteger(day) && day >= rule.min && day <= rule.max;
}

/** 저장 전 검사. 문제가 없으면 undefined다. */
export function validateLeadDays(
  days: readonly number[],
  rule: LeadDayRule = EXPIRY_RULE,
): string | undefined {
  if (days.length < rule.minCount) return `알림 시점을 ${rule.minCount}개 이상 골라 주세요.`;
  if (days.length > rule.maxCount) return leadDaysCountError(rule);
  if (!days.every((day) => isValidDay(day, rule))) return rangeError(rule);
  return undefined;
}

/** 직접 입력한 숫자 글자를 일수로 바꾼다. */
export function parseLeadDayInput(
  text: string,
  rule: LeadDayRule = EXPIRY_RULE,
): { day: number } | { error: string } {
  const trimmed = text.trim();
  if (trimmed === "") return { error: "알림 시점을 일수로 입력해 주세요." };
  if (!/^\d+$/.test(trimmed)) return { error: rangeError(rule) };
  const day = Number(trimmed);
  if (!isValidDay(day, rule)) return { error: rangeError(rule) };
  return { day };
}

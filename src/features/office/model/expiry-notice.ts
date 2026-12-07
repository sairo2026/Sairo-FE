/** 사무소별 임대 만기 알림 시점(만기 며칠 전)의 규칙과 표시 문구. 서버 규칙: 1~6개, 각 1~365일 정수. */
export const LEAD_DAYS_MIN = 1;
export const LEAD_DAYS_MAX = 365;
export const LEAD_DAYS_MAX_COUNT = 6;

/** 미리 보여 주는 선택지. 이 밖의 값은 직접 입력으로 더한다. */
export const LEAD_DAY_PRESETS: readonly number[] = [120, 90, 60, 30, 14, 7];

/** 중복을 없애고 큰 값(먼저 알리는 시점)부터 정렬한다. */
export function normalizeLeadDays(days: readonly number[]): number[] {
  return [...new Set(days)].sort((a, b) => b - a);
}

/** 한 시점 표시: "만기 90일 전". */
export function formatLeadDay(day: number): string {
  return `만기 ${day}일 전`;
}

/** 여러 시점 표시: "만기 120일·90일·60일·30일 전". */
export function formatLeadDays(days: readonly number[]): string {
  return `만기 ${normalizeLeadDays(days)
    .map((day) => `${day}일`)
    .join("·")} 전`;
}

export const LEAD_DAYS_COUNT_MAX_ERROR = `알림 시점은 최대 ${LEAD_DAYS_MAX_COUNT}개까지 고를 수 있습니다.`;
export const LEAD_DAYS_RANGE_ERROR = `알림 시점은 ${LEAD_DAYS_MIN}일부터 ${LEAD_DAYS_MAX}일 사이의 숫자로 입력해 주세요.`;

function isValidDay(day: number): boolean {
  return Number.isInteger(day) && day >= LEAD_DAYS_MIN && day <= LEAD_DAYS_MAX;
}

/** 저장 전 검사. 문제가 없으면 undefined다. */
export function validateLeadDays(days: readonly number[]): string | undefined {
  if (days.length === 0) return "알림 시점을 1개 이상 골라 주세요.";
  if (days.length > LEAD_DAYS_MAX_COUNT) return LEAD_DAYS_COUNT_MAX_ERROR;
  if (!days.every(isValidDay)) return LEAD_DAYS_RANGE_ERROR;
  return undefined;
}

/** 직접 입력한 숫자 글자를 일수로 바꾼다. */
export function parseLeadDayInput(text: string): { day: number } | { error: string } {
  const trimmed = text.trim();
  if (trimmed === "") return { error: "알림 시점을 일수로 입력해 주세요." };
  if (!/^\d+$/.test(trimmed)) return { error: LEAD_DAYS_RANGE_ERROR };
  const day = Number(trimmed);
  if (!isValidDay(day)) return { error: LEAD_DAYS_RANGE_ERROR };
  return { day };
}

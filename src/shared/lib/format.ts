const SEOUL_TIME_ZONE = "Asia/Seoul";

const dateTimeFormatter = new Intl.DateTimeFormat("ko-KR", {
  timeZone: SEOUL_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const dateFormatter = new Intl.DateTimeFormat("ko-KR", {
  timeZone: SEOUL_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const slotFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: SEOUL_TIME_ZONE,
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hourCycle: "h23",
});

const clockFormatter = new Intl.DateTimeFormat("ko-KR", {
  timeZone: SEOUL_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function toDate(value: string | Date): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function joinParts(formatter: Intl.DateTimeFormat, date: Date): Record<string, string> {
  const result: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    result[part.type] = part.value;
  }
  return result;
}

/** 저장된 UTC 시각을 서울 기준 "2026-11-10 14:30"으로 표시한다. */
export function formatSeoulDateTime(value: string | Date): string {
  const date = toDate(value);
  if (!date) return "-";
  const p = joinParts(dateTimeFormatter, date);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** 서울 기준 시각을 "14:30"으로 표시한다. */
export function formatSeoulTime(value: string | Date): string {
  const date = toDate(value);
  if (!date) return "-";
  const p = joinParts(clockFormatter, date);
  return `${p.hour}:${p.minute}`;
}

/** 서울 기준 "2026-11-10"으로 표시한다. */
export function formatSeoulDate(value: string | Date): string {
  const date = toDate(value);
  if (!date) return "-";
  const p = joinParts(dateFormatter, date);
  return `${p.year}-${p.month}-${p.day}`;
}

/** 청구기간을 "2026-11-01 ~ 2026-12-01"로 표시한다. 시작이 없는 일회성 청구서는 확정일만 보여준다. */
export function formatBillingPeriod(start: string | null, end: string): string {
  if (start === null) return `${formatSeoulDate(end)} 일회성 청구`;
  return `${formatSeoulDate(start)} ~ ${formatSeoulDate(end)}`;
}

/** 시간 슬롯 표시: "8월 20일 오전 10:30". 오전·오후는 로케일 데이터에 기대지 않고 직접 붙인다. */
export function formatTimeSlot(value: string | Date): string {
  const date = toDate(value);
  if (!date) return "-";
  const p = joinParts(slotFormatter, date);
  const hour24 = Number(p.hour) % 24;
  const period = hour24 < 12 ? "오전" : "오후";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${p.month}월 ${p.day}일 ${period} ${hour12}:${p.minute}`;
}

/** 개수와 수량은 천 단위 쉼표를 붙인 숫자로 표시한다. */
/** 임대 만기까지 남은 일수 표기. 만기 당일은 D-0, 지난 뒤에는 D+지난 일수다. */
export function formatDDay(daysLeft: number): string {
  return daysLeft >= 0 ? `D-${daysLeft}` : `D+${-daysLeft}`;
}

export function formatCount(value: number): string {
  return value.toLocaleString("ko-KR");
}

/** 금액은 원 단위 정수에 천 단위 쉼표를 붙인다. 미확인(null)은 "미확인"으로 표시한다. */
export function formatKrw(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return "미확인";
  return `${formatCount(Math.trunc(amount))}원`;
}

/** 면적은 ㎡ 단위 소수 둘째 자리까지 표시한다. */
export function formatArea(area: number | null | undefined): string {
  if (area === null || area === undefined || !Number.isFinite(area)) return "미확인";
  return `${area.toFixed(2)}㎡`;
}

export const CONTACT_NUMBER_ERROR = "연락처는 숫자 7~15자리로 입력해 주세요.";

const CONTACT_MAX_LENGTH = 30;
const CONTACT_CHARACTERS = /^\+?[0-9() -]+$/;
const CONTACT_MIN_DIGITS = 7;
const CONTACT_MAX_DIGITS = 15;

function isContactWhitespace(code: number): boolean {
  return (
    (code >= 9 && code <= 13) ||
    (code >= 28 && code <= 32) ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a && code !== 0x2007) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x205f ||
    code === 0x3000
  );
}

/** 서버의 String.strip()과 같은 공백만 제거한다. */
export function trimContactNumber(value: string): string | null {
  let start = 0;
  let end = value.length;
  while (start < end && isContactWhitespace(value.charCodeAt(start))) start++;
  while (end > start && isContactWhitespace(value.charCodeAt(end - 1))) end--;
  return start === end ? null : value.slice(start, end);
}

/** 서버가 저장하는 국내 휴대전화 표기로 맞춘다. */
export function normalizeContactNumber(value: string): string | null {
  const text = trimContactNumber(value);
  const mobile = text?.match(/^(01[016789])-?([0-9]{3,4})-?([0-9]{4})$/);
  return mobile ? mobile.slice(1).join("-") : text;
}

/** 고객·계약 연락처 형식. */
export function isContactNumber(value: string): boolean {
  const text = trimContactNumber(value);
  if (text === null || text.length > CONTACT_MAX_LENGTH || !CONTACT_CHARACTERS.test(text)) {
    return false;
  }
  const digits = text.replace(/\D/g, "").length;
  return digits >= CONTACT_MIN_DIGITS && digits <= CONTACT_MAX_DIGITS;
}

/** 인증용 국내 전화번호에 하이픈을 자동으로 넣는다. 연락처는 입력을 보존한다. */
export function formatPhone(input: string, allowInternational = false): string {
  if (allowInternational) return input;
  const digits = input.replace(/\D/g, "").slice(0, 11);
  if (digits.startsWith("02")) {
    if (digits.length <= 2) return digits;
    if (digits.length <= 5) return `${digits.slice(0, 2)}-${digits.slice(2)}`;
    if (digits.length <= 9)
      return `${digits.slice(0, 2)}-${digits.slice(2, digits.length - 4)}-${digits.slice(-4)}`;
    return `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6, 10)}`;
  }
  if (digits.length <= 3) return digits;
  if (digits.length <= 7) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  if (digits.length <= 10) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
}

/** 후보 목록처럼 연락처 전체를 보일 필요가 없는 자리에 쓰는 끝 네 자리. 숫자가 네 자리 미만이면 null이다. */
export function phoneTail(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 4 ? digits.slice(-4) : null;
}

/** 비밀번호는 코드 포인트 기준으로 센다. */
export function countCodePoints(value: string): number {
  return Array.from(value).length;
}

export const TEXT_LIMITS = {
  title: 100,
  shortMemo: 500,
  bodyMemo: 10000,
  customFieldName: 50,
  contractMemo: 2000,
} as const;

/** 이름·제목: 앞뒤 공백을 제거한 뒤 1~100자인지 확인한다. */
export function isValidTitle(value: string): boolean {
  const length = countCodePoints(value.trim());
  return length >= 1 && length <= TEXT_LIMITS.title;
}

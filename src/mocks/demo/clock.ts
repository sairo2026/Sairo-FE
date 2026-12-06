const KST_OFFSET_MS = 9 * 3_600_000;
const DAY_MS = 86_400_000;

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** 한국 시간 기준 오늘에서 offsetDays일 뒤(음수면 앞)의 날짜. 절대 날짜를 적지 않고 지금 시각에서만 계산한다. */
export function kstDate(nowMs: number, offsetDays = 0): string {
  return new Date(nowMs + KST_OFFSET_MS + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

/** 한국 시간 기준 날짜와 시각을 +09:00 오프셋 문자열로 만든다. */
export function kstAt(nowMs: number, offsetDays: number, hour: number, minute = 0): string {
  return `${kstDate(nowMs, offsetDays)}T${pad(hour)}:${pad(minute)}:00+09:00`;
}

/** 임의의 시각(밀리초)을 +09:00 오프셋 문자열로 바꾼다. */
export function kstStamp(ms: number): string {
  return `${new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 19)}+09:00`;
}

export function addMinutes(iso: string, minutes: number): string {
  return kstStamp(Date.parse(iso) + minutes * 60_000);
}

/** 한국 시간 기준 이번 달에서 offsetMonths달 뒤(음수면 앞)의 "YYYY-MM". */
export function kstMonth(nowMs: number, offsetMonths = 0): string {
  const shifted = new Date(nowMs + KST_OFFSET_MS);
  const index = shifted.getUTCFullYear() * 12 + shifted.getUTCMonth() + offsetMonths;
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`;
}

/** 오늘이 이번 달 며칠인지(1부터). */
export function kstDayOfMonth(nowMs: number): number {
  return new Date(nowMs + KST_OFFSET_MS).getUTCDate();
}

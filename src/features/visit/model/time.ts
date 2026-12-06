import { MAX_PERIOD_DAYS } from "./labels";

const KST_OFFSET_MS = 9 * 3_600_000;
const MS_DAY = 86_400_000;

export function todayKst(now: Date = new Date()): string {
  return new Date(now.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * MS_DAY).toISOString().slice(0, 10);
}

export function toKstIso(date: string, time: string): string {
  return `${date}T${time}:00+09:00`;
}

export type PeriodErrors = { start?: string; end?: string };

export function validatePeriod(start: string, end: string, today: string): PeriodErrors {
  const errors: PeriodErrors = {};
  if (start === "") errors.start = "방문 가능 시작일을 입력해 주세요.";
  else if (start < today) errors.start = "시작일은 오늘 이후여야 합니다.";
  if (end === "") errors.end = "방문 가능 종료일을 입력해 주세요.";
  else if (start !== "" && end < start) errors.end = "종료일은 시작일보다 앞설 수 없습니다.";
  else if (end > addDays(today, MAX_PERIOD_DAYS))
    errors.end = "종료일은 오늘부터 30일 안이어야 합니다.";
  return errors;
}

export function minutesBetween(startIso: string, endIso: string): number {
  return Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60_000);
}

export function kstParts(iso: string): { date: string; time: string } {
  const shifted = new Date(Date.parse(iso) + KST_OFFSET_MS).toISOString();
  return { date: shifted.slice(0, 10), time: shifted.slice(11, 16) };
}

const WEEKDAY_LABELS = ["일", "월", "화", "수", "목", "금", "토"] as const;

/**
 * 서울 기준 "12월 4일". 날짜만 있는 값("2026-12-04")도 받는다. withWeekday면 "12월 4일 (금)"이다.
 * 기준 시각(now, 기본은 앱 시계)과 서울 기준 해가 다르면 "2027년 1월 3일"처럼 연도를 붙인다.
 */
export function formatMonthDay(iso: string, withWeekday = false, now: number = Date.now()): string {
  const [year, month, day] = kstParts(iso).date.split("-").map(Number);
  const thisYear = Number(todayKst(new Date(now)).slice(0, 4));
  const label = `${year && year !== thisYear ? `${year}년 ` : ""}${month}월 ${day}일`;
  if (!withWeekday || !year || !month || !day) return label;
  const weekday = WEEKDAY_LABELS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${label} (${weekday})`;
}

/** 서울 기준 "12월 4일 15:00~15:30". 날짜가 다르면 끝에도 날짜를, 기준 시각과 해가 다르면 연도를 붙인다. */
export function formatVisitRange(
  startIso: string,
  endIso: string | null,
  withWeekday = false,
  now: number = Date.now(),
) {
  const start = `${formatMonthDay(startIso, withWeekday, now)} ${kstParts(startIso).time}`;
  if (!endIso) return start;
  const sameDay = kstParts(startIso).date === kstParts(endIso).date;
  const end = sameDay
    ? kstParts(endIso).time
    : `${formatMonthDay(endIso, false, now)} ${kstParts(endIso).time}`;
  return `${start}~${end}`;
}

/** 방문 시작 시각이 아직 오지 않았으면 완료·불참을 기록할 수 없다(서버 규칙). 취소만 기록할 수 있다. */
export function hasNotStarted(scheduledStartAt: string | null, now: number = Date.now()): boolean {
  return scheduledStartAt !== null && Date.parse(scheduledStartAt) > now;
}

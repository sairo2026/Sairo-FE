import type { CalendarRange } from "../api/calendar.api";

/** 날짜는 모두 서울 기준 "YYYY-MM-DD" 글자로 다루고, 계산할 때만 UTC 자정으로 바꾼다. */
export type CalendarView = "day" | "week" | "month";

export const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const;

function parts(date: string): [number, number, number] {
  const [year, month, day] = date.split("-").map(Number);
  return [year ?? 0, month ?? 1, day ?? 1];
}

function toKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function isCalendarDate(value: string | null): value is string {
  if (value === null || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = parts(value);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return !Number.isNaN(parsed.getTime()) && toKey(parsed) === value;
}

export function weekdayOf(date: string): number {
  const [year, month, day] = parts(date);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function addDays(date: string, amount: number): string {
  const [year, month, day] = parts(date);
  return toKey(new Date(Date.UTC(year, month - 1, day + amount)));
}

/** 다음 달에 같은 날이 없으면 그 달의 마지막 날로 맞춘다. */
export function addMonths(date: string, amount: number): string {
  const [year, month, day] = parts(date);
  const last = new Date(Date.UTC(year, month + amount, 0)).getUTCDate();
  return toKey(new Date(Date.UTC(year, month - 1 + amount, Math.min(day, last))));
}

export function moveDate(date: string, view: CalendarView, direction: 1 | -1): string {
  if (view === "month") return addMonths(date, direction);
  return addDays(date, view === "week" ? direction * 7 : direction);
}

export function weekRange(date: string): CalendarRange {
  const from = addDays(date, -weekdayOf(date));
  return { from, to: addDays(from, 6) };
}

/** 그 달이 들어가는 주를 모두 채운 범위. 가장 길어도 6주(42일)라 서버의 조회 상한을 넘지 않는다. */
export function monthGridRange(date: string): CalendarRange {
  const first = `${date.slice(0, 7)}-01`;
  const last = addDays(addMonths(first, 1), -1);
  return { from: weekRange(first).from, to: weekRange(last).to };
}

export function datesIn({ from, to }: CalendarRange): string[] {
  const dates: string[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) dates.push(date);
  return dates;
}

export function weeksIn(range: CalendarRange): string[][] {
  const dates = datesIn(range);
  return Array.from({ length: dates.length / 7 }, (_, index) =>
    dates.slice(index * 7, index * 7 + 7),
  );
}

export function dayLabel(date: string): string {
  const [, month, day] = parts(date);
  return `${month}월 ${day}일 ${WEEKDAYS[weekdayOf(date)]}요일`;
}

export function periodLabel(date: string, view: CalendarView): string {
  const [year, month] = parts(date);
  if (view === "month") return `${year}년 ${month}월`;
  if (view === "day") return `${year}년 ${dayLabel(date)}`;
  const { from, to } = weekRange(date);
  const short = (value: string) => `${parts(value)[1]}월 ${parts(value)[2]}일`;
  return `${parts(from)[0]}년 ${short(from)} ~ ${short(to)}`;
}

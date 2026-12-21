/**
 * 승인자 조건 판정. 백엔드 ApproverConditionEvaluator와 VisitRequestChecker의 규칙을 같은 순서와 이름으로 옮겼다.
 * 상태를 갖지 않는 순수 함수이며 시각은 모두 밀리초, 날짜와 요일은 서울 시간 기준이다.
 */

export const CONDITION_EXPIRED = "CONDITION_EXPIRED";
export const NO_PERMISSION = "NO_PERMISSION";
export const WINDOW_MISMATCH = "WINDOW_MISMATCH";
export const MAX_VISITS_PER_DAY = "MAX_VISITS_PER_DAY";
export const MIN_GAP = "MIN_GAP";
export const MIN_LEAD = "MIN_LEAD";
export const SINGLE_VISIT_MAX = "SINGLE_VISIT_MAX";
export const CUSTOMER_TIME_MISMATCH = "CUSTOMER_TIME_MISMATCH";
export const PROPERTY_CONFLICT = "PROPERTY_CONFLICT";

/** 한 신청이 여러 규칙을 어길 때 백엔드가 보여 주는 순서. */
export const RULE_ORDER = [
  "DEPUTY_VISIT_LOCKED",
  CONDITION_EXPIRED,
  NO_PERMISSION,
  WINDOW_MISMATCH,
  MAX_VISITS_PER_DAY,
  MIN_GAP,
  MIN_LEAD,
  SINGLE_VISIT_MAX,
  CUSTOMER_TIME_MISMATCH,
  "CUSTOMER_CONFLICT",
  "BROKER_CONFLICT",
  PROPERTY_CONFLICT,
  "TRAVEL_CONFLICT",
];

export function sortRules(rules: readonly string[]): string[] {
  return [...rules].sort((a, b) => RULE_ORDER.indexOf(a) - RULE_ORDER.indexOf(b));
}

type Limit = { kind?: "VALUE" | "UNLIMITED"; value?: number | null } | null | undefined;

export type RuleCondition = {
  appliesFrom: string;
  appliesUntil: string;
  maxVisitsPerDay?: number | null;
  minGapMinutes?: number | null;
  minLeadMinutes?: number | null;
  singleVisitMaxMinutes?: number | null;
  windows: Array<{
    windowType: "WEEKDAY" | "DATE";
    weekday?: number | null;
    windowDate?: string | null;
    startsTime: string;
    endsTime: string;
    isException: boolean;
  }>;
  dateRules: unknown[];
};

export type RuleVisit = { id: number; start: number; end: number };

type RuleItem = "maxVisitsPerDay" | "minGapMinutes" | "minLeadMinutes" | "singleVisitMaxMinutes";

const KST_MS = 9 * 3_600_000;
const DAY_MS = 86_400_000;

function kstDate(ms: number): string {
  return new Date(ms + KST_MS).toISOString().slice(0, 10);
}

function kstWeekday(ms: number): number {
  const day = new Date(ms + KST_MS).getUTCDay();
  return day === 0 ? 7 : day;
}

function startOfKstDay(date: string): number {
  return Date.parse(`${date}T00:00:00+09:00`);
}

function minutesOf(time: string): number {
  const [hour, minute] = time.split(":").map(Number);
  return (hour ?? 0) * 60 + (minute ?? 0);
}

/** 날짜별 값이 있으면 그 값이 기본 값을 대신한다. 제한 없음이면 null이다. */
export function effectiveLimit(
  condition: RuleCondition,
  date: string,
  item: RuleItem,
): number | null {
  for (const raw of condition.dateRules) {
    if (typeof raw !== "object" || raw === null) continue;
    const rule = raw as Record<string, unknown> & { ruleDate?: string };
    if (rule.ruleDate !== date) continue;
    const limit = rule[item] as Limit;
    if (limit) return limit.kind === "UNLIMITED" ? null : (limit.value ?? null);
  }
  return condition[item] ?? null;
}

type Range = { start: number; end: number };

function mergeRanges(ranges: Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const merged: Range[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
}

function allowedRanges(condition: RuleCondition, date: string, weekday: number): Range[] {
  const dateRows = condition.windows.filter(
    (window) => window.windowType === "DATE" && window.windowDate === date,
  );
  const rows = dateRows.length
    ? dateRows
    : condition.windows.filter(
        (window) => window.windowType === "WEEKDAY" && window.weekday === weekday,
      );
  const toRange = (window: RuleCondition["windows"][number]): Range => ({
    start: minutesOf(window.startsTime),
    end: minutesOf(window.endsTime),
  });
  const excluded = mergeRanges(rows.filter((row) => row.isException).map(toRange));
  const result: Range[] = [];
  for (const range of mergeRanges(rows.filter((row) => !row.isException).map(toRange))) {
    let pieces: Range[] = [range];
    for (const cut of excluded) {
      pieces = pieces.flatMap((piece) => {
        if (cut.end <= piece.start || cut.start >= piece.end) return [piece];
        const kept: Range[] = [];
        if (cut.start > piece.start) kept.push({ start: piece.start, end: cut.start });
        if (cut.end < piece.end) kept.push({ start: cut.end, end: piece.end });
        return kept;
      });
    }
    result.push(...pieces);
  }
  return result;
}

function withinWindows(condition: RuleCondition, visit: RuleVisit): boolean {
  let day = kstDate(visit.start);
  const lastDay = kstDate(visit.end - 1);
  while (day <= lastDay) {
    const dayStart = startOfKstDay(day);
    const dayEnd = dayStart + DAY_MS;
    const segmentStart = Math.max(visit.start, dayStart);
    const segmentEnd = Math.min(visit.end, dayEnd);
    const startMinute = (segmentStart - dayStart) / 60_000;
    const endMinute = (segmentEnd - dayStart) / 60_000;
    const weekday = kstWeekday(dayStart);
    const contained = allowedRanges(condition, day, weekday).some(
      (range) => range.start <= startMinute && endMinute <= range.end,
    );
    if (!contained) return false;
    day = kstDate(dayStart + DAY_MS);
  }
  return true;
}

function gapViolated(condition: RuleCondition, previous: RuleVisit, next: RuleVisit): boolean {
  const previousDate = kstDate(previous.start);
  const nextDate = kstDate(next.start);
  let required = effectiveLimit(condition, nextDate, "minGapMinutes") ?? 0;
  if (previousDate !== nextDate) {
    required = Math.max(required, effectiveLimit(condition, previousDate, "minGapMinutes") ?? 0);
  }
  if (required === 0) return false;
  return (next.start - previous.end) / 60_000 < required;
}

/** 방문들을 시작 시각 순으로 훑어 방문마다 어긴 조건 규칙을 돌려준다. */
export function evaluateVisits(
  condition: RuleCondition,
  visits: readonly RuleVisit[],
): Map<number, string[]> {
  const ordered = [...visits].sort((a, b) => a.start - b.start || a.id - b.id);
  const found = new Map<number, string[]>();
  const countByDate = new Map<string, number>();
  let previous: RuleVisit | null = null;
  for (const visit of ordered) {
    const date = kstDate(visit.start);
    const ordinal = (countByDate.get(date) ?? 0) + 1;
    countByDate.set(date, ordinal);
    const rules: string[] = [];
    if (
      visit.start < Date.parse(condition.appliesFrom) ||
      visit.start >= Date.parse(condition.appliesUntil)
    ) {
      rules.push(CONDITION_EXPIRED);
    } else {
      if (!withinWindows(condition, visit)) rules.push(WINDOW_MISMATCH);
      const max = effectiveLimit(condition, date, "maxVisitsPerDay");
      if (max !== null && ordinal > max) rules.push(MAX_VISITS_PER_DAY);
      if (previous && gapViolated(condition, previous, visit)) rules.push(MIN_GAP);
      const single = effectiveLimit(condition, date, "singleVisitMaxMinutes");
      if (single !== null && (visit.end - visit.start) / 60_000 > single) {
        rules.push(SINGLE_VISIT_MAX);
      }
    }
    found.set(visit.id, rules);
    previous = visit;
  }
  return found;
}

/**
 * 주어진 구간 안에서 허용 시간대에 들어가는 구간들을 돌려준다. 이미 확정된 방문이 차지한 시간은 뺀다.
 * 변경 신청이 고를 수 있는 구간을 만들 때 쓴다.
 */
export function openIntervals(
  condition: RuleCondition,
  from: number,
  to: number,
  busy: readonly RuleVisit[],
): Array<{ start: number; end: number }> {
  const result: Array<{ start: number; end: number }> = [];
  let day = kstDate(from);
  const lastDay = kstDate(to - 1);
  while (day <= lastDay) {
    const dayStart = startOfKstDay(day);
    for (const range of allowedRanges(condition, day, kstWeekday(dayStart))) {
      let pieces = [
        {
          start: Math.max(from, dayStart + range.start * 60_000),
          end: Math.min(to, dayStart + range.end * 60_000),
        },
      ].filter((piece) => piece.start < piece.end);
      for (const visit of busy) {
        pieces = pieces.flatMap((piece) => {
          if (visit.end <= piece.start || visit.start >= piece.end) return [piece];
          const kept: Array<{ start: number; end: number }> = [];
          if (visit.start > piece.start) kept.push({ start: piece.start, end: visit.start });
          if (visit.end < piece.end) kept.push({ start: visit.end, end: piece.end });
          return kept;
        });
      }
      result.push(...pieces);
    }
    day = kstDate(dayStart + DAY_MS);
  }
  return result;
}

const NEW_VISIT_ID = -1;

/**
 * 새 신청 구간이 승인자 조건과 이미 확정된 방문에 어긋나는 규칙을 돌려준다.
 * 이미 어긋나 있던 확정 방문의 위반은 새 신청 탓이 아니므로 뺀다.
 */
export function violatedRules(input: {
  condition: RuleCondition | null;
  start: number;
  end: number;
  now: number;
  confirmedVisits: readonly RuleVisit[];
  includeMinLead: boolean;
}): string[] {
  const { condition, start, end, now, confirmedVisits } = input;
  if (!condition) return [CONDITION_EXPIRED];
  const rules = new Set<string>();
  if (input.includeMinLead) {
    const lead = effectiveLimit(condition, kstDate(start), "minLeadMinutes");
    if (lead !== null && start < now + lead * 60_000) rules.add(MIN_LEAD);
  }
  if (confirmedVisits.some((visit) => start < visit.end && visit.start < end)) {
    rules.add(PROPERTY_CONFLICT);
  }
  const baseline = new Set<string>();
  for (const [id, list] of evaluateVisits(condition, confirmedVisits)) {
    for (const rule of list) baseline.add(`${id}:${rule}`);
  }
  const combined = [...confirmedVisits, { id: NEW_VISIT_ID, start, end }];
  for (const [id, list] of evaluateVisits(condition, combined)) {
    for (const rule of list) {
      if (!baseline.has(`${id}:${rule}`)) rules.add(rule);
    }
  }
  return sortRules([...rules]);
}

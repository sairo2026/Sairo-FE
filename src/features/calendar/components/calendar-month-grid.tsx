"use client";

import { useEffect, useRef } from "react";
import type { KeyboardEvent } from "react";
import { cn } from "@/shared/lib/cn";
import type { CalendarDay } from "../api/calendar.api";
import { WEEKDAYS, addDays, dayLabel, monthGridRange, weeksIn } from "../model/range";

const COUNTS = [
  { key: "visits", label: "방문", className: "bg-status-danger-bg text-status-danger-text" },
  { key: "tasks", label: "업무", className: "bg-status-success-bg text-status-success-text" },
  { key: "contracts", label: "계약", className: "bg-primary-soft text-primary" },
  { key: "settlements", label: "정산", className: "bg-surface text-ink-2" },
] as const;

function describeCounts(day: CalendarDay | undefined): string {
  if (!day) return "일정 없음";
  return COUNTS.filter(({ key }) => day[key] > 0)
    .map(({ key, label }) => `${label} ${day[key]}건`)
    .join(" ");
}

const KEY_OFFSET: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};

/** 한 달 칸. days가 없으면(불러오는 중·실패) 건수를 '없음'으로 읽지 않게 날짜만 보인다. */
export function CalendarMonthGrid({
  date,
  today,
  days,
  isLoading,
  label,
  onSelect,
}: {
  date: string;
  today: string;
  days: readonly CalendarDay[] | undefined;
  isLoading: boolean;
  label: string;
  onSelect: (date: string) => void;
}) {
  const gridRef = useRef<HTMLDivElement>(null);
  const followFocus = useRef(false);
  const byDate = new Map((days ?? []).map((day) => [day.date, day]));

  // 방향키로 다른 달까지 넘어가면 칸이 새로 그려진 뒤 그 날짜로 포커스를 옮긴다.
  useEffect(() => {
    if (!followFocus.current) return;
    followFocus.current = false;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-date="${date}"]`)?.focus();
  }, [date]);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, from: string) {
    const offset = KEY_OFFSET[event.key];
    if (offset === undefined) return;
    event.preventDefault();
    followFocus.current = true;
    onSelect(addDays(from, offset));
  }

  return (
    <div
      ref={gridRef}
      role="grid"
      aria-label={`${label} 일정`}
      aria-busy={isLoading || undefined}
      className="grid grid-cols-7 gap-0.5 sm:gap-1"
    >
      <div role="row" className="contents">
        {WEEKDAYS.map((weekday) => (
          <span
            key={weekday}
            role="columnheader"
            className="py-1 text-center text-caption text-ink-2"
          >
            {weekday}
          </span>
        ))}
      </div>
      {weeksIn(monthGridRange(date)).map((week) => (
        <div key={week[0]} role="row" className="contents">
          {week.map((day) => {
            const counts = byDate.get(day);
            const isSelected = day === date;
            const isOutside = day.slice(0, 7) !== date.slice(0, 7);
            return (
              <div key={day} role="gridcell" aria-selected={isSelected} className="min-w-0">
                <button
                  type="button"
                  data-date={day}
                  tabIndex={isSelected ? 0 : -1}
                  aria-label={days ? `${dayLabel(day)} ${describeCounts(counts)}` : dayLabel(day)}
                  aria-current={day === today ? "date" : undefined}
                  onClick={() => onSelect(day)}
                  onKeyDown={(event) => onKeyDown(event, day)}
                  className={cn(
                    "flex min-h-14 w-full min-w-0 flex-col items-center gap-1 rounded-control border p-1 text-caption hover:bg-surface focus-visible:outline-2 focus-visible:outline-primary sm:min-h-24 sm:items-start sm:p-2",
                    isSelected ? "border-primary" : "border-line",
                    isOutside ? "bg-surface text-ink-2" : "bg-white text-ink",
                    day === today && "font-bold text-primary",
                  )}
                >
                  <span aria-hidden="true">{Number(day.slice(8))}</span>
                  {counts ? (
                    <>
                      {/* 좁은 화면에서는 합계만 적고 자세한 내용은 아래 목록에서 본다. */}
                      <span
                        aria-hidden="true"
                        className="rounded-small bg-primary-soft px-1 font-semibold text-primary sm:hidden"
                      >
                        {counts.visits + counts.tasks + counts.contracts + counts.settlements}
                      </span>
                      <span aria-hidden="true" className="hidden flex-wrap gap-1 sm:flex">
                        {COUNTS.filter(({ key }) => counts[key] > 0).map((count) => (
                          <span
                            key={count.key}
                            className={cn("rounded-small px-1 font-medium", count.className)}
                          >
                            {count.label} {counts[count.key]}
                          </span>
                        ))}
                      </span>
                    </>
                  ) : null}
                </button>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useHomeCalendar } from "../hooks/home-queries";
import { isApiStatus } from "@/shared/lib/api-messages";
import { Button } from "@/shared/components/ui/button";
import { TASK_SOURCE_LABEL, taskContractHref } from "../model/labels";
import { formatSeoulDateTime } from "@/shared/lib/format";
import type { HomeSummaryResponse } from "@/lib/api/contracts/work.schema";
import { cn } from "@/shared/lib/cn";

type Day = HomeSummaryResponse["calendarDays"][number];

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const;

function seoulToday(): { year: number; month: number; date: number } {
  const shifted = new Date(Date.now() + 9 * 3_600_000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    date: shifted.getUTCDate(),
  };
}

export function buildMonthCells(year: number, month: number): Array<number | null> {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: Array<number | null> = Array.from({ length: first }, () => null);
  for (let day = 1; day <= last; day += 1) cells.push(day);
  return cells;
}

export function chunkWeeks(cells: Array<number | null>): Array<Array<number | null>> {
  const weeks: Array<Array<number | null>> = [];
  for (let start = 0; start < cells.length; start += 7) {
    const week = cells.slice(start, start + 7);
    while (week.length < 7) week.push(null);
    weeks.push(week);
  }
  return weeks;
}

type CalendarProps = {
  days: Day[];
  visits: HomeSummaryResponse["todayScheduledVisits"];
  tasks: HomeSummaryResponse["openTasks"];
  onOpenTask: (taskId: number) => void;
};

const VISIT_CLASS = "bg-status-danger-bg text-status-danger-text";
const TASK_CLASS = "bg-status-success-bg text-status-success-text";

function monthPrefix(year: number, month: number) {
  return `${year}-${String(month).padStart(2, "0")}-`;
}

function dateKey(prefix: string, day: number) {
  return prefix + String(day).padStart(2, "0");
}

export function MiniCalendar({ days, visits, tasks, onOpenTask }: CalendarProps) {
  const today = seoulToday();
  const [selection, setSelection] = useState<{ year: number; month: number; date: number } | null>(
    null,
  );
  const todayDate = dateKey(monthPrefix(today.year, today.month), today.date);
  const initial = useHomeCalendar(todayDate);
  // 받은 쪽이 없는 첫 요청의 404만 이전 서버로 본다. 다음 쪽의 404는 그 쪽만의 실패다.
  const legacy = isApiStatus(initial.error, 404) && !initial.data;
  const view =
    selection && (!legacy || (selection.year === today.year && selection.month === today.month))
      ? selection
      : today;
  const monthMatchesToday = view.year === today.year && view.month === today.month;
  const selected = view.date;
  const cells = buildMonthCells(view.year, view.month);
  const prefix = monthPrefix(view.year, view.month);
  const selectedDate = dateKey(prefix, selected);
  const selectionQuery = useHomeCalendar(selectedDate, !legacy && selectedDate !== todayDate);
  const calendar = selectedDate === todayDate ? initial : selectionQuery;
  const remote = calendar.data;
  const byDay = new Map(
    (remote?.monthDays ?? (monthMatchesToday ? days : [])).map((day) => [day.date, day]),
  );
  const selectedVisits = remote
    ? remote.visits.map((visit) => ({
        ...visit,
        location: visit.propertyName?.trim() || "상세에서 방문 대상 확인",
        time: `${formatSeoulDateTime(visit.scheduledStartAt)} ~ ${formatSeoulDateTime(visit.scheduledEndAt)}`,
      }))
    : selectedDate === todayDate
      ? visits.map((visit) => ({
          ...visit,
          location: visit.propertyAddress,
          time: formatSeoulDateTime(visit.scheduledStartAt),
        }))
      : [];
  const selectedTasks =
    remote?.tasks ??
    tasks
      .filter((task) => task.dueDate === selectedDate)
      .map((task) => ({ ...task, dueTime: null }));
  const selectedCounts = byDay.get(selectedDate);
  // 서버가 그날 전체 건수를 주면 캘린더 안에서 이어 받고, 주지 않는 이전 서버에서만 날짜 수와 비교한다.
  const visitTotal = remote?.visitTotal;
  const moreVisits = visitTotal === undefined ? 0 : Math.max(0, visitTotal - selectedVisits.length);
  // 더 보기에 있던 초점을 받은 뒤 되돌린다. 마지막 쪽이라 버튼이 사라지면 새로 붙은 첫 방문으로 옮긴다.
  const listRef = useRef<HTMLUListElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const focusAfterMore = useRef<{ date: string; from: number } | null>(null);
  // 더 보기로 받은 건수를 화면 읽기 프로그램에 알린다. 누른 날과 그때 보이던 건수를 기억한다.
  const [moreFrom, setMoreFrom] = useState<{ date: string; from: number } | null>(null);
  const isFetchingCalendar = calendar.isFetching;
  useEffect(() => {
    const pending = focusAfterMore.current;
    if (pending === null || isFetchingCalendar) return;
    focusAfterMore.current = null;
    // 기다리는 동안 다른 날을 고르거나 초점을 다른 곳으로 옮겼으면 되돌리지 않는다.
    if (pending.date !== selectedDate) return;
    const active = document.activeElement;
    if (active && active !== document.body && active !== moreRef.current) return;
    if (moreRef.current) moreRef.current.focus();
    else listRef.current?.querySelectorAll<HTMLElement>("li > a")[pending.from]?.focus();
  }, [isFetchingCalendar, selectedDate, selectedVisits.length]);
  const moreAnnouncement =
    moreFrom &&
    moreFrom.date === selectedDate &&
    !calendar.isLoadingMoreVisits &&
    selectedVisits.length > moreFrom.from
      ? `방문 ${(selectedVisits.length - moreFrom.from).toLocaleString("ko-KR")}건을 더 불러왔습니다.`
      : "";
  const hiddenVisits =
    visitTotal === undefined
      ? Math.max(0, (selectedCounts?.visitCount ?? 0) - selectedVisits.length)
      : 0;
  const hiddenTasks = Math.max(0, (selectedCounts?.taskCount ?? 0) - selectedTasks.length);
  const showDetailsLoadError = calendar.isError && !legacy;

  function changeMonth(offset: number) {
    const date = new Date(Date.UTC(view.year, view.month - 1 + offset, 1));
    setSelection({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, date: 1 });
  }

  function moveDayFocus(event: KeyboardEvent<HTMLButtonElement>, day: number) {
    const offsets: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    const offset = offsets[event.key];
    if (offset === undefined) return;
    event.preventDefault();
    const next = day + offset;
    const last = new Date(Date.UTC(view.year, view.month, 0)).getUTCDate();
    if (next < 1 || next > last) return;
    setSelection({ ...view, date: next });
    event.currentTarget
      .closest('[role="grid"]')
      ?.querySelector<HTMLButtonElement>(`[data-day="${next}"]`)
      ?.focus();
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-body font-semibold text-ink">
          {view.year}년 {view.month}월
        </p>
        {/* 다음 쪽만 실패해도 받은 쪽이 있으면 달 이동은 그대로 둔다. */}
        {!legacy && initial.data ? (
          <div className="flex gap-1">
            <Button variant="ghost" size="sm" aria-label="이전 달" onClick={() => changeMonth(-1)}>
              ‹
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setSelection(null)}>
              오늘
            </Button>
            <Button variant="ghost" size="sm" aria-label="다음 달" onClick={() => changeMonth(1)}>
              ›
            </Button>
          </div>
        ) : null}
      </div>
      <div
        role="grid"
        aria-label={monthMatchesToday ? "이번 달 일정" : `${view.year}년 ${view.month}월 일정`}
        className="grid grid-cols-7 gap-0.5 text-center sm:gap-1"
      >
        <div role="row" className="contents">
          {WEEKDAYS.map((weekday) => (
            <span key={weekday} role="columnheader" className="text-caption text-ink-2">
              {weekday}
            </span>
          ))}
        </div>
        {chunkWeeks(cells).map((week, weekIndex) => (
          <div key={weekIndex} role="row" className="contents">
            {week.map((day, index) => {
              if (day === null) return <span key={`blank-${index}`} role="gridcell" />;
              const info = byDay.get(dateKey(prefix, day));
              const label = info
                ? `${view.month}월 ${day}일 방문 ${info.visitCount}건 업무 ${info.taskCount}건`
                : `${view.month}월 ${day}일 일정 없음`;
              return (
                <div key={day} role="gridcell" aria-selected={day === selected} className="min-w-0">
                  <button
                    type="button"
                    data-day={day}
                    tabIndex={day === selected ? 0 : -1}
                    aria-label={label}
                    aria-current={monthMatchesToday && day === today.date ? "date" : undefined}
                    onClick={() => setSelection({ ...view, date: day })}
                    onKeyDown={(event) => moveDayFocus(event, day)}
                    className={cn(
                      "flex min-h-16 w-full flex-col items-center gap-0.5 rounded-control py-1 text-caption hover:bg-surface focus-visible:outline-2 focus-visible:outline-primary",
                      day === selected ? "ring-1 ring-inset ring-primary" : "text-ink",
                      monthMatchesToday && day === today.date && "font-bold text-primary",
                    )}
                  >
                    {day}
                    {info && info.visitCount > 0 ? (
                      <span aria-hidden="true" className={cn("rounded-small px-0.5", VISIT_CLASS)}>
                        방 {info.visitCount}
                      </span>
                    ) : null}
                    {info && info.taskCount > 0 ? (
                      <span aria-hidden="true" className={cn("rounded-small px-0.5", TASK_CLASS)}>
                        업 {info.taskCount}
                      </span>
                    ) : null}
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div className="mt-3 flex gap-2 text-caption" aria-label="일정 유형">
        <span className={cn("rounded-control px-2 py-1", VISIT_CLASS)}>방문</span>
        <span className={cn("rounded-control px-2 py-1", TASK_CLASS)}>업무</span>
      </div>
      <section aria-labelledby="calendar-selected-date" className="mt-4 border-t border-line pt-4">
        <h3
          id="calendar-selected-date"
          aria-live="polite"
          className="text-body font-semibold text-ink"
        >
          {view.month}월 {selected}일 일정
        </h3>
        {showDetailsLoadError ? (
          <p role="status" className="mt-2 text-caption text-ink-2">
            일정 일부를 불러오지 못했습니다.{" "}
            <button
              type="button"
              className="font-semibold text-primary clickable-link"
              onClick={() =>
                void (calendar.loadMoreFailed ? calendar.loadMoreVisits() : calendar.refetch())
              }
            >
              다시 시도
            </button>
          </p>
        ) : null}
        {selectedVisits.length || selectedTasks.length ? (
          <ul ref={listRef} className="mt-2 divide-y divide-line">
            {selectedVisits.map((visit) => (
              <li key={visit.scheduleItemId}>
                <Link
                  href={`/coordinations/${visit.coordinationId}`}
                  className="block min-h-8 rounded-control py-2 clickable-link"
                >
                  <span className={cn("mr-2 rounded-small px-1 text-caption", VISIT_CLASS)}>
                    방문
                  </span>
                  <span className="font-semibold">{visit.location}</span>
                  <span className="block text-caption text-ink-2">{visit.time}</span>
                </Link>
              </li>
            ))}
            {selectedTasks.map((task) => {
              const href = taskContractHref(task.sourceType, task.sourceId);
              const content = (
                <>
                  <span className={cn("mr-2 rounded-small px-1 text-caption", TASK_CLASS)}>
                    업무
                  </span>
                  <span className="font-semibold">{task.title}</span>
                  <span className="block text-caption text-ink-2">
                    {TASK_SOURCE_LABEL[task.sourceType] ?? "업무"}
                    {task.dueTime ? ` · ${task.dueTime.slice(0, 5)}` : ""}
                  </span>
                </>
              );
              const classes = "block min-h-8 w-full rounded-control py-2 text-left clickable-link";
              return (
                <li key={task.taskId}>
                  {href ? (
                    <Link href={href} className={classes}>
                      {content}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpenTask(task.taskId)}
                      className={classes}
                    >
                      {content}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        ) : !hiddenVisits && !hiddenTasks && !moreVisits && !showDetailsLoadError ? (
          <p className="mt-2 text-caption text-ink-2">
            {calendar.isFetching ? "일정을 불러오는 중입니다." : "아직 등록된 일정이 없습니다."}
          </p>
        ) : null}
        {moreVisits && calendar.hasMoreVisits ? (
          <button
            ref={moreRef}
            type="button"
            className="mt-2 text-caption font-semibold text-primary clickable-link"
            disabled={calendar.isFetching}
            onClick={(event) => {
              if (calendar.isFetching) return;
              const from = { date: selectedDate, from: selectedVisits.length };
              if (document.activeElement === event.currentTarget) focusAfterMore.current = from;
              setMoreFrom(from);
              void calendar.loadMoreVisits();
            }}
          >
            {calendar.isLoadingMoreVisits
              ? "방문을 더 불러오는 중입니다."
              : `방문 더 보기 (${selectedVisits.length.toLocaleString("ko-KR")}/${(visitTotal ?? 0).toLocaleString("ko-KR")}건)`}
          </button>
        ) : null}
        <p role="status" className="sr-only">
          {moreAnnouncement}
        </p>
        {calendar.incomplete ? (
          <p role="status" className="mt-2 text-caption text-ink-2">
            불러오는 사이 일정이 바뀌어 빠진 방문이 있을 수 있습니다.{" "}
            <button
              type="button"
              className="font-semibold text-primary clickable-link"
              onClick={() => void calendar.reload()}
            >
              처음부터 다시 불러오기
            </button>
          </p>
        ) : null}
        {hiddenVisits || hiddenTasks ? (
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-caption">
            {hiddenVisits ? (
              <Link href="/coordinations" className="font-semibold text-primary clickable-link">
                방문 {hiddenVisits}건 더 보기
              </Link>
            ) : null}
            {hiddenTasks ? (
              <Link href="/tasks" className="font-semibold text-primary clickable-link">
                업무 {hiddenTasks}건 더 보기
              </Link>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}

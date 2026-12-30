"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/shared/components/ui/button";
import { Chip } from "@/shared/components/ui/chip";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { OfficeFieldScope } from "@/shared/components/ui/field-label";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { PageHeader } from "@/shared/components/ui/page-header";
import { Checkbox } from "@/shared/components/ui/select-field";
import { describeAuthError } from "@/shared/lib/api-messages";
import { formatSeoulDate } from "@/shared/lib/format";
import { settleFocus } from "@/shared/lib/settle-focus";
import { useApprovedMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import type { CalendarFilter, CalendarItem } from "../api/calendar.api";
import { calendarKeys, useCalendarDays } from "../hooks/calendar-queries";
import { CALENDAR_TYPES, DEPUTY_CALENDAR_TYPES, isCalendarType } from "../model/labels";
import type { CalendarType } from "../model/labels";
import {
  dayLabel,
  isCalendarDate,
  monthGridRange,
  moveDate,
  periodLabel,
  weekRange,
} from "../model/range";
import type { CalendarView } from "../model/range";
import { CalendarItemList } from "./calendar-item-list";
import { CalendarMonthGrid } from "./calendar-month-grid";
import { CalendarTaskOpener } from "./calendar-task-opener";

const VIEWS: ReadonlyArray<{ value: CalendarView; label: string; previous: string; next: string }> =
  [
    { value: "day", label: "일", previous: "이전 날", next: "다음 날" },
    { value: "week", label: "주", previous: "이전 주", next: "다음 주" },
    { value: "month", label: "월", previous: "이전 달", next: "다음 달" },
  ];

type CalendarState = {
  view: CalendarView;
  date: string;
  types: CalendarType[];
  memberId: string;
  includeDone: boolean;
};

function readState(params: URLSearchParams, today: string): CalendarState {
  const date = params.get("date");
  const member = params.get("member") ?? "";
  return {
    view: VIEWS.find((view) => view.value === params.get("view"))?.value ?? "month",
    date: isCalendarDate(date) ? date : today,
    types: (params.get("types") ?? "").split(",").filter(isCalendarType),
    memberId: /^[1-9]\d{0,15}$/.test(member) ? member : "",
    includeDone: params.get("done") === "true",
  };
}

/** 원래 화면에 갔다가 돌아와도 보던 날짜와 조건이 남도록 주소에 적는다. */
function writeState(state: CalendarState): void {
  const params = new URLSearchParams({ view: state.view, date: state.date });
  if (state.types.length > 0) params.set("types", state.types.join(","));
  if (state.memberId) params.set("member", state.memberId);
  if (state.includeDone) params.set("done", "true");
  window.history.replaceState(null, "", `?${params.toString()}`);
}

export function CalendarScreen() {
  const queryClient = useQueryClient();
  const { role } = useOfficeAccess();
  const isDeputy = role === "DEPUTY";
  const today = formatSeoulDate(new Date());
  const params = useSearchParams();
  const [state, setState] = useState(() => readState(new URLSearchParams(params), today));
  const [openedTask, setOpenedTask] = useState<CalendarItem | null>(null);
  const listRef = useRef<HTMLElement>(null);
  const members = useApprovedMembers(!isDeputy);
  const { view, date } = state;
  const typeOptions = isDeputy ? DEPUTY_CALENDAR_TYPES : CALENDAR_TYPES;
  const types = state.types.filter((type) => typeOptions.some((option) => option.value === type));
  const memberId = isDeputy ? "" : state.memberId;
  const filter: CalendarFilter = {
    types,
    memberId: memberId ? Number(memberId) : undefined,
    includeDone: state.includeDone,
  };
  const isMonth = view === "month";
  const days = useCalendarDays(monthGridRange(date), filter, isMonth);
  const labels = VIEWS.find((item) => item.value === view) ?? VIEWS[2];
  const memberOptions = (members.data ?? []).map((member) => ({
    value: String(member.membershipId),
    label: member.displayName,
  }));
  if (memberId && !memberOptions.some((option) => option.value === memberId)) {
    memberOptions.push({ value: memberId, label: "선택한 담당자" });
  }

  function change(partial: Partial<CalendarState>) {
    const next = { ...state, ...partial };
    setState(next);
    setOpenedTask(null);
    writeState(next);
  }

  function toggleType(type: CalendarType) {
    const next = types.includes(type) ? types.filter((item) => item !== type) : [...types, type];
    // 모두 고르면 '전체'와 같다.
    change({ types: next.length === typeOptions.length ? [] : next });
  }

  function closeTask() {
    setOpenedTask(null);
    void queryClient.invalidateQueries({ queryKey: calendarKeys.all });
    settleFocus({ fallbacks: [() => listRef.current] });
  }

  return (
    <OfficeFieldScope>
      <div className="flex flex-col gap-6">
        <PageHeader
          title="달력"
          description={
            isDeputy
              ? "본인이 맡은 업무와 방문을 날짜별로 봅니다."
              : "업무, 방문, 계약, 정산 일정을 날짜별로 함께 봅니다."
          }
          descriptionSize="caption"
        />
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div role="group" aria-label="보기 단위" className="flex gap-2">
            {VIEWS.map((item) => (
              <Chip
                key={item.value}
                isSelected={view === item.value}
                onClick={() => change({ view: item.value })}
              >
                {item.label}
              </Chip>
            ))}
          </div>
          <DateTimeField
            label="날짜로 이동"
            kind="date"
            value={date}
            onValueChange={(value) => {
              if (isCalendarDate(value)) change({ date: value });
            }}
          />
        </div>
        <div className="flex flex-col gap-4 rounded-card-flat bg-surface px-4 py-4 sm:px-5">
          <div role="group" aria-label="일정 종류" className="flex flex-wrap gap-2">
            <Chip isSelected={types.length === 0} onClick={() => change({ types: [] })}>
              전체
            </Chip>
            {typeOptions.map((type) => (
              <Chip
                key={type.value}
                isSelected={types.includes(type.value)}
                onClick={() => toggleType(type.value)}
              >
                {type.label}
              </Chip>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-4">
            {isDeputy ? null : (
              <div className="min-w-0 flex-1 basis-56 sm:max-w-80">
                <MemberSelectField
                  label="담당자"
                  layout="inline"
                  value={memberId}
                  searchableMembers={members.data}
                  options={[{ value: "", label: "전체 담당자" }, ...memberOptions]}
                  onValueChange={(value) => change({ memberId: value })}
                />
              </div>
            )}
            <Checkbox
              label="끝난 일정 포함"
              checked={state.includeDone}
              onCheckedChange={(includeDone) => change({ includeDone })}
            />
          </div>
          {members.isError && !isDeputy ? (
            <p role="status" className="text-caption text-ink-2">
              담당자 목록을 불러오지 못했습니다.{" "}
              <button
                type="button"
                className="font-semibold text-primary underline clickable-link"
                onClick={() => void members.refetch()}
              >
                다시 불러오기
              </button>
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 aria-live="polite" className="text-h3 font-semibold text-ink">
            {periodLabel(date, view)}
          </h2>
          <div className="flex gap-1">
            <Button
              variant="ghost"
              size="sm"
              aria-label={labels?.previous}
              onClick={() => change({ date: moveDate(date, view, -1) })}
            >
              ‹
            </Button>
            <Button variant="ghost" size="sm" onClick={() => change({ date: today })}>
              오늘
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={labels?.next}
              onClick={() => change({ date: moveDate(date, view, 1) })}
            >
              ›
            </Button>
          </div>
        </div>
        <div
          className={
            isMonth
              ? "grid grid-cols-1 items-start gap-6 min-[1200px]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"
              : "flex flex-col"
          }
        >
          {isMonth ? (
            <div className="flex min-w-0 flex-col gap-3">
              {days.isError ? (
                <p role="alert" className="text-caption text-ink-2">
                  {describeAuthError(days.error, "날짜별 건수를 불러오지 못했습니다.")}{" "}
                  <button
                    type="button"
                    className="font-semibold text-primary underline clickable-link"
                    onClick={() => void days.refetch()}
                  >
                    건수 다시 불러오기
                  </button>
                </p>
              ) : null}
              <CalendarMonthGrid
                date={date}
                today={today}
                days={days.isError ? undefined : days.data}
                isLoading={days.isFetching && !days.data}
                label={periodLabel(date, "month")}
                onSelect={(next) => change({ date: next })}
              />
            </div>
          ) : null}
          <section
            ref={listRef}
            tabIndex={-1}
            aria-label={isMonth ? `${dayLabel(date)} 일정` : "일정 목록"}
            className="flex min-w-0 flex-col gap-4 outline-none"
          >
            {openedTask ? (
              <CalendarTaskOpener key={openedTask.id} item={openedTask} onClose={closeTask} />
            ) : null}
            <CalendarItemList
              range={view === "week" ? weekRange(date) : { from: date, to: date }}
              filter={filter}
              today={today}
              emptyTitle={
                view === "week"
                  ? "이 주에는 일정이 없습니다"
                  : `${dayLabel(date)}에는 일정이 없습니다`
              }
              isFiltered={types.length > 0 || memberId !== ""}
              onOpenTask={setOpenedTask}
            />
          </section>
        </div>
      </div>
    </OfficeFieldScope>
  );
}

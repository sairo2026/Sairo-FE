"use client";

import Link from "next/link";
import { useRef } from "react";
import { isTemporaryFailure } from "@/shared/api/error-kind";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { ListSkeleton } from "@/shared/components/feedback/skeleton";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { describeAuthError } from "@/shared/lib/api-messages";
import { settleFocus } from "@/shared/lib/settle-focus";
import type { CalendarFilter, CalendarItem, CalendarRange } from "../api/calendar.api";
import { useCalendarItems } from "../hooks/calendar-queries";
import { itemHref, kindBadge, statusLabel, timeLabel } from "../model/labels";
import { dayLabel } from "../model/range";

function groupByDate(items: readonly CalendarItem[]): Array<[string, CalendarItem[]]> {
  const groups = new Map<string, CalendarItem[]>();
  for (const item of items) {
    const group = groups.get(item.date);
    if (group) group.push(item);
    else groups.set(item.date, [item]);
  }
  return [...groups];
}

/** 고른 기간의 일정을 날짜별로 묶은 목록. 일·주·월 보기와 휴대폰 화면이 함께 쓴다. */
export function CalendarItemList({
  range,
  filter,
  today,
  emptyTitle,
  isFiltered,
  onOpenTask,
}: {
  range: CalendarRange;
  filter: CalendarFilter;
  today: string;
  emptyTitle: string;
  isFiltered: boolean;
  onOpenTask: (item: CalendarItem) => void;
}) {
  const query = useCalendarItems(range, filter);
  const listRef = useRef<HTMLDivElement>(null);
  // 권한이 바뀐 것처럼 다시 물어도 풀리지 않는 오류에서는 이미 받은 일정도 보이지 않는다.
  const items =
    query.data && (!query.isError || isTemporaryFailure(query.error))
      ? query.data.pages.flatMap((page) => page.items)
      : [];

  async function loadMore() {
    const from = items.length;
    await query.fetchNextPage();
    // 마지막 쪽이라 더 보기 버튼이 사라지면 새로 붙은 첫 일정이 포커스를 받는다.
    settleFocus({
      fallbacks: [
        () => listRef.current?.querySelectorAll<HTMLElement>("[data-calendar-item]")[from],
        () => listRef.current,
      ],
    });
  }

  if (query.isPending) return <ListSkeleton rows={3} label="일정을 불러오는 중입니다." />;
  return (
    <div ref={listRef} tabIndex={-1} className="flex flex-col gap-5 outline-none">
      {query.isError ? (
        <div className="flex flex-col items-start gap-3">
          <FormAlert>{describeAuthError(query.error, "일정을 불러오지 못했습니다.")}</FormAlert>
          <Button
            variant="outlined"
            size="sm"
            isLoading={query.isFetching}
            onClick={() => void (query.isFetchNextPageError ? loadMore() : query.refetch())}
          >
            다시 불러오기
          </Button>
        </div>
      ) : null}
      {items.length === 0 && !query.isError ? (
        <EmptyState
          title={emptyTitle}
          description={
            isFiltered
              ? "다른 날짜를 고르거나 조건을 바꿔 보세요."
              : "날짜가 정해진 일정이 여기에 모입니다."
          }
        />
      ) : null}
      {groupByDate(items).map(([date, group]) => (
        <section key={date} aria-labelledby={`calendar-${date}`} className="flex flex-col gap-2">
          <h3 id={`calendar-${date}`} className="text-body font-semibold text-ink">
            {dayLabel(date)}
            {date === today ? " (오늘)" : ""}
          </h3>
          <ul className="flex flex-col gap-2">
            {group.map((item) => (
              <li key={`${item.kind}-${item.id}`}>
                <CalendarRow item={item} today={today} onOpenTask={onOpenTask} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {query.hasNextPage && !query.isError ? (
        <Button
          variant="ghost"
          className="self-center"
          isLoading={query.isFetchingNextPage}
          onClick={() => void loadMore()}
        >
          더 보기
        </Button>
      ) : null}
    </div>
  );
}

const ROW_CLASS =
  "flex w-full min-w-0 flex-col gap-1 rounded-control border border-line bg-white px-4 py-3 text-left";

function CalendarRow({
  item,
  today,
  onOpenTask,
}: {
  item: CalendarItem;
  today: string;
  onOpenTask: (item: CalendarItem) => void;
}) {
  const kind = kindBadge(item.kind);
  const status = statusLabel(item, today);
  const href = itemHref(item);
  const content = (
    <>
      <span className="flex min-w-0 flex-wrap items-center gap-2">
        <Badge tone={kind.tone}>{kind.label}</Badge>
        <span className="min-w-0 break-words font-semibold text-ink">
          {item.title?.trim() || "이름 없는 일정"}
        </span>
      </span>
      <span className="text-caption text-ink-2">
        {[timeLabel(item), status, item.assigneeName].filter(Boolean).join(" · ")}
      </span>
    </>
  );
  if (item.kind === "TASK") {
    return (
      <button
        type="button"
        data-calendar-item
        aria-haspopup="dialog"
        onClick={() => onOpenTask(item)}
        className={`${ROW_CLASS} clickable-row`}
      >
        {content}
      </button>
    );
  }
  return href ? (
    <Link href={href} data-calendar-item className={`${ROW_CLASS} clickable-row`}>
      {content}
    </Link>
  ) : (
    <div data-calendar-item tabIndex={-1} className={ROW_CLASS}>
      {content}
    </div>
  );
}

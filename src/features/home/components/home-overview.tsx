"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useNeedsCardNotice } from "@/features/billing/hooks/billing-queries";
import { WorkCalendarLink } from "@/features/calendar/components/work-calendar-link";
import { QuickRecordsLink } from "@/features/quick-records/components/quick-records-link";
import { SubprocessingBanner } from "@/features/subprocessing/components/subprocessing-banner";
import { CoordinationStatusTiles } from "@/features/visit/components/coordination-status-tiles";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { FormNotice } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { PageHeader } from "@/shared/components/ui/page-header";
import { Toggle } from "@/shared/components/ui/select-field";
import { isApiStatus } from "@/shared/lib/api-messages";
import { settleFocus } from "@/shared/lib/settle-focus";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useWorkFeature } from "@/shared/session/work-features";
import type { OverviewItem } from "../api/wire";
import { useHomeOverview, useHomeSummary, useIsEmptyOffice } from "../hooks/home-queries";
import {
  PRIORITY_LIMIT,
  overviewBadge,
  overviewForRole,
  overviewHref,
  overviewResult,
  overviewWhen,
  withoutRecontact,
} from "../model/overview";
import { importanceBadge } from "../model/importance";
import {
  FirstUseGuide,
  FollowupTasks,
  HomeStatCards,
  TaskOpener,
  VisitRequestStatus,
} from "./home-dashboard";
import { MiniCalendar } from "./mini-calendar";
import { TaskDialog } from "./task-dialog";

const CARD_CLASS =
  "flex min-w-0 flex-col gap-4 rounded-card border border-line bg-white p-4 sm:p-6";
const MORE_LINK_CLASS =
  "inline-flex min-h-11 items-center text-caption font-semibold text-primary underline-offset-4 hover:underline";

/**
 * 오늘 할 일을 먼저 보여 주는 홈. 기존 홈 요약 대신 한눈에 보기 하나만 부르고,
 * 건수 위주의 사무소 현황은 사용자가 펼칠 때만 기존 홈 요약으로 불러온다.
 */
export function HomeOverview({ onUnavailable }: { onUnavailable: () => void }) {
  const { role, isReadOnly } = useOfficeAccess();
  const isDeputy = role === "DEPUTY";
  const isOwner = role === "OWNER";
  const [mine, setMine] = useState(false);
  const query = useHomeOverview(mine);
  const isEmptyOffice = useIsEmptyOffice(role !== null && !isDeputy && !isReadOnly);
  const needsCard = useNeedsCardNotice(isOwner);
  const hasImportance = useWorkFeature("taskImportance").status === "on";
  const hasRecontact = useWorkFeature("homeRecontact").status === "on";
  const [creating, setCreating] = useState(false);
  const [openTaskId, setOpenTaskId] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // 캘린더에서 다른 날을 보고 있어도 "캘린더에서 오늘 보기"는 오늘 일정을 보여 주도록 캘린더를 새로 연다.
  const [calendarKey, setCalendarKey] = useState(0);

  // 기능 확인 뒤 서버가 이전 판으로 돌아가 주소가 없어졌으면 기존 홈으로 바꾼다.
  const isGone = isApiStatus(query.error, 404);
  useEffect(() => {
    if (isGone) onUnavailable();
  }, [isGone, onUnavailable]);

  // 창이 닫힌 뒤 눌렀던 줄이 없어졌으면(완료·삭제) 화면 영역으로 포커스를 옮긴다.
  function closeDialogs() {
    setCreating(false);
    setOpenTaskId(null);
    settleFocus({ fallbacks: [() => rootRef.current] });
  }

  return (
    <div ref={rootRef} tabIndex={-1} className="flex flex-col gap-6 outline-none">
      <div className="sr-only">
        <PageHeader
          title="오늘 할 일"
          description={
            isDeputy
              ? "본인 업무와 담당 방문만 보입니다."
              : "먼저 할 일과 오늘 일정, 기다리는 방문을 봅니다."
          }
        />
      </div>
      <SubprocessingBanner />
      {isEmptyOffice ? <FirstUseGuide needsCard={needsCard} /> : null}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        {isDeputy ? (
          <p className="text-body text-ink-2">본인 업무와 담당 방문만 보입니다.</p>
        ) : (
          <div className="flex items-center gap-4 text-body font-semibold text-ink-2">
            <span aria-hidden="true">내 담당만 보기</span>
            <Toggle label="내 담당만 보기" checked={mine} onCheckedChange={setMine} />
          </div>
        )}
        <Button size="sm" disabled={isReadOnly} onClick={() => setCreating(true)}>
          + 업무 만들기
        </Button>
      </div>
      <QueryGate query={query} loadingLabel="오늘 할 일을 불러오는 중입니다.">
        {(data) => {
          // 기능이 꺼진 서버가 값을 보내더라도 묶음을 만들거나 다른 목록에서 업무를 빼지 않는다.
          const overview = overviewForRole(
            hasRecontact ? data : { ...data, recontact: null },
            isDeputy,
          );
          const scope = mine ? "내 담당 중 " : "";
          const recontact = overview.recontact;
          const todayItems = withoutRecontact(overview.today.items, overview);
          const overdueItems = withoutRecontact(overview.overdue.items, overview);
          const except = recontact && recontact.items.length > 0 ? "다시 연락할 업무 말고는 " : "";
          const list = (items: OverviewItem[], label: string, isRecent = false) => (
            <OverviewList
              items={items}
              label={label}
              today={overview.date}
              isRecent={isRecent}
              hasImportance={hasImportance}
              onOpenTask={setOpenTaskId}
            />
          );
          return (
            <div className="grid grid-cols-1 items-start gap-6 min-[1200px]:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
              <div className="flex min-w-0 flex-col gap-6">
                <OverviewCard
                  title="먼저 할 일"
                  hint={
                    hasImportance
                      ? "다시 잡을 방문, 오늘 방문, 중요도가 높은 업무, 기한이 지난 업무, 오늘 업무 순서입니다."
                      : "다시 잡을 방문, 오늘 방문, 기한이 지난 업무, 오늘 업무 순서입니다."
                  }
                  empty={`${scope}지금 먼저 할 일이 없습니다.`}
                  isEmpty={overview.priority.length === 0}
                  hasMore={overview.priorityHasMore}
                  more={
                    overview.priorityHasMore ? (
                      <Link href="/tasks" className={MORE_LINK_CLASS}>
                        업무 목록에서 나머지 업무 보기
                      </Link>
                    ) : overview.priorityHasMore === undefined &&
                      data.priority.length >= PRIORITY_LIMIT ? (
                      <p className="text-caption text-ink-2">
                        앞의 {PRIORITY_LIMIT}건까지만 보이므로 더 있을 수 있습니다. 아래 목록도
                        확인해 주세요.
                      </p>
                    ) : null
                  }
                >
                  {list(overview.priority, "먼저 할 일")}
                </OverviewCard>
                {recontact ? (
                  <OverviewCard
                    title="다시 연락할 고객"
                    hint="다음 연락일이 오늘이거나 지난 업무를 오래된 것부터 보입니다."
                    empty={`${scope}오늘까지 다시 연락할 고객이 없습니다.`}
                    isEmpty={recontact.items.length === 0}
                    hasMore={recontact.hasMore}
                    more={
                      recontact.hasMore ? (
                        <Link href="/tasks" className={MORE_LINK_CLASS}>
                          업무 목록에서 나머지 보기
                        </Link>
                      ) : null
                    }
                  >
                    {list(recontact.items, "다시 연락할 고객")}
                  </OverviewCard>
                ) : null}
                <OverviewCard
                  title="오늘 일정과 업무"
                  empty={`${scope}${except}오늘 방문과 업무가 없습니다.`}
                  isEmpty={todayItems.length === 0}
                  hasMore={overview.today.hasMore}
                  more={
                    overview.today.hasMore ? (
                      <span className="flex flex-wrap gap-x-5">
                        <a
                          href="#home-calendar"
                          onClick={() => setCalendarKey((key) => key + 1)}
                          className={MORE_LINK_CLASS}
                        >
                          캘린더에서 오늘 보기
                        </a>
                        <Link href="/tasks" className={MORE_LINK_CLASS}>
                          업무 목록에서 보기
                        </Link>
                      </span>
                    ) : null
                  }
                >
                  {list(todayItems, "오늘 일정과 업무")}
                </OverviewCard>
                <OverviewCard
                  title="기한이 지난 업무"
                  empty={`${scope}${except}기한이 지난 업무가 없습니다.`}
                  isEmpty={overdueItems.length === 0}
                  hasMore={overview.overdue.hasMore}
                  more={
                    overview.overdue.hasMore ? (
                      <Link href="/tasks" className={MORE_LINK_CLASS}>
                        업무 목록에서 나머지 보기
                      </Link>
                    ) : null
                  }
                >
                  {list(overdueItems, "기한이 지난 업무")}
                </OverviewCard>
              </div>
              <div className="flex min-w-0 flex-col gap-6">
                <OverviewCard
                  title="답변을 기다리는 방문"
                  hint="오래 기다린 것부터 보입니다."
                  empty={`${scope}답변을 기다리는 방문이 없습니다.`}
                  isEmpty={overview.waiting.items.length === 0}
                  hasMore={overview.waiting.hasMore}
                  more={
                    overview.waiting.hasMore ? (
                      <Link href="/coordinations" className={MORE_LINK_CLASS}>
                        방문 조율 목록에서 나머지 보기
                      </Link>
                    ) : null
                  }
                >
                  {list(overview.waiting.items, "답변을 기다리는 방문")}
                </OverviewCard>
                <OverviewCard
                  title="최근 연 항목"
                  empty={
                    isDeputy
                      ? "상세 화면을 연 방문이 여기에 모입니다."
                      : "상세 화면을 연 고객·매물·계약·방문이 여기에 모입니다."
                  }
                  isEmpty={overview.recent.items.length === 0}
                  hasMore={overview.recent.hasMore}
                >
                  {list(overview.recent.items, "최근 연 항목", true)}
                </OverviewCard>
              </div>
            </div>
          );
        }}
      </QueryGate>
      <div className="grid grid-cols-1 items-start gap-6 min-[1200px]:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
        <section aria-labelledby="home-calendar" className={CARD_CLASS}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="home-calendar" className="text-h3 font-semibold text-ink">
              캘린더
            </h2>
            <WorkCalendarLink />
          </div>
          {mine ? (
            <p className="text-caption text-ink-2">
              캘린더에는 내 담당이 아닌 일정도 함께 보입니다.
            </p>
          ) : null}
          <MiniCalendar
            key={calendarKey}
            days={[]}
            visits={[]}
            tasks={[]}
            onOpenTask={setOpenTaskId}
          />
        </section>
        <div className="flex min-w-0 flex-col gap-4">
          <Link
            href="/tasks"
            className="flex h-10 items-center justify-between gap-3 rounded-control border border-line bg-white px-4 text-body font-semibold text-ink clickable-row"
          >
            업무 전체 보기
            <span aria-hidden="true">›</span>
          </Link>
          <QuickRecordsLink />
        </div>
      </div>
      <OfficeStatus />
      <TaskDialog isOpen={creating} task={null} onClose={closeDialogs} />
      {openTaskId !== null ? (
        <TaskOpener key={openTaskId} taskId={openTaskId} onClose={closeDialogs} />
      ) : null}
    </div>
  );
}

function OverviewCard({
  title,
  hint,
  empty,
  isEmpty,
  hasMore = false,
  more,
  children,
}: {
  title: string;
  hint?: string;
  empty: string;
  isEmpty: boolean;
  hasMore?: boolean;
  more?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={CARD_CLASS}>
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id={id} className="text-h3 font-semibold text-ink">
            {title}
          </h2>
          {hasMore ? <span className="text-caption font-semibold text-ink-2">더 있음</span> : null}
        </div>
        {hint ? <p className="text-caption text-ink-2">{hint}</p> : null}
      </div>
      {isEmpty ? (
        <p className="text-caption text-ink-2">
          {hasMore ? "여기에 먼저 보일 항목은 없지만 나머지가 더 있습니다." : empty}
        </p>
      ) : null}
      {isEmpty ? null : children}
      {more}
    </section>
  );
}

function OverviewList({
  items,
  label,
  today,
  isRecent,
  hasImportance,
  onOpenTask,
}: {
  items: readonly OverviewItem[];
  label: string;
  today: string;
  isRecent: boolean;
  hasImportance: boolean;
  onOpenTask: (taskId: number) => void;
}) {
  return (
    <ul aria-label={label} className="flex flex-col gap-2">
      {items.map((item) => (
        <li key={`${item.kind}-${item.id}`}>
          <OverviewRow
            item={item}
            today={today}
            isRecent={isRecent}
            hasImportance={hasImportance}
            onOpenTask={onOpenTask}
          />
        </li>
      ))}
    </ul>
  );
}

function OverviewRow({
  item,
  today,
  isRecent,
  hasImportance,
  onOpenTask,
}: {
  item: OverviewItem;
  today: string;
  isRecent: boolean;
  hasImportance: boolean;
  onOpenTask: (taskId: number) => void;
}) {
  const badge = overviewBadge(item);
  const href = overviewHref(item);
  const details = [
    isRecent || !hasImportance ? null : (importanceBadge(item.importance)?.label ?? null),
    isRecent ? null : overviewWhen(item, today),
    item.subtitle,
    isRecent ? null : overviewResult(item),
    item.assigneeName ? `담당 ${item.assigneeName}` : null,
  ].filter((text): text is string => Boolean(text));
  const className =
    "group flex w-full min-w-0 flex-col items-start gap-1 rounded-control border border-line px-4 py-3 text-left";
  const content = (
    <>
      <span className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <Badge tone={badge.tone} statusGroup={null} className="h-7 min-w-0 px-2.5">
          {badge.label}
        </Badge>
        <span className="min-w-0 flex-1 basis-40 break-words font-semibold text-ink">
          {item.title?.trim() || "이름 없음"}
        </span>
      </span>
      {details.length > 0 ? (
        <span className="w-full break-words text-caption text-ink-2">{details.join(" · ")}</span>
      ) : null}
    </>
  );
  if (item.kind === "TASK" && href === null) {
    return (
      <button
        type="button"
        className={`${className} clickable-row`}
        onClick={() => onOpenTask(item.id)}
      >
        {content}
      </button>
    );
  }
  return href ? (
    <Link href={href} className={`${className} clickable-row`}>
      {content}
    </Link>
  ) : (
    <div className={className}>{content}</div>
  );
}

/** 건수 위주의 현황. 기존 홈 요약을 쓰므로 펼칠 때만 부른다. */
function OfficeStatus() {
  const { role } = useOfficeAccess();
  const [isOpen, setIsOpen] = useState(false);
  const id = useId();
  return (
    <section className="flex flex-col gap-4">
      <h2>
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={id}
          onClick={() => setIsOpen((current) => !current)}
          className="flex min-h-12 w-full items-center justify-between gap-3 rounded-card border border-line bg-white px-6 py-3 text-left text-h3 font-semibold text-ink clickable-row"
        >
          {role === "DEPUTY" ? "방문 현황" : "방문·계약 현황"} {isOpen ? "접기" : "보기"}
          <span aria-hidden="true">{isOpen ? "−" : "+"}</span>
        </button>
      </h2>
      <div id={id} hidden={!isOpen}>
        {isOpen ? <OfficeStatusBody /> : null}
      </div>
    </section>
  );
}

function OfficeStatusBody() {
  const { role } = useOfficeAccess();
  const isDeputy = role === "DEPUTY";
  const query = useHomeSummary();
  return (
    <QueryGate query={query} loadingLabel="현황을 불러오는 중입니다.">
      {(summary) => {
        const counts = new Map(
          summary.coordinationStatusCounts.map((item) => [item.status, item.count]),
        );
        return (
          <div className="flex flex-col gap-6">
            <HomeStatCards summary={summary} />
            <VisitRequestStatus summary={summary} />
            <section aria-labelledby="home-status" className={CARD_CLASS}>
              <h2 id="home-status" className="text-h3 font-semibold text-ink">
                방문 조율 현황
              </h2>
              <CoordinationStatusTiles
                heading="h3"
                layout="dashboard"
                countFor={(status) => counts.get(status) ?? 0}
              />
            </section>
            {isDeputy ? (
              <FormNotice>이 현황은 본인 일반서무와 담당 현장안내만 집계합니다.</FormNotice>
            ) : (
              <div className={CARD_CLASS}>
                <FollowupTasks summary={summary} />
              </div>
            )}
          </div>
        );
      }}
    </QueryGate>
  );
}

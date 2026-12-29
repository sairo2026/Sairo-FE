"use client";

import Link from "next/link";
import { useState } from "react";
import { seoulToday } from "@/features/property/model/format";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { MutedNote } from "@/shared/components/feedback/page-parts";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Chip } from "@/shared/components/ui/chip";
import { isTemporaryFailure, toErrorScreenKind } from "@/shared/api/error-kind";
import { formatSeoulDate, formatSeoulDateTime } from "@/shared/lib/format";
import type { TimelineItem } from "../api/timeline.api";
import type { CustomerDetail } from "../api/wire";
import { useCustomerTimeline } from "../hooks/customer-activity-queries";
import { describeCustomerError } from "../model/messages";
import { TIMELINE_FILTERS, describeTimelineItem } from "../model/timeline";
import type { TimelineFilterKey } from "../model/timeline";
import { NextContactDialog } from "./next-contact-dialog";

/** 앞으로 할 일과 지난 기록을 한 화면에서 이어 본다. */
export function CustomerTimelinePanel({
  customer,
  canEdit,
  onOpenConsultations,
}: {
  customer: CustomerDetail;
  canEdit: boolean;
  /** 잘린 상담의 원문이 있는 상담 이력을 연다. */
  onOpenConsultations: () => void;
}) {
  return (
    <div className="flex flex-col gap-8">
      <UpcomingSection customer={customer} canEdit={canEdit} />
      <HistorySection customerId={customer.customerId} onOpenConsultations={onOpenConsultations} />
    </div>
  );
}

function UpcomingSection({ customer, canEdit }: { customer: CustomerDetail; canEdit: boolean }) {
  const [isAdding, setIsAdding] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [today] = useState(() => seoulToday(new Date()));
  const tasks = customer.tasks
    .filter((task) => task.status === "TODO")
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.taskId - b.taskId);
  return (
    <section aria-labelledby="customer-upcoming" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="customer-upcoming" className="text-body font-semibold text-ink">
          다음 연락과 할 일
        </h3>
        {canEdit ? (
          <Button
            variant="outlined"
            size="sm"
            onClick={() => {
              setIsSaved(false);
              setIsAdding(true);
            }}
          >
            다음 연락일 정하기
          </Button>
        ) : null}
      </div>
      {isSaved ? (
        <FormNotice>
          다음 연락일을 업무로 저장했습니다. 날짜를 바꾸거나 완료하려면 업무 목록에서 열어 주세요.
        </FormNotice>
      ) : null}
      {tasks.length === 0 ? (
        <MutedNote>정해 둔 다음 연락이나 할 일이 없습니다.</MutedNote>
      ) : (
        <>
          <ul aria-label="다음 연락과 할 일" className="flex flex-col gap-2">
            {tasks.map((task) => {
              const isLate = task.dueDate < today;
              return (
                <li
                  key={task.taskId}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-ink"
                >
                  <span className="whitespace-nowrap font-semibold">
                    {formatSeoulDate(task.dueDate)}
                  </span>
                  {isLate ? <Badge tone="red">날짜 지남</Badge> : null}
                  {task.dueDate === today ? <Badge tone="blue">오늘</Badge> : null}
                  <span className="min-w-0 break-words">{task.title}</span>
                </li>
              );
            })}
          </ul>
          <Link
            href="/tasks"
            className="self-start text-caption font-semibold text-primary hover:underline"
          >
            업무 목록에서 바꾸기
          </Link>
        </>
      )}
      {isAdding ? (
        <NextContactDialog
          customer={customer}
          onClose={() => setIsAdding(false)}
          onSaved={() => {
            setIsAdding(false);
            setIsSaved(true);
          }}
        />
      ) : null}
    </section>
  );
}

function HistorySection({
  customerId,
  onOpenConsultations,
}: {
  customerId: number;
  onOpenConsultations: () => void;
}) {
  const [now] = useState(() => new Date().getTime());
  const [filter, setFilter] = useState<TimelineFilterKey>("all");
  const selected = TIMELINE_FILTERS.find((item) => item.key === filter) ?? TIMELINE_FILTERS[0];
  const query = useCustomerTimeline(customerId, selected.types);
  // 권한이 거두어졌거나 고객이 없어진 오류면 이미 받은 기록도 더 보이지 않는다.
  const isBlocked = query.isError && (query.data === undefined || !isTemporaryFailure(query.error));
  const pages = isBlocked ? undefined : query.data?.pages;
  const items = pages?.flatMap((page) => page.items) ?? [];
  return (
    <section aria-labelledby="customer-history" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 id="customer-history" className="text-body font-semibold text-ink">
          활동 기록
        </h3>
        <MutedNote>
          최근 것부터 보여 줍니다. 긴 상담은 앞부분만 보일 수 있으니 상담 이력에서 확인해 주세요.
          문자는 자동으로 모이지 않으며 직원이 상담 이력에 적은 것만 보입니다.
        </MutedNote>
      </div>
      <div role="group" aria-label="기록 종류" className="flex flex-wrap gap-2">
        {TIMELINE_FILTERS.map((item) => (
          <Chip key={item.key} isSelected={item.key === filter} onClick={() => setFilter(item.key)}>
            {item.label}
          </Chip>
        ))}
      </div>
      {query.isPending ? <PageSkeleton label="활동 기록을 불러오는 중입니다." /> : null}
      {isBlocked ? (
        <ErrorScreen
          kind={toErrorScreenKind(query.error)}
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : null}
      {pages && !query.isError && items.length === 0 && !query.hasNextPage ? (
        <EmptyState
          title={filter === "all" ? "활동 기록이 없습니다" : `${selected.label} 기록이 없습니다`}
          description="상담을 등록하거나 방문을 조율하면 여기에 모입니다."
        />
      ) : null}
      {items.length > 0 ? (
        <ol aria-label="활동 기록" className="flex flex-col divide-y divide-line">
          {items.map((item, index) => (
            <TimelineRow
              key={`${item.kind}-${item.sourceId ?? ""}-${item.at}-${index}`}
              item={item}
              now={now}
              onOpenConsultations={onOpenConsultations}
            />
          ))}
        </ol>
      ) : null}
      {pages && query.isError ? (
        <FormAlert>
          {describeCustomerError(
            query.error,
            "기록을 새로 불러오지 못했습니다. 빠진 기록이 있을 수 있습니다.",
          )}
        </FormAlert>
      ) : null}
      {pages && (query.hasNextPage || query.isError) ? (
        <Button
          variant="ghost"
          className="self-center"
          isLoading={query.isFetchingNextPage || (query.isError && query.isFetching)}
          onClick={() =>
            void (query.isError && !query.isFetchNextPageError
              ? query.refetch()
              : query.fetchNextPage())
          }
        >
          {query.isError ? "다시 불러오기" : "이전 기록 더 보기"}
        </Button>
      ) : null}
    </section>
  );
}

function TimelineRow({
  item,
  now,
  onOpenConsultations,
}: {
  item: TimelineItem;
  now: number;
  onOpenConsultations: () => void;
}) {
  const entry = describeTimelineItem(item, now);
  return (
    <li className="flex flex-col gap-1 py-4 first:pt-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {entry.isUpcoming ? <Badge tone="blue">예정</Badge> : null}
        <Badge tone={entry.tone}>{entry.label}</Badge>
        <time dateTime={item.at} className="text-caption text-ink-2">
          {formatSeoulDateTime(item.at)}
        </time>
        {item.actorName ? <span className="text-caption text-ink-2">{item.actorName}</span> : null}
      </div>
      <p className="break-words text-body font-medium text-ink">{entry.text}</p>
      {entry.detail ? (
        <p className="whitespace-pre-line break-words text-body text-ink-2">{entry.detail}</p>
      ) : null}
      {item.detailTruncated ? (
        <p className="text-caption text-ink-2">
          내용이 더 있습니다.{" "}
          {item.kind === "CONSULTATION" ? (
            <button
              type="button"
              className="font-semibold text-primary underline clickable-link"
              onClick={onOpenConsultations}
            >
              상담 이력에서 원문 보기
            </button>
          ) : null}
        </p>
      ) : null}
      {entry.href ? (
        <Link
          href={entry.href}
          className="self-start text-caption font-semibold text-primary hover:underline"
        >
          {entry.linkLabel}
        </Link>
      ) : null}
    </li>
  );
}

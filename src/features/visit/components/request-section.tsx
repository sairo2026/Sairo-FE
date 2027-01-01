"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { createChangeRequest, createVisitRequest, withdrawVisitRequest } from "../api/request.api";
import type { RequestListItem } from "../api/request.api";
import { requestKeys, useChangeSlots, useVisitRequests } from "../hooks/request-queries";
import { invalidateVisitSchedule, visitKeys } from "../hooks/visit-queries";
import { ITEM_RESULT_LABEL, labelOf } from "../model/labels";
import { describeRequestQuota, describeVisitError, violatedRuleCodes } from "../model/messages";
import {
  ACTIVE_REQUEST_STATUSES,
  REQUEST_KIND_LABEL,
  REQUEST_NOT_RESERVATION_NOTICE,
  REQUEST_RULE_LABEL,
  REQUEST_STATUS_LABEL,
  REQUEST_STATUS_TONE,
} from "../model/request-labels";
import type { RequestBody } from "../model/request-form";
import { hasNotStarted, kstParts, minutesBetween } from "../model/time";
import {
  LISTING_CLOSED_NOTICE,
  ListingClosedBadge,
  ListingClosedNotice,
  isListingClosed,
} from "./listing-closed";
import { RequestForm } from "./request-form";

import type { CoordinationDetail as Detail } from "../api/coordination-wire";
type Candidate = Detail["candidateProperties"][number];
type ScheduleItem = NonNullable<Detail["scheduleItems"]>[number];
type Alternative = Detail["alternatives"][number];
type TimedVisit = { itemId: number; name: string; startAt: string };

function checkText(value: string): string {
  return value === "PASSED" ? "통과" : "확인 필요";
}

const SUBMITTABLE = ["FINAL_CONFIRMATION_REQUIRED", "APPLYING"];

function useRefreshAll() {
  const queryClient = useQueryClient();
  return () => invalidateVisitSchedule(queryClient);
}

/**
 * 변경 신청은 승인 전까지 확정 일정을 옮기지 않으므로 펼쳐 둔 홈 캘린더 쪽은 다시 받지 않는다.
 * 조율 상태(재승인 필요)는 바뀌므로 방문 화면과 홈 요약은 다시 받는다.
 */
function useRefreshWithoutCalendar() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: visitKeys.all }),
      queryClient.invalidateQueries({ queryKey: ["home", "summary"] }),
      queryClient.invalidateQueries({ queryKey: ["home", "overview"] }),
    ]);
}

export function RequestFailure({ error }: { error: unknown }) {
  const quota = describeRequestQuota(error);
  const rules = violatedRuleCodes(error);
  return (
    <FormAlert>
      {quota ?? describeVisitError(error, "신청을 처리하지 못했습니다. 다시 시도해 주세요.")}
      {rules.length > 0 ? (
        <span className="mt-1 block">
          {rules.map((rule) => (
            <span key={rule} className="block">
              {REQUEST_RULE_LABEL[rule] ?? rule}
            </span>
          ))}
        </span>
      ) : null}
    </FormAlert>
  );
}

export function RequestStatusBadge({ status }: { status: string }) {
  return (
    <Badge tone={REQUEST_STATUS_TONE[status] ?? "gray"}>
      {REQUEST_STATUS_LABEL[status] ?? status}
    </Badge>
  );
}

export function WithdrawButton({ request }: { request: RequestListItem }) {
  const queryClient = useQueryClient();
  const refresh = useRefreshAll();
  const { isReadOnly, role } = useOfficeAccess();
  const [error, setError] = useState<string>();
  const mutation = useMutation({
    mutationFn: () => withdrawVisitRequest(request.requestId, request.version ?? 1),
    onSuccess: async (withdrawn) => {
      setError(undefined);
      const key = requestKeys.requests(withdrawn.coordinationId);
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      queryClient.setQueryData<{ items: RequestListItem[] }>(
        key,
        (current) =>
          current && {
            ...current,
            items: current.items.map((item) =>
              item.requestId === withdrawn.requestId && (item.version ?? 0) <= withdrawn.version
                ? {
                    ...item,
                    status: withdrawn.status,
                    statusReason: withdrawn.statusReason,
                    closedAt: withdrawn.closedAt,
                    version: withdrawn.version,
                  }
                : item,
            ),
          },
      );
      await refresh();
    },
    onError: async (caught) => {
      setError(describeVisitError(caught, "신청을 철회하지 못했습니다."));
      await refresh();
    },
  });
  if (request.status !== "PENDING" || role === "DEPUTY") return null;
  return (
    <span className="flex flex-col items-start gap-1">
      <Button
        guardDoubleClick
        variant="ghost"
        size="sm"
        disabled={isReadOnly}
        isLoading={mutation.isPending}
        aria-label={`신청 ${request.requestId} 철회`}
        onClick={() => mutation.mutate()}
      >
        신청 철회
      </Button>
      {error ? (
        <span role="alert" className="text-caption text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}

function CandidateRequests({
  detail,
  candidate,
  requests,
  suggestedStartAt,
}: {
  detail: Detail;
  candidate: Candidate;
  requests: RequestListItem[];
  suggestedStartAt?: string;
}) {
  const refresh = useRefreshAll();
  const { role, isReadOnly } = useOfficeAccess();
  const [isOpen, setIsOpen] = useState(false);
  const [submittedRequest, setSubmittedRequest] =
    useState<Pick<RequestListItem, "requestId" | "status">>();
  const mutation = useMutation({
    mutationFn: (body: RequestBody) =>
      createVisitRequest(detail.coordinationId, {
        candidatePropertyId: candidate.candidatePropertyId,
        ...body,
      }),
    onSuccess: async (submitted) => {
      setIsOpen(false);
      setSubmittedRequest({ requestId: submitted.requestId, status: submitted.status });
      await refresh();
    },
  });
  const own = requests.filter((item) => item.candidatePropertyId === candidate.candidatePropertyId);
  const submittedRequestStatus =
    own.find((item) => item.requestId === submittedRequest?.requestId)?.status ??
    submittedRequest?.status;
  const submittedRequestIsPending = submittedRequestStatus === "PENDING";
  const state = candidate.grantState;
  let blocked: string | undefined;
  const hasScheduledItem = (detail.scheduleItems ?? []).some(
    (item) =>
      item.candidatePropertyId === candidate.candidatePropertyId && item.result === "SCHEDULED",
  );
  if (isListingClosed(candidate)) {
    blocked = LISTING_CLOSED_NOTICE;
  } else if (hasScheduledItem) {
    blocked =
      "이미 확정된 방문입니다. 시각을 바꾸려면 아래 확정 방문 변경과 재승인에서 변경 신청을 내 주세요.";
  } else if (role === "DEPUTY")
    blocked = "방문 신청은 대표 또는 권한이 있는 직원만 낼 수 있습니다.";
  else if (candidate.crossOffice && state !== "ACTIVE") {
    blocked = "허용이 회수되었거나 만료되어 신청할 수 없습니다. 허용한 사무소에 문의해 주세요.";
  } else if (!SUBMITTABLE.includes(detail.status)) {
    blocked = "지금 조율 상태에서는 새 신청을 낼 수 없습니다.";
  }
  const hasActive =
    submittedRequestIsPending || own.some((item) => ACTIVE_REQUEST_STATUSES.includes(item.status));
  return (
    <li className="flex flex-col gap-2 border-b border-line py-3">
      <span className="flex flex-wrap items-center gap-2 text-body font-semibold text-ink">
        {candidate.propertyName}
        {candidate.crossOffice ? (
          <Badge tone="teal">{`${candidate.ownerOfficeName}의 매물`}</Badge>
        ) : null}
        {candidate.crossOffice && candidate.grantId ? (
          <span className="text-caption font-normal text-ink-2">
            허용한 사무소 {candidate.ownerOfficeName}
          </span>
        ) : null}
        {isListingClosed(candidate) ? <ListingClosedBadge /> : null}
      </span>
      {hasScheduledItem ? (
        <span className="text-caption text-ink-2">확정된 방문</span>
      ) : candidate.applicableSlots.length > 0 ? (
        <span className="text-caption text-ink-2">
          신청 가능 구간 {candidate.applicableSlots.length}개
        </span>
      ) : null}
      {candidate.applicableSlots.length === 0 && !blocked && !hasActive ? (
        <span className="text-caption text-ink-2">
          신청 가능 구간 0개:{" "}
          {!detail.customerRespondedAt
            ? "고객이 가능한 시간을 아직 제출하지 않았습니다."
            : candidate.approvalId === null || candidate.approvalId === undefined
              ? "이 매물의 승인자 출입승인이 없습니다."
              : "고객 가능 시간과 승인자 조건이 겹치는 구간이 없습니다. 승인자 조건이나 고객 가능 시간을 확인해 주세요."}
        </span>
      ) : null}
      {own.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {own.map((item) => (
            <li key={item.requestId} className="flex flex-wrap items-center gap-2 text-caption">
              <RequestStatusBadge status={item.status} />
              <span className="text-ink">
                {formatSeoulDateTime(item.requestedStartAt)} ~{" "}
                {formatSeoulDateTime(item.requestedEndAt)}
              </span>
              {item.requestKind === "CHANGE" ? (
                <span className="text-ink-2">{REQUEST_KIND_LABEL.CHANGE}</span>
              ) : null}
              <WithdrawButton request={item} />
            </li>
          ))}
        </ul>
      ) : null}
      {submittedRequestIsPending ? (
        <FormNotice>
          방문 신청을 제출했습니다. 승인자가 신청을 비교해 선택할 때까지 기다려 주세요.
        </FormNotice>
      ) : null}
      {isOpen ? (
        <RequestForm
          slots={candidate.applicableSlots}
          defaultDurationMinutes={candidate.visitDurationMinutes}
          suggestedStartAt={suggestedStartAt}
          submitLabel="방문 신청 제출"
          isPending={mutation.isPending}
          feedback={mutation.isError ? <RequestFailure error={mutation.error} /> : undefined}
          onSubmit={(body) => mutation.mutate(body)}
          onCancel={() => setIsOpen(false)}
        />
      ) : blocked ? (
        <p className="text-caption text-ink-2">{blocked}</p>
      ) : (
        <Button
          size="sm"
          variant="outlined"
          disabled={isReadOnly || hasActive}
          onClick={() => {
            mutation.reset();
            setSubmittedRequest(undefined);
            setIsOpen(true);
          }}
        >
          {hasActive ? "신청 진행 중" : "방문 신청"}
        </Button>
      )}
    </li>
  );
}

export function RequestsSection({
  detail,
  suggestedStarts = {},
}: {
  detail: Detail;
  suggestedStarts?: Record<number, string>;
}) {
  const query = useVisitRequests(detail.coordinationId);
  const candidates = detail.candidateProperties.filter((item) => item.skipped !== true);
  return (
    <section id="requests" className="flex flex-col gap-3" aria-labelledby="requests-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="requests-title" className="text-h3 font-semibold text-ink">
          방문 신청
        </h2>
        <Link
          href={`/coordinations/${detail.coordinationId}/requests`}
          className="text-caption font-semibold text-primary hover:underline"
        >
          신청 현황과 알림
        </Link>
      </div>
      <p className="text-caption text-ink-2">
        신청은 고객 가능 시간과 승인자 조건이 맞는 구간에서만 낼 수 있고 승인자의 시간표 전체는
        보이지 않습니다. 신청 구간을 누르면 일정 구성의 방문 소요시간만큼만 채워지며, 같은 조율의
        다른 매물과 겹치면 확정할 때 재검증에 실패합니다. {REQUEST_NOT_RESERVATION_NOTICE}
      </p>
      {query.isError ? (
        <FormAlert>신청 목록을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.</FormAlert>
      ) : null}
      <ul className="flex flex-col">
        {candidates.map((candidate) => (
          <CandidateRequests
            key={candidate.candidatePropertyId}
            detail={detail}
            candidate={candidate}
            requests={query.data?.items ?? []}
            suggestedStartAt={
              suggestedStarts[candidate.candidatePropertyId] ??
              candidate.suggestedStartAt ??
              undefined
            }
          />
        ))}
      </ul>
    </section>
  );
}

function ChangeItem({
  detail,
  item,
  scheduled,
  isOpen,
  onOpen,
  onClose,
  onExclude,
  isHidden = false,
  onKeep,
}: {
  detail: Detail;
  item: ScheduleItem;

  scheduled: TimedVisit[];
  isOpen: boolean;
  onOpen: (itemId: number, focus?: boolean) => void;
  onClose: () => void;
  onExclude?: (itemId: number) => void;
  /** 확정 화면에서 지금 처리할 일이 없는 방문은 접어 둔다. 상태를 잃지 않도록 화면에서만 숨긴다. */
  isHidden?: boolean;
  /** 신청 결과 안내가 숨겨지지 않도록 부모에게 이 방문을 계속 보여 달라고 알린다. */
  onKeep?: () => void;
}) {
  const refresh = useRefreshWithoutCalendar();
  const { role, isReadOnly } = useOfficeAccess();
  const [notice, setNotice] = useState<string>();
  const slots = useChangeSlots(detail.coordinationId, item.itemId, isOpen);
  const candidate = detail.candidateProperties.find(
    (entry) => entry.candidatePropertyId === item.candidatePropertyId,
  );
  const mutation = useMutation({
    mutationFn: (body: RequestBody) => createChangeRequest(item.itemId, body),
    onSuccess: async () => {
      onKeep?.();
      onClose();
      setNotice(
        "변경 신청을 올렸습니다. 승인자가 재승인하기 전에는 기존 확정이 유지되고 시스템이 방문을 옮기지 않습니다.",
      );
      await refresh();
    },
    onError: () => {
      onKeep?.();
      return refresh();
    },
  });
  const alternatives = detail.alternatives.filter((entry) => entry.scheduleItemId === item.itemId);
  const isAffected = item.state === "RESCHEDULE_REQUIRED";
  const canChange = item.result === "SCHEDULED" && role !== "DEPUTY";
  const canReviewConflict =
    canChange &&
    !isReadOnly &&
    detail.status !== "CANCELLED" &&
    item.scheduledStartAt !== null &&
    (isAffected ||
      item.travelFeasibleToNext === false ||
      violatedRuleCodes(mutation.error).includes("TRAVEL_CONFLICT"));
  const currentDate = item.scheduledStartAt ? kstParts(item.scheduledStartAt).date : null;
  const groups = [
    {
      heading: "같은 날짜의 다른 시간",
      options: alternatives.filter((entry) => kstParts(entry.startAt).date === currentDate),
    },
    {
      heading: "다른 날짜",
      options: alternatives.filter((entry) => kstParts(entry.startAt).date !== currentDate),
    },
  ];
  const index = scheduled.findIndex((entry) => entry.itemId === item.itemId);
  const nextVisit = index < 0 ? undefined : scheduled[index + 1];
  const changeSlots =
    slots.data?.candidateProperties.find(
      (entry) => entry.candidatePropertyId === item.candidatePropertyId,
    )?.applicableSlots ?? [];
  return (
    <li
      id={`change-visit-${item.itemId}`}
      aria-label={candidate?.propertyName}
      tabIndex={-1}
      hidden={isHidden}
      className={isHidden ? undefined : "flex flex-col gap-2 border-b border-line py-3"}
    >
      <span className="flex flex-wrap items-center gap-2 text-body text-ink">
        <span className="font-semibold">{candidate?.propertyName ?? ""}</span>
        <span className="text-caption text-ink-2">
          {item.scheduledStartAt ? formatSeoulDateTime(item.scheduledStartAt) : "시각 미정"}
        </span>
        <Badge tone={isAffected ? "red" : "gray"}>{labelOf(ITEM_RESULT_LABEL, item.result)}</Badge>
        <Badge tone={isAffected ? "red" : "green"} statusGroup={isAffected ? "warning" : "success"}>
          {isAffected ? "변경 필요" : "영향 없이 고정"}
        </Badge>
        {candidate && isListingClosed(candidate) ? <ListingClosedBadge /> : null}
        {item.travelFeasibleToNext === false ? (
          <span className="text-caption text-danger">다음 방문까지 이동이 어렵습니다.</span>
        ) : null}
      </span>
      {candidate ? <ListingClosedNotice candidate={candidate} /> : null}
      {isAffected && alternatives.length === 0 ? (
        <p className="text-caption text-ink-2">
          대안이 없어 변경이 필요하다는 알림을 보냈습니다. 이 매물을 이번 조율에서 제외하려면 방문
          결과를 취소로 기록해 주세요.
        </p>
      ) : null}
      {groups.map(({ heading, options }) =>
        options.length > 0 ? (
          <div key={heading} className="flex flex-col gap-2">
            <h3 className="text-caption font-semibold text-ink">{heading}</h3>
            <ul className="flex flex-col gap-2">
              {options.map((entry) => (
                <AlternativeRow
                  key={`${entry.scheduleItemId}-${entry.startAt}`}
                  entry={entry}
                  propertyName={candidate?.propertyName}
                  disabled={!canChange || isReadOnly}
                  onChoose={() =>
                    mutation.mutate({
                      requestedStartAt: entry.startAt,
                      requestedEndAt: entry.endAt,
                      expectedDurationMinutes: minutesBetween(entry.startAt, entry.endAt),
                      partySize: null,
                      requestNote: null,
                    })
                  }
                  isPending={mutation.isPending}
                />
              ))}
            </ul>
          </div>
        ) : null,
      )}
      {canReviewConflict ? (
        <div className="flex flex-col gap-2 rounded-control border border-line p-3">
          {scheduled.length > 1 ? (
            <VisitOrderReview scheduled={scheduled} alternatives={alternatives} />
          ) : null}
          <div className="flex flex-wrap gap-2">
            {nextVisit && kstParts(nextVisit.startAt).date === currentDate ? (
              <Button size="sm" variant="outlined" onClick={() => onOpen(nextVisit.itemId, true)}>
                {nextVisit.name} 변경 구간 확인
              </Button>
            ) : null}
            {onExclude && hasNotStarted(item.scheduledStartAt) ? (
              <Button
                size="sm"
                variant="outlined"
                aria-label={candidate ? `${candidate.propertyName} 이 방문 제외` : undefined}
                onClick={() => onExclude(item.itemId)}
              >
                이 방문 제외
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {notice ? <FormNotice>{notice}</FormNotice> : null}
      {mutation.isError && !isOpen ? <RequestFailure error={mutation.error} /> : null}
      {isOpen && canChange && !isReadOnly ? (
        changeSlots.length > 0 ? (
          <RequestForm
            slots={changeSlots}
            defaultDurationMinutes={candidate?.visitDurationMinutes}
            submitLabel="변경 신청 제출"
            isPending={mutation.isPending}
            submitDisabled={slots.isFetching || slots.isError}
            feedback={
              <>
                {slots.isError ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <FormAlert>현재 구간을 확인하지 못했습니다.</FormAlert>
                    <Button size="sm" variant="outlined" onClick={() => void slots.refetch()}>
                      변경 구간 다시 확인
                    </Button>
                  </div>
                ) : null}
                {mutation.isError ? <RequestFailure error={mutation.error} /> : null}
              </>
            }
            onSubmit={(body) => mutation.mutate(body)}
            onCancel={onClose}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {slots.isFetching ? (
              <p role="status" className="text-caption text-ink-2">
                변경 가능한 구간을 불러오는 중입니다.
              </p>
            ) : slots.isError ? (
              <FormAlert>변경 가능한 구간을 불러오지 못했습니다.</FormAlert>
            ) : (
              <p role="status" className="text-caption text-ink-2">
                지금 신청할 수 있는 구간이 없습니다.
              </p>
            )}
            <Button size="sm" variant="outlined" onClick={onClose}>
              닫기
            </Button>
          </div>
        )
      ) : canChange ? (
        <Button
          size="sm"
          variant="outlined"
          disabled={isReadOnly}
          onClick={() => {
            mutation.reset();
            setNotice(undefined);
            onOpen(item.itemId);
          }}
        >
          직접 구간 골라 변경 신청
        </Button>
      ) : null}
    </li>
  );
}

function AlternativeRow({
  entry,
  propertyName,
  disabled,
  isPending,
  onChoose,
}: {
  entry: Alternative;
  propertyName?: string;
  disabled: boolean;
  isPending: boolean;
  onChoose: () => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-control bg-primary-soft px-3 py-2">
      <span className="text-caption text-ink">
        변경안 {formatSeoulDateTime(entry.startAt)} ~ {formatSeoulDateTime(entry.endAt)}
        <span className="block text-ink-2">
          고객 {checkText(entry.checks.customer)} · 중개사 {checkText(entry.checks.broker)} · 승인자
          조건 {checkText(entry.checks.approverCondition)} · 확정 방문{" "}
          {checkText(entry.checks.confirmedVisits)} · 이동 {checkText(entry.checks.travel)}
        </span>
      </span>
      <Button
        size="sm"
        aria-label={propertyName ? `${propertyName} 이 변경안으로 재승인 요청` : undefined}
        disabled={disabled || !allChecksPassed(entry)}
        isLoading={isPending}
        onClick={onChoose}
      >
        이 변경안으로 재승인 요청
      </Button>
    </li>
  );
}

function allChecksPassed(entry: Alternative) {
  return Object.values(entry.checks).every((check) => check === "PASSED");
}

function sortByStart(left: TimedVisit, right: TimedVisit) {
  return Date.parse(left.startAt) - Date.parse(right.startAt);
}

function VisitOrderReview({
  scheduled,
  alternatives,
}: {
  scheduled: TimedVisit[];
  alternatives: Alternative[];
}) {
  const options = alternatives.filter(allChecksPassed);
  const [expanded, setExpanded] = useState(false);
  return (
    <details
      className="text-caption text-ink-2"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary className="cursor-pointer font-semibold text-ink">방문 순서 검토</summary>
      {expanded ? (
        <>
          <p className="mt-2">
            방문 시각을 기준으로 순서를 비교합니다. 여기서는 일정을 저장하지 않습니다. 다음 방문의
            변경 구간은 현재 확정 일정 기준입니다. 변경은 해당 승인자의 재승인과 최신 조건·충돌
            확인을 거쳐 반영됩니다.
          </p>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            {scheduled.map(({ itemId, name, startAt }) => (
              <li key={itemId}>
                {name} · {formatSeoulDateTime(startAt)}
              </li>
            ))}
          </ol>
          {options.length > 0 ? (
            <ul className="mt-2 space-y-1">
              {options.map(({ scheduleItemId, startAt }, optionIndex) => {
                const order = scheduled
                  .map((visit) => (visit.itemId === scheduleItemId ? { ...visit, startAt } : visit))
                  .sort(sortByStart)
                  .map(({ name }) => name)
                  .join(" → ");
                return (
                  <li key={`${scheduleItemId}-${optionIndex}-${startAt}`}>
                    {formatSeoulDateTime(startAt)} 선택 시 · {order}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </>
      ) : null}
    </details>
  );
}

export function ChangeSection({
  detail,
  onExcludeVisit,
  requestedItemId,
  onCloseRequestedItem,
  compact = false,
  className = "flex flex-col gap-3",
}: {
  detail: Detail;
  onExcludeVisit?: (itemId: number) => void;
  requestedItemId?: number;
  onCloseRequestedItem?: () => void;
  /** 확정 화면에서는 변경 신청을 연 방문이나 영향받는 방문만 보인다. 나머지는 매물 카드의 변경 신청으로 연다. */
  compact?: boolean;
  /** 영역 틀. 상세 화면은 카드 규격을 넘긴다. */
  className?: string;
}) {
  const [openItemIds, setOpenItemIds] = useState<ReadonlySet<number>>(() => new Set());
  const [keptItemIds, setKeptItemIds] = useState<ReadonlySet<number>>(() => new Set());
  useEffect(() => {
    if (requestedItemId === undefined) return;
    const row = document.getElementById(`change-visit-${requestedItemId}`);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  }, [requestedItemId]);
  const items = detail.scheduleItems ?? [];
  const scheduled = items
    .flatMap(({ itemId, candidatePropertyId, result, scheduledStartAt }) => {
      const candidate = detail.candidateProperties.find(
        (entry) => entry.candidatePropertyId === candidatePropertyId,
      );
      return result === "SCHEDULED" && scheduledStartAt && candidate
        ? [{ itemId, name: candidate.propertyName, startAt: scheduledStartAt }]
        : [];
    })
    .sort(sortByStart);
  if (items.length === 0) return null;
  const isVisible = (item: ScheduleItem) =>
    !compact ||
    requestedItemId === item.itemId ||
    openItemIds.has(item.itemId) ||
    keptItemIds.has(item.itemId) ||
    item.state === "RESCHEDULE_REQUIRED" ||
    item.travelFeasibleToNext === false ||
    detail.alternatives.some((entry) => entry.scheduleItemId === item.itemId);
  // 보일 방문이 없으면 빈 카드가 남지 않도록 아무것도 그리지 않는다. 열어 둔·고정한 방문 기록은 이 컴포넌트 상태에 남는다.
  if (!items.some(isVisible)) return null;

  function open(itemId: number, focus = false) {
    setOpenItemIds((current) => new Set(current).add(itemId));
    if (focus) document.getElementById(`change-visit-${itemId}`)?.focus();
  }

  function close(itemId: number) {
    if (itemId === requestedItemId) onCloseRequestedItem?.();
    setOpenItemIds((current) => {
      const remaining = new Set(current);
      remaining.delete(itemId);
      return remaining;
    });
  }
  return (
    <section className={className} aria-labelledby="change-title">
      <h2 id="change-title" className="text-h3 font-semibold text-ink">
        확정 방문 변경과 재승인
      </h2>
      <p className="text-caption text-ink-2">
        영향이 없는 확정 방문은 시각이 고정됩니다. 변경이 필요한 방문만 변경안을 고르고 해당 매물
        승인자의 재승인을 받습니다. 재승인을 받기 전에는 기존 확정이 유지되며 시스템이 임의로 방문을
        옮기지 않습니다. 승인자는 변경 신청을 선택하는 것으로 응답하고 별도 거절 버튼은 없습니다.
      </p>
      <ul className="flex flex-col">
        {items.map((item) => (
          <ChangeItem
            key={item.itemId}
            detail={detail}
            item={item}
            scheduled={scheduled}
            isOpen={requestedItemId === item.itemId || openItemIds.has(item.itemId)}
            onOpen={open}
            onClose={() => close(item.itemId)}
            onExclude={onExcludeVisit}
            isHidden={!isVisible(item)}
            onKeep={() => setKeptItemIds((current) => new Set(current).add(item.itemId))}
          />
        ))}
      </ul>
    </section>
  );
}

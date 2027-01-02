"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { DetailList } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { FieldLabel } from "@/shared/components/ui/field-label";
import { isApiCode } from "@/shared/lib/api-messages";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { settleFocus } from "@/shared/lib/settle-focus";
import { isWriteOutcomeUnknown, withWriteReference } from "@/shared/lib/write-outcome";
import { useApprovedMembers } from "@/shared/session/assignable-members";
import { cancelExport, retryExport } from "../api/export-options.api";
import type { ExportSummary } from "../api/export-options.api";
import { useExportEvents, useExportRestricted } from "../hooks/export-options";
import { exportKeys, exportStatusOf, useExportScope } from "../hooks/support-queries";
import type { ExportStatus } from "../hooks/support-queries";
import {
  ALL_PERIOD,
  EXPORT_OPTION_COPY as COPY,
  exportEventLabel,
  lastMonthPeriod,
  lastQuarterPeriod,
} from "../model/export-options";
import type { ExportPeriod } from "../model/export-options";
import { describeMigrationError } from "../model/messages";

export function ExportOverview({
  summary,
  isOwner,
  hasSchedule,
}: {
  summary: ExportSummary;
  isOwner: boolean;
  hasSchedule: boolean;
}) {
  return (
    <section aria-labelledby="export-overview" className="flex flex-col gap-4">
      <h2 id="export-overview" className="text-h3 font-semibold text-ink">
        {COPY.overviewTitle}
      </h2>
      <DetailList
        items={[
          {
            label: COPY.lastCompleted,
            value: summary.lastCompletedAt
              ? formatSeoulDateTime(summary.lastCompletedAt)
              : COPY.neverCompleted,
          },
          { label: COPY.inProgress, value: COPY.inProgressCount(summary.inProgress) },
          {
            label: COPY.receivers,
            value: isOwner ? COPY.receiversOwner : COPY.receiversStaff,
          },
          ...(isOwner
            ? [
                {
                  label: COPY.identity,
                  value: hasSchedule ? COPY.identityOwnerWithSchedule : COPY.identityOwner,
                },
              ]
            : []),
          { label: COPY.retention, value: COPY.retentionValue },
        ]}
      />
    </section>
  );
}

export function ExportPeriodFields({
  period,
  onChange,
  error,
}: {
  period: ExportPeriod;
  onChange: (period: ExportPeriod) => void;
  error: string | undefined;
}) {
  const presets = [
    { label: COPY.lastMonth, pick: () => lastMonthPeriod(new Date()) },
    { label: COPY.lastQuarter, pick: () => lastQuarterPeriod(new Date()) },
    { label: COPY.allPeriod, pick: () => ALL_PERIOD },
  ];
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <FieldLabel as="legend">{COPY.periodLegend}</FieldLabel>
      <div className="flex flex-wrap gap-2">
        {presets.map((preset) => (
          <Button
            key={preset.label}
            variant="outlined"
            size="sm"
            onClick={() => onChange(preset.pick())}
          >
            {preset.label}
          </Button>
        ))}
      </div>
      <div className="grid gap-4 sm:max-w-[480px] sm:grid-cols-2">
        <DateTimeField
          kind="date"
          label={COPY.periodFrom}
          value={period.from}
          onValueChange={(from) => onChange({ ...period, from })}
        />
        <DateTimeField
          kind="date"
          label={COPY.periodTo}
          value={period.to}
          onValueChange={(to) => onChange({ ...period, to })}
          error={error}
        />
      </div>
      <p className="text-caption text-ink-2">{COPY.periodHint}</p>
    </fieldset>
  );
}

/** 만드는 중이면 취소, 실패했거나 취소했으면 다시 만들기. 가능한지는 서버가 준 값으로만 정한다. */
export function ExportActions({
  item,
  onRetried,
}: {
  item: ExportStatus;
  onRetried: (exportId: number) => void;
}) {
  const queryClient = useQueryClient();
  const isRestricted = useExportRestricted();
  const containerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string>();
  const detailKey = [...exportKeys.detail(item.exportId), ...useExportScope()];

  const cancel = useMutation({
    mutationFn: () => cancelExport(item.exportId),
    onMutate: () => {
      setError(undefined);
      // 취소 전에 떠난 상태 조회가 늦게 도착해 취소한 화면을 되돌리지 않게 한다.
      return queryClient.cancelQueries({ queryKey: detailKey });
    },
    onSuccess: (result) => {
      queryClient.setQueryData(detailKey, exportStatusOf(result));
      settleFocus({ fallbacks: [() => containerRef.current?.querySelector("button")] });
      return queryClient.invalidateQueries({ queryKey: exportKeys.summary });
    },
    onError: (caught) => {
      setError(
        isApiCode(caught, "INVALID_TRANSITION")
          ? COPY.cancelTooLate
          : isWriteOutcomeUnknown(caught)
            ? withWriteReference(COPY.cancelUnknown, caught)
            : describeMigrationError(caught, "취소하지 못했습니다."),
      );
      void queryClient.invalidateQueries({ queryKey: detailKey });
    },
  });

  const retry = useMutation({
    mutationFn: () => retryExport(item.exportId),
    onMutate: () => setError(undefined),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: exportKeys.lists });
      void queryClient.invalidateQueries({ queryKey: exportKeys.summary });
      onRetried(created.exportId);
    },
    onError: (caught) => {
      const isUnavailable = isApiCode(caught, "INVALID_TRANSITION");
      setError(
        isUnavailable
          ? COPY.retryUnavailable
          : isWriteOutcomeUnknown(caught)
            ? withWriteReference(COPY.retryUnknown, caught)
            : describeMigrationError(caught, "다시 만들지 못했습니다."),
      );
      if (isUnavailable) void queryClient.invalidateQueries({ queryKey: detailKey });
    },
  });

  return (
    <div ref={containerRef} className="flex flex-col gap-3 empty:hidden">
      {error ? <FormAlert>{error}</FormAlert> : null}
      {item.cancellable ? (
        <div>
          <Button
            variant="outlined"
            guardDoubleClick
            isLoading={cancel.isPending}
            onClick={() => cancel.mutate()}
          >
            {COPY.cancel}
          </Button>
        </div>
      ) : null}
      {item.retryable ? (
        <div>
          <Button
            variant="outlined"
            guardDoubleClick
            disabled={isRestricted}
            isLoading={retry.isPending}
            onClick={() => retry.mutate()}
          >
            {COPY.retry}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function EventList({ exportId }: { exportId: number }) {
  const query = useExportEvents(exportId);
  const members = useApprovedMembers();
  if (query.isPending) return <p role="status">처리 기록을 불러오는 중입니다.</p>;
  if (query.isError) {
    return (
      <div className="flex flex-col items-start gap-2">
        <FormAlert>
          {describeMigrationError(query.error, "처리 기록을 불러오지 못했습니다.")}
        </FormAlert>
        <Button variant="outlined" size="sm" onClick={() => void query.refetch()}>
          다시 시도
        </Button>
      </div>
    );
  }
  if (query.data.items.length === 0) {
    return <p className="text-caption text-ink-2">{COPY.eventsEmpty}</p>;
  }
  function actorName(membershipId: number | null | undefined) {
    if (membershipId === null || membershipId === undefined) return COPY.systemActor;
    return (
      members.data?.find((member) => member.membershipId === membershipId)?.displayName ??
      COPY.unknownActor
    );
  }
  return (
    <ul aria-label={COPY.eventsTitle} className="flex flex-col gap-2">
      {query.data.items.map((event, index) => (
        <li
          key={`${event.occurredAt}-${event.action}-${index}`}
          className="flex flex-wrap gap-x-3 text-caption text-ink"
        >
          <span className="text-ink-2">{formatSeoulDateTime(event.occurredAt)}</span>
          <span className="font-semibold">{exportEventLabel(event.action)}</span>
          <span className="min-w-0 break-words">{actorName(event.actorMembershipId)}</span>
        </li>
      ))}
    </ul>
  );
}

/** 누가 요청하고 내려받기 주소를 받았는지. 대표에게만 보인다. */
export function ExportEvents({ exportId }: { exportId: number }) {
  const [isOpen, setIsOpen] = useState(false);
  const listId = useId();
  return (
    <div className="flex flex-col items-start gap-3">
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        onClick={() => setIsOpen((current) => !current)}
      >
        {isOpen ? COPY.eventsClose : COPY.eventsOpen}
      </Button>
      {isOpen ? (
        <div id={listId} className="min-w-0">
          <EventList exportId={exportId} />
        </div>
      ) : null}
    </div>
  );
}

"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { ApiError } from "@/shared/api/client";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { DetailList, StatusBadge } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { FieldLabel } from "@/shared/components/ui/field-label";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { Checkbox, RadioGroup } from "@/shared/components/ui/select-field";
import { fieldErrorMap, isApiCode } from "@/shared/lib/api-messages";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { settleFocus } from "@/shared/lib/settle-focus";
import { isWriteOutcomeUnknown, withWriteReference } from "@/shared/lib/write-outcome";
import { useApprovedMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { createExport } from "../api/export.api";
import { retryExport, saveExportSchedule } from "../api/export-options.api";
import type {
  ExportSchedule,
  ExportScheduleInput,
  ExportScheduleRun,
} from "../api/export-options.api";
import { useExportRestricted, useExportSchedule } from "../hooks/export-options";
import { exportKeys } from "../hooks/support-queries";
import { EXPORT_OPTION_COPY, exportTablesText } from "../model/export-options";
import {
  EXPORT_FREQUENCIES,
  EXPORT_SCHEDULE_COPY as COPY,
  exportScheduleStateText,
} from "../model/export-schedule";
import { EXPORT_STATUS } from "../model/labels";
import { describeMigrationError } from "../model/messages";

type Table = { code: string; label: string };

/** 결과를 모르는 저장 뒤에 읽은 예약이, 보낸 내용대로 새로 바뀌었는지. 바뀌지 않았으면 저장됐다고 하지 않는다. */
function isApplied(base: ExportSchedule, latest: ExportSchedule, input: ExportScheduleInput) {
  if (!latest.saved || latest.version === base.version) return false;
  if (latest.enabled !== input.enabled) return false;
  if (!input.enabled) return true;
  return (
    latest.frequency === input.frequency &&
    [...latest.tables].sort().join() === [...input.tables].sort().join()
  );
}

function ScheduleForm({
  schedule,
  tables,
  isSaving,
  isDisabled,
  onSave,
  onClose,
}: {
  schedule: ExportSchedule;
  tables: Table[];
  isSaving: boolean;
  /** 고치는 사이 읽기 전용으로 바뀌면 저장을 막는다. */
  isDisabled: boolean;
  onSave: (input: ExportScheduleInput) => void;
  onClose: () => void;
}) {
  const [frequency, setFrequency] = useState(schedule.frequency ?? "MONTHLY");
  const [selected, setSelected] = useState<string[]>(schedule.tables);
  const [tableError, setTableError] = useState<string>();

  function submit() {
    if (selected.length === 0) {
      setTableError(COPY.tablesRequired);
      return;
    }
    onSave({ enabled: true, frequency, tables: selected });
  }

  return (
    <div role="group" aria-label={COPY.create} className="flex flex-col gap-5">
      <RadioGroup
        legend={COPY.frequency}
        name="export-frequency"
        value={frequency}
        onValueChange={setFrequency}
        options={[...EXPORT_FREQUENCIES]}
      />
      <p className="text-caption text-ink-2">{COPY.timeNote}</p>
      <fieldset className="flex min-w-0 flex-col gap-2">
        <FieldLabel as="legend">{COPY.tables}</FieldLabel>
        <div className="flex flex-wrap gap-4">
          {tables.map((table) => (
            <Checkbox
              key={table.code}
              label={table.label}
              checked={selected.includes(table.code)}
              onCheckedChange={(checked) => {
                setTableError(undefined);
                setSelected((current) =>
                  checked
                    ? [...current, table.code]
                    : current.filter((code) => code !== table.code),
                );
              }}
            />
          ))}
        </div>
        {tableError ? (
          <p role="alert" className="text-caption text-danger">
            {tableError}
          </p>
        ) : null}
      </fieldset>
      <div className="flex flex-wrap gap-3">
        <Button guardDoubleClick disabled={isDisabled} isLoading={isSaving} onClick={submit}>
          {COPY.save}
        </Button>
        <Button variant="cancel" disabled={isSaving} onClick={onClose}>
          {COPY.close}
        </Button>
      </div>
    </div>
  );
}

/** 가장 최근 정기 실행. 실패는 그 건을 다시 만들고, 기한을 놓쳤으면 같은 표로 새로 만든다. */
function LastRun({
  run,
  onSelect,
  onCreated,
}: {
  run: ExportScheduleRun;
  onSelect: (exportId: number) => void;
  onCreated: (exportId: number) => void;
}) {
  const queryClient = useQueryClient();
  const isRestricted = useExportRestricted();
  const [error, setError] = useState<string>();
  const isMissed = run.status === "COMPLETED" && !run.downloadable;
  const recreate = useMutation({
    mutationFn: () =>
      run.retryable
        ? retryExport(run.exportId)
        : createExport({ scope: "TABLES", tables: run.tables }),
    onMutate: () => setError(undefined),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: exportKeys.lists });
      void queryClient.invalidateQueries({ queryKey: exportKeys.summary });
      onCreated(created.exportId);
    },
    onError: (caught) => {
      if (isWriteOutcomeUnknown(caught)) {
        setError(
          withWriteReference(
            run.retryable ? EXPORT_OPTION_COPY.retryUnknown : EXPORT_OPTION_COPY.createUnknown,
            caught,
          ),
        );
        void queryClient.invalidateQueries({ queryKey: exportKeys.lists });
        return;
      }
      setError(describeMigrationError(caught, "다시 만들지 못했습니다."));
      void queryClient.invalidateQueries({ queryKey: exportKeys.schedule });
    },
  });
  const status = EXPORT_STATUS[run.status];

  return (
    <div className="flex flex-col gap-3">
      <DetailList
        items={[
          {
            label: "상태",
            value: isMissed ? (
              <StatusBadge tone="gray" label="파일 삭제됨" />
            ) : (
              <StatusBadge tone={status?.tone ?? "gray"} label={status?.label ?? "확인 필요"} />
            ),
          },
          { label: COPY.tables, value: exportTablesText(run) },
          { label: COPY.scheduledFor, value: formatSeoulDateTime(run.scheduledFor) },
          ...(run.completedAt
            ? [{ label: COPY.completedAt, value: formatSeoulDateTime(run.completedAt) }]
            : []),
          ...(run.downloadable
            ? [{ label: COPY.expiresAt, value: formatSeoulDateTime(run.fileExpiresAt) }]
            : []),
        ]}
      />
      {run.status === "FAILED" ? (
        <FormNotice>{EXPORT_OPTION_COPY.failed(run.failureReason)}</FormNotice>
      ) : null}
      {isMissed ? <FormNotice>{COPY.missed}</FormNotice> : null}
      {error ? <FormAlert>{error}</FormAlert> : null}
      <div className="flex flex-wrap gap-3">
        {run.status === "PENDING" ? (
          <Button variant="outlined" onClick={() => onSelect(run.exportId)}>
            {COPY.openStatus}
          </Button>
        ) : null}
        {run.downloadable ? (
          <Button variant="outlined" onClick={() => onSelect(run.exportId)}>
            {COPY.receive}
          </Button>
        ) : null}
        {run.retryable || isMissed ? (
          <Button
            variant="outlined"
            guardDoubleClick
            disabled={isRestricted}
            isLoading={recreate.isPending}
            onClick={() => recreate.mutate()}
          >
            {COPY.recreate}
          </Button>
        ) : null}
      </div>
      {run.retryable || isMissed ? (
        <p className="text-caption text-ink-2">{COPY.recreateNote}</p>
      ) : null}
    </div>
  );
}

export function ExportSchedulePanel({
  tables,
  onSelect,
  onCreated,
}: {
  /** 내보낼 수 있는 표를 아직 읽지 못했으면 undefined. 이때도 예약을 보고 멈출 수 있다. */
  tables: Table[] | undefined;
  onSelect: (exportId: number) => void;
  onCreated: (exportId: number) => void;
}) {
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const { query, queryKey } = useExportSchedule();
  const schedule = query.data ?? null;
  const members = useApprovedMembers(schedule?.saved === true);
  const titleRef = useRef<HTMLHeadingElement>(null);
  // 고치기·멈추기를 누른 때의 예약. 그 뒤에 새로 읽은 버전으로 저장하면 못 본 변경을 덮어쓰므로 이 버전을 보낸다.
  const [editing, setEditing] = useState<ExportSchedule | null>(null);
  const [stopping, setStopping] = useState<ExportSchedule | null>(null);
  const isUnverified = schedule !== null && query.isError;
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();

  const save = useMutation({
    mutationFn: ({ input, base }: { input: ExportScheduleInput; base: ExportSchedule }) =>
      saveExportSchedule(input, base.saved ? base.version : null),
    onMutate: () => {
      setNotice(undefined);
      setError(undefined);
      // 저장 전에 떠난 조회가 늦게 도착해 저장한 예약을 이전 내용으로 되돌리지 않게 한다.
      return queryClient.cancelQueries({ queryKey: exportKeys.schedule });
    },
    onSuccess: (result) => {
      queryClient.setQueryData(queryKey, result);
      finish(result.enabled);
    },
    onError: async (caught, { input, base }) => {
      const isConflict =
        isApiCode(caught, "VERSION_CONFLICT") || Boolean(fieldErrorMap(caught)["If-Match"]);
      const isUnknown = isWriteOutcomeUnknown(caught);
      if (isConflict || isUnknown) {
        const latest = await query.refetch();
        const now = latest.isError ? null : (latest.data ?? null);
        if (isUnknown && now && isApplied(base, now, input)) {
          finish(input.enabled);
          return;
        }
        // 예약이 그대로일 때만 고르던 내용을 남긴다. 바뀌었거나 읽지 못했으면 지금 예약부터 다시 보게 한다.
        if (now?.version !== base.version) setEditing(null);
        setStopping(null);
        setError(isConflict ? COPY.conflict : withWriteReference(COPY.saveUnknown, caught));
        return;
      }
      setStopping(null);
      setError(
        caught instanceof ApiError && caught.isStepUpRequired
          ? COPY.identityNotDone
          : describeMigrationError(
              caught,
              input.enabled ? "예약을 저장하지 못했습니다." : "예약을 멈추지 못했습니다.",
            ),
      );
      void queryClient.invalidateQueries({ queryKey: exportKeys.schedule });
    },
  });

  function finish(isEnabled: boolean) {
    setNotice(isEnabled ? COPY.saved : COPY.stopped);
    setEditing(null);
    setStopping(null);
    settleFocus({ fallbacks: [() => titleRef.current] });
  }

  async function verify() {
    const latest = await query.refetch();
    if (!latest.isError) setError(undefined);
  }

  function memberName(membershipId: number | null) {
    if (membershipId === null) return null;
    return (
      members.data?.find((member) => member.membershipId === membershipId)?.displayName ??
      COPY.unknownMember
    );
  }

  return (
    <section aria-labelledby="export-schedule" className="flex flex-col gap-4">
      <h2
        id="export-schedule"
        ref={titleRef}
        tabIndex={-1}
        className="text-h3 font-semibold text-ink outline-none"
      >
        {COPY.title}
      </h2>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-caption text-ink-2">
        {COPY.rules.map((rule) => (
          <li key={rule}>{rule}</li>
        ))}
      </ul>
      {schedule === null ? (
        query.isError ? (
          <div className="flex flex-col items-start gap-2">
            <FormAlert>{describeMigrationError(query.error, COPY.loadFailed)}</FormAlert>
            <Button
              variant="outlined"
              size="sm"
              isLoading={query.isFetching}
              onClick={() => void query.refetch()}
            >
              다시 시도
            </Button>
          </div>
        ) : (
          <p role="status" className="text-caption text-ink-2">
            {COPY.loading}
          </p>
        )
      ) : (
        <>
          <DetailList
            items={[
              { label: COPY.state, value: exportScheduleStateText(schedule) },
              ...(schedule.saved
                ? [
                    {
                      label: COPY.nextRun,
                      value: schedule.nextRunAt
                        ? formatSeoulDateTime(schedule.nextRunAt)
                        : COPY.noNextRun,
                    },
                    { label: COPY.tables, value: exportTablesText(schedule) },
                    {
                      label: COPY.scheduledBy,
                      value: members.isPending
                        ? "확인하는 중"
                        : memberName(schedule.scheduledByMembershipId),
                    },
                  ]
                : []),
            ]}
          />
          {isReadOnly ? <FormNotice>{COPY.restricted}</FormNotice> : null}
          {error ? <FormAlert>{error}</FormAlert> : null}
          {isUnverified ? (
            <div className="flex flex-col items-start gap-2">
              <FormNotice>{COPY.unverified}</FormNotice>
              <Button
                variant="outlined"
                size="sm"
                isLoading={query.isFetching}
                onClick={() => void verify()}
              >
                {COPY.verify}
              </Button>
            </div>
          ) : null}
          {notice ? (
            <p role="status" className="text-caption font-semibold text-primary">
              {notice}
            </p>
          ) : null}
          {editing && tables ? (
            <ScheduleForm
              schedule={editing}
              tables={tables}
              isSaving={save.isPending}
              isDisabled={isReadOnly}
              onSave={(input) => save.mutate({ input, base: editing })}
              onClose={() => {
                setEditing(null);
                setError(undefined);
                settleFocus({ fallbacks: [() => titleRef.current] });
              }}
            />
          ) : (
            <div className="flex flex-wrap gap-3">
              <Button
                variant="outlined"
                disabled={isReadOnly || isUnverified || tables === undefined}
                onClick={() => {
                  setNotice(undefined);
                  setError(undefined);
                  setEditing(schedule);
                }}
              >
                {!schedule.saved ? COPY.create : schedule.enabled ? COPY.change : COPY.restart}
              </Button>
              {schedule.enabled ? (
                <Button variant="ghost" onClick={() => setStopping(schedule)}>
                  {COPY.stop}
                </Button>
              ) : null}
            </div>
          )}
          <div className="flex flex-col gap-3">
            <h3 className="text-body font-semibold text-ink">{COPY.lastRun}</h3>
            {schedule.lastRun ? (
              <LastRun
                key={schedule.lastRun.exportId}
                run={schedule.lastRun}
                onSelect={onSelect}
                onCreated={onCreated}
              />
            ) : (
              <p className="text-caption text-ink-2">{COPY.noLastRun}</p>
            )}
          </div>
          <ConfirmDialog
            isOpen={stopping !== null}
            title={COPY.stopTitle}
            message={COPY.stopMessage}
            confirmLabel={COPY.stop}
            isPending={save.isPending}
            guardConfirm
            onConfirm={() => {
              if (!stopping) return;
              save.mutate({
                input: {
                  enabled: false,
                  frequency: stopping.frequency ?? "MONTHLY",
                  tables: stopping.tables,
                },
                base: stopping,
              });
            }}
            onCancel={() => setStopping(null)}
          />
        </>
      )}
    </section>
  );
}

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

function ScheduleForm({
  schedule,
  tables,
  isSaving,
  onSave,
  onClose,
}: {
  schedule: ExportSchedule;
  tables: Table[];
  isSaving: boolean;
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
        <Button guardDoubleClick isLoading={isSaving} onClick={submit}>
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
  tables: Table[];
  onSelect: (exportId: number) => void;
  onCreated: (exportId: number) => void;
}) {
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const { query, queryKey } = useExportSchedule();
  const schedule = query.data ?? null;
  const members = useApprovedMembers(schedule?.saved === true);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();

  const save = useMutation({
    mutationFn: (input: ExportScheduleInput) =>
      saveExportSchedule(input, schedule?.saved ? schedule.version : null),
    onMutate: () => {
      setNotice(undefined);
      setError(undefined);
      // 저장 전에 떠난 조회가 늦게 도착해 저장한 예약을 이전 내용으로 되돌리지 않게 한다.
      return queryClient.cancelQueries({ queryKey: exportKeys.schedule });
    },
    onSuccess: (result) => {
      queryClient.setQueryData(queryKey, result);
      setNotice(result.enabled ? COPY.saved : COPY.stopped);
      setIsEditing(false);
      setIsStopping(false);
      settleFocus({ fallbacks: [() => titleRef.current] });
    },
    onError: (caught, input) => {
      setIsStopping(false);
      const isConflict =
        isApiCode(caught, "VERSION_CONFLICT") || Boolean(fieldErrorMap(caught)["If-Match"]);
      setError(
        isConflict
          ? COPY.conflict
          : caught instanceof ApiError && caught.isStepUpRequired
            ? COPY.identityNotDone
            : isWriteOutcomeUnknown(caught)
              ? withWriteReference(COPY.saveUnknown, caught)
              : describeMigrationError(
                  caught,
                  input.enabled ? "예약을 저장하지 못했습니다." : "예약을 멈추지 못했습니다.",
                ),
      );
      void queryClient.invalidateQueries({ queryKey: exportKeys.schedule });
    },
  });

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
          {notice ? (
            <p role="status" className="text-caption font-semibold text-primary">
              {notice}
            </p>
          ) : null}
          {isEditing ? (
            <ScheduleForm
              schedule={schedule}
              tables={tables}
              isSaving={save.isPending}
              onSave={(input) => save.mutate(input)}
              onClose={() => {
                setIsEditing(false);
                setError(undefined);
                settleFocus({ fallbacks: [() => titleRef.current] });
              }}
            />
          ) : (
            <div className="flex flex-wrap gap-3">
              <Button
                variant="outlined"
                disabled={isReadOnly}
                onClick={() => {
                  setNotice(undefined);
                  setError(undefined);
                  setIsEditing(true);
                }}
              >
                {!schedule.saved ? COPY.create : schedule.enabled ? COPY.change : COPY.restart}
              </Button>
              {schedule.enabled ? (
                <Button variant="ghost" onClick={() => setIsStopping(true)}>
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
            isOpen={isStopping}
            title={COPY.stopTitle}
            message={COPY.stopMessage}
            confirmLabel={COPY.stop}
            isPending={save.isPending}
            guardConfirm
            onConfirm={() =>
              save.mutate({
                enabled: false,
                frequency: schedule.frequency ?? "MONTHLY",
                tables: schedule.tables,
              })
            }
            onCancel={() => setIsStopping(false)}
          />
        </>
      )}
    </section>
  );
}

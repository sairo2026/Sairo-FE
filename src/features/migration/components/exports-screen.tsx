"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { StatusBadge } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { FieldLabel } from "@/shared/components/ui/field-label";
import { SecondaryLink } from "@/shared/components/ui/secondary-link";
import { DataTable } from "@/shared/components/ui/data-table";
import type { PageSize } from "@/shared/components/ui/data-table";
import { PageHeader } from "@/shared/components/ui/page-header";
import { Checkbox, RadioGroup } from "@/shared/components/ui/select-field";
import { DataExportNotice } from "@/shared/legal/data-rights-notices";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { fieldErrorMap } from "@/shared/lib/api-messages";
import { isWriteOutcomeUnknown, withWriteReference } from "@/shared/lib/write-outcome";
import { createExport, fetchExport, updateExportPolicy } from "../api/export.api";
import type { ExportListWire } from "../api/export-options.api";
import type { ExportAllowedTablesResponse } from "@/lib/api/contracts/migration.schema";
import {
  exportKeys,
  useAllowedExportTables,
  useExportScope,
  useExportStatus,
  useExports,
} from "../hooks/support-queries";
import { useExportOptions, useExportRestricted, useExportSchedule } from "../hooks/export-options";
import {
  ALL_PERIOD,
  EXPORT_OPTION_COPY as OPTION_COPY,
  exportPeriodText,
  exportTablesText,
  isPeriodReversed,
} from "../model/export-options";
import { EXPORT_SCHEDULE_COPY as SCHEDULE_COPY } from "../model/export-schedule";
import { EXPORT_STATUS, EXPORT_TABLES } from "../model/labels";
import { describeMigrationError } from "../model/messages";
import { EXPORT_COPY as COPY } from "../model/support-copy";
import { ApiError } from "@/shared/api/client";
import { ExportActions, ExportEvents, ExportOverview, ExportPeriodFields } from "./export-options";
import { ExportSchedulePanel } from "./export-schedule";

type Row = ExportListWire["items"][number];

function ExportStatusBadge({ status }: { status: string }) {
  const item = EXPORT_STATUS[status];
  return <StatusBadge tone={item?.tone ?? "gray"} label={item?.label ?? status} />;
}

const RUNNING_EXPORT_STATUSES = ["PENDING", "PROCESSING"];
const OPTIONS_POLL_INTERVAL_MS = 3000;
/** 서버가 내려받기 주소를 열어 두는 가장 긴 시간 */
const LINK_LIFETIME_MS = 10 * 60_000;

/** 받은 때부터 주소를 쓸 수 있는 시간. PC 시계가 크게 어긋나 있으면 서버가 준 만료 시각 대신 10분으로 본다. */
function linkLifetime(expiresAt: string | null | undefined, receivedAt: number): number {
  const life = expiresAt ? new Date(expiresAt).getTime() - receivedAt : Number.NaN;
  return life > 0 && life < LINK_LIFETIME_MS ? life : LINK_LIFETIME_MS;
}

/** 내려받기 주소. 시간이 지나면 눌러도 받을 수 없는 주소를 남기지 않고 새 주소를 받게 한다. */
function DownloadLink({
  href,
  expiresAt,
  receivedAt,
  isRenewing,
  renewError,
  onRenew,
}: {
  href: string;
  expiresAt: string | null | undefined;
  receivedAt: number;
  isRenewing: boolean;
  renewError: string | undefined;
  onRenew: () => void;
}) {
  const [isExpired, setIsExpired] = useState(false);
  useEffect(() => {
    const endsAt = receivedAt + linkLifetime(expiresAt, receivedAt);
    const check = () => {
      if (new Date().getTime() >= endsAt) setIsExpired(true);
    };
    const timer = setTimeout(check, Math.max(0, endsAt - new Date().getTime()));
    // 절전이나 뒤로 간 탭에서는 타이머가 늦을 수 있어 다시 볼 때 확인한다.
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [expiresAt, receivedAt]);
  if (isExpired) {
    return (
      <div className="flex flex-col items-start gap-2">
        <FormNotice>{COPY.linkExpired}</FormNotice>
        {renewError ? <FormAlert>{renewError}</FormAlert> : null}
        <Button variant="outlined" guardDoubleClick isLoading={isRenewing} onClick={onRenew}>
          {COPY.renewLink}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-caption font-semibold text-primary">{COPY.completed}</p>
      <a
        href={href}
        className="w-fit rounded-control bg-primary px-4 py-2 text-caption font-bold text-white hover:bg-primary-hover active:bg-primary-pressed"
      >
        {COPY.download}
      </a>
      <p className="text-caption text-ink-2">{COPY.downloadNote}</p>
    </div>
  );
}

function ExportStatusPanel({
  exportId,
  hasOptions,
  isOwner,
  onRetried,
}: {
  exportId: number;
  hasOptions: boolean;
  isOwner: boolean;
  onRetried: (exportId: number) => void;
}) {
  const queryClient = useQueryClient();
  const query = useExportStatus(exportId, hasOptions ? OPTIONS_POLL_INTERVAL_MS : undefined);
  const detailKey = [...exportKeys.detail(exportId), ...useExportScope()];
  const status = query.data?.status;
  const isFileExpired = query.error instanceof ApiError && query.error.code === "EXPORT_EXPIRED";
  const needsIdentity = query.error instanceof ApiError && query.error.isStepUpRequired;
  const receive = useMutation({
    mutationFn: () => fetchExport(exportId, { withStepUp: true }),
    onSuccess: (result) => {
      queryClient.setQueryData(detailKey, result);
      void queryClient.invalidateQueries({ queryKey: exportKeys.events(exportId) });
    },
    onError: (caught) => {
      if (caught instanceof ApiError && caught.code === "EXPORT_EXPIRED") {
        void queryClient.invalidateQueries({ queryKey: exportKeys.detail(exportId) });
      }
    },
  });
  const previousStatus = useRef<string | undefined>(undefined);
  useEffect(() => {
    const wasRunning = RUNNING_EXPORT_STATUSES.includes(previousStatus.current ?? "");
    if (wasRunning && status !== undefined && !RUNNING_EXPORT_STATUSES.includes(status)) {
      void queryClient.invalidateQueries({ queryKey: exportKeys.lists });
      if (hasOptions) {
        void queryClient.invalidateQueries({ queryKey: exportKeys.summary });
        void queryClient.invalidateQueries({ queryKey: exportKeys.schedule });
        void queryClient.invalidateQueries({ queryKey: exportKeys.events(exportId) });
      }
    }
    previousStatus.current = status;
  }, [status, queryClient, hasOptions, exportId]);
  useEffect(() => {
    // 정기 파일은 다 만들어지면 상태 대신 본인 확인 요구가 오므로, 이때 이력과 예약을 새로 읽는다.
    if (!needsIdentity) return;
    void queryClient.invalidateQueries({ queryKey: exportKeys.lists });
    void queryClient.invalidateQueries({ queryKey: exportKeys.schedule });
  }, [needsIdentity, queryClient]);
  useEffect(() => {
    // 보관 기간이 끝난 것을 여기서 알았으면 이력과 지난 실행도 받을 수 있는 것처럼 남기지 않는다.
    if (!isFileExpired) return;
    void queryClient.invalidateQueries({ queryKey: exportKeys.lists });
    void queryClient.invalidateQueries({ queryKey: exportKeys.schedule });
  }, [isFileExpired, queryClient]);
  const receiveError = !receive.isError
    ? undefined
    : receive.error instanceof ApiError && receive.error.isStepUpRequired
      ? SCHEDULE_COPY.fileIdentityNotDone
      : describeMigrationError(receive.error, "파일을 받지 못했습니다.");
  if (query.isPending) return <p role="status">내보내기 상태를 확인하는 중입니다.</p>;
  if (needsIdentity) {
    return (
      <div className="flex flex-col items-start gap-3">
        <FormNotice>{SCHEDULE_COPY.fileIdentity}</FormNotice>
        {receiveError ? <FormAlert>{receiveError}</FormAlert> : null}
        <Button guardDoubleClick isLoading={receive.isPending} onClick={() => receive.mutate()}>
          {SCHEDULE_COPY.fileIdentityAction}
        </Button>
      </div>
    );
  }
  if (query.isError) {
    const alert = (
      <FormAlert>
        {isFileExpired
          ? COPY.expired
          : describeMigrationError(query.error, "내보내기 상태를 확인하지 못했습니다.")}
      </FormAlert>
    );
    if (!hasOptions || !isOwner || !isFileExpired) return alert;
    return (
      <div className="flex flex-col gap-3">
        {alert}
        <ExportEvents exportId={exportId} />
      </div>
    );
  }
  const data = query.data;
  const conditions = hasOptions
    ? [exportTablesText(data), exportPeriodText(data)].filter(Boolean).join(" · ")
    : "";
  const statusSection = (
    <section aria-label="내보내기 상태" className="flex flex-col gap-3" aria-live="polite">
      <div className="flex items-center gap-3">
        <ExportStatusBadge status={data.status} />
        <span className="text-caption text-ink-2">
          {data.fileExpiresAt && data.status !== "CANCELLED"
            ? COPY.fileExpires(formatSeoulDateTime(data.fileExpiresAt))
            : null}
        </span>
      </div>
      {conditions ? <p className="text-caption text-ink-2">{conditions}</p> : null}
      {data.status === "PENDING" || data.status === "PROCESSING" ? (
        <p className="text-caption text-ink-2">{COPY.creating}</p>
      ) : null}
      {data.status === "COMPLETED" && data.downloadUrl ? (
        <DownloadLink
          key={query.dataUpdatedAt}
          href={data.downloadUrl}
          expiresAt={data.expiresAt}
          receivedAt={query.dataUpdatedAt}
          isRenewing={receive.isPending}
          renewError={receiveError}
          onRenew={() => receive.mutate()}
        />
      ) : null}
      {data.status === "FAILED" ? (
        <FormAlert>
          {hasOptions ? OPTION_COPY.failed(data.failureReason) : COPY.failed(data.failureReason)}
        </FormAlert>
      ) : null}
      {data.status === "CANCELLED" ? <FormNotice>{OPTION_COPY.cancelled}</FormNotice> : null}
    </section>
  );
  if (!hasOptions) return statusSection;
  return (
    <div className="flex flex-col gap-3">
      {statusSection}
      <ExportActions item={data} onRetried={onRetried} />
      {isOwner ? <ExportEvents exportId={exportId} /> : null}
    </div>
  );
}

function CreateForm({
  tables,
  isOwner,
  hasOptions,
  onCreated,
}: {
  tables: Array<{ code: string; label: string }>;
  isOwner: boolean;
  hasOptions: boolean;
  onCreated: (exportId: number) => void;
}) {
  const queryClient = useQueryClient();
  const { context, isReadOnly } = useOfficeAccess();
  const canExportDuringRestriction = context.accessCondition === "PAYMENT_OVERDUE";
  const exportRestricted = useExportRestricted();
  const [scope, setScope] = useState(isOwner ? "FULL" : "TABLES");
  const [selected, setSelected] = useState<string[]>([]);
  const [tableError, setTableError] = useState<string>();
  const [period, setPeriod] = useState(ALL_PERIOD);
  const [periodError, setPeriodError] = useState<string>();
  const [error, setError] = useState<string>();

  const mutation = useMutation({
    mutationFn: createExport,
    onSuccess: async (created) => {
      setError(undefined);
      await queryClient.invalidateQueries({ queryKey: exportKeys.all });
      onCreated(created.exportId);
    },
    onError: (caught) => {
      if (hasOptions && isWriteOutcomeUnknown(caught)) {
        setError(withWriteReference(OPTION_COPY.createUnknown, caught));
        void queryClient.invalidateQueries({ queryKey: exportKeys.lists });
        return;
      }
      const fields = fieldErrorMap(caught);
      if (fields.from || fields.to) {
        setPeriodError(OPTION_COPY.periodOrder);
        return;
      }
      setError(describeMigrationError(caught, "내보내기를 만들지 못했습니다."));
    },
  });

  function toggle(code: string, checked: boolean) {
    setTableError(undefined);
    setSelected((current) =>
      checked ? [...current, code] : current.filter((item) => item !== code),
    );
  }

  function submit() {
    setError(undefined);
    if (scope === "FULL") {
      mutation.mutate({ scope: "FULL" });
      return;
    }
    if (selected.length === 0) {
      setTableError(COPY.tablesRequired);
      return;
    }
    if (!hasOptions) {
      mutation.mutate({ scope: "TABLES", tables: selected });
      return;
    }
    if (isPeriodReversed(period)) {
      setPeriodError(OPTION_COPY.periodOrder);
      return;
    }
    mutation.mutate({
      scope: "TABLES",
      tables: selected,
      ...(period.from ? { from: period.from } : {}),
      ...(period.to ? { to: period.to } : {}),
    });
  }

  const noTables = tables.length === 0;
  return (
    <section aria-labelledby="export-section-1" className="flex flex-col gap-4">
      <h2 id="export-section-1" className="text-h3 font-semibold text-ink">
        {COPY.createTitle}
      </h2>
      {isReadOnly && canExportDuringRestriction ? (
        <p className="text-caption text-ink-2">
          업무 데이터 수정은 제한되지만 허용된 자료를 내보낼 수 있습니다.
        </p>
      ) : null}
      <div className="flex flex-col gap-5">
        {isOwner ? (
          <RadioGroup
            legend={COPY.scopeLabel}
            name="export-scope"
            value={scope}
            onValueChange={setScope}
            options={[
              { value: "FULL", label: COPY.scopeFull },
              { value: "TABLES", label: COPY.scopeTables },
            ]}
          />
        ) : null}
        {scope === "TABLES" ? (
          noTables ? (
            <FormNotice>{COPY.noAllowedTables}</FormNotice>
          ) : (
            <fieldset className="min-w-0 flex flex-col gap-2">
              <FieldLabel as="legend">{COPY.tablesLabel}</FieldLabel>
              <div className="flex flex-wrap gap-4">
                {tables.map((table) => (
                  <Checkbox
                    key={table.code}
                    label={table.label}
                    checked={selected.includes(table.code)}
                    onCheckedChange={(checked) => toggle(table.code, checked)}
                  />
                ))}
              </div>
              {tableError ? (
                <p role="alert" className="text-caption text-danger">
                  {tableError}
                </p>
              ) : null}
            </fieldset>
          )
        ) : null}
        {hasOptions && scope === "TABLES" && !noTables ? (
          <ExportPeriodFields
            period={period}
            onChange={(next) => {
              setPeriodError(undefined);
              setPeriod(next);
            }}
            error={periodError}
          />
        ) : null}
        {error ? <FormAlert>{error}</FormAlert> : null}
        <div>
          <Button
            isLoading={mutation.isPending}
            disabled={exportRestricted || (scope === "TABLES" && noTables)}
            onClick={submit}
          >
            {COPY.submit}
          </Button>
        </div>
      </div>
    </section>
  );
}

function PolicyPanel({ tables }: { tables: ExportAllowedTablesResponse["tables"] }) {
  const { isReadOnly } = useOfficeAccess();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string[]>(() =>
    tables.filter((table) => table.allowed === true).map((table) => table.code),
  );
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();

  const mutation = useMutation({
    mutationFn: updateExportPolicy,
    onSuccess: async (result) => {
      setError(undefined);
      setMessage(
        COPY.policySaved(
          result.tables
            .filter((table) => table.allowed !== false)
            .map((table) => table.label)
            .join(", "),
        ),
      );
      await queryClient.invalidateQueries({ queryKey: exportKeys.allowedTables });
    },
    onError: (caught) => {
      setMessage(undefined);
      setError(describeMigrationError(caught, "허용 목록을 저장하지 못했습니다."));
    },
  });

  return (
    <section aria-labelledby="export-section-2" className="flex flex-col gap-4">
      <h2 id="export-section-2" className="text-h3 font-semibold text-ink">
        {COPY.policyTitle}
      </h2>
      <div className="flex flex-col gap-4">
        <p className="text-caption text-ink-2">{COPY.policyIntro}</p>
        <div className="flex flex-wrap gap-4">
          {EXPORT_TABLES.map((table) => (
            <Checkbox
              key={table.code}
              label={`${table.label} 허용`}
              checked={selected.includes(table.code)}
              onCheckedChange={(checked) =>
                setSelected((current) =>
                  checked
                    ? [...current, table.code]
                    : current.filter((item) => item !== table.code),
                )
              }
            />
          ))}
        </div>
        {error ? <FormAlert>{error}</FormAlert> : null}
        {message ? (
          <p role="status" className="text-caption font-semibold text-primary">
            {message}
          </p>
        ) : null}
        <div>
          <Button
            variant="outlined"
            disabled={isReadOnly}
            isLoading={mutation.isPending}
            onClick={() => mutation.mutate(selected)}
          >
            {COPY.policySave}
          </Button>
        </div>
      </div>
    </section>
  );
}

function History({
  hasOptions,
  onSelect,
}: {
  hasOptions: boolean;
  onSelect: (exportId: number) => void;
}) {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<PageSize>(25);
  const query = useExports({ page: page - 1, size });
  return (
    <section aria-labelledby="export-section-3" className="flex flex-col gap-4">
      <h2 id="export-section-3" className="text-h3 font-semibold text-ink">
        {COPY.historyTitle}
      </h2>
      <p className="mb-3 text-caption text-ink-2">{COPY.historyNote}</p>
      <DataTable<Row>
        caption={COPY.historyTitle}
        rows={query.data?.items ?? []}
        getRowId={(row) => String(row.exportId)}
        totalCount={query.data?.totalElements ?? 0}
        page={page}
        pageSize={size}
        onPageChange={setPage}
        onPageSizeChange={(next) => {
          setSize(next);
          setPage(1);
        }}
        isLoading={query.isPending}
        errorMessage={
          query.isError
            ? describeMigrationError(query.error, "내보내기 이력을 불러오지 못했습니다.")
            : undefined
        }
        onRetry={() => void query.refetch()}
        emptyMessage={COPY.historyEmpty}
        columns={[
          {
            key: "scope",
            header: "범위",
            render: (row) => {
              const label = row.scope === "FULL" ? COPY.scopeFullLabel : COPY.scopeTablesLabel;
              if (!hasOptions) return label;
              const periodText = exportPeriodText(row);
              return (
                <span className="flex flex-col gap-1">
                  <span>{(row.scope === "FULL" ? null : exportTablesText(row)) ?? label}</span>
                  {row.scheduled ? (
                    <span className="text-caption text-ink-2">{SCHEDULE_COPY.scheduledMark}</span>
                  ) : null}
                  {periodText ? (
                    <span className="text-caption text-ink-2">{periodText}</span>
                  ) : null}
                </span>
              );
            },
          },
          {
            key: "status",
            header: "상태",
            render: (row) =>
              hasOptions && row.status === "FAILED" ? (
                <span className="flex flex-col items-start gap-1">
                  <ExportStatusBadge status={row.status} />
                  <span className="text-caption text-ink-2">
                    {OPTION_COPY.failed(row.failureReason)}
                  </span>
                </span>
              ) : (
                <ExportStatusBadge status={row.status} />
              ),
          },
          {
            key: "created",
            header: "만든 시각",
            render: (row) => formatSeoulDateTime(row.createdAt),
          },
          {
            key: "expires",
            header: "파일 삭제",
            render: (row) => (row.fileExpiresAt ? formatSeoulDateTime(row.fileExpiresAt) : "-"),
          },
          {
            key: "action",
            header: "받기",
            render: (row) => (
              <Button variant="ghost" size="sm" onClick={() => onSelect(row.exportId)}>
                {hasOptions && row.status !== "COMPLETED" ? OPTION_COPY.openStatus : COPY.openLink}
              </Button>
            ),
          },
        ]}
      />
    </section>
  );
}

/** 사무소나 역할이 바뀌면 열어 둔 파일과 고르던 내용까지 처음으로 돌린다. */
export function ExportsScreen() {
  const { context, role } = useOfficeAccess();
  if (role !== "OWNER" && role !== "AGENT") return <ErrorScreen kind="forbidden" />;
  return <Exports key={`${context.officeId}-${role}`} isOwner={role === "OWNER"} />;
}

function Exports({ isOwner }: { isOwner: boolean }) {
  const tables = useAllowedExportTables();
  const options = useExportOptions();
  const schedule = useExportSchedule();
  const progressTitleRef = useRef<HTMLHeadingElement>(null);
  const queryClient = useQueryClient();
  const [exportId, setExportId] = useState<number | null>(null);
  const hasOptions = options.summary !== null;
  const hasSchedule = options.isOffered && schedule.isOn;

  /** 이력 아래에서 눌러도 위에 열린 결과로 바로 이어지게 한다. */
  function focusProgress() {
    setTimeout(() => progressTitleRef.current?.focus(), 0);
  }

  function selectExport(selectedId: number) {
    void queryClient.invalidateQueries({ queryKey: exportKeys.detail(selectedId) });
    setExportId(selectedId);
    if (hasOptions || hasSchedule) focusProgress();
  }

  function openCreated(createdId: number) {
    setExportId(createdId);
    focusProgress();
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={COPY.title}
        description={COPY.description}
        actions={<SecondaryLink href="/billing/return-guide">자료 반환 안내</SecondaryLink>}
      />
      <DataExportNotice />
      {options.summary ? (
        <ExportOverview summary={options.summary} isOwner={isOwner} hasSchedule={hasSchedule} />
      ) : null}
      {options.hasFailed ? (
        <div className="flex flex-col items-start gap-2">
          <FormNotice>{OPTION_COPY.checkFailed}</FormNotice>
          <Button variant="outlined" size="sm" onClick={options.retry}>
            {OPTION_COPY.checkAgain}
          </Button>
        </div>
      ) : null}
      <QueryGate query={tables} loadingLabel="내보낼 수 있는 표를 불러오는 중입니다.">
        {(data) => (
          <CreateForm
            tables={data.tables}
            isOwner={isOwner}
            hasOptions={hasOptions}
            onCreated={setExportId}
          />
        )}
      </QueryGate>
      {exportId !== null ? (
        <section aria-labelledby="export-section-4" className="flex flex-col gap-4">
          <h2
            id="export-section-4"
            ref={progressTitleRef}
            tabIndex={-1}
            className="text-h3 font-semibold text-ink outline-none"
          >
            {"내보내기 진행"}
          </h2>
          <ExportStatusPanel
            key={exportId}
            exportId={exportId}
            hasOptions={hasOptions}
            isOwner={isOwner}
            onRetried={openCreated}
          />
        </section>
      ) : null}
      {hasSchedule ? (
        <ExportSchedulePanel
          tables={tables.data?.tables}
          onSelect={selectExport}
          onCreated={openCreated}
        />
      ) : null}
      {isOwner && tables.data ? <PolicyPanel tables={tables.data.tables} /> : null}
      <History hasOptions={hasOptions} onSelect={selectExport} />
      <p className="text-caption text-ink-2">{COPY.returnGuide}</p>
    </div>
  );
}

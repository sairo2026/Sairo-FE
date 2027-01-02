"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { fieldErrorMap } from "@/shared/lib/api-messages";
import { isWriteOutcomeUnknown, withWriteReference } from "@/shared/lib/write-outcome";
import type { ExportListWire } from "../api/export-options.api";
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
import {
  createExport,
  updateExportPolicy,
  fetchExport,
  fetchAllowedExportTables,
} from "../api/export.api";
import { isRecordScopeRestricted, useRecordScope } from "@/shared/session/record-scope";
import { ERROR_CODE_COPY } from "@/shared/lib/error-copy";
import type { ExportAllowedTablesResponse } from "@/lib/api/contracts/migration.schema";
import { useExportOptions, useExportRestricted, useExportSchedule } from "../hooks/export-options";
import {
  ALL_PERIOD,
  EXPORT_OPTION_COPY as OPTION_COPY,
  exportPeriodText,
  exportTablesText,
  isPeriodReversed,
} from "../model/export-options";
import { EXPORT_SCHEDULE_COPY as SCHEDULE_COPY } from "../model/export-schedule";
import { ExportActions, ExportEvents, ExportOverview, ExportPeriodFields } from "./export-options";
import { ExportSchedulePanel } from "./export-schedule";
import {
  exportKeys,
  exportStatusOf,
  useAllowedExportTables,
  useExportScope,
  useExportStatus,
  useExports,
} from "../hooks/support-queries";
import { EXPORT_STATUS, EXPORT_TABLES } from "../model/labels";
import { describeMigrationError } from "../model/messages";
import { EXPORT_COPY as COPY } from "../model/support-copy";
import { ApiError } from "@/shared/api/client";

import {
  isSessionPrincipalPending,
  readTabPrincipalEpoch,
} from "@/shared/session/session-principal";
import { ReturnCounts } from "./return-counts";
import { startExportDownload } from "../model/export-download";

type Row = ExportListWire["items"][number];

function ExportStatusBadge({ status }: { status: string }) {
  const item = EXPORT_STATUS[status];
  return <StatusBadge tone={item?.tone ?? "gray"} label={item?.label ?? status} />;
}

const RUNNING_EXPORT_STATUSES = ["PENDING", "PROCESSING"];
const OPTIONS_POLL_INTERVAL_MS = 3000;

function describeReceiveError(caught: unknown) {
  if (caught instanceof ApiError && caught.code === "EXPORT_EXPIRED") return COPY.expired;
  if (caught instanceof ApiError && caught.isStepUpRequired)
    return SCHEDULE_COPY.fileIdentityNotDone;
  return describeMigrationError(caught, "내려받기 권한을 확인하지 못했습니다.");
}

function ExportDownload({ exportId }: { exportId: number }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const epoch = readTabPrincipalEpoch("member");
  useLayoutEffect(() => {
    const cancel = () => {
      request.current?.abort();
      request.current = null;
    };
    const hide = () => {
      if (!request.current) return;
      cancel();
      setError("화면을 떠나 내려받기를 중단했습니다. 다시 받으려면 파일 내려받기를 눌러 주세요.");
      setBusy(false);
    };
    const visibility = () => {
      if (document.visibilityState !== "visible") hide();
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", hide);
    return () => {
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", visibility);
      cancel();
    };
  }, []);
  async function download() {
    if (request.current || document.visibilityState !== "visible") return;
    if (isSessionPrincipalPending("member") || readTabPrincipalEpoch("member") !== epoch) {
      setError("로그인 상태가 바뀌었습니다. 이력을 다시 확인하세요.");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const latest = await fetchExport(exportId, {
        signal: controller.signal,
        withStepUp: true,
      });
      if (controller.signal.aborted) return;
      if (
        document.visibilityState !== "visible" ||
        isSessionPrincipalPending("member") ||
        readTabPrincipalEpoch("member") !== epoch ||
        !startExportDownload(latest, exportId)
      ) {
        setError("현재 이 파일을 받을 수 없습니다. 계정과 파일 상태를 다시 확인하세요.");
      }
      void queryClient.invalidateQueries({ queryKey: exportKeys.events(exportId) });
    } catch (caught) {
      if (controller.signal.aborted) return;
      setError(describeReceiveError(caught));
      // 보관 기간이 끝난 것을 여기서 알았으면 이력과 지난 실행도 받을 수 있는 것처럼 남기지 않는다.
      if (caught instanceof ApiError && caught.code === "EXPORT_EXPIRED") {
        void queryClient.invalidateQueries({ queryKey: exportKeys.lists });
        void queryClient.invalidateQueries({ queryKey: exportKeys.schedule });
        void queryClient.invalidateQueries({ queryKey: exportKeys.detail(exportId) });
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <>
      <Button onClick={download} isLoading={busy} disabled={busy}>
        {COPY.download}
      </Button>
      {error ? <FormAlert>{error}</FormAlert> : null}
    </>
  );
}

/** 정기 내보내기로 만든 파일은 상태를 보는 데도 본인 확인이 필요하다. */
function FileIdentity({ exportId }: { exportId: number }) {
  const queryClient = useQueryClient();
  const detailKey = [...exportKeys.detail(exportId), ...useExportScope()];
  const confirm = useMutation({
    mutationFn: async () => {
      const result = await fetchExport(exportId, { withStepUp: true });
      if (result.exportId !== exportId) throw new Error("내보내기 번호가 다릅니다.");
      return exportStatusOf(result);
    },
    onSuccess: (result) => queryClient.setQueryData(detailKey, result),
  });
  return (
    <div className="flex flex-col items-start gap-3">
      <FormNotice>{SCHEDULE_COPY.fileIdentity}</FormNotice>
      {confirm.isError ? <FormAlert>{describeReceiveError(confirm.error)}</FormAlert> : null}
      <Button guardDoubleClick isLoading={confirm.isPending} onClick={() => confirm.mutate()}>
        {SCHEDULE_COPY.fileIdentityAction}
      </Button>
    </div>
  );
}

function ExportStatusPanel({
  exportId,
  full,
  hasOptions,
  isOwner,
  onRetried,
}: {
  exportId: number;
  full: boolean;
  hasOptions: boolean;
  isOwner: boolean;
  onRetried: (exportId: number) => void;
}) {
  const queryClient = useQueryClient();
  const query = useExportStatus(exportId, hasOptions ? OPTIONS_POLL_INTERVAL_MS : undefined);
  const status = query.data?.status;
  const isFileExpired = query.error instanceof ApiError && query.error.code === "EXPORT_EXPIRED";
  const needsIdentity = query.error instanceof ApiError && query.error.isStepUpRequired;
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
    // 정기 파일은 다 만들어지면 상태 대신 본인 확인 요구가 오고, 보관 기간이 끝난 파일은 오류가 온다.
    // 이때 이력과 지난 실행이 앞선 상태로 남지 않게 새로 읽는다.
    if (!needsIdentity && !isFileExpired) return;
    void queryClient.invalidateQueries({ queryKey: exportKeys.lists });
    void queryClient.invalidateQueries({ queryKey: exportKeys.schedule });
  }, [needsIdentity, isFileExpired, queryClient]);
  if (query.isPending || query.isPlaceholderData)
    return <p role="status">내보내기 상태를 확인하는 중입니다.</p>;
  if (needsIdentity) return <FileIdentity exportId={exportId} />;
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
      {data.status === "COMPLETED" ? (
        <div key={exportId} className="flex flex-col gap-2">
          <p className="text-caption font-semibold text-primary">{COPY.completed}</p>
          <ExportDownload exportId={exportId} />
          <p className="text-caption text-ink-2">{COPY.downloadNote}</p>
          {full && !query.isFetching ? <ReturnCounts exportId={exportId} /> : null}
        </div>
      ) : null}
      {data.status === "FAILED" ? (
        <FormAlert>
          {hasOptions ? OPTION_COPY.failed(data.failureReason) : COPY.failed(data.failureReason)}
          {full ? ` ${COPY.failedFullHint}` : null}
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
  unavailable,
  onCreated,
}: {
  tables: Array<{ code: string; label: string }>;
  isOwner: boolean;
  hasOptions: boolean;
  unavailable: boolean;
  onCreated: (exportId: number, scope: string) => void;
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

  const allowed = selected.filter((code) => tables.some((table) => table.code === code));
  if (allowed.length !== selected.length) {
    setSelected(allowed);
    setTableError("허용된 표가 바뀌어 일부 선택을 해제했습니다. 남은 표를 확인해 주세요.");
  }

  const mutation = useMutation({
    mutationFn: createExport,
    onSuccess: async (created, request) => {
      setError(undefined);
      await queryClient.invalidateQueries({ queryKey: exportKeys.all });
      onCreated(created.exportId, request.scope);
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
    if (
      isSessionPrincipalPending("member") ||
      exportRestricted ||
      unavailable ||
      allowed.length !== selected.length ||
      mutation.isPending
    )
      return;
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
              {!isOwner && tables.some((table) => table.code === "TASK") ? (
                <p className="text-caption text-ink-2">
                  업무에서는 내가 참여하지 않은 공유 업무가 빠질 수 있습니다.
                </p>
              ) : null}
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
            disabled={exportRestricted || unavailable || (scope === "TABLES" && noTables)}
            onClick={submit}
          >
            {COPY.submit}
          </Button>
        </div>
      </div>
    </section>
  );
}

function policyKey(tables: ExportAllowedTablesResponse["tables"]) {
  return JSON.stringify(
    tables
      .map(({ code, allowed }) => [code, allowed])
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
  );
}

function PolicyPanel({
  tables,
  unavailable,
}: {
  tables: ExportAllowedTablesResponse["tables"];
  unavailable: boolean;
}) {
  const epoch = readTabPrincipalEpoch("member");
  const [basis, setBasis] = useState(() => policyKey(tables));
  const conflict = basis !== policyKey(tables);
  const mounted = useRef(false);
  const sending = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const { isReadOnly } = useOfficeAccess();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string[]>(() =>
    tables.filter((table) => table.allowed === true).map((table) => table.code),
  );
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();

  const mutation = useMutation({
    mutationFn: async (next: string[]) => {
      const latest = await fetchAllowedExportTables();
      if (
        !mounted.current ||
        isSessionPrincipalPending("member") ||
        readTabPrincipalEpoch("member") !== epoch ||
        basis !== policyKey(latest.tables)
      ) {
        return null;
      }
      return updateExportPolicy(next);
    },
    onSettled: () => {
      sending.current = false;
    },
    onSuccess: async (result) => {
      if (
        !mounted.current ||
        isSessionPrincipalPending("member") ||
        readTabPrincipalEpoch("member") !== epoch
      )
        return;
      if (!result) {
        setMessage(undefined);
        setError("허용 목록이 바뀌어 저장하지 않았습니다. 최신 목록을 확인하세요.");
        await queryClient.invalidateQueries({ queryKey: exportKeys.allowedTables });
        return;
      }
      setBasis(policyKey(result.tables));
      setSelected(result.tables.filter((item) => item.allowed === true).map((item) => item.code));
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
        {conflict ? (
          <div className="flex flex-col gap-2">
            <FormAlert>
              다른 화면에서 직원 권한을 변경했습니다. 지금 선택한 내용으로 저장할 수 없습니다.
            </FormAlert>
            <Button
              variant="outlined"
              disabled={unavailable || mutation.isPending}
              onClick={() => {
                setBasis(policyKey(tables));
                setSelected(
                  tables.filter((item) => item.allowed === true).map((item) => item.code),
                );
                setError(undefined);
                setMessage(undefined);
              }}
            >
              최신 허용 목록 사용
            </Button>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-4">
          {EXPORT_TABLES.map((table) => (
            <Checkbox
              key={table.code}
              label={`${table.label} 허용`}
              disabled={isReadOnly || conflict || unavailable || mutation.isPending}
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
        {message && !conflict && !unavailable ? (
          <p role="status" className="text-caption font-semibold text-primary">
            {message}
          </p>
        ) : null}
        <div>
          <Button
            variant="outlined"
            disabled={isReadOnly || conflict || unavailable}
            isLoading={mutation.isPending}
            onClick={() => {
              if (
                isReadOnly ||
                conflict ||
                unavailable ||
                sending.current ||
                isSessionPrincipalPending("member") ||
                readTabPrincipalEpoch("member") !== epoch
              )
                return;
              sending.current = true;
              mutation.mutate(selected);
            }}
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
  onSelect: (exportId: number, scope: string) => void;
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
              <Button variant="ghost" size="sm" onClick={() => onSelect(row.exportId, row.scope)}>
                {hasOptions && row.status !== "COMPLETED" ? OPTION_COPY.openStatus : COPY.openLink}
              </Button>
            ),
          },
        ]}
      />
    </section>
  );
}

export function ExportsScreen() {
  const { context, role } = useOfficeAccess();
  if (role !== "OWNER" && role !== "AGENT") return <ErrorScreen kind="forbidden" />;
  return (
    <AuthorizedExports
      key={JSON.stringify([context.officeId, role, readTabPrincipalEpoch("member")])}
      isOwner={role === "OWNER"}
    />
  );
}

function AuthorizedExports({ isOwner }: { isOwner: boolean }) {
  const scope = useRecordScope();
  if (!isOwner) {
    if (scope.isChecking) return <p role="status">내보내기 권한을 확인하는 중입니다.</p>;
    if (scope.failed)
      return (
        <FormAlert>
          업무 범위를 확인하지 못했습니다. <Button onClick={scope.retry}>권한 다시 확인</Button>
        </FormAlert>
      );
    if (scope.isNarrowed)
      return <ErrorScreen kind="forbidden" description={ERROR_CODE_COPY.RECORD_SCOPE_RESTRICTED} />;
  }
  return <ExportWorkspace isOwner={isOwner} />;
}

function ExportWorkspace({ isOwner }: { isOwner: boolean }) {
  const tables = useAllowedExportTables();
  const queryClient = useQueryClient();
  const options = useExportOptions();
  const schedule = useExportSchedule();
  const progressTitleRef = useRef<HTMLHeadingElement>(null);
  const [selection, setSelection] = useState<{ id: number; scope: string } | null>(null);
  const hasOptions = options.summary !== null;
  const hasSchedule = options.isOffered && schedule.isOn;
  if (isRecordScopeRestricted(tables.error)) {
    return <ErrorScreen kind="forbidden" description={ERROR_CODE_COPY.RECORD_SCOPE_RESTRICTED} />;
  }

  function selectExport(selectedId: number, scope: string) {
    void queryClient.invalidateQueries({ queryKey: exportKeys.detail(selectedId) });
    setSelection({ id: selectedId, scope });
    if (hasOptions || hasSchedule) focusProgress();
  }

  /** 이력 아래에서 눌러도 위에 열린 결과로 바로 이어지게 한다. */
  function focusProgress() {
    setTimeout(() => progressTitleRef.current?.focus(), 0);
  }

  function openCreated(createdId: number, scope: string) {
    setSelection({ id: createdId, scope });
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
            unavailable={tables.isFetching || tables.isError || tables.isPlaceholderData}
            isOwner={isOwner}
            hasOptions={hasOptions}
            onCreated={(id, scope) => setSelection({ id, scope })}
          />
        )}
      </QueryGate>
      {selection !== null ? (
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
            key={selection.id}
            exportId={selection.id}
            full={isOwner && selection.scope === "FULL"}
            hasOptions={hasOptions}
            isOwner={isOwner}
            onRetried={(id) => openCreated(id, selection.scope)}
          />
        </section>
      ) : null}
      {hasSchedule ? (
        <ExportSchedulePanel
          tables={tables.data?.tables}
          onSelect={(id) => selectExport(id, "TABLES")}
          onCreated={(id) => openCreated(id, "TABLES")}
        />
      ) : null}
      {isOwner && tables.data ? (
        <PolicyPanel
          tables={tables.data.tables}
          unavailable={tables.isFetching || tables.isError || tables.isPlaceholderData}
        />
      ) : null}
      <History hasOptions={hasOptions} onSelect={selectExport} />
      <p className="text-caption text-ink-2">{COPY.returnGuide}</p>
    </div>
  );
}

"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ExportListResponse } from "@/lib/api/contracts/migration.schema";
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
import {
  exportKeys,
  useAllowedExportTables,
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

type Row = ExportListResponse["items"][number];

function ExportStatusBadge({ status }: { status: string }) {
  const item = EXPORT_STATUS[status];
  return <StatusBadge tone={item?.tone ?? "gray"} label={item?.label ?? status} />;
}

const RUNNING_EXPORT_STATUSES = ["PENDING", "PROCESSING"];

function ExportDownload({ exportId }: { exportId: number }) {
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
      const latest = await fetchExport(exportId, controller.signal);
      if (controller.signal.aborted) return;
      if (
        document.visibilityState !== "visible" ||
        isSessionPrincipalPending("member") ||
        readTabPrincipalEpoch("member") !== epoch ||
        !startExportDownload(latest, exportId)
      ) {
        setError("현재 이 파일을 받을 수 없습니다. 계정과 파일 상태를 다시 확인하세요.");
      }
    } catch (caught) {
      if (!controller.signal.aborted)
        setError(
          caught instanceof ApiError && caught.code === "EXPORT_EXPIRED"
            ? COPY.expired
            : describeMigrationError(caught, "내려받기 권한을 확인하지 못했습니다."),
        );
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

function ExportStatusPanel({ exportId, full }: { exportId: number; full: boolean }) {
  const queryClient = useQueryClient();
  const query = useExportStatus(exportId);
  const status = query.data?.status;
  const previousStatus = useRef<string | undefined>(undefined);
  useEffect(() => {
    const wasRunning = RUNNING_EXPORT_STATUSES.includes(previousStatus.current ?? "");
    if (wasRunning && status !== undefined && !RUNNING_EXPORT_STATUSES.includes(status)) {
      void queryClient.invalidateQueries({ queryKey: exportKeys.lists });
    }
    previousStatus.current = status;
  }, [status, queryClient]);
  if (query.isPending || query.isPlaceholderData)
    return <p role="status">내보내기 상태를 확인하는 중입니다.</p>;
  if (query.isError) {
    const isExpired = query.error instanceof ApiError && query.error.code === "EXPORT_EXPIRED";
    return (
      <FormAlert>
        {isExpired
          ? COPY.expired
          : describeMigrationError(query.error, "내보내기 상태를 확인하지 못했습니다.")}
      </FormAlert>
    );
  }
  const data = query.data;
  return (
    <section aria-label="내보내기 상태" className="flex flex-col gap-3" aria-live="polite">
      <div className="flex items-center gap-3">
        <ExportStatusBadge status={data.status} />
        <span className="text-caption text-ink-2">
          {data.fileExpiresAt ? COPY.fileExpires(formatSeoulDateTime(data.fileExpiresAt)) : null}
        </span>
      </div>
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
      {data.status === "FAILED" ? <FormAlert>{COPY.failed(data.failureReason)}</FormAlert> : null}
    </section>
  );
}

function CreateForm({
  tables,
  isOwner,
  unavailable,
  onCreated,
}: {
  tables: Array<{ code: string; label: string }>;
  isOwner: boolean;
  unavailable: boolean;
  onCreated: (exportId: number, scope: string) => void;
}) {
  const queryClient = useQueryClient();
  const { context, isReadOnly } = useOfficeAccess();
  const canExportDuringRestriction = context.accessCondition === "PAYMENT_OVERDUE";
  const exportRestricted = isReadOnly && !canExportDuringRestriction;
  const [scope, setScope] = useState(isOwner ? "FULL" : "TABLES");
  const [selected, setSelected] = useState<string[]>([]);
  const [tableError, setTableError] = useState<string>();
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
    onError: (caught) => setError(describeMigrationError(caught, "내보내기를 만들지 못했습니다.")),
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
    mutation.mutate({ scope: "TABLES", tables: selected });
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

function History({ onSelect }: { onSelect: (exportId: number, scope: string) => void }) {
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
            render: (row) => (row.scope === "FULL" ? COPY.scopeFullLabel : COPY.scopeTablesLabel),
          },
          {
            key: "status",
            header: "상태",
            render: (row) => <ExportStatusBadge status={row.status} />,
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
                {COPY.openLink}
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
  const [selection, setSelection] = useState<{ id: number; scope: string } | null>(null);
  if (isRecordScopeRestricted(tables.error)) {
    return <ErrorScreen kind="forbidden" description={ERROR_CODE_COPY.RECORD_SCOPE_RESTRICTED} />;
  }

  function selectExport(selectedId: number, scope: string) {
    void queryClient.invalidateQueries({ queryKey: exportKeys.detail(selectedId) });
    setSelection({ id: selectedId, scope });
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={COPY.title}
        description={COPY.description}
        actions={<SecondaryLink href="/billing/return-guide">자료 반환 안내</SecondaryLink>}
      />
      <DataExportNotice />
      <QueryGate query={tables} loadingLabel="내보낼 수 있는 표를 불러오는 중입니다.">
        {(data) => (
          <CreateForm
            tables={data.tables}
            unavailable={tables.isFetching || tables.isError || tables.isPlaceholderData}
            isOwner={isOwner}
            onCreated={(id, scope) => setSelection({ id, scope })}
          />
        )}
      </QueryGate>
      {selection !== null ? (
        <section aria-labelledby="export-section-4" className="flex flex-col gap-4">
          <h2 id="export-section-4" className="text-h3 font-semibold text-ink">
            {"내보내기 진행"}
          </h2>
          <ExportStatusPanel exportId={selection.id} full={isOwner && selection.scope === "FULL"} />
        </section>
      ) : null}
      {isOwner && tables.data ? (
        <PolicyPanel
          tables={tables.data.tables}
          unavailable={tables.isFetching || tables.isError || tables.isPlaceholderData}
        />
      ) : null}
      <History onSelect={selectExport} />
      <p className="text-caption text-ink-2">{COPY.returnGuide}</p>
    </div>
  );
}

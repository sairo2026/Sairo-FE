"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useRef, useState } from "react";
import { subscribeApiAuthEvents } from "@/shared/api/auth-events";
import {
  subscribeLocalSessionChanges,
  subscribeSessionChanges,
  type SessionChange,
} from "@/shared/session/session-broadcast";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { ApiError } from "@/shared/api/api-error";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { StatusBadge, TextLink } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Pagination } from "@/shared/components/ui/pagination";
import { Tabs } from "@/shared/components/ui/tabs";
import { saveBlob } from "@/shared/lib/save-blob";
import { SelectField } from "@/shared/components/ui/select-field";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { TextField } from "@/shared/components/ui/text-field";
import { correctImportRow, fetchFailedRowsCsv } from "../api/migration.api";
import type { FailedRowsPurpose, RowOutcome } from "../api/migration.api";
import type { ImportBatchDetail, ImportRow } from "../api/wire";
import { migrationKeys, useImportRows } from "../hooks/migration-queries";
import {
  CONTRACT_ENDED,
  CONTRACT_ENDED_DATE,
  contractEndProblem,
  editsContractEnd,
  isEndField,
} from "../model/contract-end";
import { rowCodeGuide } from "../model/contract-import";
import { ROW_SKIP_REASON_LABEL } from "../model/labels";
import {
  EXTRA_ISSUE_FIX,
  HIDDEN_VALUE_TEXT,
  IMPORT_COPY,
  correctionFieldLabel,
  describeFailedRowsDownloadError,
  importRetryCsvEnabled,
  retryRowsLabel,
  describeMigrationError,
  isExtraField,
} from "../model/messages";
import { ContractEndDates } from "./contract-end-dates";

const PAGE_SIZE = 25;

type Counts = NonNullable<ImportBatchDetail["counts"]>;

const OPEN_LINK: Record<string, { base: string; label: string }> = {
  CUSTOMER: { base: "/customers/", label: "고객 보기" },
  PROPERTY: { base: "/properties/", label: "매물 보기" },
  CONTRACT: { base: "/contracts/", label: "계약 보기" },
};

function RowName({ row }: { row: ImportRow }) {
  const name = row.label?.trim() ? row.label : "(이름 없음)";
  return (
    <span className="flex flex-col">
      <span className="font-semibold text-ink">{name}</span>
      {row.sourceId ? <span className="text-muted">원본 번호 {row.sourceId}</span> : null}
    </span>
  );
}

function TargetLink({ targetType, id }: { targetType: string; id: number | null | undefined }) {
  const { role } = useOfficeAccess();
  const link = OPEN_LINK[targetType];
  // 중개보조원은 고객·매물 상세를 열 수 없다.
  if (role === "DEPUTY" || !link || id === null || id === undefined) return null;
  return <TextLink href={`${link.base}${id}`}>{link.label}</TextLink>;
}

/** 서버가 제안한 값. 고치기 전과 후를 보여 주고, 사용자가 누른 이 줄만 저장한다. */
function SuggestedFix({
  field,
  rowNumber,
  isPending,
  onApply,
}: {
  field: ImportRow["fields"][number] & { suggestedValue: string };
  rowNumber: number;
  isPending: boolean;
  onApply: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-control border border-line bg-surface p-4">
      <p className="text-caption text-ink">{IMPORT_COPY.suggestedNow}</p>
      <dl className="grid gap-2 text-caption sm:grid-cols-2">
        <div>
          <dt className="text-ink-2">지금 {field.label}</dt>
          <dd className="break-all text-ink">{field.value ?? "(비어 있음)"}</dd>
        </div>
        <div>
          <dt className="text-ink-2">고친 {field.label}</dt>
          <dd className="break-all font-semibold text-ink">{field.suggestedValue}</dd>
        </div>
      </dl>
      <div>
        <Button
          size="sm"
          variant="outlined"
          guardDoubleClick
          isLoading={isPending}
          aria-label={`파일 ${rowNumber}행 ${field.label} 이 값으로 고치기`}
          onClick={onApply}
        >
          이 값으로 고치기
        </Button>
      </div>
    </div>
  );
}

/** 서버가 읽는 두 답만 고르게 한다. 파일에 다른 말이 적혀 있으면 그 값을 그대로 보여 준다. */
function EndedField({
  label,
  value,
  disabled,
  onValueChange,
}: {
  label: string;
  value: string;
  disabled: boolean;
  onValueChange: (value: string) => void;
}) {
  const answers = ["예", "아니오"];
  const written = value !== "" && !answers.includes(value) ? [value] : [];
  return (
    <SelectField
      label={label}
      layout="block"
      value={value}
      placeholder="골라 주세요"
      options={[
        ...answers.map((answer) => ({ value: answer, label: answer })),
        ...written.map((text) => ({ value: text, label: `${text} (파일에 적힌 값)` })),
      ]}
      disabled={disabled}
      onValueChange={onValueChange}
    />
  );
}

function FailedRow({
  batchId,
  row,
  isLocked,
}: {
  batchId: number;
  row: ImportRow;
  isLocked: boolean;
}) {
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const fixable = new Set(row.issues.filter((issue) => issue.correctable).map((i) => i.field));
  const editsEnd = editsContractEnd(row);
  // 보존 열(extra:열이름)은 오류 코드와 무관하게 서버가 내려 준 칸을 열 단위로 고칠 수 있게 보여 준다.
  // 합친 메모 자체 입력칸이 응답에 없으면 그 칸은 나오지 않으므로 열별 수정만 제공된다.
  const fields = row.fields.filter(
    (field) =>
      fixable.has(field.field) ||
      isExtraField(field.field) ||
      (editsEnd && isEndField(field.field)),
  );
  const isHidden = (value: string | null | undefined) => value === HIDDEN_VALUE_TEXT;
  const mutation = useMutation({
    mutationFn: correctImportRow,
    onSuccess: async (_, { values }) => {
      setError(undefined);
      // 저장한 칸만 비워, 다른 칸에 입력하던 값을 지우지 않는다.
      setDrafts((current) =>
        Object.fromEntries(Object.entries(current).filter(([field]) => !(field in values))),
      );
      await queryClient.invalidateQueries({ queryKey: migrationKeys.rowsAll(batchId) });
    },
    onError: (caught) => {
      const refused =
        caught instanceof ApiError && caught.status === 400
          ? (caught.fieldErrors ?? []).filter(
              (item) => item.field.startsWith("values.") && item.code === "NOT_ALLOWED",
            )
          : [];
      const memoRefused = refused.some((item) => /^values\.\w+Memo$/.test(item.field));
      setError(
        memoRefused
          ? IMPORT_COPY.memoCorrectionRefused
          : refused.length > 0
            ? IMPORT_COPY.correctionNotAllowed
            : describeMigrationError(caught, "고친 값을 저장하지 못했습니다."),
      );
    },
  });

  const changed = Object.entries(drafts).filter(
    ([field, value]) => value !== (fields.find((item) => item.field === field)?.value ?? ""),
  );
  const valueNow = (field: string) =>
    drafts[field] ?? fields.find((item) => item.field === field)?.value ?? "";

  return (
    <li className="flex flex-col gap-3 rounded-control border border-line bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-1">
          <span className="text-caption font-semibold text-ink-2">파일 {row.rowNumber}행</span>
          <RowName row={row} />
        </div>
        {row.readyToRetry ? (
          <StatusBadge tone="teal" label="고침 저장됨" />
        ) : (
          <StatusBadge tone="red" label="실패" />
        )}
      </div>
      {row.readyToRetry ? (
        <p className="text-caption text-ink-2">{IMPORT_COPY.readyToRetry}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {row.issues.map((issue, index) => (
            <li key={`${issue.code}-${index}`} className="flex flex-col gap-0.5 text-caption">
              <span className="font-semibold text-danger">
                {issue.fieldLabel ? `${issue.fieldLabel}: ` : ""}
                {issue.message}
              </span>
              <span className="text-ink-2">
                고치는 방법:{" "}
                {EXTRA_ISSUE_FIX[issue.code] ??
                  (issue.code === "CONTRACT_VALUE_MISMATCH" && issue.field === CONTRACT_ENDED_DATE
                    ? rowCodeGuide(issue.code, issue.field)
                    : issue.fix)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {isLocked || row.readyToRetry
        ? null
        : fields.map(({ suggestedValue, ...field }) =>
            suggestedValue && !field.corrected && suggestedValue !== field.value ? (
              <SuggestedFix
                key={field.field}
                field={{ ...field, suggestedValue }}
                rowNumber={row.rowNumber}
                isPending={mutation.isPending}
                onApply={() =>
                  mutation.mutate({
                    batchId,
                    rowNumber: row.rowNumber,
                    values: { [field.field]: suggestedValue },
                  })
                }
              />
            ) : null,
          )}
      {fields.length > 0 && !isLocked ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (changed.length === 0) {
              setError(IMPORT_COPY.correctionNothing);
              return;
            }
            if (changed.some(([, value]) => value.includes(HIDDEN_VALUE_TEXT))) {
              setError(IMPORT_COPY.hiddenValueRefused);
              return;
            }
            const endProblem = editsEnd
              ? contractEndProblem(valueNow(CONTRACT_ENDED), valueNow(CONTRACT_ENDED_DATE))
              : undefined;
            if (endProblem) {
              setError(endProblem);
              return;
            }
            mutation.mutate({
              batchId,
              rowNumber: row.rowNumber,
              values: Object.fromEntries(changed),
            });
          }}
        >
          {/* 열 폭을 정해 두지 않으면 좁은 화면에서 입력칸의 기본 폭만큼 칸이 커져 카드를 넘는다. */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {fields.map((field) => {
              const hidden = isHidden(field.value);
              return (
                <div key={field.field} className="flex flex-col gap-1">
                  {isExtraField(field.field) ? (
                    // 보존 값은 여러 줄일 수 있어 줄바꿈을 그대로 편집·전송하도록 여러 줄 입력을 쓴다.
                    <TextAreaField
                      label={correctionFieldLabel(field.field, field.label)}
                      value={drafts[field.field] ?? (hidden ? "" : (field.value ?? ""))}
                      rows={3}
                      onValueChange={(value) => {
                        setError(undefined);
                        setDrafts((current) => ({ ...current, [field.field]: value }));
                      }}
                      disabled={mutation.isPending}
                    />
                  ) : field.field === CONTRACT_ENDED ? (
                    <EndedField
                      label={field.label}
                      value={valueNow(CONTRACT_ENDED)}
                      onValueChange={(value) => {
                        setError(undefined);
                        setDrafts((before) => ({ ...before, [CONTRACT_ENDED]: value }));
                      }}
                      disabled={mutation.isPending}
                    />
                  ) : (
                    <TextField
                      label={correctionFieldLabel(field.field, field.label)}
                      hint={
                        field.field === CONTRACT_ENDED_DATE
                          ? "2026-05-01처럼 실제로 끝난 날짜를 적어 주세요."
                          : undefined
                      }
                      value={drafts[field.field] ?? (hidden ? "" : (field.value ?? ""))}
                      onValueChange={(value) => {
                        setError(undefined);
                        setDrafts((current) => ({ ...current, [field.field]: value }));
                      }}
                      disabled={mutation.isPending}
                    />
                  )}
                  {hidden ? (
                    <span className="flex flex-wrap items-center gap-2 text-caption text-ink-2">
                      {IMPORT_COPY.hiddenValueField}
                      <Button
                        type="button"
                        size="sm"
                        variant="outlined"
                        disabled={mutation.isPending}
                        onClick={() => {
                          setError(undefined);
                          setDrafts((current) => ({ ...current, [field.field]: "" }));
                        }}
                      >
                        {IMPORT_COPY.hiddenValueClear}
                      </Button>
                    </span>
                  ) : isExtraField(field.field) ? (
                    <span className="text-caption text-ink-2">{IMPORT_COPY.extraFieldHint}</span>
                  ) : null}
                </div>
              );
            })}
          </div>
          {error ? <FormAlert>{error}</FormAlert> : null}
          <div>
            <Button type="submit" size="sm" variant="outlined" isLoading={mutation.isPending}>
              고친 값 저장
            </Button>
          </div>
        </form>
      ) : null}
      {fields.length === 0 && !row.readyToRetry ? (
        <p className="text-caption text-ink-2">{IMPORT_COPY.fixInFile}</p>
      ) : null}
    </li>
  );
}

function OutcomeList({
  batch,
  outcome,
  isLocked,
}: {
  batch: ImportBatchDetail;
  outcome: RowOutcome;
  isLocked: boolean;
}) {
  const [page, setPage] = useState(1);
  const query = useImportRows(batch.batchId, outcome, { page: page - 1, size: PAGE_SIZE });
  return (
    <QueryGate query={query} loadingLabel="줄별 결과를 불러오는 중입니다.">
      {(data) => {
        const pageCount = Math.max(1, Math.ceil(data.totalElements / PAGE_SIZE));
        if (data.totalElements > 0 && page > pageCount) {
          return (
            <div className="flex flex-col items-start gap-3 py-4">
              <p className="text-caption text-ink-2">
                처리 결과가 바뀌어 이 쪽에는 표시할 줄이 없습니다.
              </p>
              <Button variant="outlined" size="sm" onClick={() => setPage(pageCount)}>
                마지막 결과 쪽 보기
              </Button>
            </div>
          );
        }
        if (data.rows.length === 0) {
          return <p className="py-4 text-caption text-ink-2">{IMPORT_COPY.noRowsInTab[outcome]}</p>;
        }
        return (
          <div className="flex flex-col gap-4">
            {outcome === "FAILED" && batch.targetType === "CONTRACT" && !isLocked ? (
              <ContractEndDates key={page} batchId={batch.batchId} rows={data.rows} />
            ) : null}
            {outcome === "FAILED" ? (
              <ul aria-label="실패한 줄" className="flex flex-col gap-3">
                {data.rows.map((row) => (
                  <FailedRow
                    key={row.rowNumber}
                    batchId={batch.batchId}
                    row={row}
                    isLocked={isLocked}
                  />
                ))}
              </ul>
            ) : (
              <ul
                aria-label={outcome === "SUCCEEDED" ? "성공한 줄" : "제외한 줄"}
                className="flex flex-col divide-y divide-line rounded-control border border-line bg-white"
              >
                {data.rows.map((row) => (
                  <li
                    key={row.rowNumber}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-caption"
                  >
                    <span className="flex items-center gap-4">
                      <span className="w-20 text-ink-2">파일 {row.rowNumber}행</span>
                      <RowName row={row} />
                    </span>
                    <span className="flex items-center gap-3">
                      {outcome === "SKIPPED" && row.skipReason ? (
                        <span className="text-ink-2">
                          {ROW_SKIP_REASON_LABEL[row.skipReason] ?? row.skipReason}
                        </span>
                      ) : null}
                      <TargetLink targetType={batch.targetType} id={row.targetId} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {pageCount > 1 ? (
              <Pagination
                label="줄별 결과 쪽 이동"
                page={page}
                pageCount={pageCount}
                onPageChange={setPage}
              />
            ) : null}
          </div>
        );
      }}
    </QueryGate>
  );
}

function FailedRowsDownload({ batchId }: { batchId: number }) {
  const [pending, setPending] = useState<FailedRowsPurpose>();
  const [error, setError] = useState("");
  // 새 계정 또는 다른 가져오기 작업에서 직전 요청의 개인정보 파일이 저장되는 것을 막는다.
  const active = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    function stop() {
      active.current?.abort();
      active.current = null;
    }
    function cancel() {
      if (!active.current) return;
      stop();
      setPending(undefined);
      setError(
        "로그인이나 접근 권한이 바뀌어 파일을 저장하지 않았습니다. 계정과 사무소를 확인해 주세요.",
      );
    }
    function onSession(change: SessionChange) {
      if (change.scope === "member") cancel();
    }
    const unsubscribeLocal = subscribeLocalSessionChanges(onSession);
    const unsubscribeTabs = subscribeSessionChanges(onSession);
    const unsubscribeAuth = subscribeApiAuthEvents(cancel);
    return () => {
      stop();
      unsubscribeLocal();
      unsubscribeTabs();
      unsubscribeAuth();
    };
  }, []);
  async function download(purpose: FailedRowsPurpose) {
    if (active.current) return;
    const controller = new AbortController();
    const epoch = readTabPrincipalEpoch("member");
    active.current = controller;
    setPending(purpose);
    setError("");
    try {
      const { blob, fileName } = await fetchFailedRowsCsv(batchId, purpose, controller.signal);
      if (controller.signal.aborted) return;
      if (epoch !== readTabPrincipalEpoch("member")) {
        setError("로그인 정보가 바뀌어 파일을 저장하지 않았습니다. 계정과 사무소를 확인해 주세요.");
        return;
      }
      saveBlob(blob, fileName);
    } catch (caught) {
      if (!controller.signal.aborted) setError(describeFailedRowsDownloadError(caught));
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(undefined);
      }
    }
  }
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        variant="ghost"
        size="sm"
        isLoading={pending === "report"}
        disabled={pending !== undefined}
        guardDoubleClick
        onClick={() => void download("report")}
      >
        실패한 줄 내려받기 (CSV)
      </Button>
      {importRetryCsvEnabled() ? (
        <>
          <Button
            variant="ghost"
            size="sm"
            isLoading={pending === "retry"}
            disabled={pending !== undefined}
            guardDoubleClick
            onClick={() => void download("retry")}
          >
            재업로드용 내려받기 (CSV)
          </Button>
          <p className="text-caption text-ink-2">
            재업로드용 파일에는 실패한 줄의 원래 열만 담깁니다. 가려진 값과 전화번호 앞자리 0을
            확인하세요. 새 파일로 가져온 줄은 여기서 다시 처리하지 마세요.
          </p>
        </>
      ) : null}
      {error ? <FormAlert>{error}</FormAlert> : null}
    </div>
  );
}

/** 가져오기 결과를 성공·실패·제외로 나누어 줄 단위로 보여 주고 실패한 줄은 앱에서 고치게 한다. */
export function RowResults({
  batch,
  counts,
  isLocked,
  isRetryClosed = false,
}: {
  batch: ImportBatchDetail;
  counts: Counts;
  isLocked: boolean;
  /** 서버가 다시 처리할 수 없다고 알린 경우. 고쳐도 다시 처리하지 못하므로 고치는 칸을 보이지 않는다. */
  isRetryClosed?: boolean;
}) {
  const [active, setActive] = useState<RowOutcome | "">("");
  const defaultKey: RowOutcome =
    counts.failed > 0 ? "FAILED" : counts.succeeded > 0 ? "SUCCEEDED" : "SKIPPED";
  const current: RowOutcome = active === "" ? defaultKey : active;
  const tab = (key: RowOutcome, label: string, count: number) => ({
    key,
    label: `${label} ${count}건`,
    panel:
      key === current ? (
        <OutcomeList batch={batch} outcome={key} isLocked={isLocked || isRetryClosed} />
      ) : null,
  });
  return (
    <section aria-label="줄별 결과" className="flex flex-col gap-4">
      <p className="text-body font-semibold text-ink">
        {IMPORT_COPY.resultHeadline(
          counts.total,
          counts.succeeded,
          counts.failed,
          counts.skippedDuplicate,
        )}
      </p>
      {counts.failed > 0 ? (
        <div className="flex flex-col gap-2 rounded-control border border-line bg-surface p-4">
          {isRetryClosed ? null : (
            <p className="text-caption text-ink">
              {IMPORT_COPY.failedGuide(retryRowsLabel(counts))}
            </p>
          )}
          <FailedRowsDownload key={batch.batchId} batchId={batch.batchId} />
        </div>
      ) : null}
      <Tabs
        label="가져오기 결과 구분"
        activeKey={current}
        onActiveKeyChange={(key) => setActive(key as RowOutcome)}
        items={[
          tab("FAILED", "실패", counts.failed),
          tab("SUCCEEDED", "성공", counts.succeeded),
          tab("SKIPPED", "제외", counts.skippedDuplicate),
        ]}
      />
    </section>
  );
}

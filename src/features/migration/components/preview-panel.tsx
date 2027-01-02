"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { DataTable } from "@/shared/components/ui/data-table";
import type { PageSize } from "@/shared/components/ui/data-table";
import { Checkbox } from "@/shared/components/ui/select-field";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { ApiError } from "@/shared/api/api-error";
import { busySeconds } from "@/shared/api/retry-when-busy";
import { executeImport } from "../api/migration.api";
import type { ImportPreview, Preservation, PreviewRow } from "../api/wire";
import { StatusBadge } from "@/shared/components/feedback/page-parts";
import {
  migrationKeys,
  useExcludedColumns,
  useImportBatches,
  useImportPreview,
  useMappingSuggestion,
} from "../hooks/migration-queries";
import { needsRecoveryManager } from "../model/recovery-manager";
import { useImportExecutionOptions } from "./import-execution-options";
import { previewValue, rowCodeGuide } from "../model/contract-import";
import { DUPLICATE_JUDGEMENT, ENTITY_TYPE_LABEL, targetFieldLabel } from "../model/labels";
import { EXCLUDE_REASON_LABEL } from "../model/mapping-model";
import { IMPORT_COPY, describeExecutionError, isOutcomeUncertain } from "../model/messages";
import { useUncertainLock } from "../hooks/use-uncertain-lock";
import { previewNewCount } from "../model/preview-counts";
import { PreservationSummary } from "./preservation-summary";

type Props = { batchId: number; version: number; isLocked: boolean; targetType?: string };

function isErrorRow(row: PreviewRow): boolean {
  return (row.warnings ?? []).some((warning) => warning.severity === "ERROR");
}

function ValueList({
  values,
  isTargetField = false,
}: {
  values: Record<string, string | number | boolean | null>;
  isTargetField?: boolean;
}) {
  const entries = Object.entries(values);
  if (entries.length === 0) return <>-</>;
  return (
    <dl className="flex flex-col gap-0.5">
      {entries.map(([key, value]) => (
        <div key={key} className="flex gap-2">
          <dt className="text-muted">{isTargetField ? targetFieldLabel(key) : key}</dt>
          <dd className="text-ink">
            {value === null
              ? "(비어 있음)"
              : isTargetField
                ? previewValue(key, value)
                : String(value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** 계약이 이어질 매물과 고객. 이어지지 않은 항목은 확인 칸이 이유를 알린다. */
function RelationList({ matches }: { matches: NonNullable<PreviewRow["relationMatches"]> }) {
  const linked = matches.filter((match) => match.targetId !== null);
  if (linked.length === 0) return <>없음</>;
  return (
    <ul className="flex flex-col gap-1">
      {linked.map((match) => (
        <li key={`${match.sourceField}-${match.targetType}-${match.targetId}`}>
          {ENTITY_TYPE_LABEL[match.targetType] ?? "자료"} {match.targetId}번
        </li>
      ))}
    </ul>
  );
}

/** 값이 있는데 옮기지 않는 열. 실행하면 되돌려 넣을 수 없으므로 실행 전에 열 이름과 이유를 알린다. */
function ExcludedColumns({ columns }: { columns: NonNullable<Preservation["columns"]> }) {
  return (
    <FormNotice>
      <span className="block">
        값이 있지만 사이로에 남지 않는 열이 있습니다. 필요한 열이면 위의 열 연결을 바꾼 뒤 실행해
        주세요. 민감한 정보로 보이는 열은 남길 수 없습니다.
      </span>
      {columns.map(({ sourceColumn, nonEmptyRows, excludedReason }) => {
        const reason = EXCLUDE_REASON_LABEL[excludedReason as keyof typeof EXCLUDE_REASON_LABEL];
        return (
          <span key={sourceColumn} className="block break-all">
            {sourceColumn} · 값이 있는 {nonEmptyRows}행{reason ? ` · ${reason}` : ""}
          </span>
        );
      })}
    </FormNotice>
  );
}

function Summary({ summary }: { summary: ImportPreview["summary"] }) {
  const items = [
    { label: "행 수", value: summary.rowCount },
    { label: "오류 행", value: summary.errorRowCount },
    { label: "경고", value: summary.warningCount },
    { label: "새로 만들 행", value: previewNewCount(summary) },
    { label: "중복 제외", value: summary.duplicateCount },
    { label: "연결 후보", value: summary.relationMatchCount },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {items.map((item) => (
        <div key={item.label} className="rounded-control border border-line bg-surface px-4 py-3">
          <dt className="text-caption text-ink-2">{item.label}</dt>
          <dd className="text-h3 font-bold text-ink">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function PreviewBody({
  batchId,
  version,
  targetType,
  isLocked,
  isRefreshing,
  data,
  page,
  size,
  onlyErrors,
  onOnlyErrorsChange,
  onPageChange,
  onSizeChange,
  onExecutionError,
  executeLock,
  lockStateKey,
}: Props & {
  executeLock: ReturnType<typeof useUncertainLock>;
  /** 실행 요청을 보내는 순간의 잠금 표식. 응답을 기다리는 사이 바뀔 수 있는 값을 쓰지 않으려고 요청 변수에 실어 보낸다. */
  lockStateKey: string;
  /** 미리보기를 다시 받는 중이면 화면의 미리보기가 서버 매핑과 다를 수 있어 실행을 잠시 막는다. */
  isRefreshing: boolean;
  data: ImportPreview;
  page: number;
  size: PageSize;
  onlyErrors: boolean;
  onOnlyErrorsChange: (checked: boolean) => void;
  onPageChange: (page: number) => void;
  onSizeChange: (size: PageSize) => void;
  onExecutionError: (error: string | undefined) => void;
}) {
  const queryClient = useQueryClient();
  const isContract = targetType === "CONTRACT";
  // 열 연결 패널의 기존 자료만 구독한다. 원본 파일을 다시 요청하지 않는다.
  const mapping = useMappingSuggestion(batchId, false).data;
  const requiresManager =
    targetType === "PROPERTY" &&
    needsRecoveryManager(
      data,
      mapping?.suggestion.sourceColumns.map((c) => c.name) ??
        Object.keys(data.rows[0]?.sourceValues ?? {}),
    );
  const execution = useImportExecutionOptions(
    batchId,
    targetType === "PROPERTY",
    false,
    !isLocked,
    isContract,
    requiresManager,
  );
  const tellsExcluded = useImportBatches().data?.sessions === true;
  const excluded = useExcludedColumns(batchId, version, tellsExcluded);
  const excludedColumns = excluded.data ?? [];
  const [confirmedPreview, setConfirmedPreview] = useState<{
    version: number;
    page: number;
    size: PageSize;
    managingMembershipId?: number;
    data: ImportPreview;
  } | null>(null);
  const mutation = useMutation({
    mutationFn: ({
      batchId,
      version,
      managingMembershipId,
    }: {
      batchId: number;
      managingMembershipId?: number;
      version: number;
      lockStateKey: string;
    }) => executeImport({ batchId, version, managingMembershipId }),
    onMutate: (variables) => executeLock.markPending("가져오기 실행", variables.lockStateKey),
    onSuccess: async (_result, variables) => {
      setConfirmedPreview(null);
      await executeLock.settle("가져오기 실행", variables.lockStateKey, async () => {
        await queryClient.invalidateQueries({ queryKey: migrationKeys.batch(batchId) });
        await queryClient.invalidateQueries({ queryKey: migrationKeys.batches });
      });
    },
    onError: async (caught, variables) => {
      setConfirmedPreview(null);
      const uncertain = isOutcomeUncertain(caught);
      if (uncertain) executeLock.markUncertain("가져오기 실행", variables.lockStateKey);
      else executeLock.clear();
      onExecutionError(
        uncertain
          ? IMPORT_COPY.outcomeUnconfirmed("가져오기 실행")
          : describeExecutionError(caught, "가져오기를 시작하지 못했습니다."),
      );
      // 다른 탭·사용자가 매핑을 바꿨으면 지금 서버의 상세와 미리보기를 다시 받아 다시 확인받는다.
      // 응답을 받지 못했다면 서버가 이미 실행을 시작했을 수 있어 상태를 다시 읽고, 진행 중이면 조회가 이어받는다.
      if (uncertain || (caught instanceof ApiError && caught.code === "VERSION_CONFLICT")) {
        await queryClient.invalidateQueries({ queryKey: migrationKeys.batch(batchId) });
        await queryClient.invalidateQueries({ queryKey: migrationKeys.batches });
      }
    },
  });

  const rows = onlyErrors ? data.rows.filter(isErrorRow) : data.rows;

  const newCount = previewNewCount(data.summary);
  const hasNothingToImport = newCount <= 0;
  // 이 화면에서 방금 보낸 요청의 대기 중 잠금은 확인 창의 처리 중 표시가 맡고, 그 밖의 잠금(이전 화면의 요청·결과 미확정)만 실행을 막는다.
  const isHeldByEarlierRequest = executeLock.isHeld && !mutation.isPending;
  const canExecute =
    !isLocked &&
    !isRefreshing &&
    // 옮기지 않는 열을 알리기 전에 실행하지 않게 한다.
    !(tellsExcluded && excluded.isPending) &&
    execution.canRun &&
    !hasNothingToImport &&
    !isHeldByEarlierRequest;
  if (
    confirmedPreview &&
    (!canExecute ||
      confirmedPreview.version !== version ||
      confirmedPreview.managingMembershipId !== execution.managingMembershipId ||
      confirmedPreview.page !== page ||
      confirmedPreview.size !== size ||
      confirmedPreview.data !== data)
  ) {
    setConfirmedPreview(null);
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-caption text-ink-2">{IMPORT_COPY.previewIntro}</p>
      <Summary summary={data.summary} />
      <PreservationSummary
        preservation={data.preservation}
        completeness={data.completeness}
        isContract={isContract}
        mode="preview"
      />
      {excludedColumns.length > 0 ? <ExcludedColumns columns={excludedColumns} /> : null}
      {excluded.isError ? (
        <div className="flex flex-wrap items-center gap-3">
          <FormNotice>
            값이 있는데 옮기지 않는 열이 있는지 확인하지 못했습니다. 다시 확인하거나 위의 열
            연결에서 &apos;제외&apos;로 둔 열을 살펴봐 주세요.
          </FormNotice>
          <Button
            size="sm"
            variant="outlined"
            isLoading={excluded.isFetching}
            onClick={() => void excluded.refetch()}
          >
            다시 확인
          </Button>
        </div>
      ) : null}
      {data.summary.errorRowCount > 0 ? (
        <p role="note" className="text-caption text-ink">
          {IMPORT_COPY.errorRowNotice}
        </p>
      ) : null}
      {data.summary.duplicateCount > 0 ? (
        <p role="note" className="text-caption text-ink">
          {IMPORT_COPY.skippedHint}
        </p>
      ) : null}
      {data.duplicateWarnings && data.duplicateWarnings.length > 0 ? (
        <section aria-label="중복 경고" className="flex flex-col gap-2">
          <h3 className="text-body font-semibold text-ink">중복 경고</h3>
          <ul className="flex flex-col gap-1 text-caption text-ink-2">
            {data.duplicateWarnings.map((item) => (
              <li key={`${item.sourceRowNumber}-${item.sourceId}`}>
                {item.sourceRowNumber}행
                {item.sourceId ? ` · ${item.sourceSystem} ${item.sourceId}` : ""}은 이미 사이로에
                있는 자료(번호 {item.existingTargetId})와 겹쳐 새로 만들지 않습니다.
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <Checkbox
        label="오류 행만 보기 (현재 페이지)"
        checked={onlyErrors}
        onCheckedChange={onOnlyErrorsChange}
      />
      <DataTable<PreviewRow>
        caption="미리보기 행"
        rows={rows}
        getRowId={(row) => String(row.sourceRowNumber)}
        totalCount={data.totalElements}
        page={page}
        pageSize={size}
        onPageChange={onPageChange}
        onPageSizeChange={onSizeChange}
        emptyMessage={onlyErrors ? "이 페이지에 오류 행이 없습니다." : "표시할 행이 없습니다."}
        columns={[
          { key: "row", header: "행", render: (row) => `${row.sourceRowNumber}행` },
          {
            key: "source",
            header: "원본값",
            // 확인 칸의 긴 안내 문구가 값 칸을 한 글자씩 세로로 접지 않도록 최소 폭을 둔다.
            widthClass: "min-w-[14rem]",
            render: (row) => <ValueList values={row.sourceValues} />,
          },
          {
            key: "normalized",
            header: "바뀔 값",
            widthClass: "min-w-[14rem]",
            render: (row) => <ValueList values={row.normalizedValues} isTargetField />,
          },
          {
            key: "judgement",
            header: "중복 판정",
            render: (row) => {
              const judgement = DUPLICATE_JUDGEMENT[row.duplicateJudgement];
              return (
                <StatusBadge
                  tone={judgement?.tone ?? "gray"}
                  label={judgement?.label ?? row.duplicateJudgement}
                />
              );
            },
          },
          ...(isContract
            ? [
                {
                  key: "relations",
                  header: "이을 자료",
                  widthClass: "min-w-[8rem]",
                  render: (row: PreviewRow) => <RelationList matches={row.relationMatches ?? []} />,
                },
              ]
            : []),
          {
            key: "warnings",
            header: "확인",
            // 값 칸에 최소 폭을 준 만큼 확인 칸도 한 글자씩 접히지 않게 하고, 좁은 화면은 표의 가로 스크롤에 맡긴다.
            widthClass: "min-w-[12rem]",
            render: (row) =>
              (row.warnings ?? []).length === 0 ? (
                "문제 없음"
              ) : (
                <ul className="flex flex-col gap-1">
                  {(row.warnings ?? []).map((warning) => (
                    <li
                      key={`${warning.code}-${warning.field ?? ""}`}
                      className={
                        warning.severity === "ERROR" ? "font-semibold text-danger" : "text-ink"
                      }
                    >
                      [{warning.severity === "ERROR" ? "오류" : "경고"}] {warning.message}
                      {rowCodeGuide(warning.code, warning.field) ? (
                        <span className="block font-normal text-ink-2">
                          {rowCodeGuide(warning.code, warning.field)}
                        </span>
                      ) : null}
                      {warning.suggestedValue ? (
                        <span className="block font-normal text-ink-2">
                          {IMPORT_COPY.suggestedLater(warning.suggestedValue)}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ),
          },
        ]}
      />
      {execution.options}
      {hasNothingToImport ? <FormAlert>{IMPORT_COPY.nothingToImport}</FormAlert> : null}
      <div>
        <Button
          disabled={!canExecute}
          isLoading={mutation.isPending}
          onClick={() => {
            onExecutionError(undefined);
            setConfirmedPreview({
              version,
              page,
              size,
              data,
              managingMembershipId: execution.managingMembershipId,
            });
          }}
        >
          가져오기 실행
        </Button>
      </div>
      <ConfirmDialog
        isOpen={confirmedPreview !== null && canExecute}
        title="가져오기를 실행하시겠습니까?"
        message={[
          IMPORT_COPY.executeConfirm(
            newCount,
            data.summary.errorRowCount,
            data.summary.duplicateCount,
            execution.hasMonthlyLimit,
          ),
          ...(excludedColumns.length > 0
            ? [`값이 있는 열 ${excludedColumns.length}개는 옮기지 않습니다.`]
            : []),
        ].join(" ")}
        confirmLabel="실행"
        isPending={mutation.isPending}
        guardConfirm
        onConfirm={() => {
          if (confirmedPreview && canExecute) {
            mutation.mutate({
              batchId,
              version: confirmedPreview.version,
              lockStateKey,
              managingMembershipId: confirmedPreview.managingMembershipId,
            });
          }
        }}
        onCancel={() => setConfirmedPreview(null)}
      />
    </div>
  );
}

const previewStateKey = (version: number) => `preview|${version}`;

export function PreviewPanel({ batchId, version, isLocked, targetType }: Props) {
  // 실행 요청의 결과를 모르는 채 같은 미리보기에서 다시 실행하지 못하게 막는다(조회 실패로 화면이 교체돼도 유지).
  const executeLock = useUncertainLock(batchId, previewStateKey(version));
  const queryClient = useQueryClient();
  const [isRechecking, setIsRechecking] = useState(false);
  async function recheck() {
    setIsRechecking(true);
    try {
      await queryClient.invalidateQueries({ queryKey: migrationKeys.batch(batchId) });
      await queryClient.invalidateQueries({ queryKey: migrationKeys.batches });
    } finally {
      setIsRechecking(false);
    }
  }
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<PageSize>(25);
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [executionError, setExecutionError] = useState<string>();
  const query = useImportPreview(batchId, version, { page: page - 1, size });
  const isWaitingTurn = query.isFetching && busySeconds(query.failureReason) !== undefined;
  return (
    <Card title="미리보기">
      {executionError ? <FormAlert>{executionError}</FormAlert> : null}
      {executeLock.isHeld && executeLock.action ? (
        <div className="flex flex-wrap items-center gap-3">
          <FormNotice>
            {IMPORT_COPY.outcomeHeld(executeLock.action, executeLock.secondsLeft)}
          </FormNotice>
          <Button
            variant="outlined"
            size="sm"
            isLoading={isRechecking}
            onClick={() => void recheck()}
          >
            상태 다시 확인
          </Button>
        </div>
      ) : null}
      <div role="status" className="empty:absolute">
        {isWaitingTurn ? (
          <FormNotice announce={false}>{IMPORT_COPY.previewWaiting}</FormNotice>
        ) : null}
      </div>
      <QueryGate query={query} loadingLabel="미리보기를 불러오는 중입니다.">
        {(snapshot) =>
          snapshot ? (
            <PreviewBody
              key={`${batchId}-${snapshot.version}`}
              batchId={batchId}
              targetType={targetType}
              version={snapshot.version}
              isLocked={isLocked}
              isRefreshing={
                query.isFetching ||
                query.isError ||
                query.isPlaceholderData ||
                snapshot.version !== version
              }
              data={snapshot.preview}
              page={page}
              size={size}
              onlyErrors={onlyErrors}
              onOnlyErrorsChange={setOnlyErrors}
              onPageChange={setPage}
              onExecutionError={setExecutionError}
              executeLock={executeLock}
              lockStateKey={previewStateKey(version)}
              onSizeChange={(next) => {
                setSize(next);
                setPage(1);
              }}
            />
          ) : (
            <div className="flex flex-col gap-5">
              <FormAlert>매핑이 바뀌었습니다. 미리보기를 다시 불러와 주세요.</FormAlert>
              <div>
                <Button isLoading={query.isFetching} onClick={() => void query.refetch()}>
                  미리보기 다시 불러오기
                </Button>
              </div>
            </div>
          )
        }
      </QueryGate>
    </Card>
  );
}

"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ImportBatchStatusResponse } from "@/lib/api/contracts/migration.schema";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { useCustomerIntake } from "@/shared/components/feedback/launch-availability";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { isTemporaryFailure, toErrorScreenKind } from "@/shared/api/error-kind";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { StatusBadge, TextLink } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SelectField } from "@/shared/components/ui/select-field";
import { DataMigrationUploadNotice } from "@/shared/legal/data-rights-notices";
import { canUseImport, isImportStaff } from "@/shared/session/import-access";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { assertSessionAcceptsMapping } from "../api/import-sessions.api";
import { selectImportSheet } from "../api/migration.api";
import { useSessionMappingLock } from "../hooks/import-session-queries";
import { useFocusRescue } from "../hooks/use-focus-rescue";
import type { ImportBatchDetail } from "../api/wire";
import {
  migrationKeys,
  useImportBatch,
  useImportBatches,
  useImportPreservationOutcome,
} from "../hooks/migration-queries";
import {
  BATCH_STATUS,
  EDITABLE_BATCH_STATUSES,
  isActiveSupportLink,
  targetTypeLabel,
} from "../model/labels";
import { canHandleTarget } from "../model/contract-import";
import { IMPORT_COPY, describeMigrationError, remainingRuns } from "../model/messages";
import { MappingPanel } from "./mapping-panel";
import { PreviewPanel } from "./preview-panel";
import {
  LEGACY_UNVERIFIED,
  completedWithSkippedRows,
  hasUnmigratedInfo,
  notPreservedTotal,
  skippedDuplicateCount,
} from "./preservation-summary";
import { PropertyActivationPanel } from "./property-activation-panel";
import { ResultPanel } from "./result-panel";

function SheetSelector({ batch, isLocked }: { batch: ImportBatchDetail; isLocked: boolean }) {
  const queryClient = useQueryClient();
  const sheetsQuery = useQuery<ImportBatchStatusResponse | undefined>({
    queryKey: migrationKeys.sheets(batch.batchId),
    queryFn: () => undefined,
    enabled: false,
  });
  const [error, setError] = useState<string>();
  const upload =
    batch.sheets && batch.sheets.length > 0
      ? { sheets: batch.sheets, selectedSheetName: batch.selectedSheetName ?? "" }
      : sheetsQuery.data;

  const mutation = useMutation({
    mutationFn: selectImportSheet,
    onSuccess: async (result) => {
      setError(undefined);
      queryClient.setQueryData(migrationKeys.sheets(batch.batchId), result);
      await queryClient.invalidateQueries({ queryKey: migrationKeys.batch(batch.batchId) });
      await queryClient.invalidateQueries({ queryKey: migrationKeys.suggestion(batch.batchId) });
    },
    onError: (caught) => setError(describeMigrationError(caught, "시트를 바꾸지 못했습니다.")),
  });

  if (!upload || upload.sheets.length <= 1) return null;
  return (
    <div className="flex flex-col gap-2">
      <SelectField
        label={IMPORT_COPY.sheetLabel}
        value={upload.selectedSheetName}
        options={upload.sheets.map((sheet) => ({
          value: sheet.name,
          label: `${sheet.name} (${sheet.rowCount}행)`,
        }))}
        disabled={isLocked || mutation.isPending}
        onValueChange={(sheetName) =>
          mutation.mutate({ batchId: batch.batchId, sheetName, version: batch.version })
        }
      />
      {error ? <FormAlert>{error}</FormAlert> : null}
    </div>
  );
}

function Body({ batch, sessionId }: { batch: ImportBatchDetail; sessionId?: number }) {
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const intake = useCustomerIntake();
  const list = useImportBatches();
  const remaining = remainingRuns(list);
  const linked = list.data?.items.find((item) => item.batchId === batch.batchId);
  const isManaged = isActiveSupportLink(linked?.supportRequestStatus);
  const isLocked = isReadOnly || isManaged;
  // 서버가 묶음 번호를 알려 주면 그 값을, 아니면 묶음에서 열 때 받은 번호를 쓴다.
  const parentSession = batch.sessionId === undefined ? sessionId : batch.sessionId;
  const isEditable = EDITABLE_BATCH_STATUSES.includes(batch.status);
  const sessionLock = useSessionMappingLock(parentSession, isEditable);
  const isInputLocked = isLocked || !intake.allowed || sessionLock.reason !== null;
  const isFinished = batch.status === "COMPLETED" || batch.status === "FAILED";
  const outcome = useImportPreservationOutcome(batch.batchId, isFinished);
  // 보존 조회 상태를 한 값으로 통일한다. 조회가 끝나 있고 다시 읽는 중도 아닐 때만 그 결과를 믿는다.
  // 처음 조회하거나 다시 읽는 동안에는 캐시에 남은 완료 판정·완료 문구·실패 안내를 모두 숨기고 '결과 확인 중'으로 본다.
  const fresh = outcome.isSuccess && !outcome.isFetching;
  const verdict = fresh ? outcome.data : null;
  const preservationData = verdict?.response ?? null;
  // 배치 상세의 completeness·preservation 필드는 대체값으로 쓰지 않는다. 조회 중·실패·재확인 중에는 상세에 판정이 있어도
  // 완료로 보이지 않게 보존 조회 결과만 믿는다.
  const completeness = preservationData?.completeness;
  const fileDeleted = verdict?.fileDeleted === true;
  const isCompleted = batch.status === "COMPLETED";
  // 보존 현황 조회가 실패했거나 판정이 빠진 응답이면 완료인지 알 수 없다. 서버가 구버전인지도 알 수 없으므로
  // (404가 구버전과 배치 없음에서 같다) 완료라고 하지 않고 다시 확인하게 한다. 구 서버와의 호환은 두지 않는다.
  const lookupFailed = isFinished && verdict?.failed === true;
  // 처음 조회 중이거나, 캐시된 결과를 다시 읽는 중이거나, 실패 뒤 '다시 확인'을 누른 동안.
  const checking = isFinished && !fresh;
  const checkLabel = checking
    ? IMPORT_COPY.preservationChecking
    : lookupFailed
      ? IMPORT_COPY.preservationCheckFailedBadge
      : null;
  // 원본 보관 기간이 지나 서버가 판정할 수 없다고 답했다.
  const verdictMissing = isCompleted && !completeness && fileDeleted;
  const skipped = skippedDuplicateCount(preservationData, batch.counts);
  // 서버가 completeness를 준 경우, 전체 이전이 아니면 녹색 '완료' 대신 중립 배지를 보인다.
  const needsReview =
    isCompleted &&
    Boolean(completeness) &&
    (hasUnmigratedInfo(null, completeness, null) ||
      notPreservedTotal(preservationData, completeness, skipped) > 0);
  const skippedComplete = isCompleted && completedWithSkippedRows(completeness, skipped);
  const status =
    isCompleted && checkLabel
      ? { label: checkLabel, tone: "gray" as const }
      : verdictMissing || (isCompleted && completeness === LEGACY_UNVERIFIED)
        ? { label: "보존 여부 확인 불가", tone: "gray" as const }
        : needsReview
          ? { label: "일부 확인 필요", tone: "gray" as const }
          : skippedComplete
            ? {
                label: IMPORT_COPY.skippedDuplicatesBadge(skipped),
                tone: "green" as const,
              }
            : BATCH_STATUS[batch.status];
  // 저장된 미리보기부터 도착해도 열 연결을 읽기 전에는 실행할 수 없다.
  const [draftBlocked, setDraftBlocked] = useState(true);
  const expectedSheet =
    batch.targetType === "CUSTOMER" ? "고객" : batch.targetType === "PROPERTY" ? "매물" : null;
  const selected = batch.sheets?.find((sheet) => sheet.name === batch.selectedSheetName);
  const wrongSheet =
    expectedSheet &&
    selected &&
    selected.name !== expectedSheet &&
    (selected.name === "고객" || selected.name === "매물") &&
    batch.sheets?.some((sheet) => sheet.name === expectedSheet);
  const sheetWarning = wrongSheet
    ? `현재 ${selected.name} 시트가 선택되어 있습니다. ${expectedSheet} 시트로 바꿔 주세요.`
    : selected?.rowCount === 0
      ? "선택한 시트에 자료가 없습니다. 첫 행은 열 이름, 2행부터는 자료가 있는지 확인하세요."
      : null;
  const hasMapping = batch.status === "MAPPING" || batch.status === "PREVIEW";

  // 실행이 끝나면 이력의 건수도 한 번 더 읽어 두 화면을 맞춘다. 실행 중에도 건수를 알려 주는 서버에서만 필요하다.
  const wasExecuting = useRef(false);
  const isLive = typeof batch.retryable === "boolean";
  useEffect(() => {
    const executing = batch.status === "EXECUTING";
    if (isLive && wasExecuting.current && !executing) {
      void queryClient.invalidateQueries({ queryKey: migrationKeys.batches });
      void queryClient.invalidateQueries({ queryKey: migrationKeys.rowsAll(batch.batchId) });
    }
    wasExecuting.current = executing;
  }, [batch.status, batch.batchId, isLive, queryClient]);

  // 보존 조회 상태별 안내 한 줄. 상태 영역과 결과 상태 제목이 같은 글을 쓴다.
  const showRecheck = isFinished && outcome.data?.failed === true;
  const notice = !isFinished
    ? null
    : showRecheck
      ? outcome.isFetching
        ? IMPORT_COPY.preservationRechecking
        : IMPORT_COPY.preservationCheckFailed
      : outcome.isFetching && !outcome.isPending
        ? IMPORT_COPY.preservationRechecking
        : !isCompleted && outcome.isPending
          ? IMPORT_COPY.preservationCheckingFailedBatch
          : !completeness && fileDeleted
            ? isCompleted
              ? IMPORT_COPY.preservationFileDeleted
              : IMPORT_COPY.preservationFileDeletedFailedBatch
            : null;

  // 다시 확인·실패한 줄 다시 처리 등으로 초점을 가진 버튼이 사라지면 아래 결과 상태 제목으로 초점을 옮긴다.
  const screenRef = useRef<HTMLDivElement>(null);
  const landingRef = useRef<HTMLHeadingElement>(null);
  useFocusRescue(screenRef, landingRef);

  return (
    <div ref={screenRef} className="flex flex-col gap-6">
      <PageHeader
        title={batch.fileName}
        description={`${targetTypeLabel(batch.targetType)} 자료 가져오기`}
        actions={
          <>
            {/* 조회 상태가 바뀌면 보조 기기가 읽도록 항상 그려 두는 상태 영역 안에 배지를 둔다. */}
            <span role="status">
              <StatusBadge tone={status?.tone ?? "gray"} label={status?.label ?? batch.status} />
              {/* 실행 실패 배치는 '실패' 배지를 그대로 두므로 조회 상태는 보조 기기에만 따로 알린다. */}
              {!isCompleted && checkLabel ? <span className="sr-only">{checkLabel}</span> : null}
            </span>
            {parentSession ? (
              <TextLink href={`/import/sessions/${parentSession}`}>묶음으로 돌아가기</TextLink>
            ) : null}
            <TextLink href="/import">가져오기 이력</TextLink>
          </>
        }
      />
      <h2 ref={landingRef} tabIndex={-1} className="sr-only">
        {`가져오기 상태: ${status?.label ?? batch.status}${notice ? `. ${notice}` : ""}`}
      </h2>
      {list.isSuccess ? (
        typeof remaining === "number" ? (
          <p className="text-caption text-ink-2">{IMPORT_COPY.quota(remaining)}</p>
        ) : null
      ) : list.isError ? (
        <Button
          size="sm"
          variant="outlined"
          onClick={() => void list.refetch({ cancelRefetch: false })}
        >
          실행 가능 여부 다시 확인
        </Button>
      ) : null}
      <DataMigrationUploadNotice hasMonthlyLimit={typeof remaining === "number"} />
      {/* 보존 조회의 모든 안내(확인 중·실패·원본 보관 기간 경과·재확인 중)는 처음부터 마운트해 둔 이 하나의 상태 영역의
          글만 바꿔 전달한다. 안내가 있을 때 새로 끼워 넣으면 보조 기기가 읽지 못할 수 있다. 비어 있으면 자리를 차지하지 않는다.
          '다시 확인' 버튼은 다시 읽는 동안에도 같은 자리에 둬 키보드 초점을 잃지 않고, 다시 실패해도 같은 버튼으로 돌아온다. */}
      <div role="status" className="flex flex-wrap items-center gap-3 empty:absolute">
        {notice ? <FormNotice announce={false}>{notice}</FormNotice> : null}
        {showRecheck ? (
          <Button
            variant="outlined"
            size="sm"
            isLoading={outcome.isFetching}
            onClick={() => void outcome.refetch()}
          >
            {IMPORT_COPY.preservationRecheck}
          </Button>
        ) : null}
      </div>
      {/* 확인 중 안내는 확인이 끝나면 사라져 아래 화면을 위로 끌어올리므로 확인이 끝난 뒤의 안내만 보인다(그동안 입력은 잠겨 있다). */}
      {intake.notice && !intake.isPending ? <FormNotice>{intake.notice}</FormNotice> : null}
      {isManaged && linked?.supportRequestId ? (
        <FormNotice>{IMPORT_COPY.managedBySupport}</FormNotice>
      ) : null}
      {isReadOnly ? (
        <FormNotice>
          지금은 읽기만 가능합니다. 대표가 구독·결제 상태를 확인해 이용을 시작하면 다시 진행할 수
          있습니다.
        </FormNotice>
      ) : null}
      {sessionLock.reason === "running" ? (
        <FormNotice>{IMPORT_COPY.mappingLockedByRun}</FormNotice>
      ) : sessionLock.reason === "unknown" ? (
        <div className="flex flex-wrap items-center gap-3">
          <FormAlert>{IMPORT_COPY.mappingLockUnknown}</FormAlert>
          <Button
            size="sm"
            variant="outlined"
            isLoading={sessionLock.isFetching}
            onClick={() => void sessionLock.refetch()}
          >
            묶음 상태 다시 확인
          </Button>
        </div>
      ) : null}
      {isEditable ? (
        <Card title="가져올 시트">
          <SheetSelector batch={batch} isLocked={isInputLocked} />
          {sheetWarning ? <FormAlert>{sheetWarning}</FormAlert> : null}
          <p className="text-caption text-ink-2">
            {batch.rowCount !== null && batch.rowCount !== undefined
              ? `${batch.rowCount}행을 가져올 대상으로 읽었습니다.`
              : "행 수는 매핑을 확정한 뒤 미리보기에서 확인합니다."}
          </p>
        </Card>
      ) : null}
      {isEditable ? (
        <MappingPanel
          key={batch.batchId}
          batchId={batch.batchId}
          version={batch.version}
          isLocked={isInputLocked || Boolean(sheetWarning)}
          beforeSave={parentSession ? () => assertSessionAcceptsMapping(parentSession) : undefined}
          onDraftChange={setDraftBlocked}
        />
      ) : null}
      {hasMapping && draftBlocked ? (
        <FormNotice>열 연결과 출처를 확인하고 매핑을 다시 확정한 뒤 실행하세요.</FormNotice>
      ) : null}
      {hasMapping ? (
        <PreviewPanel
          targetType={batch.targetType}
          batchId={batch.batchId}
          version={batch.version}
          isLocked={isInputLocked || draftBlocked || Boolean(sheetWarning)}
        />
      ) : null}
      {isFinished && <PropertyActivationPanel batch={batch} isLocked={isInputLocked} />}
      {!isEditable ? (
        <ResultPanel
          batch={batch}
          isManaged={isManaged}
          isLocked={isLocked}
          isInputLocked={isInputLocked}
        />
      ) : null}
    </div>
  );
}

function AllowedBody(props: { batch: ImportBatchDetail; sessionId?: number }) {
  const { role } = useOfficeAccess();
  if (!canHandleTarget(role, props.batch.targetType)) return <ErrorScreen kind="forbidden" />;
  return <Body {...props} />;
}

export function ImportBatchScreen({ batchId, sessionId }: { batchId: number; sessionId?: number }) {
  const { role, canImport, context } = useOfficeAccess();
  if (!canUseImport(role, canImport)) return <ErrorScreen kind="forbidden" />;
  return (
    <AuthorizedBatch
      key={`${context.officeId}:${role}:${batchId}`}
      batchId={batchId}
      sessionId={sessionId}
    />
  );
}

function AuthorizedBatch({ batchId, sessionId }: { batchId: number; sessionId?: number }) {
  const { context, role } = useOfficeAccess();
  const query = useImportBatch(batchId);
  // 허용받은 직원도 자신이 올린 파일만 볼 수 있다. 대표 세션의 이전 캐시를 먼저 그리지 않는다.
  if (isImportStaff(role) && !query.isFetchedAfterMount) {
    return <PageSkeleton label="가져오기 정보를 불러오는 중입니다." />;
  }
  if (isImportStaff(role) && query.data && (!query.isError || isTemporaryFailure(query.error))) {
    if (query.data.officeId !== context.officeId || query.data.batchId !== batchId)
      return <ErrorScreen kind="forbidden" />;
    return (
      <>
        {query.isError ? (
          <div className="flex flex-wrap items-center gap-3">
            <FormAlert>
              최신 상태를 확인하지 못했습니다. 다시 확인하면 이어서 볼 수 있습니다.
            </FormAlert>
            <Button
              size="sm"
              variant="outlined"
              isLoading={query.isFetching}
              onClick={() => void query.refetch()}
            >
              다시 확인
            </Button>
          </div>
        ) : null}
        <div hidden={query.isError} inert={query.isError}>
          <AllowedBody batch={query.data} sessionId={sessionId} />
        </div>
      </>
    );
  }
  if (isImportStaff(role) && query.isError) {
    return (
      <ErrorScreen
        kind={toErrorScreenKind(query.error)}
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }
  return (
    <QueryGate query={query} loadingLabel="가져오기 정보를 불러오는 중입니다.">
      {(batch) =>
        batch.officeId === context.officeId && batch.batchId === batchId ? (
          <AllowedBody batch={batch} sessionId={sessionId} />
        ) : (
          <ErrorScreen kind="forbidden" />
        )
      }
    </QueryGate>
  );
}

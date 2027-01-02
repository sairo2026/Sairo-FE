"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ApiError } from "@/shared/api/api-error";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { DetailList, TextLink } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { cancelImport, retryFailedImport, stopImport } from "../api/migration.api";
import type { ImportBatchDetail } from "../api/wire";
import { migrationKeys, useImportBatches, useImportPreservation } from "../hooks/migration-queries";
import { useUncertainLock } from "../hooks/use-uncertain-lock";
import { PreservationSummary } from "./preservation-summary";
import { ReconciliationPanel } from "./reconciliation-panel";
import { RowResults } from "./row-results";
import { useImportExecutionOptions } from "./import-execution-options";
import { ENTITY_TYPE_LABEL, SKIP_REASON_LABEL, notCancelledReason } from "../model/labels";
import { CONTRACT_IMPORT_COPY } from "../model/contract-import";
import {
  IMPORT_COPY,
  describeExecutionError,
  describeMigrationError,
  isOutcomeUncertain,
  remainingRuns,
  retryRowsLabel,
  retryRowsNotice,
} from "../model/messages";

type Props = {
  batch: ImportBatchDetail;
  /** 이전 지원 신청에 연결돼 직접 실행하거나 멈출 수 없는 파일. */
  isManaged: boolean;
  isLocked: boolean;
  isInputLocked: boolean;
};

const CLOCK_REFRESH_MS = 30_000;

const CREATED_LIST_LINK: Record<string, { href: string; label: string }> = {
  CUSTOMER: { href: "/customers", label: "고객 목록 보기" },
  PROPERTY: { href: "/properties", label: "매물 목록 보기" },
  CONTRACT: { href: "/contracts", label: "계약 목록 보기" },
};

function SkippedReasons({
  counts,
  targetType,
}: {
  counts: NonNullable<ImportBatchDetail["counts"]>;
  targetType: string;
}) {
  const reasons = counts.skippedByReason;
  if (!reasons || counts.skippedDuplicate === 0) return null;
  const items = (Object.keys(SKIP_REASON_LABEL) as Array<keyof typeof SKIP_REASON_LABEL>)
    .filter((key) => reasons[key] > 0)
    .map((key) => ({
      label:
        targetType === "CONTRACT" && key === "duplicateExisting"
          ? "이미 있는 계약과 겹침"
          : SKIP_REASON_LABEL[key],
      value: `${reasons[key]}건`,
    }));
  if (items.length === 0) return null;
  return (
    <section aria-label={IMPORT_COPY.skippedReasonsTitle} className="flex flex-col gap-2">
      <p className="text-caption text-ink-2">{IMPORT_COPY.skippedReasonsTitle}</p>
      <DetailList items={items} />
    </section>
  );
}

/** 진행 건수가 이 시간 동안 바뀌지 않으면 멈춘 것일 수 있다고 알린다. 큰 묶음을 한 번에 처리하는 구간을 고려해 넉넉히 잡는다. */
export const STALLED_AFTER_MS = 10 * 60_000;
const STALL_CHECK_MS = 30_000;

function Progress({ batch }: { batch: ImportBatchDetail }) {
  const counts = batch.counts;
  const total = counts?.total ?? 0;
  const done = counts ? counts.succeeded + counts.failed + counts.skippedDuplicate : 0;
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  // 건수가 마지막으로 바뀐 시각을 기억해 두고, 가끔 시계를 갱신해 오래 멈췄는지 본다.
  // at은 마지막으로 건수가 바뀐 것을 이 화면에서 확인한 시각, hiddenMs는 그 뒤 탭이 가려져 조회가 멈춰 있던 시간이다.
  const [seen, setSeen] = useState(() => ({ done, at: new Date().getTime(), hiddenMs: 0 }));
  const [clock, setClock] = useState(() => new Date().getTime());
  if (seen.done !== done) setSeen({ done, at: new Date().getTime(), hiddenMs: 0 });
  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date().getTime()), STALL_CHECK_MS);
    // 탭이 백그라운드에 있는 동안은 조회가 멈춰 있으므로 그 시간은 멈춘 시간으로 세지 않고, 마지막 변화 시각은 그대로 둔다.
    let hiddenAt: number | null =
      document.visibilityState === "hidden" ? new Date().getTime() : null;
    const onVisibilityChange = () => {
      const at = new Date().getTime();
      if (document.visibilityState === "hidden") {
        hiddenAt ??= at;
        return;
      }
      if (hiddenAt !== null) {
        const hiddenStart = hiddenAt;
        // 마지막 변화 시각 이후와 겹치는 숨김 시간만 공제한다(숨긴 사이 진행 건수가 바뀌었다면 그 이전은 세지 않는다).
        setSeen((previous) => ({
          ...previous,
          hiddenMs: previous.hiddenMs + Math.max(0, at - Math.max(hiddenStart, previous.at)),
        }));
      }
      hiddenAt = null;
      setClock(at);
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);
  const isStalled = clock - seen.at - seen.hiddenMs >= STALLED_AFTER_MS;
  return (
    <div className="flex flex-col gap-2">
      <div
        role="progressbar"
        aria-label="가져오기 진행률"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-3 w-full overflow-hidden rounded-full bg-primary-soft"
      >
        <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-caption text-ink-2" role="status">
        {IMPORT_COPY.progress(done, total)} ({percent}%)
      </p>
      {isStalled ? (
        <FormNotice>
          {IMPORT_COPY.stalled} 이 화면에서 진행 건수가 마지막으로 바뀐 것을 확인한 시각은{" "}
          {formatSeoulDateTime(new Date(seen.at).toISOString())}입니다.
        </FormNotice>
      ) : null}
    </div>
  );
}

export function ResultPanel({ batch, isManaged, isLocked, isInputLocked }: Props) {
  const queryClient = useQueryClient();
  const { role } = useOfficeAccess();
  const batches = useImportBatches();
  const hasMonthlyLimit = typeof remainingRuns(batches) === "number";
  // 묶음을 받는 서버는 모든 자료 종류의 원본 대조를 받는다.
  const canReconcile = batches.data?.sessions === true;
  const isContract = batch.targetType === "CONTRACT";
  // 확인 창을 연 시점의 배치 버전. 열어 둔 사이 결과가 바뀌면 서버가 취소를 거절한다.
  const [cancelVersion, setCancelVersion] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  // 처리 결과를 모르는 채 상태를 다시 읽는 동안에는 같은 요청을 다시 보내지 못하게 하고,
  // 다시 읽은 결과 화면 상태가 바뀌었다면 "확인하지 못했습니다" 안내는 더 이상 보이지 않게 한다.
  const [isRechecking, setIsRechecking] = useState(false);
  const [uncertainAt, setUncertainAt] = useState<string | null>(null);
  const stateKey = `${batch.status}|${JSON.stringify(batch.counts ?? null)}`;
  // 결과를 모르는 요청은 화면이 조회 실패로 교체돼도, 다시 읽은 상태가 그대로여도 곧바로 다시 보내지 못하게 막아 둔다.
  const lock = useUncertainLock(batch.batchId, stateKey);
  const isActionBlocked = isRechecking || lock.isHeld;

  async function recheck() {
    setUncertainAt(stateKey);
    setIsRechecking(true);
    try {
      await refresh();
    } finally {
      setIsRechecking(false);
    }
  }

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: migrationKeys.batch(batch.batchId) });
    await queryClient.invalidateQueries({ queryKey: migrationKeys.batches });
    await queryClient.invalidateQueries({ queryKey: migrationKeys.preservation(batch.batchId) });
    await queryClient.invalidateQueries({ queryKey: migrationKeys.rowsAll(batch.batchId) });
    await queryClient.invalidateQueries({ queryKey: migrationKeys.reconciliation(batch.batchId) });
  }

  const cancelMutation = useMutation({
    mutationFn: ({ batchId, version }: { batchId: number; stateKey: string; version: number }) =>
      cancelImport(batchId, version),
    onMutate: (variables) => lock.markPending("가져오기 취소", variables.stateKey),
    onSuccess: async (_result, variables) => {
      setCancelVersion(null);
      setError(undefined);
      await lock.settle("가져오기 취소", variables.stateKey, refresh);
    },
    onError: async (caught, variables) => {
      setCancelVersion(null);
      setUncertainAt(null);
      const uncertain = isOutcomeUncertain(caught);
      if (uncertain) lock.markUncertain("가져오기 취소", variables.stateKey);
      else lock.clear();
      setError(
        uncertain
          ? IMPORT_COPY.outcomeUnconfirmed("가져오기 취소")
          : describeMigrationError(caught, "가져오기를 취소하지 못했습니다."),
      );
      if (uncertain) await recheck();
      // 확인 창을 연 뒤 결과가 바뀌어 거절됐으면 바뀐 건수를 바로 보여 준다.
      else if (caught instanceof ApiError && caught.status === 409) await refresh();
    },
  });

  const retryMutation = useMutation({
    mutationFn: ({
      batchId,
      version,
      managingMembershipId,
    }: {
      batchId: number;
      stateKey: string;
      version: number;
      managingMembershipId?: number;
    }) => retryFailedImport(batchId, version, managingMembershipId),
    onMutate: (variables) => lock.markPending("다시 처리", variables.stateKey),
    onSuccess: async (_result, variables) => {
      setError(undefined);
      setMessage(IMPORT_COPY.retryDone(hasMonthlyLimit));
      await lock.settle("다시 처리", variables.stateKey, refresh);
    },
    onError: async (caught, variables) => {
      setMessage(undefined);
      setUncertainAt(null);
      const uncertain = isOutcomeUncertain(caught);
      if (uncertain) lock.markUncertain("다시 처리", variables.stateKey);
      else lock.clear();
      setError(
        uncertain
          ? IMPORT_COPY.outcomeUnconfirmed("다시 처리")
          : describeExecutionError(caught, "다시 처리하지 못했습니다."),
      );
      if (uncertain) await recheck();
    },
  });

  // 멈추기 경로가 없는 서버(404)로 확인되면 버튼을 숨긴다.
  const [stopUnavailable, setStopUnavailable] = useState(false);
  const stopMutation = useMutation({
    mutationFn: (seen: { batchId: number; version: number }) =>
      stopImport(seen.batchId, seen.version),
    onSuccess: async () => {
      setError(undefined);
      setMessage("실행을 멈췄습니다. 저장한 줄은 그대로 있습니다.");
      await refresh();
    },
    onError: async (caught) => {
      setUncertainAt(null);
      setMessage(undefined);
      const unavailable = caught instanceof ApiError && caught.status === 404;
      if (unavailable) setStopUnavailable(true);
      setError(
        isOutcomeUncertain(caught)
          ? IMPORT_COPY.outcomeUnconfirmed("실행 멈추기")
          : unavailable
            ? "지금은 실행을 멈출 수 없습니다. 실행은 그대로 이어집니다."
            : describeMigrationError(caught, "실행을 멈추지 못했습니다."),
      );
      if (isOutcomeUncertain(caught)) await recheck();
      else await refresh();
    },
  });

  const counts = batch.counts;
  const isExecuting = batch.status === "EXECUTING";
  // 다시 처리할 수 있는지를 알려 주는 서버는 실행 멈추기와, 멈춘 실행의 취소도 받는다.
  const tellsRetryable = typeof batch.retryable === "boolean";
  const isCompleted = batch.status === "COMPLETED";
  const isFailed = batch.status === "FAILED";
  const canRetryRows = tellsRetryable
    ? batch.retryable === true && !isExecuting
    : !!counts &&
      (isCompleted || isFailed) &&
      (counts.failed > 0 || (isFailed && counts.unprocessed > 0));
  // 이전 지원에 연결된 파일은 화면 위에서 이유를 따로 알린다.
  const isRetryClosed =
    batch.retryable === false &&
    !isManaged &&
    (isCompleted || isFailed) &&
    (counts?.failed ?? 0) + (counts?.unprocessed ?? 0) > 0;
  const retryNotice = canRetryRows && counts ? retryRowsNotice(counts) : undefined;
  const execution = useImportExecutionOptions(
    batch.batchId,
    batch.targetType === "PROPERTY",
    true,
    canRetryRows && !isInputLocked,
    isContract,
  );
  // 열별 보존 현황은 대표만 읽을 수 있고 새 서버에만 있다. 없거나 못 읽으면 보존 현황과 완료 문구를 그리지 않는다.
  const preservation = useImportPreservation(batch.batchId, isCompleted || isFailed);
  // 배치 화면 상단 배지와 같은 기준: 조회가 끝나 있고 다시 읽는 중이 아닐 때만 보존 판정을 본문에 쓴다.
  // 배치 상세의 completeness·preservation 필드는 대체값으로 쓰지 않는다(조회 상태가 항상 우선).
  const preservationData =
    preservation.isSuccess && !preservation.isFetching ? preservation.data : null;
  const cancellableUntil = batch.cancellableUntil ?? null;
  const isWindowOpen = cancellableUntil !== null && new Date(cancellableUntil).getTime() > now;

  useEffect(() => {
    if (!isWindowOpen) return;
    const timer = window.setInterval(() => setNow(Date.now()), CLOCK_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [isWindowOpen]);

  const canCancel = (isCompleted || (isFailed && tellsRetryable)) && isWindowOpen;
  const visibleError = uncertainAt !== null && uncertainAt !== stateKey ? undefined : error;
  // 중개보조원은 고객·매물 화면을 열 수 없으므로 갈 수 없는 링크를 보이지 않는다.
  const createdLink = role === "DEPUTY" ? undefined : CREATED_LIST_LINK[batch.targetType];

  return (
    <Card title="실행 결과">
      <div className="flex flex-col gap-5">
        {isExecuting ? <Progress batch={batch} /> : null}
        {isExecuting && tellsRetryable && !stopUnavailable ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="outlined"
              size="sm"
              guardDoubleClick
              // 읽기만 가능한 사무소에서도 멈추기는 할 수 있다.
              disabled={isManaged || isRechecking}
              isLoading={stopMutation.isPending}
              onClick={() =>
                stopMutation.mutate({ batchId: batch.batchId, version: batch.version })
              }
            >
              실행 멈추기
            </Button>
            <p className="text-caption text-ink-2">
              저장한 줄은 그대로 남고, 남은 줄은 나중에 이어서 처리할 수 있습니다.
            </p>
          </div>
        ) : null}
        {counts ? (
          <DetailList
            items={[
              { label: "전체", value: `${counts.total}건` },
              { label: "성공", value: `${counts.succeeded}건` },
              { label: "실패", value: `${counts.failed}건` },
              { label: "중복 제외", value: `${counts.skippedDuplicate}건` },
              { label: "미처리", value: `${counts.unprocessed}건` },
            ]}
          />
        ) : null}
        {counts ? <SkippedReasons counts={counts} targetType={batch.targetType} /> : null}
        {!isExecuting && (isCompleted || isFailed) ? (
          <PreservationSummary
            preservation={preservationData}
            completeness={preservationData?.completeness}
            counts={counts}
            isContract={isContract}
            mode="result"
          />
        ) : null}
        {canReconcile && (isCompleted || isFailed) ? (
          <ReconciliationPanel batchId={batch.batchId} />
        ) : null}
        {counts && !isExecuting && (isCompleted || batch.status === "FAILED") ? (
          <div id="import-row-results">
            <RowResults
              batch={batch}
              counts={counts}
              isLocked={isInputLocked}
              isRetryClosed={isRetryClosed}
            />
          </div>
        ) : null}
        {batch.failureReason && !isExecuting ? (
          <FormNotice>{batch.failureReason}</FormNotice>
        ) : null}
        {batch.executedAt ? (
          <p className="text-caption text-ink-2">
            실행 시각 {formatSeoulDateTime(batch.executedAt)}
          </p>
        ) : null}
        {isCompleted || canCancel ? (
          <p className="text-caption text-ink-2">
            {canCancel && cancellableUntil
              ? IMPORT_COPY.cancelWindow(formatSeoulDateTime(cancellableUntil))
              : IMPORT_COPY.cancelExpired}
          </p>
        ) : null}
        {batch.status === "CANCELLED" && batch.cancelSummary ? (
          <section aria-label="취소 결과" className="flex flex-col gap-3">
            <p className="text-body text-ink">
              {batch.cancelSummary.cancelledCount}건을 취소했습니다.
            </p>
            {batch.cancelSummary.notCancelled.length > 0 ? (
              <>
                <p className="text-caption text-ink-2">취소되지 않고 남은 항목</p>
                <ul className="flex flex-col gap-1 text-caption text-ink">
                  {batch.cancelSummary.notCancelled.map((item) => (
                    <li key={`${item.entityType}-${item.entityId}`}>
                      {ENTITY_TYPE_LABEL[item.entityType] ?? item.entityType} {item.entityId}:{" "}
                      {notCancelledReason(item.entityType, item.reason)}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </section>
        ) : null}
        {visibleError ? <FormAlert>{visibleError}</FormAlert> : null}
        {lock.isHeld && lock.action ? (
          <div className="flex flex-wrap items-center gap-3">
            <FormNotice>{IMPORT_COPY.outcomeHeld(lock.action, lock.secondsLeft)}</FormNotice>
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
        {message ? (
          <p role="status" className="text-caption font-semibold text-primary">
            {message}
          </p>
        ) : null}
        {(isCompleted || isFailed) && createdLink && (counts?.succeeded ?? 0) > 0 ? (
          <TextLink href={createdLink.href}>{createdLink.label}</TextLink>
        ) : null}
        {isRetryClosed ? (
          <FormNotice>
            {(counts?.failed ?? 0) > 0
              ? IMPORT_COPY.retryClosed
              : IMPORT_COPY.retryClosedUnprocessed}
            {batch.sessionId ? " 묶음을 실행하는 중이면 끝난 뒤 다시 확인해 주세요." : null}
          </FormNotice>
        ) : null}
        {execution.options}
        {retryNotice ? <p className="text-caption text-ink-2">{retryNotice}</p> : null}
        {isCompleted || isFailed ? (
          <div className="flex flex-wrap gap-3">
            {canRetryRows ? (
              <Button
                variant="outlined"
                disabled={isInputLocked || isActionBlocked || !execution.canRun}
                guardDoubleClick
                isLoading={retryMutation.isPending}
                onClick={() => {
                  if (execution.canRun && !isActionBlocked)
                    retryMutation.mutate({
                      batchId: batch.batchId,
                      stateKey,
                      version: batch.version,
                      managingMembershipId: execution.managingMembershipId,
                    });
                }}
              >
                {retryRowsLabel(counts)}
              </Button>
            ) : null}
            {isCompleted || canCancel ? (
              <Button
                variant="ghost"
                disabled={isLocked || !canCancel || isActionBlocked}
                onClick={() => setCancelVersion(batch.version)}
              >
                가져오기 취소
              </Button>
            ) : null}
          </div>
        ) : null}
        <ConfirmDialog
          isOpen={cancelVersion !== null}
          title="가져오기를 취소하시겠습니까?"
          message={isContract ? CONTRACT_IMPORT_COPY.cancelConfirm : IMPORT_COPY.cancelConfirm}
          confirmLabel="가져오기 취소"
          isPending={cancelMutation.isPending}
          onConfirm={() => {
            if (cancelVersion === null) return;
            cancelMutation.mutate({ batchId: batch.batchId, stateKey, version: cancelVersion });
          }}
          onCancel={() => setCancelVersion(null)}
        />
      </div>
    </Card>
  );
}

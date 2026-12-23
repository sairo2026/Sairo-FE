"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { DetailList, TextLink } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { cancelImport, retryFailedImport } from "../api/migration.api";
import type { ImportBatchDetail } from "../api/wire";
import { migrationKeys } from "../hooks/migration-queries";
import { RowResults } from "./row-results";
import { ENTITY_TYPE_LABEL, NOT_CANCELLED_REASONS, SKIP_REASON_LABEL } from "../model/labels";
import { IMPORT_COPY, describeMigrationError, isOutcomeUncertain } from "../model/messages";

type Props = { batch: ImportBatchDetail; isLocked: boolean; isInputLocked: boolean };

const CLOCK_REFRESH_MS = 30_000;

const CREATED_LIST_LINK: Record<string, { href: string; label: string }> = {
  CUSTOMER: { href: "/customers", label: "고객 목록 보기" },
  PROPERTY: { href: "/properties", label: "매물 목록 보기" },
};

function SkippedReasons({ counts }: { counts: NonNullable<ImportBatchDetail["counts"]> }) {
  const reasons = counts.skippedByReason;
  if (!reasons || counts.skippedDuplicate === 0) return null;
  const items = (Object.keys(SKIP_REASON_LABEL) as Array<keyof typeof SKIP_REASON_LABEL>)
    .filter((key) => reasons[key] > 0)
    .map((key) => ({ label: SKIP_REASON_LABEL[key], value: `${reasons[key]}건` }));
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
  const [seen, setSeen] = useState(() => ({ done, at: new Date().getTime() }));
  const [clock, setClock] = useState(() => new Date().getTime());
  if (seen.done !== done) setSeen({ done, at: new Date().getTime() });
  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date().getTime()), STALL_CHECK_MS);
    // 탭이 백그라운드에 있는 동안은 조회가 멈춰 있으므로, 돌아온 시점부터 다시 센다.
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      const at = new Date().getTime();
      setClock(at);
      setSeen((previous) => ({ ...previous, at }));
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  const isStalled = clock - seen.at >= STALLED_AFTER_MS;
  return (
    <div className="flex flex-col gap-2">
      <div
        role="progressbar"
        aria-label="이전 진행률"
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
          {IMPORT_COPY.stalled} 마지막으로 진행 건수가 바뀐 시각은{" "}
          {formatSeoulDateTime(new Date(seen.at).toISOString())}입니다.
        </FormNotice>
      ) : null}
    </div>
  );
}

export function ResultPanel({ batch, isLocked, isInputLocked }: Props) {
  const queryClient = useQueryClient();
  const [isCancelling, setIsCancelling] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  // 처리 결과를 모르는 채 상태를 다시 읽는 동안에는 같은 요청을 다시 보내지 못하게 하고,
  // 다시 읽은 결과 화면 상태가 바뀌었다면 "확인하지 못했습니다" 안내는 더 이상 보이지 않게 한다.
  const [isRechecking, setIsRechecking] = useState(false);
  const [uncertainAt, setUncertainAt] = useState<string | null>(null);
  const stateKey = `${batch.status}|${JSON.stringify(batch.counts ?? null)}`;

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
    await queryClient.invalidateQueries({ queryKey: migrationKeys.rowsAll(batch.batchId) });
  }

  const cancelMutation = useMutation({
    mutationFn: cancelImport,
    onSuccess: async () => {
      setIsCancelling(false);
      setError(undefined);
      await refresh();
    },
    onError: async (caught) => {
      setIsCancelling(false);
      setUncertainAt(null);
      const uncertain = isOutcomeUncertain(caught);
      setError(
        uncertain
          ? IMPORT_COPY.outcomeUnconfirmed("이전 취소")
          : describeMigrationError(caught, "이전을 취소하지 못했습니다."),
      );
      if (uncertain) await recheck();
    },
  });

  const retryMutation = useMutation({
    mutationFn: retryFailedImport,
    onSuccess: async () => {
      setError(undefined);
      setMessage(IMPORT_COPY.retryDone);
      await refresh();
    },
    onError: async (caught) => {
      setMessage(undefined);
      setUncertainAt(null);
      const uncertain = isOutcomeUncertain(caught);
      setError(
        uncertain
          ? IMPORT_COPY.outcomeUnconfirmed("실패한 줄 다시 처리")
          : describeMigrationError(caught, "실패한 줄을 다시 처리하지 못했습니다."),
      );
      if (uncertain) await recheck();
    },
  });

  const counts = batch.counts;
  const isExecuting = batch.status === "EXECUTING";
  const isCompleted = batch.status === "COMPLETED";
  const isFailed = batch.status === "FAILED";
  const cancellableUntil = batch.cancellableUntil ?? null;
  const isWindowOpen = cancellableUntil !== null && new Date(cancellableUntil).getTime() > now;

  useEffect(() => {
    if (!isCompleted || !isWindowOpen) return;
    const timer = window.setInterval(() => setNow(Date.now()), CLOCK_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [isCompleted, isWindowOpen]);

  const canCancel = isCompleted && isWindowOpen;
  const visibleError = uncertainAt !== null && uncertainAt !== stateKey ? undefined : error;
  const createdLink = CREATED_LIST_LINK[batch.targetType];

  return (
    <Card title="실행 결과">
      <div className="flex flex-col gap-5">
        {isExecuting ? <Progress batch={batch} /> : null}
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
        {counts ? <SkippedReasons counts={counts} /> : null}
        {counts && !isExecuting && (isCompleted || batch.status === "FAILED") ? (
          <RowResults batch={batch} counts={counts} isLocked={isInputLocked} />
        ) : null}
        {batch.failureReason && !isExecuting ? (
          <FormNotice>{batch.failureReason}</FormNotice>
        ) : null}
        {batch.executedAt ? (
          <p className="text-caption text-ink-2">
            실행 시각 {formatSeoulDateTime(batch.executedAt)}
          </p>
        ) : null}
        {isCompleted ? (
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
                      {NOT_CANCELLED_REASONS[item.reason] ?? item.reason}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </section>
        ) : null}
        {visibleError ? <FormAlert>{visibleError}</FormAlert> : null}
        {message ? (
          <p role="status" className="text-caption font-semibold text-primary">
            {message}
          </p>
        ) : null}
        {(isCompleted || isFailed) && createdLink && (counts?.succeeded ?? 0) > 0 ? (
          <TextLink href={createdLink.href}>{createdLink.label}</TextLink>
        ) : null}
        {isCompleted || isFailed ? (
          <div className="flex flex-wrap gap-3">
            {counts && (counts.failed > 0 || (isFailed && counts.unprocessed > 0)) ? (
              <Button
                variant="outlined"
                disabled={isInputLocked || isRechecking}
                isLoading={retryMutation.isPending}
                onClick={() => retryMutation.mutate(batch.batchId)}
              >
                실패한 줄만 다시 처리
              </Button>
            ) : null}
            {isCompleted ? (
              <Button
                variant="ghost"
                disabled={isLocked || !canCancel || isRechecking}
                onClick={() => setIsCancelling(true)}
              >
                이전 취소
              </Button>
            ) : null}
          </div>
        ) : null}
        <ConfirmDialog
          isOpen={isCancelling}
          title="이전을 취소하시겠습니까?"
          message={IMPORT_COPY.cancelConfirm}
          confirmLabel="이전 취소"
          isPending={cancelMutation.isPending}
          onConfirm={() => cancelMutation.mutate(batch.batchId)}
          onCancel={() => setIsCancelling(false)}
        />
      </div>
    </Card>
  );
}

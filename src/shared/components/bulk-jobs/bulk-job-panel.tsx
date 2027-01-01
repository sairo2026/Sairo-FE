"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { describeAuthError, isApiCode, isApiStatus } from "@/shared/lib/api-messages";
import { isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import {
  bulkJobStatusLabel,
  bulkJobUnit,
  describeBulkItemReason,
  describeBulkJobError,
  describeBulkJobFailure,
  isActiveBulkJob,
} from "./bulk-job-copy";
import { BulkJobConflicts } from "./bulk-job-conflicts";
import { cancelBulkJob, retryBulkJob } from "./bulk-jobs.api";
import type { BulkJob, BulkJobItem } from "./bulk-jobs.api";
import { bulkJobKeys, refreshBulkJobTargets, useBulkJob, useBulkJobItems } from "./use-bulk-jobs";

const TARGET_PATH: Record<string, string> = { PROPERTY: "/properties", CUSTOMER: "/customers" };

/**
 * 일괄 작업 한 건의 진행 상황과 결과. 작업은 서버에서 처리되므로 이 화면을 닫아도 계속되고,
 * 같은 `jobId`로 다시 열면 이어서 볼 수 있다. 목록·가져오기 화면이 함께 쓴다.
 */
export function BulkJobPanel({
  jobId,
  isBlocked = false,
}: {
  jobId: number;
  /** 목록 조회가 거부된 동안에는 새 작업을 만들지 않는다. */
  isBlocked?: boolean;
}) {
  // 수정된 항목을 새 작업으로 보내면 그 작업을 이어서 보여 준다.
  const [nextId, setNextId] = useState<number | null>(null);
  const shownId = nextId ?? jobId;
  return (
    <div className="flex flex-col gap-4">
      {nextId !== null ? (
        <FormNotice>
          고른 항목을 새 작업으로 처리합니다. 앞선 작업은 목록의 ‘최근 일괄 작업’에서 볼 수
          있습니다.
        </FormNotice>
      ) : null}
      <JobView key={shownId} jobId={shownId} isBlocked={isBlocked} onResent={setNextId} />
    </div>
  );
}

function JobView({
  jobId,
  isBlocked,
  onResent,
}: {
  jobId: number;
  isBlocked: boolean;
  onResent: (jobId: number) => void;
}) {
  const client = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const query = useBulkJob(jobId);
  const job = query.data;
  const sending = useRef(false);
  const [epoch] = useState(() => readTabPrincipalEpoch("member"));
  // 계정이 바뀐 뒤에는 이전 계정의 작업을 보내거나 그 응답을 새 계정의 화면에 남기지 않는다.
  const isSameSession = () => readTabPrincipalEpoch("member") === epoch;
  const [message, setMessage] = useState<string>();
  const change = useMutation({
    mutationFn: (action: "cancel" | "retry") =>
      action === "cancel" ? cancelBulkJob(jobId) : retryBulkJob(jobId),
    onSuccess: (next) => {
      if (!isSameSession()) return;
      client.setQueryData(bulkJobKeys.detail(jobId), next);
    },
    onError: (error, action) => {
      if (!isSameSession()) return;
      setMessage(
        isApiCode(error, "INVALID_TRANSITION")
          ? "그사이 작업 상태가 바뀌었습니다. 최신 상태를 다시 확인했습니다."
          : action === "retry"
            ? describeBulkJobError(error, "다시 시도하지 못했습니다. 잠시 뒤 다시 눌러 주세요.")
            : isWriteOutcomeUnknown(error)
              ? "취소됐는지 확인하지 못했습니다. 아래의 최신 상태를 확인해 주세요."
              : describeAuthError(error, "취소하지 못했습니다. 잠시 뒤 다시 눌러 주세요."),
      );
      void client.invalidateQueries({ queryKey: bulkJobKeys.detail(jobId) });
    },
    onSettled: () => {
      sending.current = false;
      if (!isSameSession()) return;
      void client.invalidateQueries({ queryKey: bulkJobKeys.list });
    },
  });

  // 끝난 작업을 처음 본 순간 목록을 다시 읽는다. 다시 시도해 새로 끝나면 끝난 시각이 바뀌어 한 번 더 읽는다.
  const finishedKey = job && !isActiveBulkJob(job) ? `${job.kind}|${job.finishedAt ?? ""}` : null;
  useEffect(() => {
    if (finishedKey === null) return;
    void refreshBulkJobTargets(client, finishedKey.split("|")[0] ?? "");
  }, [client, finishedKey]);

  function send(action: "cancel" | "retry") {
    // 화면이 다시 그려지기 전의 연속 클릭으로 두 번 보내지 않는다.
    if (sending.current || !isSameSession()) return;
    sending.current = true;
    setMessage(undefined);
    change.mutate(action);
  }

  if (!job) {
    if (!query.isError) return <p role="status">작업 상태를 불러오고 있습니다.</p>;
    return (
      <div className="flex flex-col items-start gap-3">
        <FormAlert>
          {isApiStatus(query.error, 404)
            ? "이 작업을 찾을 수 없습니다. 최근 일괄 작업에서 다시 골라 주세요."
            : describeAuthError(
                query.error,
                "작업 상태를 불러오지 못했습니다. 작업은 서버에서 계속됩니다.",
              )}
        </FormAlert>
        <Button variant="outlined" size="sm" onClick={() => void query.refetch()}>
          다시 확인
        </Button>
      </div>
    );
  }

  const unit = bulkJobUnit(job.kind);
  const isActive = isActiveBulkJob(job);
  const text = (count: number) => `${count.toLocaleString("ko-KR")}${unit}`;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <p role="status" className="font-semibold text-ink">
          {bulkJobStatusLabel(job.status)}
          {isActive ? ` (${text(job.total)} 중 ${text(job.processed)})` : ""}
        </p>
        <progress
          aria-label="처리 진행률"
          className="h-2 w-full accent-primary"
          max={Math.max(1, job.total)}
          value={job.processed}
        />
        {isActive ? (
          <p className="text-caption">
            창을 닫아도 서버에서 계속 처리합니다. 목록의 ‘최근 일괄 작업’에서 이어 볼 수 있습니다.
          </p>
        ) : null}
      </div>
      {query.isError ? (
        <FormNotice>최신 상태를 확인하지 못했습니다. 작업은 서버에서 계속됩니다.</FormNotice>
      ) : null}
      {message ? <FormAlert>{message}</FormAlert> : null}
      {job.status === "FAILED" ? (
        <FormAlert>{describeBulkJobFailure(job.failureReason)}</FormAlert>
      ) : null}
      {job.status === "CANCELLED" ? (
        <FormNotice>취소하기 전에 바뀐 항목은 그대로 둡니다.</FormNotice>
      ) : null}
      <dl className="flex flex-wrap gap-x-6 gap-y-2 rounded-control bg-surface px-4 py-3 text-caption">
        {(
          [
            ["대상", job.total],
            ["변경", job.succeeded],
            ["바꿀 것 없음", job.unchanged],
            ["실패", job.failed],
            [isActive ? "남음" : "처리하지 않음", job.unprocessed],
          ] as const
        ).map(([label, count]) => (
          <div key={label} className="flex gap-2">
            <dt>{label}</dt>
            <dd className="font-semibold text-ink">{text(count)}</dd>
          </div>
        ))}
      </dl>
      {!isReadOnly && ((isActive && job.cancellable) || (!isActive && job.retryable)) ? (
        <div className="flex flex-col items-start gap-2">
          <Button
            variant="outlined"
            size="sm"
            isLoading={change.isPending}
            guardDoubleClick
            onClick={() => send(isActive ? "cancel" : "retry")}
          >
            {isActive ? "작업 취소" : "남은 항목 다시 시도"}
          </Button>
          {!isActive && job.failed > 0 ? (
            <p className="text-caption">확인한 뒤 수정된 항목은 다시 시도에서 제외됩니다.</p>
          ) : null}
        </div>
      ) : null}
      {!isActive && job.failed > 0 ? (
        <FailedItems job={job} isBlocked={isBlocked} onResent={onResent} />
      ) : null}
    </div>
  );
}

function FailedItems({
  job,
  isBlocked,
  onResent,
}: {
  job: BulkJob;
  isBlocked: boolean;
  onResent: (jobId: number) => void;
}) {
  const query = useBulkJobItems(job, "FAILED", true);
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  const conflicts = items.filter((item) => item.reason === "VERSION_CONFLICT");
  const others = items.filter((item) => item.reason !== "VERSION_CONFLICT");
  return (
    <section className="flex flex-col gap-3">
      <h3 className="font-semibold text-ink">처리하지 못한 항목</h3>
      {query.isPending ? <p role="status">처리하지 못한 항목을 불러오고 있습니다.</p> : null}
      {others.length > 0 ? (
        <ul className="flex list-disc flex-col gap-2 pl-5" aria-label="처리하지 못한 항목">
          {others.map((item) => (
            <li key={item.itemNo} className="break-words">
              <ItemName item={item} />
              <span className="block text-caption">
                {describeBulkItemReason(item.reason, job.kind)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {conflicts.length > 0 ? (
        <BulkJobConflicts
          job={job}
          items={conflicts}
          isBlocked={isBlocked}
          renderName={(item) => <ItemName item={item} />}
          onResent={onResent}
        />
      ) : null}
      {query.isError ? (
        <FormAlert>처리하지 못한 항목을 불러오지 못했습니다. 다시 불러와 주세요.</FormAlert>
      ) : null}
      {query.isError || query.hasNextPage ? (
        <div>
          <Button
            variant="ghost"
            size="sm"
            isLoading={query.isFetching}
            onClick={() => void (items.length > 0 ? query.fetchNextPage() : query.refetch())}
          >
            {query.isError ? "다시 불러오기" : "더 보기"}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function ItemName({ item }: { item: BulkJobItem }) {
  const path = TARGET_PATH[item.targetType];
  if (!item.name || !path) {
    return <span className="font-semibold text-ink">{item.name ?? "지워진 항목"}</span>;
  }
  return (
    <Link
      href={`${path}/${item.targetId}`}
      className="font-semibold text-primary underline underline-offset-4"
    >
      {item.name}
    </Link>
  );
}

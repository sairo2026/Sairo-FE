"use client";

import { useEffect, useState } from "react";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { subscribeTabPrincipalEpoch } from "@/shared/session/session-principal";
import {
  bulkJobKindLabel,
  bulkJobStatusLabel,
  bulkJobUnit,
  isActiveBulkJob,
} from "./bulk-job-copy";
import { BulkJobPanel } from "./bulk-job-panel";
import type { BulkJob } from "./bulk-jobs.api";

/**
 * 최근 일괄 작업 단추와 창. 화면을 떠났다 돌아와도 진행 중인 작업을 여기서 이어 본다.
 * `jobs`는 useRecentBulkJobs의 값이며, 보인 적 있는 작업이 없으면 단추를 그리지 않는다.
 */
export function RecentBulkJobs({ jobs }: { jobs: readonly BulkJob[] }) {
  const [isOpen, setIsOpen] = useState(false);
  const [jobId, setJobId] = useState<number | null>(null);
  // 로그아웃했거나 다른 계정으로 바뀌면 이전 계정의 작업을 보이지 않게 닫는다.
  useEffect(
    () =>
      subscribeTabPrincipalEpoch("member", () => {
        setIsOpen(false);
        setJobId(null);
      }),
    [],
  );
  const active = jobs.filter(isActiveBulkJob).length;
  const selected = jobs.find((job) => job.jobId === jobId);
  if (jobs.length === 0) return null;
  function close() {
    setIsOpen(false);
    setJobId(null);
  }
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setIsOpen(true)}>
        최근 일괄 작업{active > 0 ? ` (진행 중 ${active})` : ""}
      </Button>
      <Modal
        key={jobId ?? "list"}
        size="form"
        isOpen={isOpen}
        title={selected ? bulkJobKindLabel(selected.kind) : "최근 일괄 작업"}
        onClose={close}
        footer={
          <>
            {jobId !== null ? (
              <Button variant="cancel" onClick={() => setJobId(null)}>
                목록으로
              </Button>
            ) : null}
            <Button onClick={close}>닫기</Button>
          </>
        }
      >
        {jobId !== null ? (
          <BulkJobPanel jobId={jobId} />
        ) : (
          <ul className="flex flex-col gap-2" aria-label="최근 일괄 작업">
            {jobs.map((job) => (
              <li key={job.jobId}>
                <button
                  type="button"
                  onClick={() => setJobId(job.jobId)}
                  className="flex w-full flex-col gap-1 rounded-control border border-line bg-white px-4 py-3 text-left clickable-control"
                >
                  <span className="font-semibold text-ink">
                    {bulkJobKindLabel(job.kind)} {job.total.toLocaleString("ko-KR")}
                    {bulkJobUnit(job.kind)}
                  </span>
                  <span className="text-caption">
                    {bulkJobStatusLabel(job.status)}
                    {job.failed > 0
                      ? ` · 실패 ${job.failed.toLocaleString("ko-KR")}${bulkJobUnit(job.kind)}`
                      : ""}
                    {` · ${formatSeoulDateTime(job.createdAt)}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Modal>
    </>
  );
}

"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ApiError } from "@/shared/api/api-error";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { SelectField } from "@/shared/components/ui/select-field";
import { formatCount, formatSeoulDateTime } from "@/shared/lib/format";
import { OpsDetailList } from "../components/common/ops-detail-list";
import { OpsFilterBar } from "../components/common/ops-filter-bar";
import { OpsScreen } from "../components/common/ops-screen";
import { OpsStatusBadge } from "../components/common/ops-status-badge";
import { OpsStepUpDialog } from "../components/common/ops-step-up-dialog";
import { OpsTable, useOpsPaging } from "../components/common/ops-table";
import { useHasOpsRole, useOpsSession } from "../model/ops-session";
import {
  fetchCurrentItem,
  fetchHeldItem,
  useFileRetentionActions,
  useFileRetentionList,
  useFileRetentionSummary,
} from "./file-retention-api";
import { HoldDialog, ReleaseDialog } from "./file-retention-dialogs";
import {
  RETENTION_PHASE,
  RetentionStoppedError,
  STATE_FILTER_OPTIONS,
  TARGET_FILTER_OPTIONS,
  dueLabel,
  failureLabel,
  isHeld,
  isSameHold,
  phaseOf,
  rawAccessHref,
  retentionTargetLabel,
} from "./file-retention-model";
import type { FileRetentionItem, FileRetentionSummary } from "./file-retention-model";

/** 서버의 재인증은 5분 동안 유효하다. 처리하는 사이 끝나지 않도록 조금 일찍 다시 묻는다. */
const STEP_UP_REUSE_MS = 4 * 60_000;

const LINK_CLASS = "font-semibold text-primary underline clickable-link";

function SummaryCard({ summary }: { summary: FileRetentionSummary }) {
  return (
    <Card title="보관 현황" tone="flat">
      <div className="flex flex-col gap-4">
        <OpsDetailList
          items={[
            { label: "자동 삭제", value: summary.deleteEnabled ? "켜짐" : "꺼짐" },
            { label: "삭제 전", value: `${formatCount(summary.pending)}건` },
            { label: "기한 지남(보류 제외)", value: `${formatCount(summary.overdue)}건` },
            { label: "보류 중", value: `${formatCount(summary.held)}건` },
            { label: "삭제됨", value: `${formatCount(summary.deleted)}건` },
            {
              label: "가장 오래된 지난 기한",
              value: summary.oldestOverdueDueAt
                ? formatSeoulDateTime(summary.oldestOverdueDueAt)
                : null,
            },
          ]}
        />
        {summary.deleteEnabled ? null : (
          <p className="text-caption text-ink-2">
            자동 삭제가 꺼져 있어 기한이 지난 원본도 지우지 않고 남겨 둡니다.
          </p>
        )}
      </div>
    </Card>
  );
}

function AuditNote() {
  const canOpenAudit = useHasOpsRole(["SECURITY_ADMIN"]);
  return (
    <p className="text-caption text-ink-2">
      보류와 해제는 처리한 운영자, 시각, 보류 일수와 함께 감사 기록에 남습니다.{" "}
      {canOpenAudit ? (
        <Link href="/ops/audit-log" className={LINK_CLASS}>
          감사 기록 보기
        </Link>
      ) : (
        "감사 기록은 보안관리자가 볼 수 있습니다."
      )}
    </p>
  );
}

function StatusCell({ item }: { item: FileRetentionItem }) {
  const phase = phaseOf(item);
  return (
    <div className="flex min-w-40 flex-col items-start gap-1">
      <OpsStatusBadge status={phase} map={RETENTION_PHASE} />
      {phase === "DELETED" ? (
        <span className="text-caption text-ink-2">
          {item.deletedAt ? `${formatSeoulDateTime(item.deletedAt)} · ` : ""}파일{" "}
          {formatCount(item.objectCount ?? 0)}개 삭제
        </span>
      ) : null}
      {phase === "FAILED" && item.lastErrorCode ? (
        <span className="text-caption text-ink-2">
          {failureLabel(item.lastErrorCode)} 시도 {formatCount(item.attemptCount ?? 0)}회
        </span>
      ) : null}
    </div>
  );
}

function HoldCell({ item }: { item: FileRetentionItem }) {
  if (item.status !== "PENDING" || !item.holdUntil) return <>-</>;
  const held = isHeld(item, new Date().getTime());
  return (
    <div className="flex min-w-48 flex-col gap-1">
      <span>
        {formatSeoulDateTime(item.holdUntil)}
        {held ? "까지" : "에 끝남"}
      </span>
      {item.holdReason ? <span className="text-caption text-ink-2">{item.holdReason}</span> : null}
    </div>
  );
}

function OriginalCell({ item }: { item: FileRetentionItem }) {
  const canReview = useHasOpsRole(["REVIEW"]);
  const href = rawAccessHref(item);
  if (item.status === "DELETED") return <span className="text-ink-2">원본 없음</span>;
  return (
    <div className="flex flex-col items-start gap-1">
      {canReview && item.targetType === "REGISTRATION_EVIDENCE" ? (
        <Link href={`/ops/registrations/${item.targetId}`} className={LINK_CLASS}>
          인증 신청 보기
        </Link>
      ) : null}
      {href ? (
        <Link href={href} className={LINK_CLASS}>
          원문 접근 요청
        </Link>
      ) : (
        "-"
      )}
    </div>
  );
}

type Pending = { kind: "hold" | "release"; item: FileRetentionItem; isChanged: boolean };

async function readLatest<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch {
    throw new RetentionStoppedError("UNREADABLE");
  }
}

function RetentionBoard() {
  const { operatorId } = useOpsSession();
  const paging = useOpsPaging();
  const [draft, setDraft] = useState({ targetType: "", state: "" });
  const [filter, setFilter] = useState({ targetType: "", state: "" });
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const summary = useFileRetentionSummary();
  const list = useFileRetentionList({ page: paging.page, size: paging.size, ...filter });
  const { hold, release } = useFileRetentionActions();

  const verifiedUntil = useRef(0);
  const askCount = useRef(0);
  const [stepUp, setStepUp] = useState<{
    id: number;
    settle: (verified: boolean) => void;
  } | null>(null);

  function verifyOperator(): Promise<boolean> {
    if (verifiedUntil.current > new Date().getTime()) return Promise.resolve(true);
    return new Promise((resolve) => {
      askCount.current += 1;
      setStepUp({
        id: askCount.current,
        settle: (verified) => {
          setStepUp(null);
          if (verified) verifiedUntil.current = new Date().getTime() + STEP_UP_REUSE_MS;
          resolve(verified);
        },
      });
    });
  }

  /** 재인증한 뒤 보낸다. 서버가 재인증이 끝났다고 하면(401 STEP_UP_REQUIRED) 다시 묻고 같은 내용을 한 번 더 보낸다. */
  async function sendVerified<T>(send: () => Promise<T | null>): Promise<T | null> {
    if (!(await verifyOperator())) return null;
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof ApiError) || !error.isStepUpRequired) throw error;
      verifiedUntil.current = 0;
      return (await verifyOperator()) ? send() : null;
    }
  }

  function open(kind: Pending["kind"], item: FileRetentionItem) {
    setNotice(null);
    setPending({ kind, item, isChanged: false });
  }

  /** 보내지 않고 최신 내용을 보여 준 뒤 다시 확인받는다. 처리할 수 없는 상태면 이유를 알린다. */
  async function confirmLatest({ kind, item }: Pending): Promise<null> {
    const latest = await readLatest(() => fetchCurrentItem(item));
    void list.refetch();
    if (latest === null || (kind === "release" && !isHeld(latest, new Date().getTime()))) {
      throw new RetentionStoppedError("NOT_HELD");
    }
    setPending({ kind, item: latest, isChanged: true });
    return null;
  }

  /**
   * 창을 열 때 본 보류에만 처리한다. 서버가 비교 값(holdVersion)을 주면 서버의 판정을 따르고,
   * 주지 않으면 보내기 직전에 다시 읽어 비교한다. 바뀌었어도 자동으로 다시 보내지 않는다.
   */
  async function sendIfUnchanged<T>(target: Pending, send: () => Promise<T>): Promise<T | null> {
    if (typeof target.item.holdVersion !== "number") {
      const held = await readLatest(() => fetchHeldItem(target.item));
      if (!isSameHold(target.item, held)) return confirmLatest(target);
    }
    try {
      return await send();
    } catch (error) {
      if (error instanceof ApiError && error.code === "VERSION_CONFLICT") {
        return confirmLatest(target);
      }
      throw error;
    }
  }

  async function runHold(target: Pending, input: { reason: string; days: number }) {
    const saved = await sendVerified(() =>
      sendIfUnchanged(target, () => hold.mutateAsync({ item: target.item, ...input })),
    );
    if (!saved) return false;
    setNotice(
      `${retentionTargetLabel(saved.targetType)} ${saved.targetId}의 삭제를 ${
        saved.holdUntil ? `${formatSeoulDateTime(saved.holdUntil)}까지 ` : ""
      }보류했습니다.`,
    );
    return true;
  }

  async function runRelease(target: Pending, reason: string) {
    const saved = await sendVerified(() =>
      sendIfUnchanged(target, () => release.mutateAsync({ item: target.item, reason })),
    );
    if (!saved) return false;
    setNotice(`${retentionTargetLabel(saved.targetType)} ${saved.targetId}의 보류를 풀었습니다.`);
    return true;
  }

  return (
    <div className="flex flex-col gap-6">
      <QueryGate query={summary} loadingLabel="보관 현황을 불러오는 중입니다.">
        {(data) => <SummaryCard summary={data} />}
      </QueryGate>
      <OpsFilterBar
        label="원본 파일 조회"
        onApply={() => {
          setFilter(draft);
          paging.resetPage();
        }}
        onReset={() => {
          setDraft({ targetType: "", state: "" });
          setFilter({ targetType: "", state: "" });
          paging.resetPage();
        }}
      >
        <SelectField
          label="자료 종류"
          value={draft.targetType}
          options={TARGET_FILTER_OPTIONS}
          onValueChange={(targetType) => setDraft((prev) => ({ ...prev, targetType }))}
        />
        <SelectField
          label="상태"
          value={draft.state}
          options={STATE_FILTER_OPTIONS}
          onValueChange={(state) => setDraft((prev) => ({ ...prev, state }))}
        />
      </OpsFilterBar>
      <AuditNote />
      {notice ? (
        <p role="status" className="text-body text-ink">
          {notice}
        </p>
      ) : null}
      <OpsTable
        caption="원본 파일 보관 대상"
        query={list}
        paging={paging}
        getRowId={(row) => String(row.id)}
        emptyMessage="조건에 맞는 원본 파일이 없습니다."
        columns={[
          {
            key: "target",
            header: "자료",
            render: (row) => `${retentionTargetLabel(row.targetType)} ${row.targetId}`,
          },
          { key: "office", header: "사무소 번호", render: (row) => row.officeId ?? "-" },
          { key: "status", header: "상태", render: (row) => <StatusCell item={row} /> },
          {
            key: "anchor",
            header: "보관 시작",
            render: (row) => (row.anchorAt ? formatSeoulDateTime(row.anchorAt) : "-"),
          },
          { key: "due", header: "삭제 기한", render: (row) => dueLabel(row) },
          { key: "hold", header: "보류", render: (row) => <HoldCell item={row} /> },
          { key: "original", header: "원본", render: (row) => <OriginalCell item={row} /> },
          {
            key: "actions",
            header: "처리",
            render: (row) =>
              row.status === "PENDING" ? (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outlined" onClick={() => open("hold", row)}>
                    {isHeld(row, new Date().getTime()) ? "기간 변경" : "보류"}
                  </Button>
                  {isHeld(row, new Date().getTime()) ? (
                    <Button size="sm" variant="outlined" onClick={() => open("release", row)}>
                      해제
                    </Button>
                  ) : null}
                </div>
              ) : (
                "-"
              ),
          },
        ]}
      />
      {pending?.kind === "hold" ? (
        <HoldDialog
          item={pending.item}
          isChanged={pending.isChanged}
          onConfirm={(input) => runHold(pending, input)}
          onClose={() => setPending(null)}
        />
      ) : null}
      {pending?.kind === "release" ? (
        <ReleaseDialog
          item={pending.item}
          deleteEnabled={summary.data?.deleteEnabled}
          isChanged={pending.isChanged}
          onConfirm={(reason) => runRelease(pending, reason)}
          onClose={() => setPending(null)}
        />
      ) : null}
      {stepUp ? (
        <OpsStepUpDialog
          // 이어서 다시 물을 때 앞서 쓴 코드가 남지 않도록 매번 새로 연다.
          key={stepUp.id}
          expectedOperatorId={operatorId}
          onSuccess={() => stepUp.settle(true)}
          onCancel={() => stepUp.settle(false)}
        />
      ) : null}
    </div>
  );
}

export function FileRetentionScreen() {
  const { operatorId } = useOpsSession();
  return (
    <OpsScreen
      title="원본 파일 보관"
      description="인증 증빙과 데이터 이전 원본의 삭제 기한을 확인하고, 보존이 필요한 자료의 삭제를 보류합니다."
      roles={["PRIVACY"]}
    >
      <RetentionBoard key={operatorId} />
    </OpsScreen>
  );
}

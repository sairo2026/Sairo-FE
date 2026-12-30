"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRef, useState } from "react";
import { PROCESSING_BASIS_LABEL } from "@/features/customer/model/labels";
import { isTemporaryFailure } from "@/shared/api/error-kind";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Chip } from "@/shared/components/ui/chip";
import { ConfirmDialog, Modal } from "@/shared/components/ui/modal";
import { PageHeader } from "@/shared/components/ui/page-header";
import { describeAuthError, isApiStatus } from "@/shared/lib/api-messages";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { settleFocus } from "@/shared/lib/settle-focus";
import { isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { completeQuickRecord } from "../api/quick-records.api";
import type { PendingRecord } from "../api/wire";
import {
  quickRecordKeys,
  useCustomerDefaults,
  usePendingRecords,
} from "../hooks/quick-record-queries";
import { hasCustomerDefaults } from "../model/form";
import { missingLabels, recordTarget } from "../model/labels";
import { CustomerDefaultsForm } from "./customer-defaults-form";

type Notice = { tone: "info" | "error"; text: string };

export function PendingRecordsScreen() {
  const queryClient = useQueryClient();
  const { role, isReadOnly } = useOfficeAccess();
  const [mine, setMine] = useState(true);
  const [notice, setNotice] = useState<Notice>();
  const [confirming, setConfirming] = useState<PendingRecord | null>(null);
  const [completingId, setCompletingId] = useState<number | null>(null);
  const completing = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const query = usePendingRecords(mine);
  // 권한 회수처럼 내용이 더는 맞지 않을 수 있는 오류에서는 이미 받은 목록도 보이지 않는다.
  const records =
    query.data && (!query.isError || isTemporaryFailure(query.error))
      ? query.data.pages.flatMap((page) => page.items)
      : undefined;

  async function complete(record: PendingRecord) {
    if (completing.current) return;
    completing.current = true;
    setCompletingId(record.quickRecordId);
    setNotice(undefined);
    const epoch = readTabPrincipalEpoch("member");
    let next: Notice;
    try {
      await completeQuickRecord(record.quickRecordId);
      next = { tone: "info", text: `'${record.name}' 기록을 정리할 목록에서 뺐습니다.` };
    } catch (error) {
      next = isWriteOutcomeUnknown(error)
        ? {
            tone: "error",
            text: "처리 결과를 확인하지 못해 목록을 다시 불러왔습니다. 기록이 아직 남아 있으면 다시 눌러 주세요.",
          }
        : isApiStatus(error, 404)
          ? { tone: "info", text: "이미 목록에서 빠진 기록입니다. 목록을 다시 불러왔습니다." }
          : {
              tone: "error",
              text: describeAuthError(
                error,
                "정리 끝으로 표시하지 못했습니다. 다시 시도해 주세요.",
              ),
            };
    }
    completing.current = false;
    setCompletingId(null);
    setConfirming(null);
    if (readTabPrincipalEpoch("member") !== epoch) return;
    setNotice(next);
    await queryClient.invalidateQueries({ queryKey: quickRecordKeys.pendingLists });
    settleFocus({ fallbacks: [() => listRef.current] });
  }

  function choose(nextMine: boolean) {
    setMine(nextMine);
    setNotice(undefined);
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="정리할 기록"
        description="최근 90일 동안 빠른 저장으로 남긴 기록입니다. 기록이 많으면 일부만 보일 수 있습니다. 부족한 내용을 채운 뒤 정리 끝을 눌러 주세요."
        descriptionSize="caption"
      />
      <DefaultsCard isOwner={role === "OWNER"} isReadOnly={isReadOnly} />
      <div role="group" aria-label="기록 범위" className="flex flex-wrap gap-2">
        <Chip isSelected={mine} onClick={() => choose(true)}>
          내 기록
        </Chip>
        <Chip isSelected={!mine} onClick={() => choose(false)}>
          사무소 기록
        </Chip>
      </div>
      {notice ? (
        notice.tone === "error" ? (
          <FormAlert>{notice.text}</FormAlert>
        ) : (
          <FormNotice>{notice.text}</FormNotice>
        )
      ) : null}
      <div ref={listRef} tabIndex={-1} className="flex flex-col gap-4 outline-none">
        {query.isError ? (
          <div className="flex flex-col items-start gap-3">
            <FormAlert>
              {describeAuthError(query.error, "정리할 기록을 불러오지 못했습니다.")}
            </FormAlert>
            <Button
              variant="outlined"
              size="sm"
              isLoading={query.isFetching}
              onClick={() =>
                void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())
              }
            >
              다시 불러오기
            </Button>
          </div>
        ) : null}
        {query.isPending ? <PageSkeleton label="정리할 기록을 불러오는 중입니다." /> : null}
        {records?.length === 0 && !query.isError ? (
          <EmptyState
            title="보여 줄 기록이 없습니다"
            description={
              mine
                ? "다른 구성원의 기록은 사무소 기록에서 볼 수 있습니다."
                : "화면 위쪽의 빠른 저장으로 남긴 기록이 여기에 모입니다."
            }
          />
        ) : null}
        {records && records.length > 0 ? (
          <ul aria-label="정리할 기록" className="flex flex-col gap-3">
            {records.map((record) => (
              <li key={record.quickRecordId}>
                <RecordCard
                  record={record}
                  isCompleting={completingId === record.quickRecordId}
                  isDisabled={isReadOnly || completingId !== null}
                  onComplete={() =>
                    record.missing.length > 0 ? setConfirming(record) : void complete(record)
                  }
                />
              </li>
            ))}
          </ul>
        ) : null}
        {query.hasNextPage && !query.isError ? (
          <Button
            variant="ghost"
            className="self-center"
            isLoading={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            더 보기
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        isOpen={confirming !== null}
        size="notice"
        title="정리 끝으로 표시할까요?"
        message={
          confirming
            ? `아직 부족한 항목이 있습니다(${missingLabels(confirming.missing).join(", ")}). 정리할 목록에서만 빠지고 저장한 내용은 그대로 남습니다.`
            : ""
        }
        confirmLabel="정리 끝"
        isPending={completingId !== null}
        onConfirm={() => {
          if (confirming) void complete(confirming);
        }}
        onCancel={() => {
          if (!completing.current) setConfirming(null);
        }}
      />
    </div>
  );
}

function RecordCard({
  record,
  isCompleting,
  isDisabled,
  onComplete,
}: {
  record: PendingRecord;
  isCompleting: boolean;
  isDisabled: boolean;
  onComplete: () => void;
}) {
  const target = recordTarget(record.targetType, record.targetId);
  const labels = missingLabels(record.missing);
  return (
    <article className="flex flex-wrap items-start justify-between gap-4 rounded-card-flat border border-line bg-white p-5">
      <div className="flex min-w-0 flex-1 basis-60 flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {target ? <Badge tone={target.tone}>{target.label}</Badge> : null}
          {target ? (
            <Link
              href={target.href}
              className="min-w-0 break-words font-semibold text-ink underline-offset-4 hover:underline"
            >
              {record.name}
            </Link>
          ) : (
            <span className="min-w-0 break-words font-semibold text-ink">{record.name}</span>
          )}
        </div>
        <p className="text-caption text-ink-2">
          {formatSeoulDateTime(record.createdAt)}
          {record.createdByName ? ` · ${record.createdByName}` : ""}
        </p>
        {labels.length > 0 ? (
          <ul aria-label="부족한 항목" className="flex flex-wrap gap-2">
            {labels.map((label) => (
              <li key={label}>
                <Badge tone="amber">{label}</Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-caption text-ink-2">부족한 항목이 없습니다.</p>
        )}
        {record.missing.includes("CATEGORY") && target ? (
          <p className="text-caption text-ink-2">
            카테고리를 지정해야 활성으로 바꿀 수 있습니다. 매물 수정 화면의 카테고리 변경에서 골라
            주세요.{" "}
            <Link
              href={`${target.href}/edit`}
              aria-label={`${record.name} 카테고리 지정하기`}
              className="font-semibold text-primary underline clickable-link"
            >
              카테고리 지정하기
            </Link>
          </p>
        ) : null}
      </div>
      <Button
        variant="outlined"
        size="sm"
        aria-label={`${record.name} 정리 끝`}
        isLoading={isCompleting}
        disabled={isDisabled && !isCompleting}
        onClick={onComplete}
      >
        정리 끝
      </Button>
    </article>
  );
}

/** 고객 빠른 저장에 쓰는 수집 안내 기본값. 대표만 정하고 직원은 지금 값을 확인한다. */
function DefaultsCard({ isOwner, isReadOnly }: { isOwner: boolean; isReadOnly: boolean }) {
  const query = useCustomerDefaults();
  const [isEditing, setIsEditing] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const defaults = query.data;
  if (query.isPending) return null;
  return (
    <section
      aria-labelledby="quick-defaults-title"
      className="flex flex-col items-start gap-3 rounded-card-flat bg-surface px-5 py-4"
    >
      <h2 id="quick-defaults-title" className="text-body font-semibold text-ink">
        고객 수집 안내 기본값
      </h2>
      {hasCustomerDefaults(defaults) ? (
        <p className="break-words text-caption text-ink-2">
          수집 경로 {defaults.dataSource} · 수집 목적 {defaults.dataPurpose} · 처리 근거{" "}
          {PROCESSING_BASIS_LABEL[defaults.processingBasis ?? ""] ?? "확인 필요"} · 보유 기한{" "}
          {defaults.retentionMonths}개월
        </p>
      ) : defaults ? (
        <p className="text-caption text-ink-2">
          {isOwner
            ? "아직 정하지 않았습니다. 정해야 고객을 빠르게 저장할 수 있습니다."
            : "아직 정하지 않아 고객 빠른 저장을 쓸 수 없습니다. 대표에게 설정을 요청해 주세요."}
        </p>
      ) : (
        <p role="alert" className="text-caption text-ink-2">
          기본값을 확인하지 못했습니다.{" "}
          <button
            type="button"
            className="font-semibold text-primary underline clickable-link"
            onClick={() => void query.refetch()}
          >
            다시 확인
          </button>
        </p>
      )}
      {isSaved ? (
        <p role="status" className="text-caption text-primary">
          기본값을 저장했습니다. 앞으로 저장하는 고객부터 적용됩니다.
        </p>
      ) : null}
      {isOwner && defaults ? (
        <Button
          size="sm"
          variant="outlined"
          disabled={isReadOnly}
          onClick={() => {
            setIsSaved(false);
            setIsEditing(true);
          }}
        >
          {hasCustomerDefaults(defaults) ? "기본값 고치기" : "기본값 정하기"}
        </Button>
      ) : null}
      <Modal
        size="form"
        isOpen={isEditing}
        title="고객 수집 안내 기본값"
        onClose={() => setIsEditing(false)}
      >
        <CustomerDefaultsForm
          defaults={defaults}
          onSaved={() => {
            setIsEditing(false);
            setIsSaved(true);
          }}
          onCancel={() => setIsEditing(false)}
        />
      </Modal>
    </section>
  );
}

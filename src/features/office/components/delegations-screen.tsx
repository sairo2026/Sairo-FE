"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { Delegation, MoveResult } from "@/lib/api/contracts/work-transfer.schema";
import { createRequestId } from "@/shared/api/client";
import { isTemporaryFailure } from "@/shared/api/error-kind";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Chip } from "@/shared/components/ui/chip";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SecondaryLink } from "@/shared/components/ui/secondary-link";
import { formatSeoulDate, formatSeoulDateTime } from "@/shared/lib/format";
import { settleFocus } from "@/shared/lib/settle-focus";
import {
  isDecidedRejection,
  isWriteOutcomeUnknown,
  withWriteReference,
} from "@/shared/lib/write-outcome";
import { invalidateAssignmentCaches } from "@/shared/session/assignment-caches";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { returnDelegation } from "../api/work-transfer.api";
import type { DelegationStatus } from "../api/work-transfer.api";
import { transferKeys, useDelegations } from "../hooks/work-transfer-queries";
import { describeOfficeError, isApiStatus } from "../model/messages";
import {
  countText,
  describeUnknownResult,
  isMoved,
  isTransferExpired,
  itemKey,
  itemTitle,
  resultText,
} from "../model/work-transfer";

const RECHECK_LABEL = "결과 다시 확인";

/** 돌려받기는 한 번에 100건까지라 남은 업무가 없을 때까지 이어 보낸다. 끝나지 않는 응답에서 멈추는 안전장치다. */
const MAX_BATCHES = 200;

/** 결과를 모르는 요청. 같은 키로 다시 보내면 같은 묶음을 두 번 처리하지 않는다. */
type Attempt = { delegationId: number; key: string; sentAt: number };
type LeftBehind = { key: string; title: string; reason: string };
type Notice = { tone: "info" | "error"; text: string; leftBehind: LeftBehind[] };

function nameOf(name: string | null): string {
  return name ? `${name}님` : "이전 구성원";
}

function reasonOf(result: string): string {
  if (result === "ALREADY_ASSIGNED") return "이미 원래 담당자가 맡고 있습니다.";
  if (result === "NOT_RETURNABLE") {
    return "원래 담당자가 지금은 맡을 수 없어 그대로 두었습니다.";
  }
  return resultText(result);
}

/** 이름을 아는 업무는 하나씩 보이고, 이름이 없는 업무는 까닭별로 종류와 건수만 보인다. */
function describeLeftBehind(failures: readonly MoveResult[]): LeftBehind[] {
  // 돌아오지 못하고 남은 업무는 다음 묶음의 결과에 다시 올 수 있다.
  const items = [...new Map(failures.map((item) => [itemKey(item), item])).values()];
  const unnamed = items.filter((item) => !item.title);
  return [
    ...items
      .filter((item) => item.title)
      .map((item) => ({
        key: itemKey(item),
        title: itemTitle(item.targetType, item.title),
        reason: reasonOf(item.result),
      })),
    ...[...new Set(unnamed.map((item) => item.result))].map((result) => {
      const same = unnamed.filter((item) => item.result === result);
      return {
        key: result,
        title: countText(same) || `${same.length}건`,
        reason: reasonOf(result),
      };
    }),
  ];
}

/** 휴가 동안 맡긴 업무의 목록과 돌려받기. 대표만 쓸 수 있다. */
export function DelegationsScreen() {
  const { role } = useOfficeAccess();
  if (role !== "OWNER") return <ErrorScreen kind="forbidden" />;
  return <DelegationsBody />;
}

function DelegationsBody() {
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const [status, setStatus] = useState<DelegationStatus>("ACTIVE");
  const [notice, setNotice] = useState<Notice>();
  const [confirming, setConfirming] = useState<Delegation | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<Attempt | null>(null);
  const [returningId, setReturningId] = useState<number | null>(null);
  const [epoch] = useState(() => readTabPrincipalEpoch("member"));
  const sending = useRef(false);
  const noticeRef = useRef<HTMLDivElement>(null);
  const query = useDelegations(status);

  useEffect(() => {
    if (notice) settleFocus({ force: noticeRef.current, fallbacks: [] });
  }, [notice]);

  const delegations =
    query.data && (!query.isError || isTemporaryFailure(query.error))
      ? query.data.pages.flatMap((page) => page.items)
      : undefined;

  /** 남은 업무가 없을 때까지 묶음마다 새 키로 이어 보낸다. */
  async function takeBack(first: Attempt, isRecheck: boolean) {
    if (sending.current || isReadOnly) return;
    if (epoch !== readTabPrincipalEpoch("member")) {
      setConfirming(null);
      setNotice({
        tone: "error",
        text: "로그인한 계정이 바뀌었습니다. 화면을 새로 열어 주세요.",
        leftBehind: [],
      });
      return;
    }
    sending.current = true;
    setReturningId(first.delegationId);
    setNotice(undefined);
    let attempt = first;
    let isRetry = isRecheck;
    let moved = 0;
    let remaining = Number.POSITIVE_INFINITY;
    let failure: { error: unknown; isUnknown: boolean } | undefined;
    let isExpired = false;
    const failures: MoveResult[] = [];
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      if (epoch !== readTabPrincipalEpoch("member")) break;
      // 연결을 기다리느라 늦게 실행될 수 있으므로 누른 때가 아니라 보내기 직전에 본다.
      if (isTransferExpired(attempt.sentAt)) {
        isExpired = true;
        break;
      }
      try {
        const response = await returnDelegation(attempt.delegationId, attempt.key);
        // 돌아올 수 없는 업무만 남으면 더 보내도 줄지 않는다.
        const isStuck = response.moved === 0 && response.remaining >= remaining;
        moved += response.moved;
        remaining = response.remaining;
        failures.push(...response.items.filter((item) => !isMoved(item)));
        if (remaining <= 0 || isStuck) break;
        attempt = { ...attempt, key: createRequestId(), sentAt: new Date().getTime() };
        isRetry = false;
      } catch (error) {
        failure = {
          error,
          isUnknown: isWriteOutcomeUnknown(error) || (isRetry && !isDecidedRejection(error)),
        };
        break;
      }
    }
    sending.current = false;
    setReturningId(null);
    setConfirming(null);
    if (epoch !== readTabPrincipalEpoch("member")) return;
    setUnconfirmed(failure?.isUnknown ? attempt : null);
    const done = moved > 0 ? `${moved}건을 돌려받았습니다.` : "";
    const leftBehind = describeLeftBehind(failures);
    if (isExpired) {
      setNotice({
        tone: "error",
        text: `${done} 시간이 오래 지나 이어서 처리하지 않았습니다. 새로 불러온 목록에서 남은 업무를 확인해 주세요.`.trim(),
        leftBehind,
      });
    } else if (failure?.isUnknown) {
      setNotice({
        tone: "error",
        text: withWriteReference(
          `${done} ${describeUnknownResult(failure.error, RECHECK_LABEL)}`.trim(),
          failure.error,
        ),
        leftBehind,
      });
    } else if (failure) {
      const reason = isApiStatus(failure.error, 409)
        ? "이미 모두 돌려받았거나, 원래 담당자의 상태나 역할이 바뀌어 남은 업무를 돌려받을 수 없습니다. 목록과 구성원 상세를 확인해 주세요."
        : describeOfficeError(failure.error, "돌려받지 못했습니다. 다시 시도해 주세요.");
      setNotice({ tone: "error", text: `${done} ${reason}`.trim(), leftBehind });
    } else {
      setNotice({
        tone: "info",
        text:
          remaining > 0
            ? `${done} 아직 ${remaining}건이 남아 있습니다. 돌려받기를 다시 눌러 주세요.`.trim()
            : done || "돌아온 업무가 없습니다.",
        leftBehind,
      });
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: transferKeys.all }),
      invalidateAssignmentCaches(queryClient),
    ]);
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="휴가 위임"
        description="휴가 동안 맡긴 업무를 확인하고 돌려받습니다. 돌려받을 날이 되어도 자동으로 돌아오지 않습니다."
        descriptionSize="caption"
        actions={<SecondaryLink href="/members">구성원</SecondaryLink>}
      />
      <div role="group" aria-label="위임 상태" className="flex flex-wrap gap-2">
        {(
          [
            ["ACTIVE", "맡긴 업무"],
            ["RETURNED", "끝난 위임"],
          ] as const
        ).map(([key, label]) => (
          <Chip key={key} isSelected={status === key} onClick={() => setStatus(key)}>
            {label}
          </Chip>
        ))}
      </div>
      {notice ? (
        <div ref={noticeRef} tabIndex={-1} className="flex flex-col gap-3 outline-none">
          {notice.tone === "error" ? (
            <FormAlert>{notice.text}</FormAlert>
          ) : (
            <FormNotice>{notice.text}</FormNotice>
          )}
          {notice.leftBehind.length > 0 ? (
            <section
              aria-label="돌아오지 않은 업무"
              className="rounded-control border border-line bg-white p-4"
            >
              <h2 className="text-body font-semibold text-ink">돌아오지 않은 업무</h2>
              <ul className="mt-2 flex max-h-72 flex-col gap-1 overflow-y-auto text-caption text-ink-2">
                {notice.leftBehind.map((item) => (
                  <li key={item.key} className="min-w-0 break-words">
                    <span className="font-semibold text-ink">{item.title}</span> {item.reason}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
      {unconfirmed && returningId === null ? (
        <Button
          size="sm"
          variant="outlined"
          className="self-start"
          disabled={isReadOnly}
          onClick={() => void takeBack(unconfirmed, true)}
        >
          {RECHECK_LABEL}
        </Button>
      ) : null}
      {query.isError ? (
        <div className="flex flex-col items-start gap-3">
          <FormAlert>
            {describeOfficeError(query.error, "휴가 위임을 불러오지 못했습니다.")}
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
      {query.isPending ? <PageSkeleton label="휴가 위임을 불러오는 중입니다." /> : null}
      {delegations?.length === 0 && !query.isError ? (
        <EmptyState
          title={status === "ACTIVE" ? "맡긴 업무가 없습니다" : "끝난 위임이 없습니다"}
          description="구성원 상세의 ‘업무 골라 넘기기’에서 휴가 동안 맡길 업무를 고를 수 있습니다."
        />
      ) : null}
      {delegations && delegations.length > 0 ? (
        <ul aria-label="휴가 위임 목록" className="flex flex-col gap-3">
          {delegations.map((item) => (
            <li key={item.delegationId}>
              <DelegationCard
                delegation={item}
                isReturning={returningId === item.delegationId}
                disabled={isReadOnly || returningId !== null || unconfirmed !== null}
                onReturn={() => {
                  setNotice(undefined);
                  setConfirming(item);
                }}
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
      <ConfirmDialog
        isOpen={confirming !== null}
        title="업무를 돌려받으시겠습니까?"
        message={
          confirming ? (
            <div className="flex flex-col gap-3">
              <p>
                {nameOf(confirming.toName)}에게 맡긴 업무 {confirming.remaining}건을{" "}
                {nameOf(confirming.fromName)}에게 돌려줍니다.
              </p>
              <p>
                그사이 다른 사람에게 넘어가거나 끝난 업무는 돌아오지 않고 그대로 있습니다. 방문이
                들어 있으면 지금 고객에게 보낸 링크가 끝나 다시 보내야 합니다.
              </p>
            </div>
          ) : null
        }
        confirmLabel="돌려받기"
        isPending={returningId !== null}
        guardConfirm
        onConfirm={() => {
          if (confirming) {
            void takeBack(
              {
                delegationId: confirming.delegationId,
                key: createRequestId(),
                sentAt: new Date().getTime(),
              },
              false,
            );
          }
        }}
        onCancel={() => {
          if (!sending.current) setConfirming(null);
        }}
      />
    </div>
  );
}

function DelegationCard({
  delegation,
  isReturning,
  disabled,
  onReturn,
}: {
  delegation: Delegation;
  isReturning: boolean;
  disabled: boolean;
  onReturn: () => void;
}) {
  const names = `${nameOf(delegation.fromName)} → ${nameOf(delegation.toName)}`;
  const isActive = delegation.status === "ACTIVE";
  return (
    <article className="flex flex-wrap items-start justify-between gap-4 rounded-card-flat border border-line bg-white p-5">
      <div className="flex min-w-0 flex-1 basis-60 flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 break-words text-body font-semibold text-ink">{names}</h2>
          {isActive && delegation.due ? <Badge tone="amber">돌려받을 날이 됨</Badge> : null}
        </div>
        <p className="text-caption text-ink-2">
          돌려받을 날 {formatSeoulDate(delegation.returnOn)} · 맡긴 날{" "}
          {formatSeoulDate(delegation.createdAt)}
        </p>
        <p className="text-caption text-ink-2">
          {isActive
            ? `모두 ${delegation.total}건 가운데 ${delegation.remaining}건이 남아 있습니다.`
            : `모두 ${delegation.total}건${delegation.closedAt ? ` · ${formatSeoulDateTime(delegation.closedAt)}에 끝남` : ""}`}
        </p>
      </div>
      {isActive ? (
        <Button
          variant="outlined"
          size="sm"
          aria-label={`${names} 돌려받기`}
          isLoading={isReturning}
          disabled={disabled && !isReturning}
          onClick={onReturn}
        >
          돌려받기
        </Button>
      ) : null}
    </article>
  );
}

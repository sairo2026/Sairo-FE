"use client";

import Link from "next/link";
import { useState } from "react";
import { isTemporaryFailure } from "@/shared/api/error-kind";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { SelectField } from "@/shared/components/ui/select-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import {
  blockHeldKeyRepeat,
  isWriteOutcomeUnknown,
  withWriteReference,
} from "@/shared/lib/write-outcome";
import { excludeCandidate, fetchExcludedPage, restoreCandidate } from "../api/matching.api";
import type { Candidate, ExcludedCandidate } from "../api/matching.api";
import { useExcludedCandidates } from "../hooks/customer-activity-queries";
import { useMemberWrite } from "../hooks/use-member-write";
import { EXCLUSION_REASONS, exclusionReasonLabel } from "../model/match-reasons";
import { describeCustomerError } from "../model/messages";

/** 결과 확인에 읽는 기록의 최대 쪽 수. 한 쪽은 25건이다. */
const MAX_CHECK_PAGES = 8;

/**
 * 뺀 기록에서 이 매물이 지금 빠져 있는지 읽는다. 전에 빼 둔 매물이면 그 기록이 뒤쪽에 있으므로 끝까지 이어 읽는다.
 * 끝까지 읽지 못했으면 빠지지 않은 것과 구분해 unknown을 준다.
 */
async function readExclusion(
  conditionId: number,
  propertyId: number,
  signal: AbortSignal,
): Promise<"excluded" | "absent" | "unknown"> {
  try {
    let cursor: string | undefined;
    for (let count = 0; count < MAX_CHECK_PAGES; count += 1) {
      const page = await fetchExcludedPage(conditionId, cursor, signal);
      if (page.items.some((item) => item.propertyId === propertyId && !item.restoredAt)) {
        return "excluded";
      }
      if (!page.hasNext) return "absent";
      if (!page.nextCursor) return "unknown";
      cursor = page.nextCursor;
    }
  } catch {
    // 아래에서 확인하지 못한 것으로 본다.
  }
  return "unknown";
}

/** 후보 한 건을 이 희망조건의 추천에서 뺀다. 결과를 모르면 다시 보내지 않고 뺀 기록을 읽어 확인한다. */
export function ExcludeCandidate({
  conditionId,
  candidate,
  onExcluded,
}: {
  conditionId: number;
  candidate: Candidate;
  onExcluded: (message: string) => Promise<void>;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const write = useMemberWrite(close);

  function close() {
    setIsOpen(false);
    setReason("");
    setError(undefined);
  }

  async function submit() {
    setError(undefined);
    const { propertyId } = candidate;
    const result = await write.run(async (signal) => {
      try {
        await excludeCandidate(conditionId, propertyId, reason === "" ? null : reason, signal);
        return null;
      } catch (caught) {
        if (!isWriteOutcomeUnknown(caught)) throw caught;
        const found = await readExclusion(conditionId, propertyId, signal);
        return found === "excluded" ? null : { caught, found };
      }
    });
    if (result.status === "ignored") return;
    if (result.status === "failed") {
      setError(describeCustomerError(result.error, "추천에서 빼지 못했습니다."));
    } else if (result.value) {
      setError(
        withWriteReference(
          result.value.found === "absent"
            ? "뺀 기록에 이 매물이 아직 없습니다. 다시 눌러 주세요. 다시 빼도 두 번 기록되지 않습니다."
            : "추천에서 빠졌는지 확인하지 못했습니다. ‘뺀 후보 보기’에서 먼저 확인해 주세요. 보이지 않으면 다시 빼도 두 번 기록되지 않습니다.",
          result.value.caught,
        ),
      );
    } else {
      close();
      await onExcluded(
        `${candidate.name}: 추천에서 뺐습니다. ‘뺀 후보 보기’에서 되돌릴 수 있습니다.`,
      );
    }
  }

  return (
    <span className="mt-1 block">
      <Button
        variant="ghost"
        size="sm"
        aria-label={`${candidate.name} 추천에서 빼기`}
        onClick={() => setIsOpen(true)}
      >
        추천에서 빼기
      </Button>
      <Modal
        size="notice"
        isOpen={isOpen}
        title="추천에서 뺄까요?"
        onClose={() => {
          if (!write.isPending) close();
        }}
        footer={
          <>
            <Button variant="cancel" disabled={write.isPending} onClick={close}>
              취소
            </Button>
            <Button
              isLoading={write.isPending}
              onKeyDown={blockHeldKeyRepeat}
              onClick={() => void submit()}
            >
              빼기
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="break-words">
            {candidate.name}: 이 희망조건의 추천에서만 빠집니다. 매물과 다른 고객의 추천은
            그대로이고 고객에게 알림이 가지 않습니다.
          </p>
          <SelectField
            label="빼는 이유 (선택)"
            layout="block"
            value={reason}
            disabled={write.isPending}
            options={[{ value: "", label: "고르지 않음" }, ...EXCLUSION_REASONS]}
            onValueChange={setReason}
          />
          {error ? <FormAlert>{error}</FormAlert> : null}
        </div>
      </Modal>
    </span>
  );
}

/** 뺀 후보와 되돌린 기록. 펼칠 때 읽는다. */
export function ExcludedCandidates({
  conditionId,
  canRestore,
  onRestored,
}: {
  conditionId: number;
  canRestore: boolean;
  onRestored: (message: string) => Promise<void>;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [restoringId, setRestoringId] = useState<number>();
  const [error, setError] = useState<string>();
  const query = useExcludedCandidates(conditionId, isOpen);
  const write = useMemberWrite(() => {
    setIsOpen(false);
    setError(undefined);
  });
  // 권한이 거두어진 오류면 앞서 받은 기록도 더 보이지 않는다.
  const isBlocked = query.isError && !isTemporaryFailure(query.error);
  const items = isBlocked ? [] : (query.data?.pages.flatMap((page) => page.items) ?? []);

  async function restore(target: ExcludedCandidate) {
    if (write.isPending) return;
    setError(undefined);
    setRestoringId(target.propertyId);
    const result = await write.run(async (signal) => {
      try {
        await restoreCandidate(conditionId, target.propertyId, signal);
        return null;
      } catch (caught) {
        if (!isWriteOutcomeUnknown(caught)) throw caught;
        // 되돌린 시각이 적힌 같은 기록을 읽었을 때만 되돌려진 것으로 본다.
        const latest = await query.refetch();
        const isRestored = latest.data?.pages.some((page) =>
          page.items.some(
            (item) =>
              item.propertyId === target.propertyId &&
              item.excludedAt === target.excludedAt &&
              Boolean(item.restoredAt),
          ),
        );
        return isRestored ? null : { caught };
      }
    });
    if (result.status === "ignored") return;
    if (result.status === "failed") {
      setError(describeCustomerError(result.error, "추천으로 되돌리지 못했습니다."));
    } else if (result.value) {
      setError(
        withWriteReference(
          "되돌려졌는지 확인하지 못해 목록을 다시 불러왔습니다. 아직 빠져 있으면 다시 눌러 주세요.",
          result.value.caught,
        ),
      );
    } else {
      await onRestored(`${target.propertyName}: 추천으로 되돌렸습니다.`);
    }
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={isOpen}
        onClick={() => {
          setError(undefined);
          setIsOpen((value) => !value);
        }}
      >
        {isOpen ? "뺀 후보 닫기" : "뺀 후보 보기"}
      </Button>
      {isOpen ? (
        <>
          {query.isPending ? (
            <p role="status" className="text-caption text-ink-2">
              뺀 후보를 불러오는 중입니다.
            </p>
          ) : null}
          {query.isError ? (
            <FormAlert>
              {describeCustomerError(query.error, "뺀 후보를 불러오지 못했습니다.")}
            </FormAlert>
          ) : null}
          {error ? <FormAlert>{error}</FormAlert> : null}
          {query.data && !query.isError && items.length === 0 ? (
            <p className="text-caption text-ink-2">추천에서 뺀 매물이 없습니다.</p>
          ) : null}
          {items.length > 0 ? (
            <ul aria-label="뺀 후보" className="flex w-full flex-col divide-y divide-line">
              {items.map((item) => (
                <ExcludedRow
                  key={`${item.propertyId}-${item.excludedAt}`}
                  item={item}
                  canRestore={canRestore}
                  isRestoring={write.isPending && restoringId === item.propertyId}
                  isDisabled={write.isPending}
                  onRestore={() => void restore(item)}
                />
              ))}
            </ul>
          ) : null}
          {query.isError || query.hasNextPage ? (
            <Button
              variant="ghost"
              size="sm"
              isLoading={query.isFetching}
              onClick={() =>
                void (query.isError && !query.isFetchNextPageError
                  ? query.refetch()
                  : query.fetchNextPage())
              }
            >
              {query.isError ? "다시 불러오기" : "뺀 후보 더 보기"}
            </Button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function ExcludedRow({
  item,
  canRestore,
  isRestoring,
  isDisabled,
  onRestore,
}: {
  item: ExcludedCandidate;
  canRestore: boolean;
  isRestoring: boolean;
  isDisabled: boolean;
  onRestore: () => void;
}) {
  const reason = exclusionReasonLabel(item.reason);
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <div className="flex min-w-0 flex-col gap-1">
        <Link
          href={`/properties/${item.propertyId}`}
          className="break-words text-body font-semibold text-primary hover:underline"
        >
          {item.propertyName}
        </Link>
        <p className="break-words text-caption text-ink-2">
          {formatSeoulDateTime(item.excludedAt)}
          {item.excludedByName ? ` · ${item.excludedByName}` : ""} · 추천에서 뺌
          {reason ? ` · ${reason}` : ""}
        </p>
        {item.restoredAt ? (
          <p className="break-words text-caption text-ink-2">
            {formatSeoulDateTime(item.restoredAt)}
            {item.restoredByName ? ` · ${item.restoredByName}` : ""} · 되돌림
          </p>
        ) : null}
      </div>
      {canRestore && !item.restoredAt ? (
        <Button
          variant="outlined"
          size="sm"
          aria-label={`${item.propertyName} 되돌리기`}
          isLoading={isRestoring}
          disabled={isDisabled && !isRestoring}
          onClick={onRestore}
        >
          되돌리기
        </Button>
      ) : null}
    </li>
  );
}

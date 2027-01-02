"use client";

import Link from "next/link";
import { useState } from "react";
import { CandidateGuide, CandidateReasons } from "@/features/customer/components/candidate-reasons";
import { exclusionReasonLabel } from "@/features/customer/model/match-reasons";
import { coordinationCreatePath } from "@/features/visit/model/visit-routes";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { MutedNote } from "@/shared/components/feedback/page-parts";
import { Button, ButtonLink } from "@/shared/components/ui/button";
import { CallLink } from "@/shared/components/ui/call-link";
import { Checkbox } from "@/shared/components/ui/select-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useWorkFeature } from "@/shared/session/work-features";
import type { MatchingCustomer } from "../api/matching-customers.api";
import { useMatchingCustomers } from "../hooks/matching-customers";
import {
  describeDemand,
  describeMatchingError,
  isAccessLost,
  matchingCustomerKey,
  unavailableText,
} from "../model/matching-customers";
import { isApiStatus } from "../model/messages";

type Matching = ReturnType<typeof useMatchingCustomers>;

/** 이 매물에 맞는 희망 고객. 사무소나 역할이 바뀌면 고른 보기까지 처음으로 돌린다. */
export function MatchingCustomersPanel({ propertyId }: { propertyId: number }) {
  const { context, role } = useOfficeAccess();
  return <Panel key={`${propertyId}-${context.officeId}-${role}`} propertyId={propertyId} />;
}

function Panel({ propertyId }: { propertyId: number }) {
  const { role } = useOfficeAccess();
  const matching = useMatchingCustomers(propertyId);
  const { query, includeExcluded, setIncludeExcluded, isStopped, restart } = matching;
  const [hasChosenView, setHasChosenView] = useState(false);
  const isExclusionOn = useWorkFeature("matchExclusion").status === "on";
  const canShowExcluded =
    isExclusionOn ||
    hasChosenView ||
    (query.data?.items.some((item) => item.excluded !== undefined) ?? false);

  if (isStopped) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="status" className="text-caption text-ink-2">
          로그인 상태가 바뀌어 찾은 고객을 비웠습니다.
        </p>
        <RetryButton isLoading={false} onRetry={restart} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <CandidateGuide hasReasons />
      {canShowExcluded ? (
        <div className="flex flex-col gap-1">
          <Checkbox
            markerSize="small"
            label="추천에서 뺀 고객도 보기"
            checked={includeExcluded}
            onCheckedChange={(next) => {
              setHasChosenView(true);
              setIncludeExcluded(next);
            }}
          />
          {includeExcluded && role === "AGENT" ? (
            <MutedNote>담당하지 않는 고객을 뺀 기록은 보이지 않습니다.</MutedNote>
          ) : null}
        </div>
      ) : null}
      <Results propertyId={propertyId} matching={matching} />
    </div>
  );
}

function Results({ propertyId, matching }: { propertyId: number; matching: Matching }) {
  const { query, restart } = matching;
  if (query.isPending) {
    return (
      <p role="status" className="text-caption text-ink-2">
        맞는 고객을 찾는 중입니다.
      </p>
    );
  }
  if (query.data === undefined || (query.isError && isAccessLost(query.error))) {
    return (
      <div className="flex flex-col items-start gap-2">
        <FormAlert>{describeMatchingError(query.error)}</FormAlert>
        <RetryButton isLoading={query.isFetching} onRetry={restart} />
      </div>
    );
  }
  const { items, hasNext, unavailableReason, pageCount, addedByLast } = query.data;
  if (unavailableReason) {
    return (
      <p role="status" className="text-body text-ink">
        {unavailableText(unavailableReason)}
      </p>
    );
  }
  const isRefreshFailed = query.isError && !query.isFetchNextPageError;
  return (
    <>
      {isRefreshFailed ? (
        <div className="flex flex-col items-start gap-2">
          <p className="text-caption text-ink-2">
            아래 고객은 마지막으로 찾은 것이라 지금과 다를 수 있습니다.
          </p>
          <FormAlert>{describeMatchingError(query.error)}</FormAlert>
          <RetryButton isLoading={query.isFetching} onRetry={() => void query.refetch()} />
        </div>
      ) : null}
      {items.length > 0 ? (
        <ul aria-label="맞는 희망 고객" className="flex flex-col divide-y divide-line">
          {items.map((item) => (
            <CustomerRow key={matchingCustomerKey(item)} item={item} propertyId={propertyId} />
          ))}
        </ul>
      ) : null}
      <p role="status" className="text-caption text-ink-2">
        {progressText({ count: items.length, hasNext, isAddedNone: pageCount > 1 && !addedByLast })}
      </p>
      {hasNext ? <More matching={matching} /> : null}
    </>
  );
}

/** 다 살펴보기 전에는 맞는 고객이 없다고 하지 않는다. */
function progressText({
  count,
  hasNext,
  isAddedNone,
}: {
  count: number;
  hasNext: boolean;
  isAddedNone: boolean;
}): string {
  if (!hasNext)
    return count === 0 ? "조건에 맞는 고객이 없습니다." : "맞는 고객을 모두 찾았습니다.";
  if (count === 0) {
    return "아직 살펴보지 않은 희망 조건이 남아 있습니다. 더 찾기를 눌러 이어서 찾아 주세요.";
  }
  return isAddedNone
    ? "이번에 살펴본 희망 조건에서는 새로 나온 고객이 없습니다. 더 찾기를 눌러 이어서 찾아 주세요."
    : "아직 살펴보지 않은 희망 조건이 남아 있습니다.";
}

function More({ matching: { query, restart } }: { matching: Matching }) {
  // 이어 볼 자리를 받지 못했거나 서버가 그 자리를 거절하면 같은 요청을 되풀이하지 않고 처음부터 찾는다.
  const isCursorLost =
    !query.hasNextPage || (query.isFetchNextPageError && isApiStatus(query.error, 400));
  return (
    <div className="flex flex-col items-start gap-2">
      {query.isFetchNextPageError ? (
        <FormAlert>{describeMatchingError(query.error)}</FormAlert>
      ) : null}
      <Button
        variant="outlined"
        size="sm"
        isLoading={query.isFetchingNextPage}
        onClick={() => (isCursorLost ? restart() : void query.fetchNextPage())}
      >
        {isCursorLost ? "처음부터 다시 찾기" : "더 찾기"}
      </Button>
    </div>
  );
}

function CustomerRow({ item, propertyId }: { item: MatchingCustomer; propertyId: number }) {
  const { isReadOnly } = useOfficeAccess();
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 py-4">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-ink">
          <Link
            href={`/customers/${item.customerId}`}
            className="min-w-0 break-words font-semibold text-primary hover:underline"
          >
            {item.customerName}
          </Link>
          {item.phone ? (
            <span className="flex flex-wrap items-center gap-2">
              {item.phone}
              <CallLink phone={item.phone} name={item.customerName} />
            </span>
          ) : null}
        </div>
        {item.conditionId === null ? (
          <p className="text-caption text-ink-2">희망 조건은 담당자만 볼 수 있음</p>
        ) : (
          <>
            <p className="break-words text-caption text-ink">{describeDemand(item)}</p>
            <CandidateReasons reasons={item.reasons} />
          </>
        )}
        {item.excluded ? <ExclusionNote exclusion={item.exclusion} /> : null}
      </div>
      {isReadOnly ? null : (
        <ButtonLink
          href={coordinationCreatePath({ propertyId, customerId: item.customerId })}
          variant="outlined"
          size="sm"
        >
          <span className="sr-only">{item.customerName} </span>방문 조율 만들기
        </ButtonLink>
      )}
    </li>
  );
}

function ExclusionNote({ exclusion }: { exclusion: MatchingCustomer["exclusion"] }) {
  return (
    <p className="break-words text-caption font-semibold text-ink-2">
      {[
        "추천에서 뺌",
        exclusionReasonLabel(exclusion?.reason),
        exclusion ? formatSeoulDateTime(exclusion.excludedAt) : null,
        exclusion?.excludedByName,
      ]
        .filter(Boolean)
        .join(" · ")}
    </p>
  );
}

function RetryButton({ isLoading, onRetry }: { isLoading: boolean; onRetry: () => void }) {
  return (
    <Button variant="outlined" size="sm" isLoading={isLoading} onClick={onRetry}>
      다시 찾기
    </Button>
  );
}

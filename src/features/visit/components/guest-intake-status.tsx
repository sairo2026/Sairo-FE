"use client";

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import type { GuestPrivacyIntakeStatus } from "@/lib/api/contracts/visit.schema";
import { ApiError } from "@/shared/api/client";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { describeApiError } from "@/shared/lib/error-copy";
import { formatSeoulDate, formatSeoulDateTime } from "@/shared/lib/format";
import { fetchGuestPrivacyIntakeStatus } from "../api/guest-privacy.api";
import { GUEST_RECEIPT_COPY as COPY } from "../model/legal-copy";

function describeLookupError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "FEATURE_NOT_OPEN") return COPY.errors.notOpen;
    if (error.status === 404) return COPY.errors.notFound;
    if (error.status === 429) {
      return describeApiError(error, COPY.errors.rateLimited);
    }
  }
  return COPY.errors.generic;
}

function StatusResult({ result }: { result: GuestPrivacyIntakeStatus }) {
  const rows: Array<[string, string]> = [
    ["요청 종류", COPY.requestTypeLabel[result.requestType] ?? "기타"],
    ["처리 상태", COPY.statusLabel[result.status]],
    ["본인 확인", COPY.verificationLabel[result.verificationStatus]],
    ["담당 사무소", result.officeName],
    ["접수일", formatSeoulDateTime(result.receivedAt)],
    ["처리 기한", formatSeoulDate(result.resultDueAt)],
    ...(result.closedAt
      ? [["종결일", formatSeoulDateTime(result.closedAt)] as [string, string]]
      : []),
  ];
  const followup =
    result.followupCode === "LATE_REQUESTER"
      ? COPY.delayNotice
      : result.followupCode === "DUE_REQUESTER"
        ? COPY.deadlineNotice
        : null;
  return (
    <div className="flex flex-col gap-2" role="status">
      <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1 rounded-control border border-line bg-surface px-4 py-3 text-caption">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-ink-2">{label}</dt>
            <dd className="font-semibold text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      {followup && result.status === "CONVERTED" && result.verificationStatus === "VERIFIED" ? (
        <p className="text-caption text-ink">{followup}</p>
      ) : null}
      {result.verificationStatus === "PENDING" && result.status !== "CLOSED" ? (
        <p className="text-caption text-ink-2">{COPY.verificationPendingNote}</p>
      ) : null}
    </div>
  );
}

/**
 * 접수 때 한 번 받은 확인 코드로 처리 상태를 조회한다. 코드는 본문으로만 보내고 주소·저장소·로그에 남기지 않는다.
 * 이 화면을 닫으면 입력한 코드와 결과는 사라진다.
 */
export function GuestIntakeStatusLookup({
  initialCode,
  onBack,
}: {
  initialCode?: string;
  onBack: () => void;
}) {
  const [code, setCode] = useState(initialCode ?? "");
  const [emptyError, setEmptyError] = useState(false);
  // 입력한 코드를 쿼리 캐시에 남기지 않는다.
  const lookup = useMutation({ mutationFn: fetchGuestPrivacyIntakeStatus, gcTime: 0 });

  function submit() {
    const trimmed = code.trim();
    if (trimmed === "") {
      setEmptyError(true);
      return;
    }
    setEmptyError(false);
    lookup.mutate(trimmed);
  }

  return (
    <div className="flex flex-col gap-4">
      <h3 className="text-body font-semibold text-ink">{COPY.lookupTitle}</h3>
      <p className="text-caption text-ink-2">{COPY.lookupGuide}</p>
      <div className="flex flex-col gap-1">
        <label htmlFor="guest-receipt-code-input" className="text-caption font-medium text-ink">
          {COPY.lookupLabel}
        </label>
        <input
          id="guest-receipt-code-input"
          value={code}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(event) => {
            setCode(event.target.value);
            setEmptyError(false);
            lookup.reset();
          }}
          className="w-full rounded-control border border-line bg-white px-3.5 py-3 font-mono text-body text-ink"
        />
      </div>
      {emptyError ? <FormAlert>{COPY.errors.empty}</FormAlert> : null}
      {lookup.isError ? <FormAlert>{describeLookupError(lookup.error)}</FormAlert> : null}
      {lookup.data ? <StatusResult result={lookup.data} /> : null}
      <div className="flex gap-3">
        <Button isLoading={lookup.isPending} onClick={submit}>
          {COPY.lookupSubmit}
        </Button>
        <Button variant="cancel" onClick={onBack}>
          {COPY.lookupBack}
        </Button>
      </div>
    </div>
  );
}

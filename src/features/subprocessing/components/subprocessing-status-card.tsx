"use client";

import { useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { StatusBadge, TextLink } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { formatSeoulDateTime } from "@/shared/lib/format";
import type { SubprocessingPurpose, SubprocessingStatus } from "../api/subprocessing-consent.api";
import { useRefreshSubprocessingStatus, useWithdrawConsent } from "../hooks/subprocessing-queries";
import {
  REQUIREMENT,
  isRequiredWithdrawn,
  isWithdrawable,
  requirementLabel,
  stateLabel,
} from "../model/consent-model";
import {
  REQUIRED_WITHDRAWAL_NOTICE,
  SUBPROCESSING_COPY as COPY,
  describeConsentError,
  describeCopyStatus,
} from "../model/copy";
import { RestrictionNotice } from "./restriction-notice";

function stateTone(purpose: SubprocessingPurpose) {
  if (purpose.state === "CONSENTED" && purpose.effective) return "green" as const;
  if (purpose.state === "NOT_CONSENTED") return "gray" as const;
  return "amber" as const;
}

/** 필수 철회가 서비스 이용에 주는 영향 안내와, 자료 내보내기·해지로 가는 링크. */
export function RequiredWithdrawalGuide() {
  return (
    <div className="flex flex-col gap-2 rounded-control bg-primary-soft px-4 py-3">
      <p className="text-caption text-ink">{REQUIRED_WITHDRAWAL_NOTICE}</p>
      <div className="flex flex-wrap gap-4">
        <TextLink href="/exports">{COPY.exportLink}</TextLink>
        <TextLink href="/billing">{COPY.cancelLink}</TextLink>
      </div>
    </div>
  );
}

function PurposeRow({
  purpose,
  status,
  onWithdraw,
}: {
  purpose: SubprocessingPurpose;
  status: SubprocessingStatus;
  onWithdraw: (purpose: SubprocessingPurpose) => void;
}) {
  const isRequired = purpose.requirement === REQUIREMENT.required;
  const hasRecord = purpose.state !== "NOT_CONSENTED" && Boolean(purpose.recordedAt);
  return (
    <li className="flex flex-col gap-2 rounded-control border border-line px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge
          tone={isRequired ? "blue" : "silver"}
          label={requirementLabel(purpose.requirement)}
        />
        <StatusBadge tone={stateTone(purpose)} label={stateLabel(purpose)} />
      </div>
      <p className="text-body text-ink">{purpose.label}</p>
      {purpose.state === "CONSENTED" && !purpose.effective ? (
        <p className="text-caption text-ink-2">지금은 효력이 없는 상태입니다.</p>
      ) : null}
      {purpose.state === "RECONSENT_REQUIRED" ? (
        <p className="text-caption text-ink-2">
          동의한 뒤 기준 문서나 문구가 바뀌어 다시 동의해야 합니다.
        </p>
      ) : null}
      {hasRecord && purpose.recordedAt ? (
        <p className="text-caption text-ink-2">
          {formatSeoulDateTime(purpose.recordedAt)}
          {purpose.recordedByName ? ` · ${purpose.recordedByName}` : ""}
          {purpose.consentedNoticeVersion ? ` · 안내 ${purpose.consentedNoticeVersion}` : ""}
          {purpose.consentedProviderListVersion
            ? ` · 수탁사 목록 ${purpose.consentedProviderListVersion}`
            : ""}
        </p>
      ) : null}
      {status.canManage && isWithdrawable(purpose) ? (
        <div>
          <Button
            variant="outlined"
            size="sm"
            aria-label={`${requirementLabel(purpose.requirement)} 재위탁 동의 ${COPY.withdraw}`}
            onClick={() => onWithdraw(purpose)}
          >
            {COPY.withdraw}
          </Button>
        </div>
      ) : null}
    </li>
  );
}

export function SubprocessingStatusCard({ status }: { status: SubprocessingStatus }) {
  const [target, setTarget] = useState<SubprocessingPurpose | null>(null);
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const withdraw = useWithdrawConsent();
  const refresh = useRefreshSubprocessingStatus();
  const copyStatus = describeCopyStatus(status.copy.status);
  const isRequiredTarget = target?.requirement === REQUIREMENT.required;

  function confirmWithdraw() {
    if (target === null || withdraw.isPending) return;
    setError(undefined);
    setMessage(undefined);
    withdraw.mutate([target.purposeCode], {
      onSuccess: (result) => {
        setTarget(null);
        setMessage(result.changed ? COPY.withdrawDone : COPY.withdrawUnchanged);
      },
      onError: (caught) => {
        setTarget(null);
        setError(describeConsentError(caught).message);
        void refresh();
      },
    });
  }

  return (
    <Card title={COPY.statusCard}>
      <div className="flex flex-col gap-4">
        <ul className="flex flex-col gap-3">
          {status.purposes.map((purpose, index) => (
            <PurposeRow
              key={`${purpose.purposeCode}-${index}`}
              purpose={purpose}
              status={status}
              onWithdraw={(next) => {
                setError(undefined);
                setMessage(undefined);
                setTarget(next);
              }}
            />
          ))}
        </ul>
        {isRequiredWithdrawn(status) ? <RequiredWithdrawalGuide /> : null}
        <RestrictionNotice status={status} />
        {status.customerEmailGateEnforced ? (
          <p className="text-caption text-ink-2">{COPY.emailGateNote}</p>
        ) : null}
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone="gray" label={copyStatus.label} />
            <span className="text-caption text-ink-2">문구 버전 {status.copy.version}</span>
          </div>
          <p className="text-caption text-ink-2">{copyStatus.note}</p>
        </div>
        {error ? <FormAlert>{error}</FormAlert> : null}
        {message ? (
          <p role="status" className="text-caption font-semibold text-primary">
            {message}
          </p>
        ) : null}
      </div>
      <ConfirmDialog
        isOpen={target !== null}
        title={isRequiredTarget ? COPY.withdrawRequiredTitle : COPY.withdrawOptionalTitle}
        confirmLabel={
          isRequiredTarget ? COPY.withdrawRequiredConfirm : COPY.withdrawOptionalConfirm
        }
        isPending={withdraw.isPending}
        onCancel={() => setTarget(null)}
        onConfirm={confirmWithdraw}
        message={
          isRequiredTarget ? (
            <div className="flex flex-col gap-3">
              <RequiredWithdrawalGuide />
              <p className="text-caption text-ink-2">{COPY.withdrawRequiredCascade}</p>
            </div>
          ) : (
            <div className="flex flex-col gap-3 text-caption text-ink-2">
              <p>{target?.label}</p>
              <p>{COPY.withdrawOptionalEffect}</p>
            </div>
          )
        }
      />
    </Card>
  );
}

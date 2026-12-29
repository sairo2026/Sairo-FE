"use client";

import { useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Checkbox } from "@/shared/components/ui/select-field";
import type { SubprocessingStatus } from "../api/subprocessing-consent.api";
import { useRecordConsent, useRefreshSubprocessingStatus } from "../hooks/subprocessing-queries";
import {
  REQUIREMENT,
  applySelection,
  canSelectOptional,
  purposeCodesToSend,
  requiredPurposes,
} from "../model/consent-model";
import type { ConsentSelection } from "../model/consent-model";
import { consentBlock, shownContentKey } from "../model/consent-readiness";
import { SUBPROCESSING_COPY as COPY, describeConsentError } from "../model/copy";

/**
 * 동의할 항목을 직접 고르는 폼. 아무것도 미리 선택하지 않고, 체크 문구는 서버가 준 label만 쓴다.
 * 버전이 바뀌어 충돌하면 선택을 비우고 서버 상태를 다시 받는다.
 * 문서·버전·시행 날짜·동의 문구가 온전하지 않으면 고를 수도 보낼 수도 없다. 선택은 그때 보이던 내용에 묶어 두어
 * 화면이 새 문서로 바뀌면 이전 선택으로 새 문서에 동의하지 않게 한다.
 */
export function SubprocessingConsentForm({
  status,
  businessName,
  isRefreshing = false,
  isCompanyLoading = false,
  onReloadCompany,
}: {
  status: SubprocessingStatus;
  businessName?: string | null;
  /** 최신 상태를 다시 받는 중이면 보내지 않는다. */
  isRefreshing?: boolean;
  isCompanyLoading?: boolean;
  onReloadCompany?: () => void;
}) {
  const contentKey = shownContentKey(status, businessName);
  const [picked, setPicked] = useState<{ key: string; values: ConsentSelection }>({
    key: contentKey,
    values: {},
  });
  const [isPickDiscarded, setIsPickDiscarded] = useState(false);
  // 보이는 내용이 바뀌면 이전 선택을 실제로 비운다. 내용이 처음으로 되돌아와도 선택이 되살아나지 않는다.
  if (picked.key !== contentKey) {
    if (Object.values(picked.values).some(Boolean)) setIsPickDiscarded(true);
    setPicked({ key: contentKey, values: {} });
  }
  const selection = picked.key === contentKey ? picked.values : {};
  const setSelection = (values: ConsentSelection) => {
    setIsPickDiscarded(false);
    setPicked({ key: contentKey, values });
  };
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const record = useRecordConsent();
  const refresh = useRefreshSubprocessingStatus();

  const pending = status.purposes.filter((purpose) => !purpose.effective);
  const optionalReady = canSelectOptional(status, selection);
  const codes = purposeCodesToSend(status, selection);
  const current = status.current;
  const block = consentBlock(status, businessName);
  const isBlocked = block !== null;

  function isChecked(code: string, requirement: string) {
    if (selection[code] !== true) return false;
    return requirement !== REQUIREMENT.optional || optionalReady;
  }

  function handleSubmit() {
    setError(undefined);
    setMessage(undefined);
    if (isBlocked || isRefreshing || current === null || current === undefined) return;
    if (codes.length === 0) {
      setError(COPY.consentNothing);
      return;
    }
    record.mutate(
      {
        noticeVersion: current.noticeVersion,
        providerListVersion: current.providerListVersion,
        copyVersion: status.copy.version,
        purposeCodes: codes,
      },
      {
        onSuccess: (result) => {
          setSelection({});
          setMessage(result.changed ? COPY.consentDone : COPY.consentUnchanged);
        },
        onError: (caught) => {
          const described = describeConsentError(caught);
          setError(described.message);
          // 버전 충돌이면 새 문서를 다시 받고 체크를 비워 새 내용을 보고 다시 고르게 한다.
          if (described.kind === "conflict") setSelection({});
          if (described.kind !== "generic") void refresh();
        },
      },
    );
  }

  // 항목을 하나도 받지 못한 응답을 "모두 동의함"으로 보이지 않게 필수 항목이 있을 때만 완료로 본다.
  if (pending.length === 0 && requiredPurposes(status).length > 0) {
    return (
      <Card title={COPY.consentCard}>
        <p role="status" className="text-caption text-ink-2">
          {message ?? "모든 항목에 동의했습니다."}
        </p>
      </Card>
    );
  }

  return (
    <Card title={COPY.consentCard} description={COPY.consentIntro}>
      <div className="flex flex-col gap-4">
        <ul className="flex flex-col gap-2">
          {pending.map((purpose, index) => {
            const isOptional = purpose.requirement === REQUIREMENT.optional;
            return (
              <li key={`${purpose.purposeCode}-${index}`} className="flex flex-col gap-1">
                <Checkbox
                  label={purpose.label}
                  checked={isChecked(purpose.purposeCode, purpose.requirement)}
                  disabled={
                    isBlocked ||
                    record.isPending ||
                    (isOptional ? !optionalReady : purpose.requirement !== REQUIREMENT.required)
                  }
                  onCheckedChange={(checked) => {
                    setError(undefined);
                    setSelection(applySelection(status, selection, purpose.purposeCode, checked));
                  }}
                />
                {isOptional && !optionalReady ? (
                  <p className="pl-8 text-caption text-ink-2">{COPY.optionalNeedsRequired}</p>
                ) : null}
              </li>
            );
          })}
        </ul>
        {block === "NOT_OPEN" ? (
          <p className="text-caption text-ink-2">{COPY.notOpen}</p>
        ) : block === "COMPANY_INFO" && isCompanyLoading ? (
          <p role="status" className="text-caption text-ink-2">
            {COPY.companyLoading}
          </p>
        ) : block !== null ? (
          <div className="flex flex-col items-start gap-2">
            <FormAlert>
              {block === "COMPANY_INFO" ? COPY.companyFailed : COPY.documentsIncomplete}
            </FormAlert>
            <Button
              variant="outlined"
              size="sm"
              isLoading={isRefreshing}
              onClick={() => (block === "COMPANY_INFO" ? onReloadCompany?.() : void refresh())}
            >
              {COPY.reload}
            </Button>
          </div>
        ) : null}
        {isPickDiscarded && !error ? <FormAlert>{COPY.conflict}</FormAlert> : null}
        {error ? <FormAlert>{error}</FormAlert> : null}
        {message ? (
          <p role="status" className="text-caption font-semibold text-primary">
            {message}
          </p>
        ) : null}
        {isRefreshing && !isBlocked ? (
          <p role="status" className="text-caption text-ink-2">
            {COPY.checkingLatest}
          </p>
        ) : null}
        <div>
          <Button
            disabled={isBlocked || isRefreshing}
            isLoading={record.isPending}
            guardDoubleClick
            onClick={handleSubmit}
          >
            {COPY.consentSubmit}
          </Button>
        </div>
      </div>
    </Card>
  );
}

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
} from "../model/consent-model";
import type { ConsentSelection } from "../model/consent-model";
import { SUBPROCESSING_COPY as COPY, describeConsentError } from "../model/copy";

/**
 * 동의할 항목을 직접 고르는 폼. 아무것도 미리 선택하지 않고, 체크 문구는 서버가 준 label만 쓴다.
 * 버전이 바뀌어 충돌하면 선택을 비우고 서버 상태를 다시 받는다.
 */
export function SubprocessingConsentForm({ status }: { status: SubprocessingStatus }) {
  const [selection, setSelection] = useState<ConsentSelection>({});
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const record = useRecordConsent();
  const refresh = useRefreshSubprocessingStatus();

  const pending = status.purposes.filter((purpose) => !purpose.effective);
  const optionalReady = canSelectOptional(status, selection);
  const codes = purposeCodesToSend(status, selection);
  const current = status.current;
  const isBlocked = !status.open || current === null || current === undefined;

  function isChecked(code: string, requirement: string) {
    if (selection[code] !== true) return false;
    return requirement !== REQUIREMENT.optional || optionalReady;
  }

  function handleSubmit() {
    setError(undefined);
    setMessage(undefined);
    if (current === null || current === undefined) return;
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

  if (pending.length === 0) {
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
          {pending.map((purpose) => {
            const isOptional = purpose.requirement === REQUIREMENT.optional;
            return (
              <li key={purpose.purposeCode} className="flex flex-col gap-1">
                <Checkbox
                  label={purpose.label}
                  checked={isChecked(purpose.purposeCode, purpose.requirement)}
                  disabled={isBlocked || record.isPending || (isOptional && !optionalReady)}
                  onCheckedChange={(checked) => {
                    setError(undefined);
                    setSelection((previous) =>
                      applySelection(status, previous, purpose.purposeCode, checked),
                    );
                  }}
                />
                {isOptional && !optionalReady ? (
                  <p className="pl-8 text-caption text-ink-2">{COPY.optionalNeedsRequired}</p>
                ) : null}
              </li>
            );
          })}
        </ul>
        {!status.open ? <p className="text-caption text-ink-2">{COPY.notOpen}</p> : null}
        {error ? <FormAlert>{error}</FormAlert> : null}
        {message ? (
          <p role="status" className="text-caption font-semibold text-primary">
            {message}
          </p>
        ) : null}
        <div>
          <Button
            disabled={isBlocked}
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

"use client";

import { useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { MutedNote } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Checkbox } from "@/shared/components/ui/select-field";
import type { FlatRateAcknowledgement, FlatRateCheckItem } from "../api/flat-rate-check-items";

interface Props {
  checkItems: FlatRateCheckItem[] | null | undefined;
  statementVersion: string | null | undefined;
  statementHash: string;
  requiresCheckItems: boolean;
  legacyLabel: string;
  submitLabel: string;
  pending: boolean;
  refreshing: boolean;
  onConfirm: (acknowledgement: FlatRateAcknowledgement) => void;
}

export function FlatRateConsentChecks({
  checkItems: serverItems,
  statementVersion,
  statementHash,
  requiresCheckItems,
  legacyLabel,
  submitLabel,
  pending,
  refreshing,
  onConfirm,
}: Props) {
  const [selected, setSelected] = useState<string[]>([]);
  const [legacyConfirmed, setLegacyConfirmed] = useState(false);
  const checkItems = serverItems?.length ? serverItems : undefined;
  if (
    (requiresCheckItems || Boolean(checkItems)) &&
    (checkItems?.length !== 2 || new Set(checkItems.map(({ code }) => code)).size !== 2)
  ) {
    return <FormAlert variant="notice">확인 항목 전체를 불러온 뒤 다시 시도해 주세요.</FormAlert>;
  }
  const confirmed = checkItems
    ? checkItems.every(({ code }) => selected.includes(code))
    : legacyConfirmed;
  const disabled = pending || refreshing;

  return (
    <>
      {checkItems ? (
        <>
          {checkItems.map(({ code, text }) => (
            <Checkbox
              key={code}
              label={text}
              markerSize="small"
              checked={selected.includes(code)}
              disabled={disabled}
              onCheckedChange={(checked) =>
                setSelected((previous) =>
                  checked ? [...previous, code] : previous.filter((value) => value !== code),
                )
              }
            />
          ))}
          <details className="break-all text-caption text-ink-2">
            <summary>동의 문구 버전과 기록 정보</summary>
            <p>버전 {statementVersion}</p>
            <p>표시 문구 해시 {statementHash}</p>
            {checkItems.map(({ code, sha256 }) => (
              <p key={code}>
                {code} {sha256}
              </p>
            ))}
          </details>
        </>
      ) : (
        <Checkbox
          label={legacyLabel}
          markerSize="small"
          checked={legacyConfirmed}
          disabled={disabled}
          onCheckedChange={setLegacyConfirmed}
        />
      )}
      <div className="flex flex-col items-start gap-2">
        <Button
          size="form"
          disabled={!confirmed || disabled}
          isLoading={pending}
          onClick={() => {
            if (!confirmed || disabled) return;
            onConfirm({
              confirmed,
              ...(checkItems
                ? {
                    acknowledgedCheckItems: checkItems.map(({ code, sha256 }) => ({
                      code,
                      sha256,
                    })),
                  }
                : {}),
            });
          }}
        >
          {submitLabel}
        </Button>
        {!confirmed && (
          <MutedNote>
            {checkItems ? "두 항목을 각각 확인해 주세요." : "내용을 확인한 뒤 동의해 주세요."}
          </MutedNote>
        )}
      </div>
    </>
  );
}

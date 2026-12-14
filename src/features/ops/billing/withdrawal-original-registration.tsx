"use client";

import { useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { Checkbox, SelectField } from "@/shared/components/ui/select-field";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { describeBillingError } from "./billing-model";
import { useRegisterWithdrawalOriginal } from "./withdrawal-originals-api";
import type { WithdrawalOriginal } from "./withdrawal-originals-api";

export const ORIGINAL_SOURCE_LABELS = {
  APP_RECEIPT: "서비스 접수 기록",
  WRITTEN_EXTRACT: "서면 접수 발췌",
  SUPPORT_EXTRACT: "고객지원 접수 발췌",
  SERVICE_AMOUNT_SNAPSHOT: "서비스 제공·금액 산정 기록",
  APPROVED_CALENDAR_VERSION: "승인된 영업일 달력 판본",
};
const RETENTION_LABELS = {
  TRANSACTION: "계약·거래 기록",
  COMPLAINT: "불만·분쟁 처리 기록",
  BUSINESS_DOCUMENTED: "별도 근거가 있는 업무 기록",
};

function options(labels: Record<string, string>) {
  return [
    { value: "", label: "선택해 주세요", isDisabled: true },
    ...Object.entries(labels).map(([value, label]) => ({ value, label })),
  ];
}

function seoulIso(value: string) {
  const instant = Date.parse(`${value}+09:00`);
  return Number.isFinite(instant) ? new Date(instant).toISOString() : undefined;
}

export function WithdrawalOriginalRegistration({
  refundId,
  onClose,
}: {
  refundId: number;
  onClose: () => void;
}) {
  const register = useRegisterWithdrawalOriginal(refundId);
  const [source, setSource] = useState<WithdrawalOriginal["source"] | "">("");
  const [retentionClass, setRetentionClass] = useState<WithdrawalOriginal["retentionClass"] | "">(
    "",
  );
  const [occurredAt, setOccurredAt] = useState("");
  const [sourceExtract, setSourceExtract] = useState("");
  const [businessRetentionDueAt, setBusinessRetentionDueAt] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string>();
  const needsExtract = source !== "" && source !== "APP_RECEIPT";
  const needsRetentionDate = retentionClass === "BUSINESS_DOCUMENTED";

  async function submit() {
    if (!source || !retentionClass || !confirmed || register.isPending) return;
    const occurred = needsExtract ? seoulIso(occurredAt) : undefined;
    const retentionDue = needsRetentionDate ? seoulIso(businessRetentionDueAt) : undefined;
    if (
      (needsExtract && (!occurred || !sourceExtract.trim())) ||
      (needsRetentionDate && !retentionDue)
    ) {
      setError("근거 발생 시각, 필요한 발췌 내용과 보관 기한을 확인해 주세요.");
      return;
    }
    setError(undefined);
    try {
      await register.mutateAsync({
        source,
        ...(needsExtract ? { occurredAt: occurred, sourceExtract: sourceExtract.trim() } : {}),
        retentionClass,
        ...(needsRetentionDate ? { businessRetentionDueAt: retentionDue } : {}),
        minimizationConfirmed: true,
      });
      onClose();
    } catch (caught) {
      setError(
        describeBillingError(
          caught,
          "근거 등록 결과를 확인하지 못했습니다. 목록을 먼저 확인해 주세요.",
        ),
      );
    } finally {
      register.reset();
    }
  }

  return (
    <Modal
      isOpen
      title="이 청약철회 사건에 근거 등록"
      onClose={() => {
        if (!register.isPending) onClose();
      }}
      footer={
        <>
          <Button variant="cancel" disabled={register.isPending} onClick={onClose}>
            닫기
          </Button>
          <Button
            variant="submit"
            isLoading={register.isPending}
            disabled={!source || !retentionClass || !confirmed}
            onClick={() => void submit()}
          >
            근거 등록
          </Button>
        </>
      }
    >
      <fieldset disabled={register.isPending} className="flex flex-col gap-4">
        <SelectField
          label="근거 출처"
          value={source}
          options={options(ORIGINAL_SOURCE_LABELS)}
          onValueChange={(value) => {
            setSource(
              Object.hasOwn(ORIGINAL_SOURCE_LABELS, value)
                ? (value as WithdrawalOriginal["source"])
                : "",
            );
            setOccurredAt("");
            setSourceExtract("");
            setConfirmed(false);
          }}
        />
        {needsExtract ? (
          <>
            <label className="flex flex-col gap-1 text-body">
              근거 발생 시각 (한국시간)
              <input
                type="datetime-local"
                step={1}
                value={occurredAt}
                className="h-12 rounded-control border border-control px-4"
                onChange={(event) => {
                  setOccurredAt(event.target.value);
                  setConfirmed(false);
                }}
              />
            </label>
            <TextAreaField
              label="확인에 필요한 발췌"
              value={sourceExtract}
              maxLength={4096}
              rows={4}
              onValueChange={(value) => {
                setSourceExtract(value);
                setConfirmed(false);
              }}
            />
          </>
        ) : null}
        <SelectField
          label="근거 보관 분류"
          value={retentionClass}
          options={options(RETENTION_LABELS)}
          onValueChange={(value) => {
            setRetentionClass(
              Object.hasOwn(RETENTION_LABELS, value)
                ? (value as WithdrawalOriginal["retentionClass"])
                : "",
            );
            setBusinessRetentionDueAt("");
            setConfirmed(false);
          }}
        />
        {needsRetentionDate ? (
          <label className="flex flex-col gap-1 text-body">
            승인된 보관 기한 (한국시간)
            <input
              type="datetime-local"
              step={1}
              value={businessRetentionDueAt}
              className="h-12 rounded-control border border-control px-4"
              onChange={(event) => {
                setBusinessRetentionDueAt(event.target.value);
                setConfirmed(false);
              }}
            />
          </label>
        ) : null}
        <Checkbox
          label="이 사건에 필요한 부분만 남겼고 카드번호·인증정보·불필요한 개인정보를 제외했습니다."
          checked={confirmed}
          onCheckedChange={setConfirmed}
        />
        {error ? <FormAlert>{error}</FormAlert> : null}
      </fieldset>
    </Modal>
  );
}

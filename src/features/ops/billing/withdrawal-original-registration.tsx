"use client";

import { useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { Checkbox, SelectField } from "@/shared/components/ui/select-field";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { describeBillingError } from "./billing-model";
import {
  useRegisterWithdrawalOriginal,
  useWithdrawalRetentionSchedules,
} from "./withdrawal-originals-api";
import type { WithdrawalOriginal } from "./withdrawal-originals-api";

export const ORIGINAL_SOURCE_LABELS = {
  APP_RECEIPT: "서비스 접수 기록",
  WRITTEN_EXTRACT: "서면 접수 발췌",
  SUPPORT_EXTRACT: "고객지원 접수 발췌",
  SERVICE_AMOUNT_SNAPSHOT: "서비스 제공·금액 산정 기록",
  APPROVED_CALENDAR_VERSION: "승인된 영업일 달력 판본",
  BUSINESS_BASIS_SNAPSHOT: "업무 보관 근거 발췌",
};
const RETENTION_LABELS = {
  TRANSACTION: "계약·거래 기록",
  COMPLAINT: "불만·분쟁 처리 기록",
  OPERATIONAL_SHORT: "단기 업무 근거",
  BUSINESS_DOCUMENTED: "승인된 업무 보관 일정",
};
const RETENTION_BASIS_LABELS = {
  BUSINESS_CONTRACT: "업무 계약",
  BUSINESS_DISPUTE: "업무 분쟁",
  OTHER_OBLIGATION: "그 밖의 의무",
  CONSUMER_WITHDRAWAL_RECORD: "소비자 청약철회 기록",
  CONSUMER_COMPLAINT_RECORD: "소비자 불만·분쟁 기록",
  CONSUMER_LIKE_WITHDRAWAL_RECORD: "소비자에 준하는 청약철회 기록",
  CONSUMER_LIKE_COMPLAINT_RECORD: "소비자에 준하는 불만·분쟁 기록",
};
const SCHEDULE_KIND_BY_SOURCE = {
  APP_RECEIPT: "RECEIPT",
  WRITTEN_EXTRACT: "RECEIPT",
  SUPPORT_EXTRACT: "RECEIPT",
  SERVICE_AMOUNT_SNAPSHOT: "DECISION",
  APPROVED_CALENDAR_VERSION: "CALENDAR",
  BUSINESS_BASIS_SNAPSHOT: "RETENTION_BASIS",
};
const ALLOWED_BASIS_BY_CLASS: Record<WithdrawalOriginal["retentionClass"], readonly string[]> = {
  TRANSACTION: ["CONSUMER_WITHDRAWAL_RECORD", "CONSUMER_LIKE_WITHDRAWAL_RECORD"],
  COMPLAINT: ["CONSUMER_COMPLAINT_RECORD", "CONSUMER_LIKE_COMPLAINT_RECORD"],
  BUSINESS_DOCUMENTED: ["BUSINESS_CONTRACT", "BUSINESS_DISPUTE", "OTHER_OBLIGATION"],
  OPERATIONAL_SHORT: [],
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
  appReceivedAt,
  onClose,
}: {
  refundId: number;
  appReceivedAt: string;
  onClose: () => void;
}) {
  const register = useRegisterWithdrawalOriginal(refundId);
  const [source, setSource] = useState<WithdrawalOriginal["source"] | "">("");
  const [retentionClass, setRetentionClass] = useState<WithdrawalOriginal["retentionClass"] | "">(
    "",
  );
  const [occurredAt, setOccurredAt] = useState("");
  const [sourceExtract, setSourceExtract] = useState("");
  const [retentionScheduleId, setRetentionScheduleId] = useState("");
  const [documentedBasisUntil, setDocumentedBasisUntil] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string>();
  const needsExtract = source !== "" && source !== "APP_RECEIPT";
  const isBasis = source === "BUSINESS_BASIS_SNAPSHOT";
  const needsSchedule = retentionClass !== "" && retentionClass !== "OPERATIONAL_SHORT";
  const schedules = useWithdrawalRetentionSchedules(refundId, needsSchedule);
  const availableSchedules =
    source && retentionClass
      ? (schedules.data ?? []).filter(
          (item) =>
            item.recordKind === SCHEDULE_KIND_BY_SOURCE[source] &&
            ALLOWED_BASIS_BY_CLASS[retentionClass].includes(item.basis) &&
            (source !== "APP_RECEIPT" || Date.parse(item.anchorAt) === Date.parse(appReceivedAt)),
        )
      : [];
  const schedule = availableSchedules.find(({ id }) => id === retentionScheduleId);
  const occurred = needsExtract
    ? needsSchedule
      ? schedule?.anchorAt
      : seoulIso(occurredAt)
    : undefined;
  const basisUntil = isBasis ? seoulIso(documentedBasisUntil) : undefined;
  const ready = Boolean(
    source &&
    retentionClass &&
    confirmed &&
    (!needsExtract || (occurred && sourceExtract.trim())) &&
    (!needsSchedule || (schedules.isSuccess && schedule)) &&
    (!isBasis || (occurred && basisUntil && Date.parse(basisUntil) > Date.parse(occurred))),
  );

  async function submit() {
    if (!source || !retentionClass || !ready || register.isPending) return;
    setError(undefined);
    try {
      await register.mutateAsync({
        source,
        ...(needsExtract ? { occurredAt: occurred, sourceExtract: sourceExtract.trim() } : {}),
        retentionClass,
        ...(schedule && needsSchedule ? { retentionScheduleId: schedule.id } : {}),
        ...(basisUntil ? { documentedBasisUntil: basisUntil } : {}),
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
            disabled={!ready}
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
            setRetentionClass(value === "BUSINESS_BASIS_SNAPSHOT" ? "OPERATIONAL_SHORT" : "");
            setRetentionScheduleId("");
            setDocumentedBasisUntil("");
            setConfirmed(false);
          }}
        />
        {needsExtract ? (
          <>
            {needsSchedule ? null : (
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
            )}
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
          disabled={isBasis}
          onValueChange={(value) => {
            setRetentionClass(
              Object.hasOwn(RETENTION_LABELS, value)
                ? (value as WithdrawalOriginal["retentionClass"])
                : "",
            );
            setRetentionScheduleId("");
            setConfirmed(false);
          }}
        />
        {retentionClass === "OPERATIONAL_SHORT" ? (
          <p className="text-caption text-ink-2">
            근거 발생일을 기준으로 한국시간 30일을 넘겨 보관할 수 없습니다.
          </p>
        ) : null}
        {needsSchedule ? (
          <>
            <SelectField
              label="이 사건의 승인된 보관 일정"
              value={retentionScheduleId}
              disabled={!schedules.isSuccess}
              options={[
                { value: "", label: "승인된 일정을 선택해 주세요", isDisabled: true },
                ...availableSchedules.map((item) => ({
                  value: item.id,
                  label: `${RETENTION_BASIS_LABELS[item.basis]} · ${formatSeoulDateTime(item.anchorAt)} · 최대 ${item.maximumDays}일 · ${item.policyVersion}${item.syntheticOnly ? " · 격리 시험용" : ""}`,
                })),
              ]}
              onValueChange={(value) => {
                setRetentionScheduleId(value);
                setConfirmed(false);
              }}
            />
            {schedules.isPending ? (
              <p role="status">승인된 보관 일정을 확인하고 있습니다.</p>
            ) : null}
            {schedules.isError ? (
              <FormAlert>
                {describeBillingError(
                  schedules.error,
                  "이 사건의 승인된 일정을 불러오지 못했습니다.",
                )}
                <Button variant="ghost" onClick={() => void schedules.refetch()}>
                  다시 확인
                </Button>
              </FormAlert>
            ) : null}
            {schedules.isSuccess && availableSchedules.length === 0 ? (
              <p>이 사건에서 사용할 수 있는 승인된 보관 일정이 없습니다.</p>
            ) : null}
          </>
        ) : null}
        {isBasis ? (
          <label className="flex flex-col gap-1 text-body">
            증빙 문서에 적힌 업무 근거 기한 (한국시간)
            <input
              type="datetime-local"
              step={1}
              value={documentedBasisUntil}
              className="h-12 rounded-control border border-control px-4"
              onChange={(event) => {
                setDocumentedBasisUntil(event.target.value);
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

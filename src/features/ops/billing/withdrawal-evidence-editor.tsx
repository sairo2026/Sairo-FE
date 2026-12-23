"use client";

import { useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { Modal } from "@/shared/components/ui/modal";
import { Pagination } from "@/shared/components/ui/pagination";
import { SelectField } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { describeBillingError } from "./billing-model";
import {
  useLegalWithdrawalActions,
  withdrawalEvidenceSchema,
  WITHDRAWAL_CHANNEL_LABELS,
  WITHDRAWAL_DECISION_LABELS,
} from "./legal-withdrawal-api";
import { useWithdrawalOriginals } from "./withdrawal-originals-api";
import type { WithdrawalOriginal } from "./withdrawal-originals-api";
import {
  ORIGINAL_SOURCE_LABELS,
  WithdrawalOriginalRegistration,
} from "./withdrawal-original-registration";

function options(labels: Record<string, string>) {
  return [
    { value: "", label: "선택해 주세요", isDisabled: true },
    ...Object.entries(labels).map(([value, label]) => ({ value, label })),
  ];
}

const kindLabels = {
  RECEIPT: "접수 근거",
  DECISION: "서비스·금액 판정 근거",
  CALENDAR: "영업일 산정 근거",
};

export function WithdrawalEvidenceEditor({
  refundId,
  appReceivedAt,
  onClose,
}: {
  refundId: number;
  appReceivedAt: string;
  onClose: () => void;
}) {
  const [page, setPage] = useState(0);
  const [registering, setRegistering] = useState(false);
  const originals = useWithdrawalOriginals(refundId, page, true);
  const { record } = useLegalWithdrawalActions(refundId);
  const [selected, setSelected] = useState<
    Partial<Record<WithdrawalOriginal["kind"], WithdrawalOriginal>>
  >({});
  const [form, setForm] = useState({
    channel: "",
    effectiveDate: "",
    decision: "",
    refundDueDate: "",
    providedAmount: "",
    unprovidedAmount: "",
  });
  const [error, setError] = useState<string>();
  const requiresAmounts = form.decision !== "" && form.decision !== "NOT_APPLICABLE";

  function edit(field: keyof typeof form, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function picker(kind: keyof typeof kindLabels) {
    const previous = selected[kind];
    const available = originals.data?.items.filter((item) => item.kind === kind) ?? [];
    const choices =
      previous && !available.some((item) => item.id === previous.id)
        ? [previous, ...available]
        : available;
    return (
      <SelectField
        label={kindLabels[kind]}
        value={previous?.id ?? ""}
        disabled={originals.isPending}
        options={[
          { value: "", label: "이 사건에 등록된 근거를 선택해 주세요" },
          ...choices.map((item) => ({
            value: item.id,
            label: `${ORIGINAL_SOURCE_LABELS[item.source]} · ${formatSeoulDateTime(item.occurredAt)} · 등록 운영자 ${item.recordedBy}`,
          })),
        ]}
        onValueChange={(id) =>
          setSelected((current) => ({
            ...current,
            [kind]: choices.find((item) => item.id === id),
          }))
        }
      />
    );
  }

  async function submit() {
    if (record.isPending || !originals.isSuccess) return;
    setError(undefined);
    const parsed = withdrawalEvidenceSchema.safeParse({
      ...form,
      receiptEvidenceId: selected.RECEIPT?.id,
      decisionEvidenceId: selected.DECISION?.id,
      calendarEvidenceId: requiresAmounts ? selected.CALENDAR?.id : null,
      refundDueDate: requiresAmounts ? form.refundDueDate : null,
      providedAmount:
        requiresAmounts && form.providedAmount !== "" ? Number(form.providedAmount) : null,
      unprovidedAmount:
        requiresAmounts && form.unprovidedAmount !== "" ? Number(form.unprovidedAmount) : null,
    });
    if (
      !parsed.success ||
      (requiresAmounts &&
        (parsed.data.providedAmount === null || parsed.data.unprovidedAmount === null))
    ) {
      setError("접수·판정 근거를 선택하고 효력일과 해당하는 기한·금액을 확인해 주세요.");
      return;
    }
    try {
      await record.mutateAsync(parsed.data);
      onClose();
    } catch (caught) {
      setError(
        describeBillingError(
          caught,
          "판정 기록을 저장하지 못했습니다. 사건의 최신 근거를 확인해 주세요.",
        ),
      );
      void originals.refetch();
    }
  }

  if (registering) {
    return (
      <WithdrawalOriginalRegistration
        refundId={refundId}
        appReceivedAt={appReceivedAt}
        onClose={() => setRegistering(false)}
      />
    );
  }

  return (
    <Modal
      isOpen
      title="청약철회 근거와 판정 기록"
      onClose={() => {
        if (!record.isPending) onClose();
      }}
      footer={
        <>
          <Button variant="cancel" disabled={record.isPending} onClick={onClose}>
            닫기
          </Button>
          <Button
            variant="submit"
            disabled={!originals.isSuccess}
            isLoading={record.isPending}
            onClick={() => void submit()}
          >
            판정 저장
          </Button>
        </>
      }
    >
      <fieldset disabled={record.isPending} className="flex flex-col gap-4">
        <p className="text-caption text-ink-2">
          최근 5분 이내에 재인증한 담당 운영자가 이 사건에 등록된 근거를 선택하고 판정을 기록합니다.
        </p>
        {originals.isError ? (
          <>
            <FormAlert>
              {describeBillingError(originals.error, "이 사건의 근거를 불러오지 못했습니다.")}
            </FormAlert>
            <div>
              <Button variant="outlined" onClick={() => void originals.refetch()}>
                근거 목록 다시 조회
              </Button>
            </div>
          </>
        ) : null}
        <SelectField
          label="실제 접수 경로"
          value={form.channel}
          onValueChange={(value) => edit("channel", value)}
          options={options(WITHDRAWAL_CHANNEL_LABELS)}
        />
        <DateTimeField
          kind="date"
          label="청약철회 효력일"
          value={form.effectiveDate}
          onValueChange={(value) => edit("effectiveDate", value)}
          required
        />
        {picker("RECEIPT")}
        <SelectField
          label="법정 환급 판정"
          value={form.decision}
          onValueChange={(value) => edit("decision", value)}
          options={options(WITHDRAWAL_DECISION_LABELS)}
        />
        {picker("DECISION")}
        {requiresAmounts ? (
          <>
            <DateTimeField
              kind="date"
              label="확인한 환급 기한"
              value={form.refundDueDate}
              onValueChange={(value) => edit("refundDueDate", value)}
              required
            />
            {picker("CALENDAR")}
            <TextField
              kind="number"
              label="제공분 금액(원)"
              value={form.providedAmount}
              onValueChange={(value) => edit("providedAmount", value)}
              required
            />
            <TextField
              kind="number"
              label="미제공분 금액(원)"
              value={form.unprovidedAmount}
              onValueChange={(value) => edit("unprovidedAmount", value)}
              required
            />
          </>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          {originals.data ? (
            <Pagination
              label="사건 근거 페이지 이동"
              page={page + 1}
              pageCount={Math.max(1, Math.ceil(originals.data.totalElements / originals.data.size))}
              onPageChange={(value) => setPage(value - 1)}
            />
          ) : null}
          <Button variant="outlined" onClick={() => setRegistering(true)}>
            이 사건에 근거 등록
          </Button>
        </div>
        {error ? <FormAlert>{error}</FormAlert> : null}
      </fieldset>
    </Modal>
  );
}

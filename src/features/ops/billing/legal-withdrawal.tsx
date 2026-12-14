"use client";

import { useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { Modal } from "@/shared/components/ui/modal";
import { SelectField } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { formatKrw, formatSeoulDateTime } from "@/shared/lib/format";
import { OperatorSelect } from "../components/common/operator-select";
import { OpsDetailList } from "../components/common/ops-detail-list";
import { describeBillingError, REFUND_REVIEWABLE } from "./billing-model";
import { useLegalWithdrawalActions, withdrawalEvidenceSchema } from "./legal-withdrawal-api";
import type { WithdrawalCase, WithdrawalEvidence } from "./legal-withdrawal-api";

const CHANNELS = { APP: "서비스 화면", WRITTEN: "서면", CUSTOMER_SUPPORT: "고객지원" };
const DECISIONS = {
  FULL: "전액 환급",
  DIVISIBLE_UNPROVIDED: "미제공 부분 환급",
  NOT_APPLICABLE: "법정 환급 대상 아님",
};

function options(labels: Record<string, string>) {
  return [
    { value: "", label: "선택해 주세요", isDisabled: true },
    ...Object.entries(labels).map(([value, label]) => ({ value, label })),
  ];
}

type DialogKind = "assign" | "record";

function WithdrawalDialog({
  data,
  kind,
  onClose,
}: {
  data: WithdrawalCase;
  kind: DialogKind;
  onClose: () => void;
}) {
  const { assign, record } = useLegalWithdrawalActions(data.refundId);
  const [assignee, setAssignee] = useState("");
  const [form, setForm] = useState({
    channel: "",
    effectiveDate: "",
    receiptEvidenceId: "",
    decision: "",
    decisionEvidenceId: "",
    refundDueDate: "",
    calendarEvidenceId: "",
    providedAmount: "",
    unprovidedAmount: "",
  });
  const [error, setError] = useState<string>();
  const pending = assign.isPending || record.isPending;
  const requiresAmounts = form.decision !== "" && form.decision !== "NOT_APPLICABLE";

  function edit(field: keyof typeof form, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function submit() {
    if (pending) return;
    setError(undefined);
    try {
      if (kind === "assign") {
        const id = Number(assignee);
        if (!Number.isSafeInteger(id) || id < 1) return;
        await assign.mutateAsync(id);
      } else {
        const parsed = withdrawalEvidenceSchema.safeParse({
          ...form,
          receiptEvidenceId: form.receiptEvidenceId.trim(),
          decisionEvidenceId: form.decisionEvidenceId.trim(),
          refundDueDate: requiresAmounts ? form.refundDueDate : null,
          calendarEvidenceId: requiresAmounts ? form.calendarEvidenceId.trim() : null,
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
          setError("효력일, 근거 번호(UUID), 판정과 해당하는 기한·금액을 확인해 주세요.");
          return;
        }
        await record.mutateAsync(parsed.data);
      }
      onClose();
    } catch (caught) {
      setError(
        describeBillingError(
          caught,
          "저장 결과를 확인하지 못했습니다. 사건의 최신 기록을 확인해 주세요.",
        ),
      );
    }
  }

  return (
    <Modal
      isOpen
      title={kind === "assign" ? "청약철회 담당 지정" : "청약철회 근거 기록"}
      onClose={() => {
        if (!pending) onClose();
      }}
      footer={
        <>
          <Button variant="cancel" disabled={pending} onClick={onClose}>
            취소
          </Button>
          <Button
            variant="submit"
            isLoading={pending}
            disabled={kind === "assign" && assignee === ""}
            onClick={() => void submit()}
          >
            {kind === "assign" ? "담당 저장" : "근거 저장"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-caption text-ink-2">
          저장하려면 최근 5분 이내의 운영자 재인증이 필요합니다.
        </p>
        {kind === "assign" ? (
          <OperatorSelect
            label="담당 결제 운영자"
            value={assignee}
            onValueChange={setAssignee}
            disabled={pending}
            requiredRole="BILLING"
          />
        ) : (
          <fieldset disabled={pending} className="flex flex-col gap-4">
            <p className="text-caption text-ink-2">
              접수, 판정, 기한의 원본은 승인된 증빙 보관소에서 확인하고 이곳에는 참조 번호만 입력해
              주세요.
            </p>
            <SelectField
              label="실제 접수 경로"
              value={form.channel}
              onValueChange={(value) => edit("channel", value)}
              options={options(CHANNELS)}
            />
            <DateTimeField
              kind="date"
              label="청약철회 효력일"
              value={form.effectiveDate}
              onValueChange={(value) => edit("effectiveDate", value)}
              required
            />
            <TextField
              label="접수 근거 번호"
              value={form.receiptEvidenceId}
              onValueChange={(value) => edit("receiptEvidenceId", value)}
              maxLength={36}
              required
            />
            <SelectField
              label="법정 환급 판정"
              value={form.decision}
              onValueChange={(value) => edit("decision", value)}
              options={options(DECISIONS)}
            />
            <TextField
              label="판정 근거 번호"
              value={form.decisionEvidenceId}
              onValueChange={(value) => edit("decisionEvidenceId", value)}
              maxLength={36}
              required
            />
            {requiresAmounts ? (
              <>
                <DateTimeField
                  kind="date"
                  label="확인한 환급 기한"
                  value={form.refundDueDate}
                  onValueChange={(value) => edit("refundDueDate", value)}
                  required
                />
                <TextField
                  label="영업일 산정 근거 번호"
                  value={form.calendarEvidenceId}
                  onValueChange={(value) => edit("calendarEvidenceId", value)}
                  maxLength={36}
                  required
                />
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
          </fieldset>
        )}
        {error ? <FormAlert>{error}</FormAlert> : null}
      </div>
    </Modal>
  );
}

function evidenceItems(evidence: WithdrawalEvidence) {
  return [
    { label: "실제 접수 경로", value: CHANNELS[evidence.channel] },
    { label: "청약철회 효력일", value: evidence.effectiveDate },
    { label: "접수 근거 번호", value: evidence.receiptEvidenceId },
    { label: "법정 환급 판정", value: DECISIONS[evidence.decision] },
    { label: "판정 근거 번호", value: evidence.decisionEvidenceId },
    { label: "확인한 환급 기한", value: evidence.refundDueDate },
    { label: "영업일 산정 근거 번호", value: evidence.calendarEvidenceId },
    {
      label: "제공분",
      value: evidence.providedAmount === null ? null : formatKrw(evidence.providedAmount),
    },
    {
      label: "미제공분",
      value: evidence.unprovidedAmount === null ? null : formatKrw(evidence.unprovidedAmount),
    },
  ];
}

export function LegalWithdrawalCard({
  data,
  operatorId,
}: {
  data: WithdrawalCase;
  operatorId: number;
}) {
  const [dialog, setDialog] = useState<DialogKind>();
  const canPrepare = REFUND_REVIEWABLE.includes(data.refundStatus);
  const evidence = data.evidence;

  return (
    <Card title="법정 청약철회">
      <OpsDetailList
        items={[
          { label: "담당 운영자 번호", value: data.assigneeOperatorId ?? "배정 대기" },
          { label: "서비스 접수 기록", value: formatSeoulDateTime(data.appReceivedAt) },
          ...(evidence
            ? [
                ...evidenceItems(evidence.determination),
                { label: "근거 기록 운영자 번호", value: evidence.operatorId },
                { label: "근거 기록 시각", value: formatSeoulDateTime(evidence.recordedAt) },
              ]
            : []),
          {
            label: "PG 취소 요청 시작",
            value: data.pgRequestStartedAt ? formatSeoulDateTime(data.pgRequestStartedAt) : null,
          },
          {
            label: "환급 확정",
            value: data.refundConfirmedAt ? formatSeoulDateTime(data.refundConfirmedAt) : null,
          },
        ]}
      />
      {canPrepare ? (
        <div className="mt-4 flex flex-wrap gap-3">
          <Button variant="ghost" onClick={() => setDialog("assign")}>
            담당 지정
          </Button>
          {data.assigneeOperatorId === operatorId ? (
            <Button onClick={() => setDialog("record")}>근거 기록</Button>
          ) : null}
        </div>
      ) : null}
      {dialog ? (
        <WithdrawalDialog data={data} kind={dialog} onClose={() => setDialog(undefined)} />
      ) : null}
    </Card>
  );
}

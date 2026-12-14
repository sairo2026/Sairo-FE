"use client";

import { useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Modal } from "@/shared/components/ui/modal";
import { formatKrw, formatSeoulDateTime } from "@/shared/lib/format";
import { OperatorSelect } from "../components/common/operator-select";
import { OpsDetailList } from "../components/common/ops-detail-list";
import { describeBillingError, REFUND_REVIEWABLE } from "./billing-model";
import {
  useLegalWithdrawalActions,
  WITHDRAWAL_CHANNEL_LABELS,
  WITHDRAWAL_DECISION_LABELS,
} from "./legal-withdrawal-api";
import type { WithdrawalCase, WithdrawalEvidence } from "./legal-withdrawal-api";
import { WithdrawalEvidenceEditor } from "./withdrawal-evidence-editor";
import { WithdrawalEvidenceReview } from "./withdrawal-evidence-review";

function AssignmentDialog({ refundId, onClose }: { refundId: number; onClose: () => void }) {
  const { assign } = useLegalWithdrawalActions(refundId);
  const [assignee, setAssignee] = useState("");
  const [error, setError] = useState<string>();

  async function submit() {
    const id = Number(assignee);
    if (assign.isPending || !Number.isSafeInteger(id) || id < 1) return;
    setError(undefined);
    try {
      await assign.mutateAsync(id);
      onClose();
    } catch (caught) {
      setError(
        describeBillingError(
          caught,
          "담당 지정 결과를 확인하지 못했습니다. 사건의 최신 기록을 확인해 주세요.",
        ),
      );
    }
  }

  return (
    <Modal
      isOpen
      title="청약철회 담당 지정"
      onClose={() => {
        if (!assign.isPending) onClose();
      }}
      footer={
        <>
          <Button variant="cancel" disabled={assign.isPending} onClick={onClose}>
            닫기
          </Button>
          <Button
            variant="submit"
            isLoading={assign.isPending}
            disabled={!assignee}
            onClick={() => void submit()}
          >
            담당 지정
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-caption text-ink-2">
          저장하려면 최근 5분 이내의 운영자 재인증이 필요합니다.
        </p>
        <OperatorSelect
          label="담당 결제 운영자"
          value={assignee}
          onValueChange={setAssignee}
          disabled={assign.isPending}
          requiredRole="BILLING"
        />
        {error ? <FormAlert>{error}</FormAlert> : null}
      </div>
    </Modal>
  );
}

function evidenceItems(evidence: WithdrawalEvidence) {
  return [
    { label: "실제 접수 경로", value: WITHDRAWAL_CHANNEL_LABELS[evidence.channel] },
    { label: "청약철회 효력일", value: evidence.effectiveDate },
    { label: "법정 환급 판정", value: WITHDRAWAL_DECISION_LABELS[evidence.decision] },
    { label: "확인한 환급 기한", value: evidence.refundDueDate },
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
  confirmedEvidenceId,
  onConfirmed,
}: {
  data: WithdrawalCase;
  operatorId: number;
  confirmedEvidenceId?: number;
  onConfirmed: (id: number) => void;
}) {
  const [assigning, setAssigning] = useState(false);
  const [editing, setEditing] = useState(false);
  const canPrepare = REFUND_REVIEWABLE.includes(data.refundStatus);
  const evidence = data.evidence;
  const independent =
    canPrepare &&
    evidence &&
    evidence.operatorId !== operatorId &&
    data.assigneeOperatorId !== operatorId;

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
          <Button variant="ghost" onClick={() => setAssigning(true)}>
            담당 지정
          </Button>
          {data.assigneeOperatorId === operatorId ? (
            <Button onClick={() => setEditing(true)}>근거 선택 및 판정 기록</Button>
          ) : null}
        </div>
      ) : null}
      {assigning ? (
        <AssignmentDialog refundId={data.refundId} onClose={() => setAssigning(false)} />
      ) : null}
      {editing ? (
        <WithdrawalEvidenceEditor
          refundId={data.refundId}
          appReceivedAt={data.appReceivedAt}
          onClose={() => setEditing(false)}
        />
      ) : null}
      {independent ? (
        confirmedEvidenceId === evidence.id ? (
          <p role="status" className="mt-4 text-body">
            현재 판정의 근거 검토가 기록되었습니다.
          </p>
        ) : (
          <WithdrawalEvidenceReview
            key={evidence.id}
            refundId={data.refundId}
            evidence={evidence}
            onConfirmed={onConfirmed}
          />
        )
      ) : null}
    </Card>
  );
}

"use client";

import Link from "next/link";
import { useState } from "react";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { ConfirmDialog, Modal } from "@/shared/components/ui/modal";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { TextField } from "@/shared/components/ui/text-field";
import { formatKrw, formatSeoulDateTime } from "@/shared/lib/format";
import { OpsDetailList } from "../components/common/ops-detail-list";
import { OpsReasonDialog } from "../components/common/ops-reason-dialog";
import { OpsScreen } from "../components/common/ops-screen";
import { OpsStatusBadge } from "../components/common/ops-status-badge";
import { useOpsSession } from "../model/ops-session";
import {
  REPRESENTATIVE_SOLE_NOTICE,
  representativeRefusal,
  useCanRepresentativeDecide,
} from "../model/representative";
import { useRefundActions, useRefundDetail } from "./billing-api";
import { BillingNav } from "./billing-nav";
import { LegalWithdrawalCard } from "./legal-withdrawal";
import { useLegalWithdrawal } from "./legal-withdrawal-api";
import { RefundManualResolveDialog, RefundReopenDialog } from "./refund-recovery-dialogs";
import type { OpsRefundDetail } from "./refund-wire";
import {
  BILLING_PRIVACY_NOTICE,
  REFUND_EVENT_TYPE_LABELS,
  REFUND_REASON_LABELS,
  REFUND_REVIEWABLE,
  REFUND_STATUS,
  STEP_UP_NOTICE,
  describeBillingError,
} from "./billing-model";

type Notice = { tone: "ok" | "error"; text: string };
const AMOUNT_REASONS: readonly string[] = [
  "SERVICE_FAILURE",
  "LATE_APPROVAL",
  "POLICY_COMPENSATION",
];

type Dialog = "approve" | "reject" | "execute" | "verify" | "reopen" | "resolve" | null;

const EXECUTE_RESULT_TEXT: Record<string, string> = {
  COMPLETED: "환불을 완료했습니다.",
  VERIFYING:
    "PG가 아직 취소 결과를 주지 않았습니다. 잠시 뒤 다시 확인하거나 자동 확인을 기다려 주세요.",
  FAILED: "환불이 실패했습니다.",
};

function ApproveDialog({
  isOpen,
  needsEventId,
  allowsAmount,
  onSubmit,
  onClose,
}: {
  isOpen: boolean;
  needsEventId: boolean;
  allowsAmount: boolean;
  onSubmit: (input: {
    note: string;
    reasonEventId: string;
    amount: number | null;
  }) => Promise<unknown>;
  onClose: () => void;
}) {
  const [eventId, setEventId] = useState("");
  const [note, setNote] = useState("");
  const [amountText, setAmountText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const amount = amountText.trim() === "" ? null : Number(amountText);
  const amountInvalid = amount !== null && (!Number.isInteger(amount) || amount < 1);
  const blocked = (needsEventId && eventId.trim() === "") || (allowsAmount && amountInvalid);

  async function submit() {
    if (blocked) return;
    setIsPending(true);
    setError(null);
    try {
      await onSubmit({
        note: note.trim(),
        reasonEventId: eventId.trim(),
        amount: allowsAmount ? amount : null,
      });
      setEventId("");
      setNote("");
      setAmountText("");
      onClose();
    } catch (caught) {
      setError(describeBillingError(caught, "승인하지 못했습니다."));
    } finally {
      setIsPending(false);
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      title="환불 검토 승인"
      onClose={onClose}
      footer={
        <>
          <Button variant="cancel" onClick={onClose}>
            취소
          </Button>
          <Button
            variant="submit"
            disabled={blocked}
            isLoading={isPending}
            onClick={() => void submit()}
          >
            승인
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-body text-ink-2">
          승인하면 환불 금액이 예약되고 실행 단계로 넘어갑니다. 승인 기록은 감사 로그에 남습니다.
        </p>
        {needsEventId ? (
          <TextField
            label="환불 사유 사건 ID"
            value={eventId}
            onValueChange={setEventId}
            maxLength={100}
            required
            hint="대표가 사건 ID 없이 접수한 환불입니다. 확인한 사건 ID를 입력해야 승인할 수 있습니다."
          />
        ) : null}
        {allowsAmount ? (
          <TextField
            label="환불 금액(선택)"
            kind="number"
            value={amountText}
            onValueChange={setAmountText}
            error={allowsAmount && amountInvalid ? "1원 이상의 정수로 입력해 주세요." : undefined}
            hint="비우면 원 승인액을 환불 가능 잔액 안에서 적용합니다. 환불 가능 잔액을 넘으면 승인되지 않습니다."
          />
        ) : null}
        <TextAreaField label="검토 메모(선택)" value={note} onValueChange={setNote} rows={3} />
        {error ? (
          <p role="alert" className="text-caption text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

function RecordCard({ detail }: { detail: OpsRefundDetail }) {
  return (
    <Card title="환불 사건">
      <OpsDetailList
        items={[
          { label: "상태", value: <OpsStatusBadge status={detail.status} map={REFUND_STATUS} /> },
          {
            label: "사유",
            value: REFUND_REASON_LABELS[detail.reasonCode] ?? detail.reasonCode,
          },
          {
            label: "사무소",
            value: (
              <Link
                href={`/ops/offices/${detail.officeId}`}
                className="text-primary underline clickable-link"
              >
                {detail.officeId}
              </Link>
            ),
          },
          {
            label: "청구서",
            value: (
              <Link
                href={`/ops/billing/invoices/${detail.invoiceId}`}
                className="text-primary underline clickable-link"
              >
                {detail.invoiceId}
              </Link>
            ),
          },
          {
            label: "사건 종류",
            value: REFUND_EVENT_TYPE_LABELS[detail.reasonEventType] ?? detail.reasonEventType,
          },
          { label: "사건 ID", value: detail.reasonEventId },
          { label: "신청 일시", value: formatSeoulDateTime(detail.requestedAt) },
          { label: "사건별 환불 권리액", value: formatKrw(detail.entitlementAmount) },
          { label: "기환불 누계", value: formatKrw(detail.previousRefundAmount) },
          { label: "처리 중 예약액", value: formatKrw(detail.reservedAmount) },
          { label: "환불 금액", value: formatKrw(detail.refundAmount) },
          { label: "검토한 운영자", value: detail.reviewedByOperatorName },
          {
            label: "검토 일시",
            value: detail.reviewedAt ? formatSeoulDateTime(detail.reviewedAt) : null,
          },
          { label: "거절 사유", value: detail.rejectionReason },
          { label: "실패 사유", value: detail.failureReason },
          { label: "PG 환불 참조 번호", value: detail.pgRefundId },
          {
            label: "PG 결과 확정 일시",
            value: detail.resolvedAt ? formatSeoulDateTime(detail.resolvedAt) : null,
          },
        ]}
      />
    </Card>
  );
}

function RefundBody({ detail }: { detail: OpsRefundDetail }) {
  const session = useOpsSession();
  const actions = useRefundActions(detail.refundId);
  const isLegalWithdrawal = detail.reasonCode === "LEGAL_WITHDRAWAL";
  const legalWithdrawal = useLegalWithdrawal(detail.refundId, isLegalWithdrawal);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirmedEvidence, setConfirmedEvidence] = useState<{ id: number; operatorId: number }>();

  const isPolicy = detail.reasonCode === "POLICY_COMPENSATION";
  const reviewedBySelf = isPolicy && detail.reviewedByOperatorId === session.operatorId;
  // 대표(결제담당 포함)는 본인이 검토 승인한 정책 외 보상도 대표 단독 결정으로 처리할 수 있다(서버 RepresentativeAuthority).
  // 경로별 세부 동작은 서버 응답에 맡기고, 화면은 버튼을 막지 않고 안내만 바꾼다.
  const canSoleDecide = useCanRepresentativeDecide(["BILLING"]);
  const soleDecision = reviewedBySelf && canSoleDecide;
  const isSelfExecution = reviewedBySelf && !canSoleDecide;
  const isReviewable = REFUND_REVIEWABLE.includes(detail.status);
  const legalEvidence = legalWithdrawal.data?.evidence;
  const confirmedEvidenceId =
    confirmedEvidence?.operatorId === session.operatorId ? confirmedEvidence.id : undefined;
  const legalReviewerCanDecide =
    legalWithdrawal.isSuccess &&
    REFUND_REVIEWABLE.includes(legalWithdrawal.data.refundStatus) &&
    legalEvidence !== null &&
    legalEvidence !== undefined &&
    confirmedEvidenceId === legalEvidence.id &&
    legalEvidence.operatorId !== session.operatorId;
  const canApprove =
    isReviewable &&
    (!isLegalWithdrawal ||
      (legalReviewerCanDecide && legalEvidence.determination.decision !== "NOT_APPLICABLE"));
  const canReject =
    isReviewable &&
    (!isLegalWithdrawal ||
      (legalReviewerCanDecide && legalEvidence.determination.decision === "NOT_APPLICABLE"));

  async function execute() {
    setNotice(null);
    try {
      const result = await actions.execute.mutateAsync();
      const text = EXECUTE_RESULT_TEXT[result.status] ?? "실행 결과를 확인해 주세요.";
      setNotice({
        tone: result.status === "FAILED" ? "error" : "ok",
        text: result.failureReason ? `${text} 사유: ${result.failureReason}` : text,
      });
    } catch (error) {
      setNotice({
        tone: "error",
        text:
          representativeRefusal(error, soleDecision) ??
          describeBillingError(error, "환불을 실행하지 못했습니다."),
      });
    }
    setDialog(null);
  }

  return (
    <>
      <RecordCard detail={detail} />
      {isLegalWithdrawal ? (
        <QueryGate query={legalWithdrawal} loadingLabel="법정 청약철회 내역을 불러오는 중입니다.">
          {(data) => (
            <LegalWithdrawalCard
              key={`${session.operatorId}:${data.refundId}`}
              data={data}
              operatorId={session.operatorId}
              confirmedEvidenceId={confirmedEvidenceId}
              onConfirmed={(id) => setConfirmedEvidence({ id, operatorId: session.operatorId })}
            />
          )}
        </QueryGate>
      ) : null}
      <Card title="처리">
        <div className="flex flex-col gap-3">
          {notice ? (
            <p
              role={notice.tone === "error" ? "alert" : "status"}
              className={
                notice.tone === "error" ? "text-caption text-danger" : "text-caption text-ink"
              }
            >
              {notice.text}
            </p>
          ) : null}
          {isReviewable ? (
            <>
              {!isLegalWithdrawal && detail.reasonEventId === null ? (
                <p role="note" className="text-caption text-ink-2">
                  사건 ID가 비어 있습니다. 승인할 때 확인한 사건 ID를 채워 주세요.
                </p>
              ) : null}
              {isLegalWithdrawal ? (
                <p role="note" className="text-caption text-ink-2">
                  담당자가 근거를 기록한 뒤 다른 결제 운영자가 판정을 검토합니다. 검토할 때 최근 5분
                  이내의 운영자 재인증이 필요합니다.
                </p>
              ) : null}
              {isPolicy ? (
                <p role="note" className="text-caption text-ink-2">
                  {canSoleDecide
                    ? "정책 외 보상은 검토 승인과 실행을 서로 다른 운영자가 맡지만, 대표는 직접 승인한 건도 대표 단독 결정으로 실행할 수 있습니다. 서버가 처리 시점에 대표 권한과 재인증을 다시 확인합니다."
                    : "정책 외 보상은 검토 승인과 실행을 서로 다른 운영자가 맡습니다. 승인한 운영자는 이 건을 실행할 수 없습니다."}
                </p>
              ) : null}
              <div className="flex gap-3">
                <Button disabled={!canApprove} onClick={() => setDialog("approve")}>
                  승인
                </Button>
                <Button variant="ghost" disabled={!canReject} onClick={() => setDialog("reject")}>
                  거절
                </Button>
              </div>
            </>
          ) : null}
          {soleDecision && detail.status !== "COMPLETED" && detail.status !== "REJECTED" ? (
            <p role="note" className="text-caption text-ink-2">
              본인이 검토 승인한 정책 외 보상이지만 대표는 실행·결과 확인·수동 완료를 대표 단독
              결정으로 처리할 수 있습니다. {REPRESENTATIVE_SOLE_NOTICE}
            </p>
          ) : null}
          {detail.status === "APPROVED" ? (
            <>
              {isSelfExecution ? (
                <p role="note" className="text-caption text-danger">
                  정책 외 보상은 검토 승인한 운영자가 직접 실행할 수 없습니다. 다른 결제담당이
                  실행해 주세요.
                </p>
              ) : null}
              <div>
                <Button disabled={isSelfExecution} onClick={() => setDialog("execute")}>
                  환불 실행
                </Button>
              </div>
              <p className="text-caption text-ink-2">{STEP_UP_NOTICE}</p>
            </>
          ) : null}
          {detail.status === "FAILED" ? (
            <>
              <p role="note" className="text-caption text-ink-2">
                PG가 취소를 거절해 실패한 환불입니다. PG 관리자 화면에서 취소 여부를 확인한 뒤,
                취소되지 않았으면 다시 열어 실행하고 직접 취소했으면 수동 완료로 닫아 주세요. 다시
                열면 다음 실행은 새 멱등키로 PG에 나갑니다.
              </p>
              {isSelfExecution ? (
                <p role="note" className="text-caption text-danger">
                  정책 외 보상은 검토 승인한 운영자가 수동 완료할 수 없습니다. 다른 결제담당이
                  처리해 주세요.
                </p>
              ) : null}
              <div className="flex gap-3">
                <Button onClick={() => setDialog("reopen")}>다시 열기</Button>
                <Button
                  variant="ghost"
                  disabled={isSelfExecution}
                  onClick={() => setDialog("resolve")}
                >
                  수동 완료
                </Button>
              </div>
              <p className="text-caption text-ink-2">{STEP_UP_NOTICE}</p>
            </>
          ) : null}
          {detail.status === "VERIFYING" ? (
            <>
              <p className="text-body text-ink-2">
                PG 취소 결과를 확인하는 중입니다. 결과는 자동으로 확인되며, 바로 확인하려면 결과
                확인을 눌러 주세요. 취소 요청을 다시 보내지는 않습니다.
              </p>
              <p role="note" className="text-caption text-ink-2">
                자동 확인이 안 되면 PG 관리자 화면의 취소 내역을 확인해 수동 완료로 닫아 주세요.
                수동 완료는 PG로 다시 요청하지 않습니다.
              </p>
              {isSelfExecution ? (
                <p role="note" className="text-caption text-danger">
                  정책 외 보상은 검토 승인한 운영자가 결과를 확인하거나 수동 완료할 수 없습니다.
                  다른 결제담당이 처리해 주세요.
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button disabled={isSelfExecution} onClick={() => setDialog("verify")}>
                  결과 확인
                </Button>
                <Button
                  variant="ghost"
                  disabled={isSelfExecution}
                  onClick={() => setDialog("resolve")}
                >
                  수동 완료
                </Button>
              </div>
              <p className="text-caption text-ink-2">{STEP_UP_NOTICE}</p>
            </>
          ) : null}
          {!isReviewable &&
          detail.status !== "APPROVED" &&
          detail.status !== "FAILED" &&
          detail.status !== "VERIFYING" ? (
            <p className="text-body text-ink-2">더 처리할 수 있는 작업이 없습니다.</p>
          ) : null}
        </div>
      </Card>
      <ApproveDialog
        key={`approve-${dialog === "approve"}`}
        isOpen={dialog === "approve" && canApprove}
        needsEventId={!isLegalWithdrawal && detail.reasonEventId === null}
        allowsAmount={AMOUNT_REASONS.includes(detail.reasonCode)}
        onSubmit={async (input) => {
          await actions.review.mutateAsync({
            decision: "APPROVE",
            note: input.note === "" ? null : input.note,
            reasonEventId: input.reasonEventId === "" ? null : input.reasonEventId,
            ...(input.amount === null ? {} : { amount: input.amount }),
          });
          setNotice({ tone: "ok", text: "환불 검토를 승인했습니다." });
        }}
        onClose={() => setDialog(null)}
      />
      <OpsReasonDialog
        isOpen={dialog === "reject" && canReject}
        title="환불 검토 거절"
        reasonLabel="거절 사유"
        description="거절하면 환불이 진행되지 않습니다. 거절 사유는 감사 로그에 남습니다."
        confirmLabel="거절"
        onSubmit={async (reason) => {
          await actions.review.mutateAsync({ decision: "REJECT", note: reason });
          setNotice({ tone: "ok", text: "환불 검토를 거절했습니다." });
        }}
        onClose={() => setDialog(null)}
      />
      <RefundReopenDialog
        isOpen={dialog === "reopen"}
        onSubmit={async ({ reason }) => {
          await actions.reopen.mutateAsync({ reason, pgStateConfirmed: true });
          setNotice({
            tone: "ok",
            text: "환불을 승인 상태로 되돌렸습니다. 환불 실행으로 다시 요청할 수 있습니다.",
          });
        }}
        onClose={() => setDialog(null)}
      />
      <RefundManualResolveDialog
        isOpen={dialog === "resolve"}
        target={detail.status === "VERIFYING" ? "verifying" : "failed"}
        onSubmit={async ({ reason, reference }) => {
          await actions.resolveManually.mutateAsync({
            reference,
            reason,
            pgCancelConfirmed: true,
          });
          setNotice({ tone: "ok", text: "수동 처리로 환불을 완료했습니다." });
        }}
        onClose={() => setDialog(null)}
      />
      <ConfirmDialog
        isOpen={dialog === "execute"}
        title="환불 실행"
        message={`${formatKrw(detail.refundAmount)}을 PG로 취소 요청합니다. ${STEP_UP_NOTICE}`}
        confirmLabel="환불 실행"
        isPending={actions.execute.isPending}
        onConfirm={() => void execute()}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        isOpen={dialog === "verify"}
        title="환불 결과를 확인하시겠습니까?"
        message={`PG에서 이 환불의 취소 결과를 조회해 완료 또는 실패로 확정합니다. ${STEP_UP_NOTICE}`}
        confirmLabel="결과 확인"
        isPending={actions.execute.isPending}
        onConfirm={() => void execute()}
        onCancel={() => setDialog(null)}
      />
    </>
  );
}

export function RefundDetailScreen({ refundId }: { refundId: number }) {
  const query = useRefundDetail(refundId);
  return (
    <OpsScreen
      title={`환불 ${refundId}`}
      description="권리액 산정과 검토 이력을 확인하고 승인과 실행을 처리합니다."
      roles={["BILLING"]}
    >
      <BillingNav current="refunds" />
      <p className="text-caption text-ink-2">{BILLING_PRIVACY_NOTICE}</p>
      <QueryGate query={query} loadingLabel="환불 사건을 불러오는 중입니다">
        {(detail) => <RefundBody detail={detail} />}
      </QueryGate>
    </OpsScreen>
  );
}

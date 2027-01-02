"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { ApiError } from "@/shared/api/client";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { DetailList, MutedNote, TextLink } from "@/shared/components/feedback/page-parts";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Modal } from "@/shared/components/ui/modal";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SelectField } from "@/shared/components/ui/select-field";
import {
  formatBillingPeriod,
  formatKrw,
  formatSeoulDate,
  formatSeoulDateTime,
} from "@/shared/lib/format";
import { createRefundRequest } from "../api/billing.api";
import type { InvoiceDetail } from "../api/wire";
import {
  billingKeys,
  autoRetryOf,
  useInvoice,
  useRefundRequestReasons,
} from "../hooks/billing-queries";
import { firstPaidPeriodItem } from "../model/invoice-period";
import { serverSplitOf } from "../model/amount-breakdown";
import {
  ATTEMPT_RESULT,
  FAILURE_CATEGORY,
  REFUND_REQUEST_REASONS,
  TAX_DOCUMENT_STATUS,
  isMissing,
} from "../model/labels";
import { TAX_COPY } from "../model/legal-copy";
import { AUTO_RETRY_DUE, COPY, describeBillingError } from "../model/messages";
import { InvoiceStatusBadge } from "./invoices-screen";

function maskEmailNote(value: string | null | undefined) {
  return value ?? "-";
}

function tossReceiptUrl(value: string | null | undefined): string | null {
  if (!value || value.length > 2048) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (
      url.protocol !== "https:" ||
      (host !== "tosspayments.com" && !host.endsWith(".tosspayments.com")) ||
      url.username ||
      url.password ||
      (url.port && url.port !== "443")
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}

function RefundDialog({ invoice, onClose }: { invoice: InvoiceDetail; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [fieldError, setFieldError] = useState<string>();
  const reasons = useRefundRequestReasons();
  const legacyReasonCatalog = reasons.error instanceof ApiError && reasons.error.status === 404;
  const reasonOptions = legacyReasonCatalog
    ? [...REFUND_REQUEST_REASONS]
    : (reasons.data?.reasons.map((item) => ({ value: item.code, label: item.label })) ?? []);
  const canChooseReason = reasonOptions.length > 0 && (!reasons.isError || legacyReasonCatalog);
  const isLegalWithdrawal = reason === "LEGAL_WITHDRAWAL";

  const mutation = useMutation({
    mutationFn: (reasonCode: string) =>
      createRefundRequest({ invoiceId: invoice.invoiceId, reasonCode }),
    onSuccess: async (result, submittedReason) => {
      setError(undefined);
      setNotice(
        result.status !== "RECEIVED"
          ? COPY.refundExisting
          : submittedReason === "LEGAL_WITHDRAWAL"
            ? COPY.refundLegalReceived
            : COPY.refundReceived,
      );
      await queryClient.invalidateQueries({ queryKey: billingKeys.all });
      return result;
    },
    onError: (caught) => {
      setNotice(undefined);
      setError(
        describeBillingError(
          caught,
          "환불 신청을 접수하지 못했습니다. 잠시 뒤에 다시 시도해 주세요.",
        ),
      );
    },
  });

  return (
    <Modal
      isOpen
      title="환불 신청"
      onClose={onClose}
      footer={
        notice ? (
          <Button onClick={onClose}>닫기</Button>
        ) : (
          <>
            <Button variant="cancel" onClick={onClose}>
              취소
            </Button>
            <Button
              isLoading={mutation.isPending}
              disabled={!canChooseReason}
              onClick={() => {
                if (!reasonOptions.some((item) => item.value === reason)) {
                  setFieldError("환불 사유를 선택해 주세요.");
                  return;
                }
                setFieldError(undefined);
                mutation.mutate(reason);
              }}
            >
              환불 신청
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        <p>{COPY.refundTop}</p>
        <MutedNote>{COPY.refundFree}</MutedNote>
        <SelectField
          label="환불 사유"
          value={reason}
          placeholder="선택해 주세요"
          options={reasonOptions}
          disabled={!canChooseReason || mutation.isPending || Boolean(notice)}
          onValueChange={(next) => {
            setReason(next);
            setFieldError(undefined);
          }}
          error={fieldError}
        />
        {reason && !notice ? (
          <MutedNote>
            {isLegalWithdrawal ? COPY.refundLegalTiming : COPY.refundReviewTiming}
          </MutedNote>
        ) : null}
        {reasons.isError && !legacyReasonCatalog ? (
          <div className="flex flex-wrap items-center gap-2">
            <FormAlert>환불 사유 목록을 불러오지 못했습니다.</FormAlert>
            <Button variant="ghost" size="sm" onClick={() => void reasons.refetch()}>
              사유 다시 불러오기
            </Button>
          </div>
        ) : null}
        {reasons.isSuccess && reasonOptions.length === 0 ? (
          <MutedNote>현재 선택할 수 있는 환불 사유가 없습니다.</MutedNote>
        ) : null}
        {notice ? <FormNotice>{notice}</FormNotice> : null}
        {error ? <FormAlert>{error}</FormAlert> : null}
      </div>
    </Modal>
  );
}

function InvoiceView({ invoice }: { invoice: InvoiceDetail }) {
  const [refunding, setRefunding] = useState(false);
  const canRefund = invoice.refundableAmount > 0;
  // 청구서에 저장된 분해가 합계와 기존 공급가액·세액과 맞으면 그 값을, 아니면 기존 필드를 그대로 보인다. 둘 다 없으면 "-"이다.
  const split = serverSplitOf(invoice.amount, invoice.amountBreakdown, {
    vat: invoice.vatAmount,
    supply: invoice.supplyAmount,
  });
  const autoRetry = autoRetryOf(invoice);
  const supplyAmount = split ? split.supply : invoice.supplyAmount;
  const paid = firstPaidPeriodItem(invoice);
  const vatAmount = split ? split.vat : invoice.vatAmount;
  return (
    <div className="flex flex-col gap-6">
      <Card title="청구서">
        <DetailList
          items={[
            {
              label: "청구기간",
              value: formatBillingPeriod(invoice.periodStart, invoice.periodEnd),
            },
            ...(paid ? [paid] : []),
            { label: "상태", value: <InvoiceStatusBadge status={invoice.status} /> },
            { label: "이용 인원", value: `${invoice.memberCount}명` },
            { label: "금액", value: `${formatKrw(invoice.amount)} (부가세 포함)` },
            {
              label: "공급가액",
              value: isMissing(supplyAmount) ? "-" : formatKrw(supplyAmount),
            },
            {
              label: "세액",
              value: isMissing(vatAmount) ? "-" : formatKrw(vatAmount),
            },
            { label: "동의 한도", value: formatKrw(invoice.consentAmountLimit) },
            { label: "환불된 금액", value: formatKrw(invoice.refundedAmount) },
            { label: "환불 가능 금액", value: formatKrw(invoice.refundableAmount) },
            ...(autoRetry
              ? [
                  {
                    label: autoRetry.isDue ? "자동 재시도 예정 시각" : "다음 자동 재시도",
                    value: formatSeoulDateTime(autoRetry.at),
                  },
                ]
              : []),
          ]}
        />
        {autoRetry?.isDue ? <MutedNote>{AUTO_RETRY_DUE}</MutedNote> : null}
        {invoice.status === "VERIFYING" ? (
          <MutedNote>
            결제 결과를 결제사에 확인하고 있습니다. 오래 걸리면 고객지원으로 문의해 주세요.
          </MutedNote>
        ) : null}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button disabled={!canRefund} onClick={() => setRefunding(true)}>
            환불 신청
          </Button>
          <Link
            href={`/billing/refunds?invoiceId=${invoice.invoiceId}`}
            className="text-caption font-semibold text-primary hover:underline"
          >
            이 청구서의 환불 내역
          </Link>
        </div>
        {canRefund ? null : (
          <p className="mt-2 text-caption text-ink-2">{COPY.refundUnavailable}</p>
        )}
      </Card>
      <Card title="결제 시도">
        {invoice.attempts.length === 0 ? (
          <p className="text-body text-ink-2">결제 시도 내역이 없습니다.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {invoice.attempts.map((attempt) => (
              <li key={attempt.pgOrderId} className="flex flex-col gap-1 py-3 text-body">
                <span className="font-semibold">
                  주문 {attempt.pgOrderId} · {ATTEMPT_RESULT[attempt.result] ?? attempt.result}
                </span>
                <span className="text-caption text-ink-2">
                  {formatSeoulDateTime(attempt.attemptedAt)}
                  {attempt.failureCategory
                    ? ` · ${FAILURE_CATEGORY[attempt.failureCategory] ?? "기타"}`
                    : ""}
                </span>
                {attempt.result === "SUCCESS" && tossReceiptUrl(attempt.receiptUrl) ? (
                  <a
                    href={tossReceiptUrl(attempt.receiptUrl) ?? undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-fit text-caption font-semibold text-primary hover:underline"
                  >
                    Toss 매출전표 보기
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="증빙 발급 상태">
        {invoice.taxDocuments.length === 0 ? (
          <div className="flex flex-col gap-2 text-body text-ink-2">
            <p>{TAX_COPY.states.unavailable}</p>
            <p>{TAX_COPY.receipt}</p>
          </div>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {invoice.taxDocuments.map((doc, index) => (
              <li key={`${doc.documentKind}-${index}`} className="py-3 text-body">
                {doc.status === "PENDING"
                  ? TAX_COPY.states.pending
                  : doc.status === "ISSUED" && doc.issuedOn
                    ? TAX_COPY.states.issued(
                        formatSeoulDate(doc.issuedOn),
                        maskEmailNote(doc.maskedReceiverEmail),
                      )
                    : `${TAX_DOCUMENT_STATUS[doc.status] ?? doc.status} · 수신 ${maskEmailNote(doc.maskedReceiverEmail)}`}
              </li>
            ))}
          </ul>
        )}
        {invoice.supplier?.businessName ? (
          <p className="mt-3 text-caption text-ink-2">
            {isMissing(vatAmount) || isMissing(supplyAmount)
              ? ""
              : `${TAX_COPY.invoiceLine(formatKrw(invoice.amount), formatKrw(vatAmount), formatKrw(supplyAmount))} `}
            공급자 {invoice.supplier.businessName}
            {invoice.supplier.representativeName
              ? ` 대표 ${invoice.supplier.representativeName}`
              : ""}
            {invoice.supplier.businessNumber
              ? ` 사업자등록번호 ${invoice.supplier.businessNumber}`
              : ""}
          </p>
        ) : null}
        <div className="mt-3">
          <TextLink href="/billing/tax-recipient">세금계산서 수신 정보 입력</TextLink>
        </div>
      </Card>
      {refunding ? <RefundDialog invoice={invoice} onClose={() => setRefunding(false)} /> : null}
    </div>
  );
}

export function InvoiceDetailScreen({ invoiceId }: { invoiceId: number }) {
  const query = useInvoice(invoiceId);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="결제 내역 상세"
        actions={<TextLink href="/billing/invoices">목록으로</TextLink>}
      />
      <QueryGate query={query} loadingLabel="청구서를 불러오는 중입니다.">
        {(invoice) => <InvoiceView invoice={invoice} />}
      </QueryGate>
    </div>
  );
}

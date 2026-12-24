"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { BrokerReceivedVisitReviewListResponse } from "@/lib/api/contracts/visit.schema";
import { ApiError } from "@/shared/api/client";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import type { BadgeTone } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { DataTable } from "@/shared/components/ui/data-table";
import type { PageSize } from "@/shared/components/ui/data-table";
import { Modal } from "@/shared/components/ui/modal";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SelectField } from "@/shared/components/ui/select-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { fileReviewDispute } from "../api/review.api";
import { reviewKeys, useReceivedReviews } from "../hooks/review-queries";
import {
  DISPUTE_REASON_LABEL,
  DISPUTE_STATUS_LABEL,
  RECEIVED_REVIEW_STATUS_LABEL,
  REVIEW_ANSWER_LABEL,
  REVIEW_QUESTIONS,
  labelOf,
} from "../model/labels";
import { describeVisitError, fieldErrorMap } from "../model/messages";

type ReceivedItem = BrokerReceivedVisitReviewListResponse["items"][number];

export const DISPUTE_TEXT_LIMIT = 500;

const REVIEW_TONE: Record<string, BadgeTone> = {
  ACTIVE: "green",
  DISPUTED: "amber",
  REMOVED: "gray",
};

function answersText(item: ReceivedItem): string {
  return REVIEW_QUESTIONS.map(
    (question, index) =>
      `${index + 1}번 ${labelOf(REVIEW_ANSWER_LABEL, item.answers[question.key])}`,
  ).join(" · ");
}

function DisputeModal({ item, onClose }: { item: ReceivedItem; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [reasonCode, setReasonCode] = useState("");
  const [reasonText, setReasonText] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();

  const mutation = useMutation({
    mutationFn: () =>
      fileReviewDispute(item.reviewId, {
        reasonCode: reasonCode as "FACT_INCORRECT" | "WRONG_TARGET" | "OTHER",
        reasonText: reasonText.trim(),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: reviewKeys.receivedAll });
      await queryClient.invalidateQueries({ queryKey: reviewKeys.trust });
      onClose();
    },
    onError: async (caught) => {
      const mapped = fieldErrorMap(caught);
      if (Object.keys(mapped).length > 0) setErrors(mapped);
      setFormError(describeVisitError(caught, "이의를 접수하지 못했습니다. 다시 시도해 주세요."));
      if (caught instanceof ApiError && caught.status === 409) {
        await queryClient.invalidateQueries({ queryKey: reviewKeys.receivedAll });
      }
    },
  });

  function submit() {
    const next: Record<string, string> = {};
    if (reasonCode === "") next.reasonCode = "사유를 선택해 주세요.";
    if (reasonText.trim() === "") next.reasonText = "사유 설명을 입력해 주세요.";
    if (reasonText.length > DISPUTE_TEXT_LIMIT) {
      next.reasonText = `${DISPUTE_TEXT_LIMIT}자 이내로 입력해 주세요.`;
    }
    setErrors(next);
    setFormError(undefined);
    if (Object.keys(next).length === 0) mutation.mutate();
  }

  return (
    <Modal
      isOpen
      title="평가 이의 제기"
      onClose={onClose}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={mutation.isPending}>
            취소
          </Button>
          <Button isLoading={mutation.isPending} onClick={submit}>
            이의 제기
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-caption text-ink-2">
          {formatSeoulDateTime(item.actualVisitedAt)} · {item.propertyName}
          <br />
          {answersText(item)}
        </p>
        <SelectField
          label="이의 사유"
          value={reasonCode}
          options={[
            { value: "", label: "선택해 주세요" },
            ...(Object.keys(DISPUTE_REASON_LABEL) as Array<keyof typeof DISPUTE_REASON_LABEL>).map(
              (value) => ({ value, label: DISPUTE_REASON_LABEL[value] }),
            ),
          ]}
          onValueChange={setReasonCode}
          error={errors.reasonCode}
        />
        <div className="flex flex-col gap-2">
          <label htmlFor="dispute-text" className="text-caption font-semibold text-ink">
            사유 설명
          </label>
          <textarea
            id="dispute-text"
            value={reasonText}
            onChange={(event) => setReasonText(event.target.value)}
            className="min-h-24 rounded-control border border-line px-3 py-2 text-body text-ink"
            aria-invalid={errors.reasonText ? true : undefined}
          />
          <p className="text-caption text-muted">고객 이름과 연락처를 넣지 말아 주세요.</p>
          {errors.reasonText ? (
            <p role="alert" className="text-caption text-danger">
              {errors.reasonText}
            </p>
          ) : null}
        </div>
        <FormNotice>
          같은 평가에는 한 번만 이의를 제기할 수 있습니다. 접수되면 평가가 잠기고 검토 결과를 이
          화면에서 확인할 수 있습니다. 처리 목표는 7영업일입니다.
        </FormNotice>
        {formError ? <FormAlert>{formError}</FormAlert> : null}
      </div>
    </Modal>
  );
}

function ReceivedTable() {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<PageSize>(25);
  const [target, setTarget] = useState<ReceivedItem>();
  const query = useReceivedReviews("MINE", page - 1, size);
  return (
    <>
      <DataTable
        caption="내가 받은 평가"
        rows={query.data?.items ?? []}
        getRowId={(row) => String(row.reviewId)}
        totalCount={query.data?.totalElements ?? 0}
        page={page}
        pageSize={size}
        onPageChange={setPage}
        onPageSizeChange={(next) => {
          setSize(next);
          setPage(1);
        }}
        isLoading={query.isPending}
        errorMessage={query.isError ? "받은 평가를 불러오지 못했습니다." : undefined}
        onRetry={() => void query.refetch()}
        emptyMessage="받은 평가가 없습니다."
        columns={[
          {
            key: "visit",
            header: "방문 일시",
            render: (row) => formatSeoulDateTime(row.actualVisitedAt),
          },
          { key: "property", header: "매물", render: (row) => row.propertyName },
          { key: "answers", header: "항목별 응답", render: answersText },
          {
            key: "status",
            header: "평가 상태",
            render: (row) => (
              <Badge
                tone={REVIEW_TONE[row.reviewStatus] ?? "gray"}
                className="h-8 min-w-0 px-3 text-caption"
              >
                {labelOf(RECEIVED_REVIEW_STATUS_LABEL, row.reviewStatus)}
              </Badge>
            ),
          },
          {
            key: "revised",
            header: "마지막 입력",
            render: (row) => formatSeoulDateTime(row.lastRevisedAt),
          },
          {
            key: "dispute",
            header: "이의",
            render: (row) =>
              row.dispute?.status ? (
                <span className="flex flex-col text-caption">
                  <span>{labelOf(DISPUTE_STATUS_LABEL, row.dispute.status)}</span>
                  {row.dispute.decisionNote ? <span>{row.dispute.decisionNote}</span> : null}
                  <span className="text-muted">같은 평가에는 다시 이의를 낼 수 없습니다.</span>
                </span>
              ) : row.canDispute ? (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`${row.propertyName} 평가 이의 제기`}
                  onClick={() => setTarget(row)}
                >
                  이의 제기
                </Button>
              ) : (
                <span className="text-caption text-muted">
                  마지막 입력 시각부터 30일이 지나 이의를 낼 수 없습니다.
                </span>
              ),
          },
        ]}
      />
      {target ? <DisputeModal item={target} onClose={() => setTarget(undefined)} /> : null}
    </>
  );
}

export function TrustSummaryScreen() {
  const { role } = useOfficeAccess();
  if (role === "DEPUTY") {
    return (
      <ErrorScreen
        kind="forbidden"
        description="평가를 받은 중개사가 자신의 평가와 이의 내역을 확인할 수 있습니다."
      />
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="받은 평가와 이의 내역"
        description="이전에 받은 평가를 확인하고 필요한 경우 이의를 제기할 수 있습니다."
      />
      <ReceivedTable />
    </div>
  );
}

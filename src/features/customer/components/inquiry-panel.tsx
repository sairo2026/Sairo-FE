"use client";

import Link from "next/link";
import { useState } from "react";
import { isTemporaryFailure } from "@/shared/api/error-kind";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { FormNotice } from "@/shared/components/feedback/form-frame";
import { MutedNote } from "@/shared/components/feedback/page-parts";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { formatSeoulDate, formatSeoulDateTime } from "@/shared/lib/format";
import type { Inquiry } from "../api/inquiry.api";
import type { CustomerDetail } from "../api/wire";
import { useInquiries, useInquiryHistory } from "../hooks/customer-activity-queries";
import {
  INQUIRY_ROLE_LABEL,
  INQUIRY_STATUS_LABEL,
  INQUIRY_STATUS_TONE,
  visitMethodLabel,
} from "../model/inquiry";
import { DEAL_TYPE_LABEL, isDealType } from "../model/labels";
import { describeCustomerError } from "../model/messages";
import { InquiryDialog } from "./inquiry-dialog";

const UNKNOWN = "확인 필요";

export function InquiryPanel({
  customer,
  canEdit,
}: {
  customer: CustomerDetail;
  canEdit: boolean;
}) {
  const query = useInquiries(customer.customerId);
  const [editing, setEditing] = useState<Inquiry | "new" | null>(null);
  const [notice, setNotice] = useState<string>();
  // 권한이 거두어졌거나 고객이 없어진 오류면 적던 창도 닫고 입력을 버린다. 잠시 실패한 재조회로는 닫지 않는다.
  const isBlocked = query.isError && !isTemporaryFailure(query.error);
  if (isBlocked && editing !== null) setEditing(null);

  function open(target: Inquiry | "new") {
    setNotice(undefined);
    setEditing(target);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <MutedNote>
          문의마다 진행 상태를 따로 적습니다. 방문이나 계약을 등록해도 상태가 자동으로 바뀌지
          않습니다.
        </MutedNote>
        {canEdit && !isBlocked ? (
          <Button variant="outlined" size="sm" onClick={() => open("new")}>
            문의 추가
          </Button>
        ) : null}
      </div>
      {notice ? <FormNotice>{notice}</FormNotice> : null}
      <QueryGate query={query} loadingLabel="문의를 불러오는 중입니다.">
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState
              title="등록한 문의가 없습니다"
              description={
                canEdit ? "문의 추가를 눌러 어떤 문의인지와 진행 상태를 적어 주세요." : undefined
              }
            />
          ) : (
            <>
              <ul aria-label="문의" className="flex flex-col gap-3">
                {data.items.map((item) => (
                  <li key={item.inquiryId}>
                    <InquiryCard
                      customerId={customer.customerId}
                      inquiry={item}
                      canEdit={canEdit}
                      onEdit={() => open(item)}
                    />
                  </li>
                ))}
              </ul>
              {query.hasNextPage ? (
                <div className="flex flex-col items-center gap-2">
                  {query.isFetchNextPageError ? (
                    <p role="alert" className="text-caption text-danger">
                      {describeCustomerError(query.error, "이전 문의를 불러오지 못했습니다.")}
                    </p>
                  ) : null}
                  <Button
                    variant="ghost"
                    isLoading={query.isFetchingNextPage}
                    onClick={() => void query.fetchNextPage()}
                  >
                    이전 문의 더 보기
                  </Button>
                </div>
              ) : data.hasMore ? (
                <MutedNote>
                  최근에 바뀐 문의만 보여 줍니다. 더 오래된 문의가 있지만 아직 이 화면에서는 볼 수
                  없습니다.
                </MutedNote>
              ) : null}
            </>
          )
        }
      </QueryGate>
      {editing !== null ? (
        <InquiryDialog
          customer={customer}
          inquiry={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(message) => {
            setEditing(null);
            setNotice(message);
          }}
        />
      ) : null}
    </div>
  );
}

function inquiryTitle(inquiry: Inquiry): string {
  return inquiry.title ?? INQUIRY_ROLE_LABEL[inquiry.role] ?? "문의";
}

function InquiryCard({
  customerId,
  inquiry,
  canEdit,
  onEdit,
}: {
  customerId: number;
  inquiry: Inquiry;
  canEdit: boolean;
  onEdit: () => void;
}) {
  const [showsHistory, setShowsHistory] = useState(false);
  const title = inquiryTitle(inquiry);
  const deal =
    inquiry.dealType && isDealType(inquiry.dealType) ? DEAL_TYPE_LABEL[inquiry.dealType] : null;
  return (
    <article className="flex flex-col gap-3 rounded-card-flat border border-line p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={INQUIRY_STATUS_TONE[inquiry.status] ?? "gray"}>
          {INQUIRY_STATUS_LABEL[inquiry.status] ?? UNKNOWN}
        </Badge>
        <h3 className="min-w-0 break-words text-body font-semibold text-ink">{title}</h3>
      </div>
      <p className="break-words text-caption text-ink-2">
        {INQUIRY_ROLE_LABEL[inquiry.role] ?? UNKNOWN}
        {deal ? ` · 희망조건 ${deal}` : ""}
        {` · ${formatSeoulDate(inquiry.statusChangedAt)}부터 이 상태`}
      </p>
      {inquiry.propertyId ? (
        <Link
          href={`/properties/${inquiry.propertyId}`}
          className="self-start break-words text-body font-semibold text-primary hover:underline"
        >
          {inquiry.propertyName ?? "연결한 매물 보기"}
        </Link>
      ) : inquiry.propertyName ? (
        <p className="break-words text-body text-ink-2">{inquiry.propertyName}</p>
      ) : null}
      {inquiry.visitMethod ? (
        <p className="break-words text-body text-ink">
          방문 방법: {visitMethodLabel(inquiry.visitMethod)}
        </p>
      ) : null}
      {inquiry.statusNote ? (
        <p className="whitespace-pre-line break-words text-body text-ink">{inquiry.statusNote}</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {canEdit ? (
          <Button variant="outlined" size="sm" aria-label={`${title} 상태 바꾸기`} onClick={onEdit}>
            상태 바꾸기
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={showsHistory}
          aria-label={`${title} 상태 기록 ${showsHistory ? "닫기" : "보기"}`}
          onClick={() => setShowsHistory((value) => !value)}
        >
          {showsHistory ? "상태 기록 닫기" : "상태 기록 보기"}
        </Button>
      </div>
      {showsHistory ? (
        <InquiryHistory customerId={customerId} inquiryId={inquiry.inquiryId} />
      ) : null}
    </article>
  );
}

function InquiryHistory({ customerId, inquiryId }: { customerId: number; inquiryId: number }) {
  const query = useInquiryHistory(customerId, inquiryId);
  return (
    <QueryGate query={query} loadingLabel="상태 기록을 불러오는 중입니다.">
      {(data) =>
        data.items.length === 0 ? (
          <MutedNote>상태를 바꾼 기록이 없습니다.</MutedNote>
        ) : (
          <div className="flex flex-col gap-2 rounded-card-flat bg-surface p-4">
            <ol aria-label="상태 기록" className="flex flex-col gap-2">
              {data.items.map((item, index) => (
                <li key={`${item.at}-${index}`} className="break-words text-caption text-ink">
                  {formatSeoulDateTime(item.at)} ·{" "}
                  {item.fromStatus ? `${INQUIRY_STATUS_LABEL[item.fromStatus] ?? UNKNOWN} → ` : ""}
                  {INQUIRY_STATUS_LABEL[item.toStatus] ?? UNKNOWN}
                  {item.changedByName ? ` · ${item.changedByName}` : ""}
                </li>
              ))}
            </ol>
            {data.hasMore ? (
              <MutedNote>최근에 바꾼 기록만 보여 줍니다. 더 오래된 기록이 있습니다.</MutedNote>
            ) : null}
          </div>
        )
      }
    </QueryGate>
  );
}

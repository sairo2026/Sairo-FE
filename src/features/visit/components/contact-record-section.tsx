"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import type { VisitCoordinationDetailResponse } from "@/lib/api/contracts/visit.schema";
import type { VisitContactRecord } from "@/lib/api/contracts/visit-contact.schema";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { useContactRecords } from "../hooks/contact-record-queries";
import {
  CONTACT_CANCELLED_NOTICE,
  CONTACT_KIND_LABEL,
  CONTACT_METHOD_LABEL,
  CONTACT_PARTY_LABEL,
  CONTACT_RECORD_NOTICE,
} from "../model/contact-record";
import { labelOf } from "../model/labels";
import { describeVisitError, isApiStatus } from "../model/messages";
import { ContactRecordFormModal } from "./contact-record-form";

type Detail = VisitCoordinationDetailResponse;

const SAVED_NOTICE = "방문 연락 기록을 남겼습니다. 일정은 바뀌지 않았습니다.";
const FORBIDDEN_NOTICE =
  "이 조율은 담당 범위 밖이라 방문 연락 기록을 볼 수 없고 남길 수도 없습니다. 담당자에게 문의해 주세요.";

const NOT_READY_NOTICE =
  "방문 연락 기록 기능을 준비하고 있습니다. 잠시 뒤 다시 열어 주세요. 그동안 방문 일정은 평소처럼 이용할 수 있습니다.";

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-ink-2">{term}</dt>
      <dd className="min-w-0 break-words text-ink">{children}</dd>
    </div>
  );
}

function ContactRecordItem({ record, detail }: { record: VisitContactRecord; detail: Detail }) {
  const propertyId = record.propertyId ?? undefined;
  const property =
    propertyId === undefined
      ? undefined
      : detail.candidateProperties.find((candidate) => candidate.propertyId === propertyId);
  const consent =
    record.approverConsentMethod || record.approverConsentedAt
      ? [
          record.approverConsentMethod
            ? labelOf(CONTACT_METHOD_LABEL, record.approverConsentMethod)
            : null,
          record.approverConsentedAt ? formatSeoulDateTime(record.approverConsentedAt) : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : null;
  return (
    <li className="flex flex-col gap-3 rounded-card-flat border border-line bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="blue" statusGroup="progress">
          {labelOf(CONTACT_KIND_LABEL, record.recordKind)}
        </Badge>
        {record.outsideApprovedTime ? (
          <Badge tone="gray" statusGroup="warning">
            승인 시간 밖
          </Badge>
        ) : null}
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-caption">
        <Row term="연락">
          {labelOf(CONTACT_PARTY_LABEL, record.contactParty)} ·{" "}
          {labelOf(CONTACT_METHOD_LABEL, record.contactMethod)}
        </Row>
        <Row term="방문 예정">{formatSeoulDateTime(record.visitStartsAt)}</Row>
        {propertyId === undefined ? null : (
          <Row term="매물">{property?.propertyName ?? "후보에서 빠진 매물"}</Row>
        )}
        {record.outsideApprovedTime ? (
          <Row term="승인자 동의">{consent ?? "동의 정보 없음"}</Row>
        ) : null}
        {record.memo ? <Row term="메모">{record.memo}</Row> : null}
      </dl>
      <p className="text-caption text-ink-2">
        {record.recordedByName ? `기록자 ${record.recordedByName} · ` : ""}기록{" "}
        {formatSeoulDateTime(record.recordedAt)}
      </p>
    </li>
  );
}

/**
 * 예약 없이 찾아온 방문, 긴급 방문, 전화로 합의한 방문을 남기는 영역. 확정 안내의 전달 기록과는 별개다.
 * 기록은 추가만 되며 일정을 바꾸지 않는다. 취소된 조율에서도 남긴 기록은 볼 수 있다.
 */
export function ContactRecordSection({
  detail,
  isReadOnly,
}: {
  detail: Detail;
  isReadOnly: boolean;
}) {
  const query = useContactRecords(detail.coordinationId);
  const [uncertainId, setUncertainId] = useState<number>();
  const needsReview = uncertainId === detail.coordinationId;
  const [isOpen, setIsOpen] = useState(false);
  const [notice, setNotice] = useState<string>();
  const isCancelled = detail.status === "CANCELLED";
  const isForbidden = query.isError && isApiStatus(query.error, 403);
  // 조율 상세는 열렸는데 연락 기록 목록만 404이면 서버가 아직 이 기능을 켜지 않은 것이다.
  const isNotReady = query.isError && isApiStatus(query.error, 404);
  const canAdd = !isCancelled && !isForbidden && !isNotReady;

  return (
    <section
      id="contact-records"
      className="flex scroll-mt-24 flex-col gap-4"
      aria-labelledby="contact-records-title"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="contact-records-title" className="text-h3 font-semibold text-ink">
          방문 연락 기록
        </h2>
        {canAdd ? (
          <Button
            variant="outlined"
            size="action"
            disabled={isReadOnly || needsReview}
            onClick={() => {
              setNotice(undefined);
              setIsOpen(true);
            }}
          >
            방문 연락 기록 추가
          </Button>
        ) : null}
      </div>
      <p className="text-caption text-ink-2">
        예약 없이 찾아온 방문, 긴급 방문, 전화로 새로 합의한 방문을 남깁니다. 승인자가 가능하다고 한
        시간 밖의 방문은 승인자에게 동의를 받은 방법과 시각을 함께 남겨야 합니다.{" "}
        {CONTACT_RECORD_NOTICE}
      </p>
      {isCancelled ? (
        <p className="text-caption text-ink-2">
          {CONTACT_CANCELLED_NOTICE} 이미 남긴 기록은 아래에서 볼 수 있습니다.
        </p>
      ) : null}
      {notice ? <FormNotice>{notice}</FormNotice> : null}
      {query.isPending ? (
        <p role="status" className="text-caption text-ink-2">
          방문 연락 기록을 불러오는 중입니다.
        </p>
      ) : isForbidden ? (
        <FormAlert>{FORBIDDEN_NOTICE}</FormAlert>
      ) : isNotReady ? (
        <p className="rounded-xl bg-surface p-4 text-caption text-ink-2">{NOT_READY_NOTICE}</p>
      ) : query.isError ? (
        <div className="flex flex-col items-start gap-2">
          <FormAlert>
            {describeVisitError(query.error, "방문 연락 기록을 불러오지 못했습니다.")}
          </FormAlert>
          <Button variant="neutral" size="sm" onClick={() => void query.refetch()}>
            다시 불러오기
          </Button>
        </div>
      ) : query.data.items.length === 0 ? (
        <p className="rounded-xl bg-surface p-4 text-caption text-ink-2">
          아직 남긴 방문 연락 기록이 없습니다.
        </p>
      ) : (
        <ul aria-label="방문 연락 기록 목록" className="flex flex-col gap-3">
          {query.data.items.map((record) => (
            <ContactRecordItem key={record.id} record={record} detail={detail} />
          ))}
        </ul>
      )}
      {needsReview && !isOpen ? (
        <div className="flex flex-col items-start gap-2">
          <p role="status" className="text-caption text-ink">
            연락 기록의 저장 결과가 미확정입니다. 최신 목록에서 같은 기록이 보이면 다시 저장하지
            마세요.
          </p>
          <Button
            size="sm"
            variant="outlined"
            disabled={!query.isSuccess || query.fetchStatus !== "idle"}
            onClick={() => setUncertainId(undefined)}
          >
            최신 연락 기록을 확인했습니다
          </Button>
        </div>
      ) : null}
      {isOpen ? (
        <ContactRecordFormModal
          detail={detail}
          onClose={() => setIsOpen(false)}
          onUnconfirmed={() => setUncertainId(detail.coordinationId)}
          onSaved={() => {
            setIsOpen(false);
            setNotice(SAVED_NOTICE);
          }}
        />
      ) : null}
    </section>
  );
}

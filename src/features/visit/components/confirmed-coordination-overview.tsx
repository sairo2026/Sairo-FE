import { useState } from "react";
import type { VisitCoordinationDetailResponse } from "@/lib/api/contracts/visit.schema";
import { Badge } from "@/shared/components/ui/badge";
import { Card } from "@/shared/components/ui/card";
import { formatSeoulDate, formatSeoulDateTime } from "@/shared/lib/format";
import { useConfirmationDeliveries, useConfirmationMessages } from "../hooks/follow-queries";
import { LINK_VALIDITY_LABEL, linkValidity } from "../model/labels";

type Detail = VisitCoordinationDetailResponse;
type TimedVisit = NonNullable<Detail["scheduleItems"]>[number] & { scheduledStartAt: string };

function scheduledVisits(detail: Detail) {
  return (detail.scheduleItems ?? [])
    .filter((item): item is TimedVisit => typeof item.scheduledStartAt === "string")
    .sort((left, right) => Date.parse(left.scheduledStartAt) - Date.parse(right.scheduledStartAt));
}

export function CoordinationNextSteps({
  detail,
  canRecordDelivery,
}: {
  detail: Detail;
  canRecordDelivery: boolean;
}) {
  const version = detail.confirmedScheduleVersion;
  const canLoadDelivery = canRecordDelivery && version !== null;
  const messages = useConfirmationMessages(detail.coordinationId, canLoadDelivery);
  const deliveries = useConfirmationDeliveries(detail.coordinationId, canLoadDelivery);
  const current = deliveries.data?.items
    .filter((record) => record.scheduleVersion === version)
    .sort(
      (left, right) =>
        Date.parse(right.createdAt) - Date.parse(left.createdAt) ||
        right.deliveryId - left.deliveryId,
    );
  const pendingVisit = scheduledVisits(detail).find((item) => item.result === "SCHEDULED");
  const customerDelivered = current?.find((record) => record.recipientType === "CUSTOMER");
  const message = messages.data;
  const entries =
    canLoadDelivery && message?.available && message.scheduleVersion === version
      ? [
          ...(message.customerMessage
            ? [
                {
                  key: "customer",
                  label: "고객에게 확정 안내 전달",
                  propertyName: undefined,
                  record: customerDelivered,
                },
              ]
            : []),
          ...message.approverMessages.map((approver) => ({
            key: `approver-${approver.approvalId}`,
            label: `승인자(${approver.approverName})에게 확정 안내 전달`,
            propertyName: detail.candidateProperties.find(
              (candidate) => candidate.candidatePropertyId === approver.candidatePropertyId,
            )?.propertyName,
            record: current?.find(
              (record) =>
                record.recipientType === "APPROVER" &&
                record.candidatePropertyId === approver.candidatePropertyId,
            ),
          })),
        ]
      : [];
  if (!canLoadDelivery && !pendingVisit) return null;
  return (
    <Card
      tone="flat"
      className="flex flex-col gap-4 border-primary p-6"
      aria-labelledby="next-visit-tasks"
    >
      <div className="flex flex-col gap-1">
        <h2 id="next-visit-tasks" className="text-caption font-semibold text-primary">
          지금 할 일
        </h2>
        <p className="text-h4 font-semibold text-ink">
          {entries.length > 0
            ? "확정 안내를 전달해 주세요"
            : "확정된 방문의 다음 작업을 확인해 주세요"}
        </p>
        {entries.length > 0 ? (
          <p className="text-caption text-ink-2">
            안내문을 복사해 보낸 뒤 전달 기록을 남겨 주세요.
          </p>
        ) : null}
      </div>
      {canLoadDelivery && messages.isError ? (
        <a href="#confirmation" className="text-caption font-semibold text-primary clickable-link">
          확정 안내를 불러오지 못했습니다. 확정 안내에서 상태를 확인해 주세요.
        </a>
      ) : null}
      <ol className="flex flex-col gap-2">
        {entries.map(({ key, label, propertyName, record }, index) => (
          <li key={key}>
            <a
              href="#confirmation"
              className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line p-3 text-caption clickable-link"
            >
              <span className="flex min-w-0 items-center gap-2 font-semibold text-ink">
                <span
                  aria-hidden="true"
                  className="grid size-6 shrink-0 place-items-center rounded-full bg-primary-soft text-primary"
                >
                  {index + 1}
                </span>
                <span>
                  {label}
                  {propertyName ? (
                    <span className="block font-normal text-ink-2">{propertyName}</span>
                  ) : null}
                </span>
              </span>
              <Badge tone={record?.delivered ? "green" : "gray"}>
                {deliveries.isError
                  ? "전달 기록 확인 필요"
                  : deliveries.isPending
                    ? "불러오는 중"
                    : record?.delivered
                      ? "전달 기록 완료"
                      : record
                        ? "전달 못 함"
                        : "전달 기록 없음"}
              </Badge>
            </a>
          </li>
        ))}
        {pendingVisit?.scheduledStartAt ? (
          <li>
            <a
              href="#results"
              className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line p-3 text-caption clickable-link"
            >
              <span className="flex min-w-0 items-center gap-2 font-semibold text-ink">
                <span
                  aria-hidden="true"
                  className="grid size-6 shrink-0 place-items-center rounded-full bg-primary-soft text-primary"
                >
                  {entries.length + 1}
                </span>
                방문 결과 기록
              </span>
              <span className="text-ink-2">
                {formatSeoulDateTime(pendingVisit.scheduledStartAt)}부터
              </span>
            </a>
          </li>
        ) : null}
      </ol>
    </Card>
  );
}

export function CoordinationSummaryCard({ detail }: { detail: Detail }) {
  const link = detail.customerLink;
  const visits = scheduledVisits(detail);
  const [now] = useState(() => Date.now());
  return (
    <Card tone="flat" title="조율 요약" className="min-w-0 p-6">
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-3 text-caption">
        <dt className="text-ink-2">고객</dt>
        <dd className="font-semibold text-ink">{detail.customerName}</dd>
        <dt className="text-ink-2">담당</dt>
        <dd className="text-ink">{detail.managerName}</dd>
        <dt className="text-ink-2">방문 가능</dt>
        <dd className="text-ink">
          {formatSeoulDate(detail.periodStartDate)} ~ {formatSeoulDate(detail.periodEndDate)}
        </dd>
        <dt className="text-ink-2">고객 응답</dt>
        <dd className="text-ink">
          {detail.customerTimeSlots.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {detail.customerTimeSlots.map(({ startsAt, endsAt }) => (
                <li key={startsAt}>
                  {formatSeoulDateTime(startsAt)} ~ {formatSeoulDateTime(endsAt)}
                </li>
              ))}
            </ul>
          ) : (
            "응답 없음"
          )}
        </dd>
        <dt className="text-ink-2">고객 링크</dt>
        <dd className="text-ink">
          {link ? LINK_VALIDITY_LABEL[linkValidity(link, now)] : "발급 전"}
        </dd>
      </dl>
      <h3 className="mb-2 mt-4 font-semibold text-ink">확정 일정 {visits.length}건</h3>
      <ul className="flex flex-col gap-2 text-caption text-ink-2">
        {visits.map((item) => (
          <li key={item.itemId} className="rounded-control border border-line p-3">
            <p className="font-semibold text-ink">{formatSeoulDateTime(item.scheduledStartAt)}</p>
            <p>
              {
                detail.candidateProperties.find(
                  (candidate) => candidate.candidatePropertyId === item.candidatePropertyId,
                )?.propertyName
              }
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

import { useState } from "react";
import type { ReactNode } from "react";
import type { VisitCoordinationDetailResponse } from "@/lib/api/contracts/visit.schema";
import { Badge, type SemanticStatus } from "@/shared/components/ui/badge";
import { useConfirmationDeliveries, useConfirmationMessages } from "../hooks/follow-queries";
import { LINK_VALIDITY_LABEL, type LinkValidity, linkValidity } from "../model/labels";
import { formatMonthDay, formatVisitRange } from "../model/time";

type Detail = VisitCoordinationDetailResponse;
type TimedVisit = NonNullable<Detail["scheduleItems"]>[number] & { scheduledStartAt: string };

/** 사이드 카드 공통 틀. 디자인의 요약 카드 규격(테두리, 둥근 16, 안쪽 여백 24)이다. */
export function SideCard({
  title,
  titleId,
  gap = "gap-4",
  children,
}: {
  title: string;
  titleId?: string;
  gap?: "gap-3" | "gap-4";
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={titleId}
      className={`flex min-w-0 flex-col ${gap} rounded-card-flat border border-line bg-white p-6`}
    >
      <h2 id={titleId} className="text-body font-bold text-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}

function scheduledVisits(detail: Detail) {
  return (detail.scheduleItems ?? [])
    .filter((item): item is TimedVisit => typeof item.scheduledStartAt === "string")
    .sort((left, right) => Date.parse(left.scheduledStartAt) - Date.parse(right.scheduledStartAt));
}

function TodoRow({
  href,
  index,
  label,
  sub,
  chip,
}: {
  href: string;
  index: number;
  label: string;
  sub?: string;
  chip: ReactNode;
}) {
  return (
    <li>
      <a
        href={href}
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface px-4 py-3 clickable-link"
      >
        <span className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-full bg-primary-soft text-caption font-semibold text-primary"
          >
            {index}
          </span>
          <span className="min-w-0 text-body font-medium text-ink">
            {label}
            {sub ? <span className="ml-2 text-caption font-normal text-ink-2">{sub}</span> : null}
          </span>
        </span>
        {chip}
      </a>
    </li>
  );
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
  const approverCount = message?.approverMessages.length ?? 0;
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
            key: `approver-${approver.approvalId}-${approver.candidatePropertyId}`,
            label: `승인자(${approver.approverName})에게 확정 안내 전달`,
            // 승인자가 한 명이면 디자인처럼 매물 이름 없이 보여 주고, 여럿이면 어느 매물인지 덧붙인다.
            propertyName:
              approverCount > 1
                ? detail.candidateProperties.find(
                    (candidate) => candidate.candidatePropertyId === approver.candidatePropertyId,
                  )?.propertyName
                : undefined,
            record: current?.find(
              (record) =>
                record.recipientType === "APPROVER" &&
                record.candidatePropertyId === approver.candidatePropertyId,
            ),
          })),
        ]
      : [];
  if (!canLoadDelivery && !pendingVisit) return null;
  function deliveryChip(record: (typeof entries)[number]["record"]) {
    const [label, group]: [string, SemanticStatus] = deliveries.isError
      ? ["전달 기록 확인 필요", "warning"]
      : deliveries.isPending
        ? ["불러오는 중", "neutral"]
        : record?.delivered
          ? ["전달 기록 완료", "success"]
          : record
            ? ["전달 못 함", "danger"]
            : ["전달 기록 없음", "warning"];
    return (
      <Badge tone="gray" statusGroup={group}>
        {label}
      </Badge>
    );
  }
  return (
    <section
      className="flex flex-col gap-4 rounded-card-flat border border-primary bg-white p-6"
      aria-labelledby="next-visit-tasks"
    >
      <div className="flex flex-col gap-1">
        <h2 id="next-visit-tasks" className="text-caption font-semibold text-primary">
          지금 할 일
        </h2>
        <p className="text-h4 font-semibold text-ink">
          {entries.length > 0
            ? "확정 안내를 고객과 승인자에게 전달해 주세요"
            : "확정된 방문의 다음 작업을 확인해 주세요"}
        </p>
        {entries.length > 0 ? (
          <p className="text-caption text-ink-2">
            안내문을 복사해 보낸 뒤 전달 기록을 남기면 이 단계가 끝납니다.
          </p>
        ) : null}
      </div>
      {canLoadDelivery && messages.isError ? (
        <a href="#confirmation" className="text-caption font-semibold text-primary clickable-link">
          확정 안내를 불러오지 못했습니다. 확정 안내에서 상태를 확인해 주세요.
        </a>
      ) : null}
      <ol className="flex flex-col gap-4">
        {entries.map(({ key, label, propertyName, record }, index) => (
          <TodoRow
            key={key}
            href="#confirmation"
            index={index + 1}
            label={label}
            sub={propertyName}
            chip={deliveryChip(record)}
          />
        ))}
        {pendingVisit?.scheduledStartAt ? (
          <TodoRow
            href="#results"
            index={entries.length + 1}
            label="방문 결과 기록"
            chip={
              <Badge tone="gray" statusGroup="neutral">
                {`${formatVisitRange(pendingVisit.scheduledStartAt, null)}부터`}
              </Badge>
            }
          />
        ) : null}
      </ol>
    </section>
  );
}

function SummaryRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 text-caption">
      <dt className="w-[72px] shrink-0 text-ink-2">{label}</dt>
      <dd className="min-w-0 flex-1 font-semibold text-ink">{children}</dd>
    </div>
  );
}

const LINK_CHIP_GROUP: Record<LinkValidity, SemanticStatus> = {
  ACTIVE: "success",
  EXPIRED: "neutral",
  REVOKED: "danger",
};

export function CoordinationSummaryCard({ detail }: { detail: Detail }) {
  const link = detail.customerLink;
  const visits = scheduledVisits(detail);
  const [now] = useState(() => Date.now());
  const validity = link ? linkValidity(link, now) : null;
  return (
    <SideCard title="조율 요약" titleId="coordination-summary-title">
      <dl className="flex flex-col gap-4">
        <SummaryRow label="고객">{detail.customerName}</SummaryRow>
        <SummaryRow label="담당">{detail.managerName}</SummaryRow>
        <SummaryRow label="방문 가능">
          {formatMonthDay(detail.periodStartDate)} ~ {formatMonthDay(detail.periodEndDate)}
        </SummaryRow>
        <SummaryRow label="고객 응답">
          {detail.customerTimeSlots.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {detail.customerTimeSlots.map(({ startsAt, endsAt }) => (
                <li key={startsAt}>{formatVisitRange(startsAt, endsAt)}</li>
              ))}
            </ul>
          ) : (
            "응답 없음"
          )}
        </SummaryRow>
        <div className="flex items-center gap-3 text-caption">
          <dt className="w-[72px] shrink-0 text-ink-2">고객 링크</dt>
          <dd className="min-w-0 flex-1">
            <Badge tone="gray" statusGroup={validity ? LINK_CHIP_GROUP[validity] : "neutral"}>
              {validity ? LINK_VALIDITY_LABEL[validity] : "발급 전"}
            </Badge>
          </dd>
        </div>
      </dl>
      {visits.length > 0 ? (
        <>
          <hr className="border-line" />
          <h3 className="text-caption font-semibold text-ink-2">확정 일정 {visits.length}건</h3>
          <ul className="flex flex-col gap-2">
            {visits.map((item) => (
              <li key={item.itemId} className="flex flex-col gap-1 rounded-xl bg-surface px-4 py-3">
                <p className="text-body font-semibold text-ink">
                  {formatVisitRange(item.scheduledStartAt, item.scheduledEndAt, true)}
                </p>
                <p className="text-caption text-ink-2">
                  {
                    detail.candidateProperties.find(
                      (candidate) => candidate.candidatePropertyId === item.candidatePropertyId,
                    )?.propertyName
                  }
                </p>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </SideCard>
  );
}

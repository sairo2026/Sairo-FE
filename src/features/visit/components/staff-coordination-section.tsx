"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { objectParticle } from "@/shared/lib/korean";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import type { CoordinationDetail } from "../api/coordination-wire";
import { removeCompanion, restoreCandidate } from "../api/staff-coordination.api";
import type { StaffCoordination } from "../api/staff-coordination.api";
import { useStaffCoordination } from "../hooks/staff-coordination-queries";
import { invalidateVisitSchedule } from "../hooks/visit-queries";
import { CONTACT_KIND_LABEL, CONTACT_METHOD_LABEL } from "../model/contact-record";
import { labelOf } from "../model/labels";
import { describeVisitError } from "../model/messages";
import {
  MAX_COMPANIONS,
  SKIP_REASON_LABEL,
  acceptsCustomerTime,
  isFinished,
  isOpenForStaff,
  knowsStaffCoordination,
  scheduledItemOf,
} from "../model/staff-coordination";
import { formatVisitRange } from "../model/time";
import {
  AvailabilityDialog,
  CompanionDialog,
  PhoneConfirmDialog,
  SkipDialog,
  describeVersionedFailure,
} from "./staff-coordination-dialogs";

type Candidate = CoordinationDetail["candidateProperties"][number];

type OpenDialog =
  | { type: "availability" }
  | { type: "companion" }
  | { type: "confirm"; candidateId: number }
  | { type: "skip"; candidateId: number };

const SUBTITLE = "text-body font-semibold text-ink";

function AvailabilityBlock({
  staff,
  canRecord,
  onRecord,
}: {
  staff: StaffCoordination;
  canRecord: boolean;
  onRecord: () => void;
}) {
  const record = staff.customerAvailability;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className={SUBTITLE}>고객에게 들은 가능 시간</h3>
        <Button variant="outlined" size="sm" disabled={!canRecord} onClick={onRecord}>
          가능 시간 대신 적기
        </Button>
      </div>
      {record ? (
        <div className="flex flex-col gap-2">
          <p className="flex flex-wrap items-center gap-2 text-caption text-ink-2">
            <Badge tone={record.inUse ? "blue" : "gray"} statusGroup={null}>
              {record.inUse ? "지금 쓰는 시간" : "고객의 답으로 바뀜"}
            </Badge>
            {labelOf(CONTACT_METHOD_LABEL, record.contactMethod)} ·{" "}
            {formatSeoulDateTime(record.heardAt)}에 들음
            {record.recordedByName ? ` · 기록 ${record.recordedByName}` : ""}
          </p>
          <ul aria-label="대신 적은 고객 가능 시간" className="flex flex-wrap gap-2">
            {record.timeSlots.map((slot) => (
              <li
                key={slot.startsAt}
                className="rounded-control bg-primary-soft px-3 py-1 text-caption text-ink"
              >
                {formatVisitRange(slot.startsAt, slot.endsAt, true)}
              </li>
            ))}
          </ul>
          {record.inUse ? null : (
            <p className="text-caption text-ink-2">
              고객이 그 뒤에 링크로 직접 답해 고객의 답을 쓰고 있습니다.
            </p>
          )}
        </div>
      ) : (
        <p className="text-caption text-ink-2">대신 적은 가능 시간이 없습니다.</p>
      )}
    </div>
  );
}

function CandidateItem({
  detail,
  candidate,
  staff,
  canEdit,
  isRestoring,
  onConfirm,
  onSkip,
  onRestore,
}: {
  detail: CoordinationDetail;
  candidate: Candidate;
  staff: StaffCoordination;
  /** 확정과 건너뛰기를 할 수 있는 역할이고 읽기 전용이 아닌지. */
  canEdit: boolean;
  isRestoring: boolean;
  onConfirm: () => void;
  onSkip: () => void;
  onRestore: () => void;
}) {
  const scheduled = scheduledItemOf(detail, candidate);
  const skip = staff.skippedCandidates?.find(
    (item) => item.candidatePropertyId === candidate.candidatePropertyId,
  );
  const isSkipped = candidate.skipped === true;
  const confirmation = staff.phoneConfirmations?.find(
    (item) => item.scheduleItemId === scheduled?.itemId,
  );
  const isOpen = isOpenForStaff(detail.status);
  const remaining = detail.candidateProperties.filter((item) => item.skipped !== true).length;
  const canConfirm =
    !candidate.crossOffice &&
    !isSkipped &&
    detail.customerId !== null &&
    (scheduled ? !isFinished(detail.status) : isOpen);
  const name = candidate.propertyName;
  return (
    <li className="flex flex-col gap-3 border-b border-line py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2 text-body font-semibold text-ink">
          <span className="min-w-0 break-words">{name}</span>
          {isSkipped ? (
            <Badge tone="gray" statusGroup={null}>
              건너뜀
            </Badge>
          ) : null}
        </span>
        <span className="text-caption text-ink-2">
          {isSkipped
            ? (SKIP_REASON_LABEL[skip?.reasonCode ?? ""] ?? "이번 조율에서 보지 않습니다")
            : scheduled?.scheduledStartAt
              ? `방문 예정 ${formatVisitRange(scheduled.scheduledStartAt, scheduled.scheduledEndAt, true)}`
              : "아직 확정되지 않았습니다"}
        </span>
        {confirmation ? (
          <span className="text-caption text-ink-2">
            {labelOf(CONTACT_KIND_LABEL, confirmation.recordKind)} · 승인자 동의{" "}
            {labelOf(CONTACT_METHOD_LABEL, confirmation.approverConsentMethod)}{" "}
            {formatSeoulDateTime(confirmation.approverConsentedAt)}
            {confirmation.recordedByName ? ` · 기록 ${confirmation.recordedByName}` : ""}
          </span>
        ) : null}
        {candidate.crossOffice && !isSkipped ? (
          <span className="text-caption text-ink-2">
            다른 사무소 매물은 승인자가 직접 골라야 확정됩니다.
          </span>
        ) : null}
      </div>
      {canEdit ? (
        <div className="flex shrink-0 flex-wrap gap-2">
          {canConfirm ? (
            <Button
              variant="outlined"
              size="sm"
              aria-label={`${name} ${scheduled ? "전화로 시간 바꾸기" : "전화로 확정"}`}
              onClick={onConfirm}
            >
              {scheduled ? "전화로 시간 바꾸기" : "전화로 확정"}
            </Button>
          ) : null}
          {isOpen && isSkipped ? (
            <Button
              variant="ghost"
              size="sm"
              isLoading={isRestoring}
              aria-label={`${name} 건너뛰기 되돌리기`}
              onClick={onRestore}
            >
              되돌리기
            </Button>
          ) : null}
          {isOpen && !isSkipped && !scheduled && remaining > 1 ? (
            <Button variant="ghost" size="sm" aria-label={`${name} 건너뛰기`} onClick={onSkip}>
              건너뛰기
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function StaffCoordinationBody({
  detail,
  staff,
}: {
  detail: CoordinationDetail;
  staff: StaffCoordination;
}) {
  const { role, isReadOnly } = useOfficeAccess();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [notice, setNotice] = useState<string>();
  const refresh = () => void invalidateVisitSchedule(queryClient);
  const hasCustomer = detail.customerId !== null;
  const companions = staff.companions ?? [];
  const canEditCompanions = !isReadOnly && hasCustomer && !isFinished(detail.status);

  const change = useMutation({
    retry: false,
    mutationFn: (input: { type: "restore" | "remove-companion"; id: number }) =>
      input.type === "restore"
        ? restoreCandidate(detail.coordinationId, input.id, detail.version)
        : removeCompanion(detail.coordinationId, input.id, detail.version),
    onMutate: () => setNotice(undefined),
    onSettled: refresh,
  });
  const isChanging = (type: string, id: number) =>
    change.isPending && change.variables.type === type && change.variables.id === id;

  function open(next: OpenDialog) {
    setNotice(undefined);
    change.reset();
    setDialog(next);
  }
  function close() {
    setDialog(null);
    refresh();
  }
  function saved(message: string) {
    setNotice(message);
    close();
  }

  const target =
    dialog?.type === "confirm" || dialog?.type === "skip"
      ? detail.candidateProperties.find((item) => item.candidatePropertyId === dialog.candidateId)
      : undefined;
  const scheduled = target ? scheduledItemOf(detail, target) : undefined;

  return (
    <>
      {hasCustomer ? null : (
        <p className="rounded-xl bg-surface p-4 text-caption text-ink-2">
          고객을 연결하면 가능 시간을 대신 적고 전화로 확정할 수 있습니다.
        </p>
      )}
      {notice ? <FormNotice>{notice}</FormNotice> : null}
      {change.isError ? (
        <FormAlert>{describeVersionedFailure(change.error, "변경하지 못했습니다.")}</FormAlert>
      ) : null}
      <AvailabilityBlock
        staff={staff}
        canRecord={!isReadOnly && hasCustomer && acceptsCustomerTime(detail.status)}
        onRecord={() => open({ type: "availability" })}
      />
      <div className="flex flex-col gap-1">
        <h3 className={SUBTITLE}>매물별 방문</h3>
        <ul aria-label="전화로 조율할 매물" className="flex flex-col">
          {detail.candidateProperties.map((candidate) => {
            const id = candidate.candidatePropertyId;
            return (
              <CandidateItem
                key={id}
                detail={detail}
                candidate={candidate}
                staff={staff}
                canEdit={!isReadOnly && role !== "DEPUTY"}
                isRestoring={isChanging("restore", id)}
                onConfirm={() => open({ type: "confirm", candidateId: id })}
                onSkip={() => open({ type: "skip", candidateId: id })}
                onRestore={() => change.mutate({ type: "restore", id })}
              />
            );
          })}
        </ul>
      </div>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className={SUBTITLE}>
            함께 볼 고객 {companions.length}/{MAX_COMPANIONS}명
          </h3>
          <Button
            variant="outlined"
            size="sm"
            disabled={!canEditCompanions || companions.length >= MAX_COMPANIONS}
            onClick={() => open({ type: "companion" })}
          >
            함께 볼 고객 추가
          </Button>
        </div>
        {companions.length === 0 ? (
          <p className="text-caption text-ink-2">함께 볼 고객이 없습니다.</p>
        ) : (
          <ul aria-label="함께 볼 고객 목록" className="flex flex-col gap-2">
            {companions.map((companion) => (
              <li
                key={companion.customerId}
                className="flex items-center justify-between gap-3 rounded-control border border-line px-4 py-2"
              >
                {role === "DEPUTY" ? (
                  <span className="min-w-0 break-words text-body text-ink">
                    {companion.customerName || "이름 없음"}
                  </span>
                ) : (
                  <Link
                    href={`/customers/${companion.customerId}`}
                    className="min-w-0 break-words text-body font-semibold text-primary clickable-link"
                  >
                    {companion.customerName || "이름 없음"}
                  </Link>
                )}
                {canEditCompanions ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    isLoading={isChanging("remove-companion", companion.customerId)}
                    aria-label={`${companion.customerName || "이름 없음"} 함께 볼 고객에서 빼기`}
                    onClick={() =>
                      change.mutate({ type: "remove-companion", id: companion.customerId })
                    }
                  >
                    빼기
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
      {dialog?.type === "availability" ? (
        <AvailabilityDialog
          detail={detail}
          onClose={close}
          onSaved={() => saved("고객 가능 시간을 적었습니다.")}
        />
      ) : null}
      {dialog?.type === "companion" ? (
        <CompanionDialog
          detail={detail}
          onClose={close}
          onRefresh={refresh}
          onSaved={() => saved("함께 볼 고객을 추가했습니다.")}
        />
      ) : null}
      {dialog?.type === "confirm" && target ? (
        <PhoneConfirmDialog
          detail={detail}
          candidate={target}
          replaces={
            scheduled?.scheduledStartAt
              ? {
                  itemId: scheduled.itemId,
                  startAt: scheduled.scheduledStartAt,
                  endAt: scheduled.scheduledEndAt,
                }
              : undefined
          }
          onClose={close}
          onSaved={(result) =>
            saved(
              `${target.propertyName} 방문을 ${formatVisitRange(result.startAt, result.endAt, true)}으로 확정했습니다.${
                result.closedRequestCount
                  ? ` 시간이 겹치는 다른 신청 ${result.closedRequestCount}건은 마감되었습니다.`
                  : ""
              }`,
            )
          }
        />
      ) : null}
      {dialog?.type === "skip" && target ? (
        <SkipDialog
          detail={detail}
          candidate={target}
          onClose={close}
          onRefresh={refresh}
          onSaved={() => saved(`${objectParticle(target.propertyName)} 이번 조율에서 건너뜁니다.`)}
        />
      ) : null}
    </>
  );
}

/**
 * 전화로 들은 가능 시간을 대신 적고 바로 확정하는 영역. 서버가 기능을 제공할 때만 보인다.
 * 기능이 없는 서버에는 묻지도 않아 조율 상세가 지금과 똑같이 열린다.
 */
export function StaffCoordinationSection({
  detail,
  className,
}: {
  detail: CoordinationDetail;
  className: string;
}) {
  const isKnown = knowsStaffCoordination(detail);
  const query = useStaffCoordination(detail.coordinationId, isKnown);
  if (!isKnown || query.isPending || query.data?.enabled === false) return null;
  return (
    <section
      id="staff-coordination"
      aria-labelledby="staff-coordination-title"
      className={`${className} scroll-mt-24`}
    >
      <div className="flex flex-col gap-1">
        <h2 id="staff-coordination-title" className="text-h3 font-semibold text-ink">
          전화로 조율
        </h2>
        <p className="text-caption text-ink-2">
          전화로 들은 가능 시간을 대신 적고, 승인자의 동의를 받은 방문을 바로 확정합니다.
        </p>
      </div>
      {query.data ? (
        <StaffCoordinationBody key={detail.coordinationId} detail={detail} staff={query.data} />
      ) : (
        <div className="flex flex-col items-start gap-2">
          <FormAlert>
            {describeVisitError(query.error, "전화 조율 내용을 불러오지 못했습니다.")}
          </FormAlert>
          <Button variant="neutral" size="sm" onClick={() => void query.refetch()}>
            다시 불러오기
          </Button>
        </div>
      )}
    </section>
  );
}

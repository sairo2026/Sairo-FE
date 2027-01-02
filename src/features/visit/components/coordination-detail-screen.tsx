"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { RecordNameLink } from "@/shared/components/feedback/record-permission";
import { isHiddenRecordName } from "@/shared/lib/hidden-record";
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Badge } from "@/shared/components/ui/badge";
import { Breadcrumb } from "@/shared/components/ui/breadcrumb";
import { Button } from "@/shared/components/ui/button";
import { CallLink } from "@/shared/components/ui/call-link";
import { Modal } from "@/shared/components/ui/modal";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { cn } from "@/shared/lib/cn";
import { formatSeoulDate, formatSeoulDateTime } from "@/shared/lib/format";
import { isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import {
  addCandidate,
  changeManager,
  connectCustomer,
  checkScheduleConflicts,
  issueCustomerLink,
  reissueCustomerLink,
  removeCandidate,
  saveSchedule,
} from "../api/visit.api";
import {
  invalidateVisitSchedule,
  useAssistantCustomer,
  useCoordinationDetail,
} from "../hooks/visit-queries";
import { useVisitRequests } from "../hooks/request-queries";
import {
  CONFLICT_TYPE_LABEL,
  GRANT_STATE_LABEL,
  GRANT_STATE_TONE,
  LINK_VALIDITY_LABEL,
  LINK_VALIDITY_TONE,
  MAX_CANDIDATES,
  RESCHEDULE_TRIGGER_TEXT,
  labelOf,
  linkValidity,
  statusStage,
} from "../model/labels";
import { ApiError } from "@/shared/api/client";
import { CUSTOMER_LINK_EXPIRY_RULE } from "../model/customer-link-rules";
import { DETAIL_STAGES, type DetailStage, openDetailStages } from "../model/coordination-tasks";
import { describeLinkIssueOutcomeUnknown, describeVisitError, isApiCode } from "../model/messages";
import { SCHEDULE_BLOCKED_COPY, blockedCandidateIds } from "../model/schedule-blocked";
import { formatVisitRange, minutesBetween } from "../model/time";
import { ApproverOpenSlots } from "./approver-open-slots";
import { CoordinationStatusBadge } from "./coordination-status-badge";
import { IssuedLinkDialog } from "./issued-link-dialog";
import type { IssuedLink } from "./issued-link-dialog";
import { ConfirmationSection, hasConfirmationSection } from "./confirmation-section";
import { ContactRecordSection } from "./contact-record-section";
import { DirectRecordSection } from "./direct-record-section";
import {
  CoordinationNextSteps,
  CoordinationStatusTasks,
  CoordinationSummaryCard,
} from "./confirmed-coordination-overview";
import {
  LISTING_CLOSED_LABEL,
  LISTING_CLOSED_NOTICE,
  ListingClosedBadge,
  ListingClosedNotice,
  isListingClosed,
} from "./listing-closed";
import { LifecycleSection } from "./lifecycle-section";
import { LinkDeliverySection } from "./link-delivery-section";
import { CandidatePicker, CustomerPicker, type PickedCustomer } from "./pickers";
import { CoordinationStepper, coordinationStepIndex } from "./coordination-stepper";
import { ResultSection, hasResultSection, type VisitExclusion } from "./result-section";
import { ChangeSection, RequestsSection } from "./request-section";
import { ScheduleBlockedCandidates } from "./schedule-blocked-candidates";
import { useOpenStageOnHash } from "./stage-anchor";
import { StaffCoordinationSection } from "./staff-coordination-section";
import type { CandidateChoice } from "./pickers";

import type { CoordinationDetail as Detail } from "../api/coordination-wire";
type Candidate = Detail["candidateProperties"][number];

const SCHEDULABLE = ["COORDINATABLE", "FINAL_CONFIRMATION_REQUIRED", "RESCHEDULE_REQUIRED"];
const CLOSED = ["CANCELLED", "VISIT_COMPLETED", "VISIT_INCOMPLETE"];
const CANDIDATE_ADDABLE = [
  "TIME_COLLECTING",
  "COORDINATABLE",
  "FINAL_CONFIRMATION_REQUIRED",
  "APPLYING",
];
const LINK_ISSUABLE = [
  "TIME_COLLECTING",
  "COORDINATABLE",
  "FINAL_CONFIRMATION_REQUIRED",
  "RESCHEDULE_REQUIRED",
  "CONFIRMED",
];
const CANDIDATE_REMOVABLE = "TIME_COLLECTING";

const SCHEDULE_UNAVAILABLE_COPY: Record<string, string> = {
  APPLYING:
    "신청을 받는 중에는 일정 구성을 바꿀 수 없습니다. 신청 현황에서 들어온 신청을 확인해 주세요.",
  CONFIRMED:
    "확정된 방문의 일정은 변경 신청이나 재조율로 바꿉니다. 일정 구성은 다시 저장할 수 없습니다.",
  CANCELLED: "취소된 조율이라 일정을 구성할 수 없습니다.",
  VISIT_COMPLETED: "방문이 끝난 조율이라 일정을 구성할 수 없습니다.",
  VISIT_INCOMPLETE: "방문이 끝난 조율이라 일정을 구성할 수 없습니다.",
};
/** 이번 조율에서 건너뛴 매물은 일정 구성에 넣을 수 없다. */
function activeCandidates(detail: Detail): Candidate[] {
  return detail.candidateProperties.filter((item) => item.skipped !== true);
}

const LINK_VALIDITY_GROUP = { ACTIVE: "success", EXPIRED: "neutral", REVOKED: "danger" } as const;
const SCHEDULE_WAITING_COPY =
  "고객이 가능 시간을 제출해 조율 가능 상태가 되면 일정을 구성할 수 있습니다.";

function useRefresh() {
  const queryClient = useQueryClient();
  return () => invalidateVisitSchedule(queryClient);
}

function SectionTitle({ id, children }: { id?: string; children: string }) {
  return (
    <h2 id={id} className="text-h3 font-semibold text-ink">
      {children}
    </h2>
  );
}

function CustomerSummary({ detail, isDeputy }: { detail: Detail; isDeputy: boolean }) {
  const assistant = useAssistantCustomer(
    detail.customerId ?? 0,
    isDeputy && detail.customerId !== null,
  );
  if (detail.customerId === null || detail.customerId === undefined) return <span>미지정</span>;
  if (!isDeputy) {
    return <RecordNameLink name={detail.customerName} href={`/customers/${detail.customerId}`} />;
  }
  if (assistant.isPending)
    return <span className="text-caption text-ink-2">고객 정보를 불러오는 중입니다.</span>;
  if (assistant.isError)
    return (
      <span role="alert" className="text-caption text-danger">
        {describeVisitError(assistant.error, "고객 정보를 불러오지 못했습니다.")}
      </span>
    );
  return (
    <span className="inline-flex flex-wrap items-center gap-2 font-semibold text-ink">
      <span>
        {assistant.data.name} · {assistant.data.phone ?? "연락처 없음"}
      </span>
      <CallLink assistantContact phone={assistant.data.phone} name={assistant.data.name} />
    </span>
  );
}

function CandidateRow({
  detail,
  candidate,
  canRemove,
  isConfirmed,
  isBusy,
  onRemove,
}: {
  detail: Detail;
  candidate: Candidate;
  canRemove: boolean;
  isConfirmed: boolean;
  isBusy: boolean;
  onRemove: () => void;
}) {
  const state = candidate.grantState;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3">
      <div className="flex flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2 text-body font-semibold text-ink">
          {candidate.propertyName}
          {candidate.crossOffice ? <Badge tone="teal">{candidate.ownerOfficeName}</Badge> : null}
          {state ? (
            <Badge tone={GRANT_STATE_TONE[state]}>{`허용 ${GRANT_STATE_LABEL[state]}`}</Badge>
          ) : null}
          {isListingClosed(candidate) ? <ListingClosedBadge /> : null}
          {candidate.skipped ? (
            <Badge tone="gray" statusGroup={null}>
              건너뜀
            </Badge>
          ) : null}
        </span>
        <span className="text-caption text-ink-2">
          {candidate.propertyAddress ?? "상세주소는 확정 신청 뒤에 보입니다."}
          {candidate.propertyAddressDetail ? ` ${candidate.propertyAddressDetail}` : ""}
        </span>
        <span className="text-caption text-ink-2">
          방문 {candidate.visitDurationMinutes}분 · 이동 {candidate.travelDurationMinutes}분 ·{" "}
          {isConfirmed ? "확정된 방문" : `신청 가능 구간 ${candidate.applicableSlots.length}개`}
          {state && state !== "ACTIVE" ? " · 허용이 끝나 신청할 수 없습니다" : ""}
        </span>
        <ListingClosedNotice candidate={candidate} />
        {isConfirmed || candidate.skipped ? null : (
          <ApproverOpenSlots detail={detail} candidate={candidate} />
        )}
      </div>
      {candidate.crossOffice || isHiddenRecordName(candidate.propertyName) ? null : (
        <Link
          href={`/properties/${candidate.propertyId}/access-approvals`}
          className="text-caption font-semibold text-primary hover:underline"
        >
          승인자 링크 관리
        </Link>
      )}
      <Button
        variant="ghost"
        size="sm"
        disabled={!canRemove}
        isLoading={isBusy}
        aria-label={`${candidate.propertyName} 제거`}
        onClick={onRemove}
      >
        제거
      </Button>
    </li>
  );
}

function CandidatesPanel({ detail, isReadOnly }: { detail: Detail; isReadOnly: boolean }) {
  const refresh = useRefresh();
  const [error, setError] = useState<string>();
  const [isAdding, setIsAdding] = useState(false);
  const [picked, setPicked] = useState<CandidateChoice[]>([]);
  const [removing, setRemoving] = useState<number>();
  const remaining = MAX_CANDIDATES - detail.candidateProperties.length;
  const isClosed = CLOSED.includes(detail.status);

  const removeMutation = useMutation({
    mutationFn: (candidateId: number) => removeCandidate(detail.coordinationId, candidateId),
    onMutate: (candidateId) => setRemoving(candidateId),
    onSuccess: async () => {
      setError(undefined);
      await refresh();
    },
    onError: (caught) => setError(describeVisitError(caught, "후보를 제거하지 못했습니다.")),
    onSettled: () => setRemoving(undefined),
  });

  const addMutation = useMutation({
    mutationFn: async () => {
      for (const item of picked) {
        await addCandidate(detail.coordinationId, { propertyId: item.propertyId });
      }
    },
    onSuccess: async () => {
      setError(undefined);
      setIsAdding(false);
      setPicked([]);
      await refresh();
    },
    onError: async (caught) => {
      setError(describeVisitError(caught, "후보를 추가하지 못했습니다."));
      await refresh();
    },
  });

  const canRemove =
    !isReadOnly && detail.status === CANDIDATE_REMOVABLE && detail.candidateProperties.length > 1;

  return (
    <section className="flex flex-col gap-3" aria-labelledby="candidates-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionTitle id="candidates-title">후보 매물</SectionTitle>
        <Button
          variant="outlined"
          size="sm"
          disabled={
            isReadOnly || isClosed || remaining <= 0 || !CANDIDATE_ADDABLE.includes(detail.status)
          }
          onClick={() => setIsAdding(true)}
        >
          후보 추가
        </Button>
      </div>
      <p className="text-caption text-ink-2">
        후보 매물은 {detail.candidateProperties.length}/{MAX_CANDIDATES}개입니다. 후보 제거는 시간
        수집 중에만 할 수 있고 후보는 1개 이상 남아야 합니다. 시간 수집이 끝난 뒤 허용이 끝난 매물은
        신청할 수 없으니 필요하면 조율을 새로 만들어 주세요.
      </p>
      {error ? <FormAlert>{error}</FormAlert> : null}
      {detail.candidateProperties.length === 0 ? (
        <p className="text-caption text-ink-2">후보 매물이 없습니다.</p>
      ) : (
        <ul>
          {detail.candidateProperties.map((candidate) => (
            <CandidateRow
              key={candidate.candidatePropertyId}
              detail={detail}
              candidate={candidate}
              canRemove={canRemove}
              isConfirmed={(detail.scheduleItems ?? []).some(
                (item) =>
                  item.candidatePropertyId === candidate.candidatePropertyId &&
                  item.result === "SCHEDULED",
              )}
              isBusy={removing === candidate.candidatePropertyId}
              onRemove={() => removeMutation.mutate(candidate.candidatePropertyId)}
            />
          ))}
        </ul>
      )}
      <Modal
        isOpen={isAdding}
        title="후보 매물 추가"
        size="form"
        onClose={() => setIsAdding(false)}
        footer={
          <>
            <Button variant="cancel" onClick={() => setIsAdding(false)}>
              취소
            </Button>
            <Button
              isLoading={addMutation.isPending}
              disabled={picked.length === 0}
              onClick={() => addMutation.mutate()}
            >
              추가
            </Button>
          </>
        }
      >
        <CandidatePicker
          selected={picked}
          max={remaining}
          inlineList
          excludedIds={detail.candidateProperties.map((item) => item.propertyId)}
          onToggle={(choice) =>
            setPicked((current) =>
              current.some((item) => item.propertyId === choice.propertyId)
                ? current.filter((item) => item.propertyId !== choice.propertyId)
                : [...current, choice],
            )
          }
        />
      </Modal>
    </section>
  );
}

function ConnectCustomerPanel({ detail, isReadOnly }: { detail: Detail; isReadOnly: boolean }) {
  const [picked, setPicked] = useState<PickedCustomer | null>(null);
  const refresh = useRefresh();
  const [locked, setLocked] = useState(false);
  const [message, setMessage] = useState<string>();
  const pending = useRef(false);
  const connect = useMutation({
    retry: false,
    mutationFn: (customerId: number) =>
      connectCustomer(detail.coordinationId, customerId, detail.version),
    onSuccess: async () => {
      setLocked(true);
      setMessage("고객을 연결했습니다. 최신 정보를 불러오지 못하면 상세를 다시 열어 주세요.");
      await refresh();
    },
    onError: async (error) => {
      if (
        isWriteOutcomeUnknown(error) ||
        isApiCode(error, "VERSION_CONFLICT") ||
        isApiCode(error, "INVALID_TRANSITION")
      ) {
        setLocked(true);
        setMessage(
          "다른 변경이 있거나 연결 결과를 확인할 수 없습니다. 상세를 다시 열어 연결 상태를 확인해 주세요.",
        );
        await refresh();
      } else {
        pending.current = false;
        setMessage(
          describeVisitError(
            error,
            "고객을 연결하지 못했습니다. 권한과 고객 상태를 확인해 주세요.",
          ),
        );
      }
    },
  });
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-h3 font-semibold text-ink">고객 연결</h2>
      <p>
        집주인·세입자의 가능 시간을 먼저 받을 수 있습니다. 고객을 연결하면 변경할 수 없으며 이후
        고객 링크를 발급할 수 있습니다.
      </p>
      {!isReadOnly && !locked && !CLOSED.includes(detail.status) ? (
        <fieldset disabled={connect.isPending} className="flex min-w-0 flex-col gap-3">
          <CustomerPicker value={picked} onChange={setPicked} onClear={() => setPicked(null)} />
          <Button
            disabled={!picked || connect.isPending}
            onClick={() => {
              if (!picked || pending.current) return;
              pending.current = true;
              setMessage(undefined);
              connect.mutate(picked.customerId);
            }}
          >
            선택한 고객 연결
          </Button>
        </fieldset>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
    </section>
  );
}

function CustomerTimePanel({ detail, isReadOnly }: { detail: Detail; isReadOnly: boolean }) {
  const refresh = useRefresh();
  const [issued, setIssued] = useState<IssuedLink | null>(null);
  const [error, setError] = useState<string>();
  const [isConfirmingReissue, setIsConfirmingReissue] = useState(false);
  const link = detail.customerLink;
  const isActive = link !== null && !link.revokedAt;
  const isClosed = CLOSED.includes(detail.status);
  const [now] = useState(() => Date.now());
  const isLive = link !== null && !link.revokedAt && Date.parse(link.expiresAt) > now;
  const hidesReissue = detail.status === "CONFIRMED" && isLive;
  const linkBlocked = !LINK_ISSUABLE.includes(detail.status);

  const issue = useMutation({
    // 재발급은 직전 링크를 바로 쓸 수 없게 하고 새 링크 주소는 응답에만 있어, 자동으로 다시 보내면 방금 받을 링크를 잃는다.
    retry: false,
    mutationFn: () =>
      isActive
        ? reissueCustomerLink(detail.coordinationId)
        : issueCustomerLink(detail.coordinationId),
    onSuccess: async (result) => {
      setError(undefined);
      setIsConfirmingReissue(false);
      setIssued({ publicUrl: result.publicUrl, expiresAt: result.expiresAt });
      await refresh();
    },
    onError: async (caught) => {
      setIsConfirmingReissue(false);
      if (isWriteOutcomeUnknown(caught)) {
        setError(describeLinkIssueOutcomeUnknown(isActive, caught));
        // 링크가 만들어졌는지 확인할 수 있도록 상태를 새로 불러온다.
        await refresh();
        return;
      }
      setError(describeVisitError(caught, "링크를 발급하지 못했습니다."));
    },
  });

  const validity = link ? linkValidity(link, now) : null;

  return (
    <section className="flex flex-col gap-3" aria-labelledby="customer-time-title">
      <SectionTitle id="customer-time-title">고객 가능 시간</SectionTitle>
      {link && validity ? (
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={LINK_VALIDITY_TONE[validity]} statusGroup={LINK_VALIDITY_GROUP[validity]}>
            {LINK_VALIDITY_LABEL[validity]}
          </Badge>
          <span className="text-caption text-ink-2">
            발급 {formatSeoulDateTime(link.issuedAt)} · 만료 {formatSeoulDateTime(link.expiresAt)}
          </span>
        </div>
      ) : (
        <p className="text-caption text-ink-2">
          아직 고객 링크를 발급하지 않았습니다. 발급한 링크는 직접 복사해 고객에게 전달합니다.
        </p>
      )}
      <p className="text-caption text-ink-2">{CUSTOMER_LINK_EXPIRY_RULE}</p>
      <p className="text-caption text-ink-2">
        링크 원문은 보안을 위해 서버에 남기지 않아 발급한 직후에만 복사할 수 있습니다. 다시 전달해야
        하면 재발급해 주세요.
        {validity && validity !== "ACTIVE"
          ? " 지금 링크는 사용할 수 없어 고객이 열 수 없습니다."
          : ""}
      </p>
      {detail.customerRespondedAt ? (
        <div className="flex flex-col gap-1">
          <p className="text-caption text-ink-2">
            고객 응답 {formatSeoulDateTime(detail.customerRespondedAt)}
          </p>
          <ul className="flex flex-wrap gap-2">
            {detail.customerTimeSlots.map((slot) => (
              <li
                key={slot.startsAt}
                className="rounded-control bg-primary-soft px-3 py-1 text-caption text-ink"
              >
                {formatSeoulDateTime(slot.startsAt)} ~ {formatSeoulDateTime(slot.endsAt)}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-caption text-ink-2">고객이 제출한 가능 시간이 아직 없습니다.</p>
      )}
      {error ? <FormAlert>{error}</FormAlert> : null}
      {hidesReissue ? (
        <p className="text-caption text-ink-2">
          확정된 방문은 살아 있는 고객 링크가 없을 때만 재발급할 수 있습니다.
        </p>
      ) : linkBlocked && !isClosed ? (
        <p className="text-caption text-ink-2">
          신청을 받는 중에는 고객 링크를 새로 발급하거나 재발급할 수 없습니다.
        </p>
      ) : (
        <div>
          <Button
            guardDoubleClick
            variant="outlined"
            size="sm"
            disabled={isReadOnly || isClosed}
            isLoading={issue.isPending}
            onClick={() => (isActive ? setIsConfirmingReissue(true) : issue.mutate())}
          >
            {isActive ? "링크 재발급" : "고객 링크 발급"}
          </Button>
        </div>
      )}
      <Modal
        isOpen={isConfirmingReissue}
        title="고객 링크를 재발급하시겠습니까"
        onClose={() => setIsConfirmingReissue(false)}
        footer={
          <>
            <Button variant="cancel" onClick={() => setIsConfirmingReissue(false)}>
              취소
            </Button>
            <Button guardDoubleClick isLoading={issue.isPending} onClick={() => issue.mutate()}>
              재발급
            </Button>
          </>
        }
      >
        <p className="text-body text-ink">
          재발급하면 이전에 전달한 링크는 즉시 사용할 수 없게 됩니다. 새 링크를 고객에게 다시 전달해
          주세요.
        </p>
      </Modal>
      <IssuedLinkDialog
        title="고객 링크"
        link={issued}
        notice="이 링크는 지금만 볼 수 있습니다. 복사해 고객에게 직접 전달해 주세요."
        onClose={() => setIssued(null)}
      />
    </section>
  );
}

type ScheduleRow = { candidatePropertyId: number; order: string; visit: string; travel: string };

function SchedulePanel({
  detail,
  isReadOnly,
  onSuggested,
}: {
  detail: Detail;
  isReadOnly: boolean;
  onSuggested: (starts: Record<number, string>) => void;
}) {
  const refresh = useRefresh();
  const [rows, setRows] = useState<ScheduleRow[]>(() =>
    activeCandidates(detail).map((item, index) => ({
      candidatePropertyId: item.candidatePropertyId,
      order: String(index + 1),
      visit: String(item.visitDurationMinutes),
      travel: String(item.travelDurationMinutes),
    })),
  );
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [blockedIds, setBlockedIds] = useState<number[] | null>(null);
  const canSchedule = SCHEDULABLE.includes(detail.status);
  const nameOf = (id: number) =>
    detail.candidateProperties.find((item) => item.candidatePropertyId === id)?.propertyName ?? "";
  const closedOf = (id: number) =>
    detail.candidateProperties.some(
      (item) => item.candidatePropertyId === id && isListingClosed(item),
    );

  const conflicts = useMutation({
    mutationFn: () => checkScheduleConflicts(detail.coordinationId),
    onError: (caught) => setError(describeVisitError(caught, "충돌 여부를 확인하지 못했습니다.")),
  });

  const save = useMutation({
    mutationFn: () =>
      saveSchedule(
        detail.coordinationId,
        {
          items: rows.map((row) => ({
            candidatePropertyId: row.candidatePropertyId,
            sortOrder: Number(row.order),
            visitDurationMinutes: Number(row.visit),
            travelDurationMinutes: Number(row.travel),
          })),
        },
        detail.version,
      ),
    onSuccess: async (data) => {
      setError(undefined);
      setBlockedIds(null);
      setNotice("일정 구성을 저장했습니다. 신청 가능한 시작 시각 후보가 계산되었습니다.");
      onSuggested(
        Object.fromEntries(
          data.items.map((item) => [item.candidatePropertyId, item.suggestedStartAt]),
        ),
      );
      await refresh();
    },
    onError: async (caught) => {
      setNotice(undefined);
      if (caught instanceof ApiError && caught.code === "TIME_OUT_OF_RANGE") {
        setError(SCHEDULE_BLOCKED_COPY);
        setBlockedIds(blockedCandidateIds(caught));
      } else {
        setBlockedIds(null);
        setError(describeVisitError(caught, "일정을 저장하지 못했습니다."));
      }
      if (isApiCode(caught, "VERSION_CONFLICT") || isApiCode(caught, "INVALID_TRANSITION")) {
        await refresh();
      }
    },
  });

  function update(id: number, key: keyof ScheduleRow, value: string) {
    setRows((current) =>
      current.map((row) => (row.candidatePropertyId === id ? { ...row, [key]: value } : row)),
    );
    setErrors((current) => ({ ...current, [id]: "" }));
  }

  function submit() {
    const next: Record<number, string> = {};
    for (const row of rows) {
      const order = Number(row.order);
      const visit = Number(row.visit);
      const travel = Number(row.travel);
      if (!Number.isInteger(order) || order < 1)
        next[row.candidatePropertyId] = "순서는 1 이상의 정수로 입력해 주세요.";
      else if (!Number.isInteger(visit) || visit < 5 || visit > 240)
        next[row.candidatePropertyId] = "방문 소요시간은 5분에서 240분 사이로 입력해 주세요.";
      else if (!Number.isInteger(travel) || travel < 0 || travel > 240)
        next[row.candidatePropertyId] = "이동시간은 0분에서 240분 사이로 입력해 주세요.";
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setError(undefined);
    save.mutate();
  }

  return (
    <section id="schedule" className="flex flex-col gap-3" aria-labelledby="schedule-title">
      <SectionTitle id="schedule-title">일정 구성</SectionTitle>
      {!canSchedule ? (
        <p className="text-caption text-ink-2">
          {SCHEDULE_UNAVAILABLE_COPY[detail.status] ?? SCHEDULE_WAITING_COPY}
        </p>
      ) : (
        <>
          <p className="text-caption text-ink-2">
            방문 순서와 방문 소요시간, 다음 매물까지의 이동시간을 입력합니다. 저장하면 고객 가능
            시간과 승인자 조건 안의 시작 시각 후보가 계산됩니다. 겹치는 신청은 함께 존재할 수 있고
            확정 예약이나 점유가 아닙니다.
          </p>
          <ul className="flex flex-col gap-3">
            {rows.map((row) => (
              <li
                key={row.candidatePropertyId}
                className="flex flex-col gap-2 rounded-card-flat border border-line p-3"
              >
                <span className="flex flex-wrap items-center gap-2 text-body font-semibold text-ink">
                  {nameOf(row.candidatePropertyId)}
                  {closedOf(row.candidatePropertyId) ? <ListingClosedBadge /> : null}
                </span>
                {closedOf(row.candidatePropertyId) ? (
                  <p className="text-caption text-ink-2">{LISTING_CLOSED_NOTICE}</p>
                ) : null}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <TextField
                    label="방문 순서"
                    kind="number"
                    value={row.order}
                    disabled={isReadOnly}
                    onValueChange={(value) => update(row.candidatePropertyId, "order", value)}
                  />
                  <TextField
                    label="방문 소요시간 (분)"
                    kind="number"
                    value={row.visit}
                    disabled={isReadOnly}
                    onValueChange={(value) => update(row.candidatePropertyId, "visit", value)}
                  />
                  <TextField
                    label="다음 매물까지 이동시간 (분)"
                    kind="number"
                    value={row.travel}
                    disabled={isReadOnly}
                    onValueChange={(value) => update(row.candidatePropertyId, "travel", value)}
                  />
                </div>
                {errors[row.candidatePropertyId] ? (
                  <p role="alert" className="text-caption text-danger">
                    {errors[row.candidatePropertyId]}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
          {error ? <FormAlert>{error}</FormAlert> : null}
          {blockedIds ? (
            <ScheduleBlockedCandidates
              candidates={detail.candidateProperties}
              serverIds={blockedIds}
            />
          ) : null}
          {notice ? <FormNotice>{notice}</FormNotice> : null}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="ghost"
              size="sm"
              isLoading={conflicts.isPending}
              onClick={() => {
                setError(undefined);
                conflicts.mutate();
              }}
            >
              충돌 확인
            </Button>
            <Button size="sm" isLoading={save.isPending} disabled={isReadOnly} onClick={submit}>
              일정 저장
            </Button>
          </div>
          {conflicts.data ? (
            conflicts.data.conflicts.length === 0 ? (
              <FormNotice>겹치는 일정이 없습니다.</FormNotice>
            ) : (
              <ul aria-label="겹치는 일정" className="flex flex-col gap-2">
                {conflicts.data.conflicts.map((item) => (
                  <li
                    key={`${item.candidatePropertyId}-${item.conflictingScheduleItemId}`}
                    className="rounded-control bg-primary-soft px-4 py-2 text-caption text-ink"
                  >
                    {nameOf(item.candidatePropertyId)} ·{" "}
                    {labelOf(CONFLICT_TYPE_LABEL, item.conflictType)} ·{" "}
                    {formatSeoulDateTime(item.conflictingStartAt)} ~{" "}
                    {formatSeoulDateTime(item.conflictingEndAt)}
                    {item.conflictingPropertyName ? ` · ${item.conflictingPropertyName}` : ""}
                  </li>
                ))}
              </ul>
            )
          ) : null}
          {save.data ? (
            <ul aria-label="계산된 시작 시각" className="flex flex-col gap-1">
              {save.data.items.map((item) => (
                <li key={item.candidatePropertyId} className="text-caption text-ink">
                  {item.sortOrder}. {nameOf(item.candidatePropertyId)} ·{" "}
                  {formatSeoulDateTime(item.suggestedStartAt)} (
                  {minutesBetween(item.suggestedStartAt, item.suggestedEndAt)}분)
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}

function ManagerPanel({ detail, isReadOnly }: { detail: Detail; isReadOnly: boolean }) {
  const refresh = useRefresh();
  const members = useAssignableMembers();
  const [selected, setSelected] = useState(String(detail.managerMembershipId));
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const mutation = useMutation({
    mutationFn: () =>
      changeManager(
        detail.coordinationId,
        { managerMembershipId: Number(selected) },
        detail.version,
      ),
    onSuccess: async () => {
      setError(undefined);
      setNotice("담당자를 바꿨습니다.");
      await refresh();
    },
    onError: async (caught) => {
      setNotice(undefined);
      setError(describeVisitError(caught, "담당자를 바꾸지 못했습니다."));
      if (isApiCode(caught, "VERSION_CONFLICT")) await refresh();
    },
  });

  // 디자인의 옆 칸에는 없는 기능이라 기본으로 접어 한 줄만 보인다.
  return (
    <details className="group min-w-0 rounded-card-flat border border-line bg-white">
      <summary className="flex min-h-8 cursor-pointer list-none items-center justify-between gap-3 px-6 py-4 clickable-link [&::-webkit-details-marker]:hidden">
        <h2 id="manager-title" className="text-body font-bold text-ink">
          담당자 변경
        </h2>
        <span className="text-caption font-semibold text-primary" aria-hidden="true">
          <span className="group-open:hidden">펼치기 ▾</span>
          <span className="hidden group-open:inline">접기 ▴</span>
        </span>
      </summary>
      <section className="flex flex-col gap-3 px-6 pb-6" aria-labelledby="manager-title">
        <p className="text-caption text-ink-2">
          담당 변경은 대표 또는 권한이 있는 직원만 할 수 있습니다. 새 담당자의 확정 일정과 겹치면
          변경되지 않습니다.
        </p>
        <MemberSelectField
          label="담당자"
          value={selected}
          options={(members.data ?? []).map((item) => ({
            value: String(item.membershipId),
            label: item.displayName,
          }))}
          onValueChange={setSelected}
        />
        {error ? <FormAlert>{error}</FormAlert> : null}
        {notice ? <FormNotice>{notice}</FormNotice> : null}
        <div>
          <Button
            size="sm"
            isLoading={mutation.isPending}
            disabled={isReadOnly || selected === String(detail.managerMembershipId)}
            onClick={() => mutation.mutate()}
          >
            담당자 변경
          </Button>
        </div>
      </section>
    </details>
  );
}

function PastStage({
  id,
  title,
  summary,
  isComplete,
  children,
}: {
  id: string;
  title: string;
  summary: string;
  isComplete: boolean;
  children: ReactNode;
}) {
  return (
    <details id={id} className="group scroll-mt-24 border-t border-line">
      <summary className="grid min-h-8 cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-5 clickable-link group-last:pb-3 sm:py-8 sm:group-last:pb-3 sm:grid-cols-[152px_minmax(0,1fr)_auto] [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 items-center gap-3 text-body font-semibold text-ink">
          <span
            className={cn(
              "grid size-5 shrink-0 place-items-center rounded-full text-[12px] font-semibold",
              isComplete && "bg-status-success-bg text-status-success-text",
            )}
            aria-hidden="true"
          >
            {isComplete ? "✓" : null}
          </span>
          {title}
        </span>
        <span className="col-start-1 row-start-2 truncate pl-8 text-caption text-ink-2 sm:col-start-2 sm:row-start-1 sm:pl-0">
          {summary}
        </span>
        <span
          className="col-start-2 row-start-1 inline-flex h-8 items-center text-caption font-semibold text-primary sm:col-start-3"
          aria-hidden="true"
        >
          <span className="group-open:hidden">펼치기 ▾</span>
          <span className="hidden group-open:inline">접기 ▴</span>
        </span>
      </summary>
      <div className="pb-4 pt-1">{children}</div>
    </details>
  );
}

function PastRequestsStage({
  coordinationId,
  emptyLabel,
  children,
}: {
  coordinationId: number;
  /** 확정 전 상태에서 신청이 하나도 없을 때 보이는 요약. 확정 이후에는 쓰지 않는다. */
  emptyLabel?: string;
  children: ReactNode;
}) {
  const query = useVisitRequests(coordinationId);
  const confirmed = query.data?.items.filter((item) => item.status === "CONFIRMED").length;
  const summary = query.isSuccess
    ? emptyLabel && query.data.items.length === 0
      ? emptyLabel
      : `${confirmed ?? 0}건 확정 · 신청 현황과 알림`
    : query.isError
      ? "신청 이력을 확인하지 못했습니다."
      : "신청 이력을 확인하고 있습니다.";
  return (
    <PastStage
      id="stage-requests"
      title="방문 신청"
      summary={summary}
      isComplete={query.isSuccess && (confirmed ?? 0) > 0}
    >
      {children}
    </PastStage>
  );
}

function summarizeCustomerTimes(detail: Detail, now: number) {
  const slots = detail.customerTimeSlots;
  const link = detail.customerLink;
  const linkLabel = link ? `링크 ${LINK_VALIDITY_LABEL[linkValidity(link, now)]}` : "링크 발급 전";
  const first = slots[0];
  if (!first) return `제출된 시간 없음 · ${linkLabel}`;
  const rest = slots.length > 1 ? ` 외 ${slots.length - 1}개` : "";
  return `${formatVisitRange(first.startsAt, first.endsAt)}${rest} · ${linkLabel}`;
}

/** 본문 카드 틀. 디자인 개선안의 카드 규격(테두리, 둥근 16, 안쪽 여백 24)이다. */
const SECTION_CARD =
  "flex min-w-0 flex-col gap-5 rounded-card-flat border border-line bg-white p-6";

const SCHEDULE_SAVED_STATUSES = [
  "FINAL_CONFIRMATION_REQUIRED",
  "APPLYING",
  "CONFIRMED",
  "VISIT_COMPLETED",
  "VISIT_INCOMPLETE",
];

function DetailBody({ detail }: { detail: Detail }) {
  const { role, isReadOnly } = useOfficeAccess();
  const isDeputy = role === "DEPUTY";
  const isConfirmedView = detail.status === "CONFIRMED" && !isDeputy;
  // 확정 화면의 규칙(헤더, 지금 할 일, 옆 칸, 접힌 지난 단계)을 중개보조원을 뺀 모든 상태에 쓴다.
  const isDesignView = !isDeputy;
  useOpenStageOnHash();
  const alert = detail.rescheduleAlert;
  const [suggestedStarts, setSuggestedStarts] = useState<Record<number, string>>({});
  const [exclusion, setExclusion] = useState<VisitExclusion>();
  const [changeTarget, setChangeTarget] = useState<number>();
  function reviewExclusion(itemId: number) {
    const item = detail.scheduleItems?.find((candidate) => candidate.itemId === itemId);
    if (item) setExclusion({ item, version: detail.version });
  }
  const stage = statusStage(detail.status, (detail.scheduleItems ?? []).length > 0);
  const stepIndex = coordinationStepIndex(detail.status);
  const firstCandidate = detail.candidateProperties[0];
  // 접힌 행에서도 계약으로 닫힌 후보가 있다는 것을 놓치지 않도록 요약에 덧붙인다.
  const closedCount = detail.candidateProperties.filter(isListingClosed).length;
  const closedSummary = closedCount > 0 ? ` · ${LISTING_CLOSED_LABEL} ${closedCount}개` : "";
  const [now] = useState(() => Date.now());
  const scheduledCandidates = detail.candidateProperties.filter((candidate) =>
    detail.scheduleItems?.some(
      (item) =>
        item.candidatePropertyId === candidate.candidatePropertyId &&
        item.state === "VALID" &&
        item.result !== "CANCELLED" &&
        item.scheduledStartAt !== null,
    ),
  );
  // 일정 구성이 저장된 뒤의 상태라면 확정 시각이 아직 없어도 저장된 방문·이동 시간을 요약한다.
  const isScheduleSaved =
    scheduledCandidates.length > 0 || SCHEDULE_SAVED_STATUSES.includes(detail.status);
  const summarizedCandidates =
    scheduledCandidates.length > 0
      ? scheduledCandidates
      : isScheduleSaved
        ? activeCandidates(detail)
        : [];
  const scheduledVisitMinutes = summarizedCandidates.reduce(
    (total, candidate) => total + candidate.visitDurationMinutes,
    0,
  );
  const scheduledTravelMinutes = summarizedCandidates.reduce(
    (total, candidate) => total + candidate.travelDurationMinutes,
    0,
  );
  const requestPanel = <RequestsSection detail={detail} suggestedStarts={suggestedStarts} />;
  const stagePanels: Record<DetailStage, ReactNode> = {
    candidates: <CandidatesPanel detail={detail} isReadOnly={isReadOnly} />,
    "customer-time":
      detail.customerId === null || detail.customerId === undefined ? (
        <ConnectCustomerPanel
          key={detail.coordinationId}
          detail={detail}
          isReadOnly={isReadOnly || isDeputy}
        />
      ) : (
        <CustomerTimePanel detail={detail} isReadOnly={isReadOnly} />
      ),
    schedule: (
      <SchedulePanel
        key={activeCandidates(detail)
          .map((item) => item.candidatePropertyId)
          .join("-")}
        detail={detail}
        isReadOnly={isReadOnly}
        onSuggested={setSuggestedStarts}
      />
    ),
    requests: requestPanel,
  };
  const waitingForTimes = detail.status === "TIME_COLLECTING";
  /** 접힌 단계 행. 요약과 완료 표시만 보이고 자세한 내용은 펼쳐서 확인한다. */
  function pastStage(key: DetailStage) {
    switch (key) {
      case "candidates":
        return (
          <PastStage
            key={key}
            id="stage-candidates"
            title="후보 매물"
            summary={
              firstCandidate
                ? `${detail.candidateProperties.length}개 · ${firstCandidate.propertyName}${closedSummary}`
                : "후보 매물 없음"
            }
            isComplete={firstCandidate !== undefined}
          >
            {stagePanels.candidates}
          </PastStage>
        );
      case "customer-time":
        return (
          <PastStage
            key={key}
            id="stage-customer-time"
            title="고객 가능 시간"
            summary={
              detail.customerId === null || detail.customerId === undefined
                ? "고객 미지정"
                : summarizeCustomerTimes(detail, now)
            }
            isComplete={detail.customerTimeSlots.length > 0}
          >
            {stagePanels["customer-time"]}
          </PastStage>
        );
      case "schedule":
        return (
          <PastStage
            key={key}
            id="stage-schedule"
            title="일정 구성"
            summary={
              isScheduleSaved && summarizedCandidates.length > 0
                ? `방문 ${scheduledVisitMinutes}분 · 이동 ${scheduledTravelMinutes}분`
                : waitingForTimes
                  ? "고객이 가능 시간을 제출한 뒤 구성합니다"
                  : "확인할 수 있는 일정 없음"
            }
            isComplete={isScheduleSaved && summarizedCandidates.length > 0}
          >
            {stagePanels.schedule}
          </PastStage>
        );
      case "requests":
        return (
          <PastRequestsStage
            key={key}
            coordinationId={detail.coordinationId}
            emptyLabel={isConfirmedView ? undefined : "아직 신청이 없습니다"}
          >
            {stagePanels.requests}
          </PastRequestsStage>
        );
    }
  }
  // 영역이 그려지지 않을 때 빈 카드가 남지 않도록 카드도 같은 조건으로만 만든다.
  const isEnded = ["CANCELLED", "VISIT_COMPLETED", "VISIT_INCOMPLETE"].includes(detail.status);
  const showAside = !isDeputy;
  const resultPanels = (
    <>
      {hasResultSection(detail, exclusion) ? (
        <div id="stage-results" className={`${SECTION_CARD} scroll-mt-24`}>
          <ResultSection
            detail={detail}
            exclusion={exclusion}
            onExclusionClose={() => setExclusion(undefined)}
            onRequestChange={isConfirmedView ? setChangeTarget : undefined}
          />
        </div>
      ) : null}
      <ChangeSection
        detail={detail}
        onExcludeVisit={reviewExclusion}
        requestedItemId={changeTarget}
        onCloseRequestedItem={() => setChangeTarget(undefined)}
        compact={isConfirmedView || (isDesignView && isEnded)}
        className={SECTION_CARD}
      />
    </>
  );
  // 확정 안내(전달 기록)와 방문 연락 기록은 별개다. 연락 기록은 취소된 조율을 포함한 모든 상태와 역할에 보인다.
  const confirmationPanel = (
    <>
      {hasConfirmationSection(detail) ? (
        <div className={SECTION_CARD}>
          <ConfirmationSection detail={detail} />
        </div>
      ) : null}
      <StaffCoordinationSection detail={detail} className={SECTION_CARD} />
      <div className={SECTION_CARD}>
        <ContactRecordSection detail={detail} isReadOnly={isReadOnly} />
      </div>
    </>
  );
  const openStages = openDetailStages(detail.status);
  const pastStages = DETAIL_STAGES.filter((key) => !openStages.includes(key));
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <Breadcrumb
          items={[{ label: "방문 조율", href: "/coordinations" }, { label: "조율 상세" }]}
        />
        <div className="flex items-center justify-between gap-4">
          <h1 className="min-w-0 text-h1 font-bold text-ink">
            {isDesignView ? `${detail.customerName || "미지정"} 고객 방문 조율` : "방문 조율 상세"}
          </h1>
          <Link
            href="/coordinations"
            className="inline-flex h-10 shrink-0 items-center rounded-control border border-line bg-white px-4 text-body font-semibold text-ink clickable-control"
          >
            목록
          </Link>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <CoordinationStatusBadge status={detail.status} label={stage.label} />
          <p className="text-caption text-ink-2">
            {!isDesignView ? (
              <>
                고객 <CustomerSummary detail={detail} isDeputy={isDeputy} />
                {" · "}
              </>
            ) : null}
            담당 {detail.managerName} · 방문 가능 {formatSeoulDate(detail.periodStartDate)} ~{" "}
            {formatSeoulDate(detail.periodEndDate)}
          </p>
        </div>
        {!isDesignView && stage.hint ? (
          <p className="text-caption text-ink-2">{stage.hint}</p>
        ) : null}
        {stepIndex === null ? null : (
          <div className="pt-2">
            <CoordinationStepper current={stepIndex} />
          </div>
        )}
      </header>
      {alert ? (
        <FormAlert>
          재조율이 필요합니다. {alert.reason ?? RESCHEDULE_TRIGGER_TEXT[alert.triggerType]} (
          {formatSeoulDateTime(alert.raisedAt)})
        </FormAlert>
      ) : null}
      <div
        className={cn(
          "flex flex-col gap-6",
          showAside &&
            "min-[1200px]:grid min-[1200px]:grid-cols-[minmax(0,2.044fr)_minmax(0,1fr)] min-[1200px]:items-start",
        )}
      >
        <div className="flex min-w-0 flex-col gap-6">
          {isConfirmedView ? (
            <>
              <CoordinationNextSteps detail={detail} canRecordDelivery={!isReadOnly} />
              <LinkDeliverySection detail={detail} isReadOnly={isReadOnly} />
              {resultPanels}
              {confirmationPanel}
              <section aria-labelledby="past-steps-title" className={SECTION_CARD}>
                <div className="flex flex-col gap-1 pb-2">
                  <h2 id="past-steps-title" className="text-h4 font-semibold text-ink">
                    지난 단계
                  </h2>
                  <p className="text-caption text-ink-2">
                    확정 후에는 바꿀 수 없어 요약만 보여 줍니다. 자세한 내용은 펼쳐서 확인합니다.
                  </p>
                </div>
                <div className="flex flex-col">{DETAIL_STAGES.map(pastStage)}</div>
              </section>
            </>
          ) : isDesignView ? (
            <>
              <CoordinationStatusTasks
                detail={detail}
                hasResultCard={hasResultSection(detail, exclusion)}
              />
              <LinkDeliverySection detail={detail} isReadOnly={isReadOnly} />
              {resultPanels}
              {openStages.map((key) => (
                <div key={key} id={`stage-${key}`} className={`${SECTION_CARD} scroll-mt-24`}>
                  {stagePanels[key]}
                </div>
              ))}
              {confirmationPanel}
              <section aria-labelledby="past-steps-title" className={SECTION_CARD}>
                <div className="flex flex-col gap-1 pb-2">
                  <h2 id="past-steps-title" className="text-h4 font-semibold text-ink">
                    {isEnded ? "지난 단계" : "다른 단계"}
                  </h2>
                  <p className="text-caption text-ink-2">
                    {isEnded
                      ? "끝난 조율이라 바꿀 수 없어 요약만 보여 줍니다. 자세한 내용은 펼쳐서 확인합니다."
                      : "지금 단계는 위에서 바로 처리하고, 나머지는 요약만 보여 줍니다. 자세한 내용은 펼쳐서 확인합니다."}
                  </p>
                </div>
                <div className="flex flex-col">{pastStages.map(pastStage)}</div>
              </section>
            </>
          ) : (
            <>
              <div className={SECTION_CARD}>{stagePanels.candidates}</div>
              <div className={SECTION_CARD}>{stagePanels["customer-time"]}</div>
              <div className={SECTION_CARD}>{stagePanels.schedule}</div>
              <div className={SECTION_CARD}>{requestPanel}</div>
              {resultPanels}
              {confirmationPanel}
            </>
          )}
        </div>
        {showAside ? (
          <aside className="flex min-w-0 flex-col gap-4 min-[1200px]:sticky min-[1200px]:top-24">
            <CoordinationSummaryCard detail={detail} />
            <LifecycleSection detail={detail} />
            <ManagerPanel detail={detail} isReadOnly={isReadOnly} />
          </aside>
        ) : null}
      </div>
    </div>
  );
}

/**
 * 직원이 직접 기록한 방문의 본문. 링크·신청·승인 단계를 거치지 않았으므로 그 단계를 끝낸 것처럼 보이는 영역은 두지 않는다.
 * 결과를 잘못 적었으면 기존 결과 정정을 쓴다.
 */
function DirectRecordBody({
  detail,
  record,
}: {
  detail: Detail;
  record: NonNullable<Detail["directRecord"]>;
}) {
  const { role, isReadOnly } = useOfficeAccess();
  return (
    <div className="flex min-w-0 max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <Breadcrumb
          items={[{ label: "방문 조율", href: "/coordinations" }, { label: "직접 기록한 방문" }]}
        />
        <h1 className="min-w-0 text-h1 font-bold text-ink">
          {detail.customerName ? `${detail.customerName} 고객 방문 기록` : "고객 미지정 방문 기록"}
        </h1>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <CoordinationStatusBadge status={detail.status} />
          <p className="text-caption text-ink-2">담당 {detail.managerName}</p>
        </div>
      </header>
      <div className={SECTION_CARD}>
        <DirectRecordSection detail={detail} record={record} />
      </div>
      {hasResultSection(detail) ? (
        <div id="stage-results" className={`${SECTION_CARD} scroll-mt-24`}>
          <ResultSection detail={detail} />
        </div>
      ) : null}
      <div className={SECTION_CARD}>
        <ContactRecordSection detail={detail} isReadOnly={isReadOnly} />
      </div>
      {role === "DEPUTY" ? null : <ManagerPanel detail={detail} isReadOnly={isReadOnly} />}
    </div>
  );
}

export function CoordinationDetailScreen({ coordinationId }: { coordinationId: number }) {
  const query = useCoordinationDetail(coordinationId);
  return (
    <QueryGate query={query} loadingLabel="조율 정보를 불러오는 중입니다.">
      {(detail) =>
        detail.directRecord ? (
          <DirectRecordBody detail={detail} record={detail.directRecord} />
        ) : (
          <DetailBody detail={detail} />
        )
      }
    </QueryGate>
  );
}

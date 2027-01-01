"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { invalidateSeatPricing } from "@/features/billing/hooks/billing-queries";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { invalidateAssignmentCaches } from "@/shared/session/assignment-caches";
import { authContextQueryKey } from "@/shared/session/auth-context-key";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useWorkFeature } from "@/shared/session/work-features";
import type { MembershipDetailWithIdentity } from "@/lib/api/contracts/member-legal-identity.schema";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SecondaryLink } from "@/shared/components/ui/secondary-link";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { reinstateMembership, revokeMembership, suspendMembership } from "../api/office.api";
import { officeKeys, useMembershipDetail } from "../hooks/office-queries";
import { useUnconfirmedHandover } from "../hooks/use-unconfirmed-handover";
import { useUnconfirmedTransfer } from "../hooks/use-unconfirmed-transfer";
import { useOfficeAuthority } from "../hooks/use-co-owners";
import { StaffAuthorityBlocked } from "./authority-check";
import {
  MEMBERSHIP_STATUS_LABEL,
  MEMBERSHIP_STATUS_TONE,
  REQUEST_SOURCE_LABEL,
  ROLE_LABEL,
  labelOf,
} from "../model/labels";
import { describeOfficeError } from "../model/messages";
import { MemberLegalIdentityCard } from "./member-legal-identity-card";
import { validateReason } from "../model/validation";
import { transferPath } from "../model/work-transfer";
import {
  DetailList,
  MutedNote,
  ReasonDialog,
  StatusBadge,
} from "@/shared/components/feedback/page-parts";
import { WorkHandoverCard } from "./work-handover-card";
import type { HandoverPhase } from "./work-handover-card";

type Dialog = "suspend" | "reinstate" | "revoke" | null;

function MemberDetailBody({ detail }: { detail: MembershipDetailWithIdentity }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const isOwnerTarget = detail.role === "OWNER";
  const isSuspended = detail.status === "SUSPENDED";
  const isApproved = detail.status === "APPROVED";
  const counts = detail.assignedCounts;
  // 정지하거나 내보내면 남은 담당이 대표에게 바로 넘어가므로, 받을 사람은 그 전에만 정할 수 있다.
  const canHandOver = !isOwnerTarget && isApproved && !isReadOnly;
  // 넘어갔는지 모르는 인계. 이때 정지하거나 내보내면 남은 담당이 고른 사람 대신 대표에게 넘어갈 수 있다.
  // 새로고침하거나 화면을 다시 열어도 이어지도록 탭에 기억한 요청을 읽는다.
  const { stored, isAccountUnknown } = useUnconfirmedHandover(detail.membershipId);
  const [phase, setPhase] = useState<HandoverPhase>("idle");
  // 이 화면에서 처음 보내 응답을 기다리는 요청은 아직 미확인으로 알리지 않는다.
  const unconfirmed = phase === "sending" ? null : stored;
  // 업무를 골라 넘기다 결과를 확인하지 못한 요청도 같은 까닭으로 2단계를 잠근다.
  const transferStatus = useWorkFeature("handoverPreview").status;
  const canTransfer = transferStatus === "on" && isApproved;
  const unconfirmedTransfer = useUnconfirmedTransfer(detail.membershipId);
  // 기능이 꺼진 서버에서는 결과를 확인할 화면이 없으므로 잠그지 않는다.
  const hasUnconfirmedTransfer = unconfirmedTransfer !== null && transferStatus !== "off";
  const isLocked =
    stored !== null || isAccountUnknown || hasUnconfirmedTransfer || phase !== "idle";

  async function refreshAll() {
    // 담당 캐시 무효화는 상세 재조회 응답을 기다리지 않고 변경 성공 즉시 함께 시작한다.
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: officeKeys.membershipDetail(detail.membershipId),
      }),
      invalidateAssignmentCaches(queryClient),
      invalidateSeatPricing(queryClient),
    ]);
  }

  function handleError(caught: unknown, fallback: string) {
    setDialog(null);
    setError(describeOfficeError(caught, fallback));
  }

  const suspendMutation = useMutation({
    mutationFn: (reason: string) => suspendMembership(detail.membershipId, reason),
    onSuccess: async () => {
      setDialog(null);
      setNotice("접근을 정지했습니다.");
      await refreshAll();
    },
    onError: (caught) => handleError(caught, "접근을 정지하지 못했습니다. 다시 시도해 주세요."),
  });

  const reinstateMutation = useMutation({
    mutationFn: () => reinstateMembership(detail.membershipId),
    onSuccess: async () => {
      setDialog(null);
      setNotice("접근 정지를 해제했습니다.");
      await refreshAll();
    },
    onError: async (caught) => {
      handleError(caught, "정지를 해제하지 못했습니다. 다시 시도해 주세요.");
      await invalidateSeatPricing(queryClient);
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (reason: string) => revokeMembership(detail.membershipId, reason),
    onSuccess: async () => {
      await refreshAll();
      router.push("/members");
    },
    onError: (caught) => handleError(caught, "내보내지 못했습니다. 다시 시도해 주세요."),
  });

  const handoverNote = (
    <>
      접근을 정지하거나 내보내면 이 구성원이 맡던 진행 고객 {counts.customers}건, 매물{" "}
      {counts.properties}건, 업무 {counts.tasks}건, 계약 {counts.contracts}건의 담당은 대표에게
      넘어갑니다.
      {counts.confirmedVisits > 0
        ? ` 확정된 방문 ${counts.confirmedVisits}건은 대표에게 이미 배정된 다른 방문 일정과 이동 시간까지 겹치면 재조율 필요로 바뀝니다.`
        : ""}
    </>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={detail.displayName}
        description="맡은 업무를 넘긴 뒤 구성원의 접근을 정지하거나 내보냅니다."
        actions={
          <Link
            href="/members"
            className="inline-flex h-9 items-center rounded-control border border-line px-3.5 text-caption text-ink-2 clickable-control"
          >
            목록으로
          </Link>
        }
      />

      {notice ? <FormNotice>{notice}</FormNotice> : null}
      {error ? <FormAlert>{error}</FormAlert> : null}

      <Card title="구성원 정보">
        <DetailList
          items={[
            { label: "역할", value: labelOf(ROLE_LABEL, detail.role) },
            {
              label: "접근 상태",
              value: (
                <StatusBadge
                  tone={MEMBERSHIP_STATUS_TONE[detail.status]}
                  label={MEMBERSHIP_STATUS_LABEL[detail.status]}
                />
              ),
            },
            { label: "참여 경로", value: labelOf(REQUEST_SOURCE_LABEL, detail.requestSource) },
            { label: "과금 대상", value: detail.billable ? "대상" : "아님" },
            {
              label: "승인 시각",
              value: detail.approvedAt ? formatSeoulDateTime(detail.approvedAt) : "-",
            },
          ]}
        />
      </Card>

      <MemberLegalIdentityCard detail={detail} />

      {isOwnerTarget ? null : (
        <Card title="넘어갈 담당 업무">
          <div className="flex flex-col gap-3">
            <DetailList
              items={[
                { label: "진행 고객", value: `${counts.customers}건` },
                { label: "매물", value: `${counts.properties}건` },
                { label: "업무", value: `${counts.tasks}건` },
                { label: "계약", value: `${counts.contracts}건` },
                { label: "확정된 방문", value: `${counts.confirmedVisits}건` },
              ]}
            />
            <MutedNote>{handoverNote}</MutedNote>
          </div>
        </Card>
      )}

      {canTransfer && !isReadOnly ? (
        <Card title="골라서 넘기기">
          <div className="flex flex-col items-start gap-3">
            <MutedNote>
              고객·매물·업무·계약·방문 가운데 몇 건만 골라 넘기거나, 휴가 동안 맡겼다가 돌려받을 수
              있습니다.
            </MutedNote>
            <SecondaryLink href={transferPath(detail.membershipId)} size="sm">
              업무 골라 넘기기
            </SecondaryLink>
          </div>
        </Card>
      ) : null}

      {/* 결과를 모르는 인계가 있으면 그사이 상태가 바뀌어도 다시 확인할 길을 남긴다. */}
      {canHandOver || unconfirmed ? (
        <WorkHandoverCard
          detail={detail}
          unconfirmed={unconfirmed}
          onPhaseChange={setPhase}
          onChanged={refreshAll}
          onConflict={setError}
        />
      ) : null}

      {isOwnerTarget ? (
        <p
          role="status"
          className="rounded-control bg-primary-soft px-4 py-3 text-caption text-ink-2"
        >
          사무소의 대표는 강등하거나 내보낼 수 없습니다. 대표를 바꾸려면 대표 이전을 진행해 주세요.{" "}
          <Link
            href="/members/owner-transfer"
            className="font-semibold text-primary hover:underline"
          >
            대표 이전
          </Link>
        </p>
      ) : null}

      {canHandOver ? (
        <div className="flex flex-col gap-1">
          <h2 className="text-body font-semibold text-ink">2단계. 접근 정지 또는 내보내기</h2>
          <MutedNote>
            휴직처럼 다시 돌아올 사람은 접근 정지를, 퇴사한 사람은 내보내기를 눌러 주세요. 그때까지
            남아 있는 담당은 대표에게 넘어갑니다.
          </MutedNote>
        </div>
      ) : null}

      {unconfirmed ? (
        <p role="status" className="text-caption text-status-danger-text">
          인계 결과를 확인한 뒤에 접근을 정지하거나 내보낼 수 있습니다. 위의 1단계에서 먼저 확인해
          주세요.
        </p>
      ) : null}
      {hasUnconfirmedTransfer ? (
        <p role="status" className="text-caption text-status-danger-text">
          골라서 넘긴 업무의 결과를 확인한 뒤에 접근을 정지하거나 내보낼 수 있습니다.{" "}
          <Link href={transferPath(detail.membershipId)} className="underline clickable-link">
            결과 확인하러 가기
          </Link>
        </p>
      ) : null}
      {isAccountUnknown ? (
        <p role="status" className="text-caption text-status-danger-text">
          결과를 확인하지 못한 인계가 있어 로그인한 계정을 확인하고 있습니다. 확인할 때까지 접근을
          정지하거나 내보낼 수 없습니다.{" "}
          <button
            type="button"
            className="underline clickable-link"
            onClick={() => void queryClient.invalidateQueries({ queryKey: authContextQueryKey })}
          >
            계정 다시 확인
          </button>
        </p>
      ) : null}

      {!isOwnerTarget && !isReadOnly ? (
        <div className="flex flex-wrap gap-3">
          {isApproved ? (
            <Button variant="outlined" disabled={isLocked} onClick={() => setDialog("suspend")}>
              접근 정지
            </Button>
          ) : null}
          {isSuspended ? (
            <Button variant="outlined" onClick={() => setDialog("reinstate")}>
              정지 해제
            </Button>
          ) : null}
          {isApproved || isSuspended ? (
            <Button variant="cancel" disabled={isLocked} onClick={() => setDialog("revoke")}>
              내보내기
            </Button>
          ) : null}
        </div>
      ) : null}

      <ReasonDialog
        isOpen={dialog === "suspend"}
        title="접근 정지"
        description={`정지하면 즉시 사무소 데이터를 볼 수 없습니다. ${counts.confirmedVisits > 0 ? `확정된 방문 ${counts.confirmedVisits}건은 대표에게 이미 배정된 다른 방문 일정과 이동 시간까지 겹치면 재조율 필요로 바뀝니다.` : ""}`}
        confirmLabel="정지"
        isPending={suspendMutation.isPending}
        validate={(value) => validateReason(value)}
        onConfirm={(reason) => suspendMutation.mutate(reason)}
        onClose={() => setDialog(null)}
      />

      <ReasonDialog
        isOpen={dialog === "revoke"}
        title="구성원 내보내기"
        description="내보내기 전에 본인 확인을 한 번 더 합니다. 내보낸 구성원은 사무소 데이터를 볼 수 없습니다."
        confirmLabel="내보내기"
        isPending={revokeMutation.isPending}
        validate={(value) => validateReason(value)}
        onConfirm={(reason) => revokeMutation.mutate(reason)}
        onClose={() => setDialog(null)}
      />

      <ConfirmDialog
        isOpen={dialog === "reinstate"}
        title="접근 정지를 해제하시겠습니까"
        message="해제하면 이 구성원이 다시 사무소 데이터를 볼 수 있습니다."
        confirmLabel="해제"
        isPending={reinstateMutation.isPending}
        onConfirm={() => reinstateMutation.mutate()}
        onCancel={() => setDialog(null)}
      />
    </div>
  );
}

export function MemberDetailScreen({ membershipId }: { membershipId: number }) {
  const { canManageStaff, check } = useOfficeAuthority();
  if (!canManageStaff) return <StaffAuthorityBlocked title="구성원 상세" check={check} />;
  return <MemberDetailLoader membershipId={membershipId} />;
}

function MemberDetailLoader({ membershipId }: { membershipId: number }) {
  const query = useMembershipDetail(membershipId);
  return (
    <QueryGate query={query} loadingLabel="구성원 정보를 불러오는 중입니다.">
      {(detail) => <MemberDetailBody detail={detail} />}
    </QueryGate>
  );
}

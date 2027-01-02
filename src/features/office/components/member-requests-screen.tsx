"use client";
import { useCanOfferWebPurchase } from "@/shared/lib/native-app";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import {
  seatsRequireAdjustment,
  UserSeatCapacity,
} from "@/features/billing/components/user-seat-capacity";
import { invalidateSeatPricing, useSeatCapacity } from "@/features/billing/hooks/billing-queries";
import { useLaunchAvailability } from "@/shared/components/feedback/launch-availability";
import { useState } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { invalidateAssignmentCaches } from "@/shared/session/assignment-caches";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { Button, ButtonLink } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Modal } from "@/shared/components/ui/modal";
import { DataTable } from "@/shared/components/ui/data-table";
import type { PageSize } from "@/shared/components/ui/data-table";
import { PageHeader } from "@/shared/components/ui/page-header";
import { TextField } from "@/shared/components/ui/text-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import {
  approveMembership,
  cancelInvitation,
  inviteMember,
  rejectMembership,
  resendInvitation,
} from "../api/office.api";
import type { OfficeMembershipListWire } from "../api/office.api";
import { officeKeys, useMemberships } from "../hooks/office-queries";
import { REQUEST_SOURCE_LABEL, ROLE_LABEL, labelOf } from "../model/labels";
import {
  INVITE_BLOCKED_COPY,
  describeInviteTargetError,
  describeOfficeError,
  fieldErrorMap,
  isApiCode,
  isApiStatus,
} from "../model/messages";
import { membershipInviteBody, validateInvite, validateReason } from "../model/validation";
import { useOfficeAuthority } from "../hooks/use-co-owners";
import { StaffAuthorityBlocked } from "./authority-check";
import { SentInvitationsCard } from "./sent-invitations-card";
import { MutedNote, ReasonDialog } from "@/shared/components/feedback/page-parts";
import { LegalNoticeBox } from "@/shared/legal-notices/legal-notice-box";
import { STAFF_APPROVE_NOTICE } from "@/shared/legal-notices/notices";
import { legalNoticeQueryKeys } from "@/shared/legal-notices/catalog";
import { isLegalNoticeItemMismatch } from "@/shared/lib/error-copy";
import type { LegalNoticeConfirmationInput } from "@/shared/legal-notices/confirmation-port";
import { useLegalNoticeGate } from "@/shared/legal-notices/use-legal-notice-gate";

type PendingRow = OfficeMembershipListWire["items"][number];
type SentInvitation = {
  membershipId: number;
  /** 보낸 초대 목록이 있는 서버만 준다. 있으면 상대가 받을 수 있는지 알려 주지 않는 접수 응답이다. */
  invitationId?: number;
  expiresAt: string;
};

function InviteForm({
  sentInvitation,
  onSentInvitationChange,
}: {
  sentInvitation: SentInvitation | null;
  onSentInvitationChange: (invitation: SentInvitation | null) => void;
}) {
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const [email, setEmail] = useState("");
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [formError, setFormError] = useState<string>();

  const mutation = useMutation({
    mutationFn: (address: string) => inviteMember(membershipInviteBody(address)),
    onSuccess: async (result) => {
      onSentInvitationChange({
        membershipId: result.membershipId,
        expiresAt: result.expiresAt,
        invitationId: result.invitationId,
      });
      setEmail("");
      await queryClient.invalidateQueries({ queryKey: officeKeys.memberships });
    },
    onError: (caught) => {
      setErrors(isApiStatus(caught, 404) ? {} : fieldErrorMap(caught));
      setFormError(
        isApiStatus(caught, 404)
          ? describeInviteTargetError(caught)
          : isApiCode(caught, "PENDING_MEMBERSHIP_EXISTS")
            ? INVITE_BLOCKED_COPY
            : describeOfficeError(caught, "초대를 보내지 못했습니다. 다시 시도해 주세요."),
      );
    },
  });

  function submit() {
    if (isReadOnly || mutation.isPending) return;
    onSentInvitationChange(null);
    setFormError(undefined);
    const problems = validateInvite({ email });
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    mutation.mutate(email.trim());
  }

  return (
    <Card title="구성원 초대">
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <MutedNote>
          사이로에서 인증한 로그인 이메일로만 초대할 수 있습니다. 카카오 가입 때 입력한 참고
          이메일은 인증한 로그인 이메일과 다를 수 있습니다. 초대는 발송 후 7일 안에 수락해야 하며
          취소하거나 다시 보낼 수 있습니다. 초대받은 분이 수락하면 사무소 대표가 그 분의 이름과
          역할을 볼 수 있습니다.
        </MutedNote>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField
            label="초대할 이메일"
            disabled={isReadOnly || mutation.isPending}
            value={email}
            onValueChange={(next) => {
              setEmail(next);
              setErrors((current) => ({ ...current, email: undefined }));
            }}
            inputMode="email"
            autoComplete="off"
            placeholder="사이로에서 인증한 로그인 이메일"
            error={errors.email}
          />
        </div>
        {sentInvitation ? (
          <FormNotice>
            {sentInvitation.invitationId !== undefined
              ? `초대를 접수했습니다. 상대가 사이로에서 인증한 이메일이면 안내가 가고 ${formatSeoulDateTime(sentInvitation.expiresAt)}까지 수락할 수 있습니다. 받지 못했다고 하면 주소를 확인하거나, 상대에게 사무소를 검색해 참여를 요청해 달라고 알려 주세요.`
              : `초대를 보냈습니다. ${formatSeoulDateTime(sentInvitation.expiresAt)}까지 수락할 수 있습니다.`}
          </FormNotice>
        ) : null}
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        <div>
          <Button type="submit" isLoading={mutation.isPending} disabled={isReadOnly}>
            초대 보내기
          </Button>
        </div>
      </form>
    </Card>
  );
}

/**
 * ⑤ 직원 승인 안내. 승인 버튼을 누르면 이 대화상자가 열리고 안내를 확인해야 승인할 수 있다.
 * 서버는 이 사무소에서 처음 승인할 때만 확인을 요구하고 이미 확인한 뒤에는 본문 없이도 받지만, 화면은
 * 승인할 때마다 안내를 보이고 확인 값을 함께 보낸다(서버는 같은 버전이면 기존 기록을 그대로 둔다).
 * 대화상자는 열 때마다 새로 마운트되어 확인 상태가 이어지지 않는다.
 */
function ApproveMemberDialog({
  row,
  onConfirm,
  onCancel,
}: {
  row: PendingRow;
  onConfirm: (confirmation: LegalNoticeConfirmationInput | undefined) => void;
  onCancel: () => void;
}) {
  const noticeGate = useLegalNoticeGate(STAFF_APPROVE_NOTICE);

  function confirm() {
    if (!noticeGate.canProceed) return;
    onConfirm(noticeGate.requireConfirmation());
  }

  return (
    <Modal
      isOpen
      title={`${row.displayName}님의 참여를 승인합니다.`}
      size="form"
      onClose={onCancel}
      footer={
        <>
          <Button variant="cancel" onClick={onCancel}>
            취소
          </Button>
          <Button disabled={!noticeGate.canProceed} onClick={confirm}>
            승인
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <LegalNoticeBox {...noticeGate.boxProps} />
      </div>
    </Modal>
  );
}

function PendingTable({
  admissionsOpen,
  onInvitationChanged,
}: {
  admissionsOpen: boolean;
  onInvitationChanged: (id: number) => void;
}) {
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<PageSize>(25);
  const query = useMemberships({ status: "PENDING", page: page - 1, size });
  const capacity = useSeatCapacity();
  const seatLimitReached = seatsRequireAdjustment(capacity.data);
  const [rejecting, setRejecting] = useState<PendingRow | null>(null);
  const [approving, setApproving] = useState<PendingRow | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  async function refresh() {
    await Promise.all([
      invalidateAssignmentCaches(queryClient),
      invalidateSeatPricing(queryClient),
    ]);
  }

  const approve = useMutation({
    mutationFn: ({
      id,
      confirmation,
    }: {
      id: number;
      confirmation: LegalNoticeConfirmationInput | undefined;
    }) => approveMembership(id, confirmation),
    onMutate: ({ id }) => setBusyId(id),
    onSuccess: async (_, { id }) => {
      onInvitationChanged(id);
      setNotice("참여를 승인했습니다.");
      await refresh();
    },
    onError: async (caught) => {
      // 안내 문구가 바뀌었다고 답하면 다음 승인 대화상자가 최신 문구를 받도록 카탈로그를 다시 받게 한다.
      if (isApiCode(caught, "LEGAL_NOTICE_STALE") || isLegalNoticeItemMismatch(caught)) {
        void queryClient.invalidateQueries({ queryKey: legalNoticeQueryKeys.catalog });
      }
      setError(describeOfficeError(caught, "승인하지 못했습니다. 다시 시도해 주세요."));
      await refresh();
    },
    onSettled: () => setBusyId(null),
  });

  const reject = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) => rejectMembership(id, reason),
    onSuccess: async (_, { id }) => {
      onInvitationChanged(id);
      setRejecting(null);
      setNotice("참여 요청을 거절했습니다.");
      await refresh();
    },
    onError: async (caught) => {
      setRejecting(null);
      setError(describeOfficeError(caught, "거절하지 못했습니다. 다시 시도해 주세요."));
      await refresh();
    },
  });

  const cancel = useMutation({
    mutationFn: (id: number) => cancelInvitation(id),
    onMutate: (id) => setBusyId(id),
    onSuccess: async (_, id) => {
      onInvitationChanged(id);
      setNotice("초대를 취소했습니다.");
      await refresh();
    },
    onError: async (caught) => {
      setError(describeOfficeError(caught, "초대를 취소하지 못했습니다. 다시 시도해 주세요."));
      await refresh();
    },
    onSettled: () => setBusyId(null),
  });

  const resend = useMutation({
    mutationFn: (id: number) => resendInvitation(id),
    onMutate: (id) => setBusyId(id),
    onSuccess: async (result, id) => {
      onInvitationChanged(id);
      setNotice(
        `초대를 다시 보냈습니다. ${formatSeoulDateTime(result.expiresAt)}까지 수락할 수 있습니다.`,
      );
      await refresh();
    },
    onError: (caught) =>
      setError(describeOfficeError(caught, "초대를 다시 보내지 못했습니다. 다시 시도해 주세요.")),
    onSettled: () => setBusyId(null),
  });

  return (
    <div className="flex flex-col gap-4">
      {notice ? <FormNotice>{notice}</FormNotice> : null}
      {error ? <FormAlert>{error}</FormAlert> : null}
      <DataTable
        caption="승인 대기 목록"
        rows={query.data?.items ?? []}
        getRowId={(row) => String(row.membershipId)}
        totalCount={query.data?.totalElements ?? 0}
        page={page}
        pageSize={size}
        onPageChange={setPage}
        onPageSizeChange={(next) => {
          setSize(next);
          setPage(1);
        }}
        isLoading={query.isPending}
        errorMessage={query.isError ? "승인 대기 목록을 불러오지 못했습니다." : undefined}
        onRetry={() => void query.refetch()}
        emptyMessage="승인을 기다리는 참여 요청이나 초대가 없습니다."
        columns={[
          { key: "name", header: "이름", render: (row) => row.displayName },
          { key: "role", header: "역할", render: (row) => labelOf(ROLE_LABEL, row.role) },
          {
            key: "source",
            header: "경로",
            render: (row) => labelOf(REQUEST_SOURCE_LABEL, row.requestSource),
          },
          {
            key: "expires",
            header: "만료 시각",
            render: (row) => (row.expiresAt ? formatSeoulDateTime(row.expiresAt) : "-"),
          },
          {
            key: "actions",
            header: "처리",
            render: (row) => {
              const isInvite = row.requestSource === "INVITE";
              const waitingAcceptance = isInvite && !row.invitationAcceptedAt;
              const busy = busyId === row.membershipId;
              return (
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={
                      isReadOnly || waitingAcceptance || seatLimitReached || !admissionsOpen
                    }
                    isLoading={busy && approve.isPending}
                    aria-label={`${row.displayName} 승인`}
                    onClick={() => {
                      setError(undefined);
                      setNotice(undefined);
                      setApproving(row);
                    }}
                  >
                    승인
                  </Button>
                  <Button
                    size="sm"
                    variant="cancel"
                    disabled={isReadOnly || waitingAcceptance}
                    aria-label={`${row.displayName} 거절`}
                    onClick={() => {
                      setError(undefined);
                      setNotice(undefined);
                      setRejecting(row);
                    }}
                  >
                    거절
                  </Button>
                  {isInvite ? (
                    <>
                      <Button
                        size="sm"
                        variant="outlined"
                        disabled={isReadOnly || !admissionsOpen}
                        isLoading={busy && resend.isPending}
                        aria-label={`${row.displayName} 초대 재발송`}
                        onClick={() => {
                          setError(undefined);
                          setNotice(undefined);
                          resend.mutate(row.membershipId);
                        }}
                      >
                        재발송
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={isReadOnly}
                        isLoading={busy && cancel.isPending}
                        aria-label={`${row.displayName} 초대 취소`}
                        onClick={() => {
                          setError(undefined);
                          setNotice(undefined);
                          cancel.mutate(row.membershipId);
                        }}
                      >
                        초대 취소
                      </Button>
                    </>
                  ) : null}
                </div>
              );
            },
          },
        ]}
      />
      {approving ? (
        <ApproveMemberDialog
          key={approving.membershipId}
          row={approving}
          onCancel={() => setApproving(null)}
          onConfirm={(confirmation) => {
            approve.mutate({ id: approving.membershipId, confirmation });
            setApproving(null);
          }}
        />
      ) : null}
      <ReasonDialog
        isOpen={rejecting !== null}
        title="참여 요청 거절"
        description={rejecting ? `${rejecting.displayName}님의 참여 요청을 거절합니다.` : undefined}
        label="거절 사유"
        confirmLabel="거절"
        isPending={reject.isPending}
        validate={(value) => validateReason(value, "거절 사유")}
        onConfirm={(reason) => rejecting && reject.mutate({ id: rejecting.membershipId, reason })}
        onClose={() => setRejecting(null)}
      />
    </div>
  );
}

export function MemberRequestsScreen() {
  const purchase = useCanOfferWebPurchase();
  const { role, context, isReadOnly } = useOfficeAccess();
  const { canManageStaff, check } = useOfficeAuthority();
  const launch = useLaunchAvailability();
  const beforePayment = context.accessCondition === "VERIFIED_UNPAID";
  const admissionsOpen = !launch.isError && launch.data?.officeAdmission === true;
  const [sentInvitation, setSentInvitation] = useState<SentInvitation | null>(null);

  function clearSentInvitation(id: number) {
    setSentInvitation((current) => (current?.membershipId === id ? null : current));
  }

  if (!canManageStaff) return <StaffAuthorityBlocked title="참여 요청·초대" check={check} />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="참여 요청·초대"
        description="구성원을 초대하고 참여 요청을 승인하거나 거절합니다."
        actions={
          <Link
            href="/members"
            className="inline-flex h-9 items-center rounded-control border border-line px-3.5 text-caption text-ink-2 clickable-control"
          >
            구성원 목록
          </Link>
        }
      />
      <MutedNote>
        가입 신청은 요청 후 30일, 초대는 발송 후 7일까지 유효하며 재발송하면 만료일이 7일로 다시
        계산됩니다. 초대는 대상자가 수락하기 전에는 승인할 수 없습니다.
      </MutedNote>
      {beforePayment ? (
        <div className="flex flex-col items-start gap-3">
          <MutedNote>
            {purchase
              ? "대표를 포함한 승인 인원에 맞춰 요금제를 선택해 주세요. 최대 인원은 개인 1명, 프로 3명, 비즈니스 5명입니다. 결제 전에는 직원도 업무 화면을 사용할 수 없습니다."
              : "구독을 시작하기 전에는 직원도 업무 화면을 사용할 수 없습니다."}
          </MutedNote>
          <ButtonLink href="/billing" variant="submit" size="form">
            {purchase ? "구독·결제 시작" : "구독 현황 확인"}
          </ButtonLink>
        </div>
      ) : null}
      {role === "OWNER" ? <UserSeatCapacity /> : null}
      {admissionsOpen ? (
        <InviteForm sentInvitation={sentInvitation} onSentInvitationChange={setSentInvitation} />
      ) : (
        <FormNotice>
          {launch.isPending
            ? "신규 초대와 승인 가능 상태를 확인하고 있습니다."
            : "현재 신규 초대와 참여 승인을 진행할 수 없습니다. 기존 요청은 계속 확인할 수 있습니다."}
        </FormNotice>
      )}
      <SentInvitationsCard
        isReadOnly={isReadOnly}
        canInvite={admissionsOpen}
        onCancelled={(id) =>
          setSentInvitation((current) => (current?.invitationId === id ? null : current))
        }
      />
      <Card title="승인 대기">
        <PendingTable admissionsOpen={admissionsOpen} onInvitationChanged={clearSentInvitation} />
      </Card>
    </div>
  );
}

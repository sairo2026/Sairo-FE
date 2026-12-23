"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import {
  seatsRequireAdjustment,
  UserSeatCapacity,
} from "@/features/billing/components/user-seat-capacity";
import { billingKeys, useSeatCapacity } from "@/features/billing/hooks/billing-queries";
import { useLaunchAvailability } from "@/shared/components/feedback/launch-availability";
import { useState } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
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
import { QUALIFICATION_LABEL, REQUEST_SOURCE_LABEL, ROLE_LABEL, labelOf } from "../model/labels";
import {
  INVITE_TARGET_NOT_FOUND_COPY,
  describeOfficeError,
  fieldErrorMap,
  isApiStatus,
} from "../model/messages";
import { validateInvite, validateReason } from "../model/validation";
import { MutedNote, ReasonDialog } from "@/shared/components/feedback/page-parts";

type PendingRow = OfficeMembershipListWire["items"][number];
type SentInvitation = { membershipId: number; expiresAt: string };

function yesNo(value: boolean | null | undefined) {
  if (value === null || value === undefined) return "-";
  return value ? "확인" : "미확인";
}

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
    // 직원의 자격 구분은 초대를 받은 사람이 수락할 때 자격증 번호 유무로 정해진다.
    mutationFn: () => inviteMember({ email: email.trim() }),
    onSuccess: async (result) => {
      onSentInvitationChange({ membershipId: result.membershipId, expiresAt: result.expiresAt });
      setEmail("");
      await queryClient.invalidateQueries({ queryKey: officeKeys.memberships });
    },
    onError: (caught) => {
      setErrors(fieldErrorMap(caught));
      setFormError(
        isApiStatus(caught, 404)
          ? INVITE_TARGET_NOT_FOUND_COPY
          : describeOfficeError(caught, "초대를 보내지 못했습니다. 다시 시도해 주세요."),
      );
    },
  });

  function submit() {
    onSentInvitationChange(null);
    setFormError(undefined);
    const problems = validateInvite({ email });
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    mutation.mutate();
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
          사이로에 가입한 이메일만 초대할 수 있습니다. 초대는 발송 후 7일 안에 수락해야 하며
          취소하거나 다시 보낼 수 있습니다. 초대받은 분은 수락할 때 공인중개사 자격증 보유 여부를
          답하고, 수락하면 사무소 대표가 그 분의 이름과 역할, 자격번호 입력 여부를 볼 수 있습니다.
        </MutedNote>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField
            label="초대할 이메일"
            value={email}
            onValueChange={(next) => {
              setEmail(next);
              setErrors((current) => ({ ...current, email: undefined }));
            }}
            inputMode="email"
            placeholder="email@email.com"
            error={errors.email}
          />
        </div>
        {sentInvitation ? (
          <FormNotice>
            초대를 보냈습니다. {formatSeoulDateTime(sentInvitation.expiresAt)}까지 수락할 수
            있습니다.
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
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: officeKeys.memberships }),
      queryClient.invalidateQueries({ queryKey: billingKeys.seatCapacity }),
    ]);
  }

  const approve = useMutation({
    mutationFn: (id: number) => approveMembership(id),
    onMutate: (id) => setBusyId(id),
    onSuccess: async (_, id) => {
      onInvitationChanged(id);
      setNotice("참여를 승인했습니다.");
      await refresh();
    },
    onError: async (caught) => {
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
            key: "qualificationType",
            header: "자격 구분",
            // 초대 응답의 역할은 수락 전 임시 값이라, 수락하기 전에는 자격 구분을 단정하지 않는다.
            render: (row) =>
              row.requestSource === "INVITE" && !row.invitationAcceptedAt
                ? "수락 후 확인"
                : labelOf(QUALIFICATION_LABEL, row.role),
          },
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
            key: "qualification",
            header: "자격번호",
            render: (row) => row.qualificationNumber ?? "-",
          },
          {
            key: "employment",
            header: "고용신고",
            render: (row) => yesNo(row.employmentReportConfirmed),
          },
          { key: "training", header: "교육 이수", render: (row) => yesNo(row.trainingConfirmed) },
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
                      approve.mutate(row.membershipId);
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
  const { role, context } = useOfficeAccess();
  const launch = useLaunchAvailability();
  const beforePayment = context.accessCondition === "VERIFIED_UNPAID";
  const admissionsOpen = !launch.isError && launch.data?.officeAdmission === true;
  const [sentInvitation, setSentInvitation] = useState<SentInvitation | null>(null);

  function clearSentInvitation(id: number) {
    setSentInvitation((current) => (current?.membershipId === id ? null : current));
  }

  if (role !== "OWNER") return <ErrorScreen kind="forbidden" />;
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
        <MutedNote>
          결제 전에는 승인 인원이 제한되지 않지만, 요금제를 고를 때 대표를 포함한 승인 인원이 요금제
          인원(개인 1명, 프로 3명, 비즈니스 5명) 이하여야 합니다. 승인한 인원에 맞는 요금제를 선택해
          주세요. 결제 전에는 직원도 업무 화면을 사용할 수 없습니다.
        </MutedNote>
      ) : null}
      <UserSeatCapacity />
      {admissionsOpen ? (
        <InviteForm sentInvitation={sentInvitation} onSentInvitationChange={setSentInvitation} />
      ) : (
        <FormNotice>
          {launch.isPending
            ? "신규 초대와 승인 가능 상태를 확인하고 있습니다."
            : "현재 신규 초대와 참여 승인을 진행할 수 없습니다. 기존 요청은 계속 확인할 수 있습니다."}
        </FormNotice>
      )}
      <Card title="승인 대기">
        <PendingTable admissionsOpen={admissionsOpen} onInvitationChanged={clearSentInvitation} />
      </Card>
    </div>
  );
}

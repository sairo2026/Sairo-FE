"use client";

import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { MutedNote } from "@/shared/components/feedback/page-parts";
import { Badge } from "@/shared/components/ui/badge";
import type { BadgeTone } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { isWriteOutcomeUnknown, withWriteReference } from "@/shared/lib/write-outcome";
import { inviteMember } from "../api/office.api";
import { cancelSentInvitation, listInvitations } from "../api/office-extra.api";
import type { SentInvitationItem } from "../api/office-extra.api";
import { officeKeys } from "../hooks/office-queries";
import { ROLE_LABEL, labelOf } from "../model/labels";
import { describeOfficeError } from "../model/messages";
import { membershipInviteBody } from "../model/validation";

const STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  SENT: { label: "수락 전", tone: "blue" },
  ACCEPTED: { label: "수락함", tone: "green" },
  CANCELLED: { label: "취소됨", tone: "gray" },
  EXPIRED: { label: "기한 지남", tone: "gray" },
};

/** 두 요청 모두 다시 보내도 결과가 같다. 결과를 모르면 최신 목록을 보고 다시 누르게 한다. */
function describeFailure(error: unknown, fallback: string): string {
  return isWriteOutcomeUnknown(error)
    ? withWriteReference(
        "처리되었는지 확인하지 못했습니다. 목록의 최신 상태를 확인하고, 바뀌지 않았다면 다시 눌러 주세요.",
        error,
      )
    : describeOfficeError(error, fallback);
}

/** 대표가 적은 주소와 진행 상태만 보여 준다. 상대가 가입했는지는 서버도 화면도 알려 주지 않는다. */
export function SentInvitationsCard({
  isReadOnly,
  canInvite,
  onCancelled,
}: {
  isReadOnly: boolean;
  canInvite: boolean;
  onCancelled: (invitationId: number) => void;
}) {
  const queryClient = useQueryClient();
  const [target, setTarget] = useState<SentInvitationItem | null>(null);
  const query = useInfiniteQuery({
    // 초대를 보내거나 취소한 뒤 구성원 목록과 함께 새로 고친다.
    queryKey: [...officeKeys.memberships, "invitations"],
    queryFn: ({ pageParam, signal }) => listInvitations(pageParam, signal),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last?.nextBeforeId ?? null,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: officeKeys.memberships });
  const cancel = useMutation({
    retry: false,
    mutationFn: (item: SentInvitationItem) => cancelSentInvitation(item.invitationId),
    onSuccess: (item) => onCancelled(item.invitationId),
    onSettled: async () => {
      setTarget(null);
      await refresh();
    },
  });
  const resend = useMutation({
    retry: false,
    mutationFn: (item: SentInvitationItem) => inviteMember(membershipInviteBody(item.email)),
    onSettled: refresh,
  });
  if (query.isPending || query.data?.pages[0] === null) return null;
  const items = query.data?.pages.flatMap((page) => page?.items ?? []) ?? [];
  return (
    <Card title="보낸 초대">
      <div className="flex flex-col gap-4">
        <MutedNote>
          상대가 가입했는지는 표시하지 않습니다. 기한이 지난 초대는 30일 뒤 목록에서 사라집니다.
        </MutedNote>
        {cancel.isSuccess ? <FormNotice>초대를 취소했습니다.</FormNotice> : null}
        {cancel.isError ? (
          <FormAlert>{describeFailure(cancel.error, "초대를 취소하지 못했습니다.")}</FormAlert>
        ) : null}
        {resend.isSuccess ? (
          <FormNotice>
            {resend.variables.email} 초대를 다시 접수했습니다.{" "}
            {formatSeoulDateTime(resend.data.expiresAt)}까지 수락할 수 있습니다.
          </FormNotice>
        ) : null}
        {resend.isError ? (
          <FormAlert>{describeFailure(resend.error, "초대를 다시 보내지 못했습니다.")}</FormAlert>
        ) : null}
        {query.isError ? (
          <div className="flex flex-col items-start gap-2">
            <FormAlert>
              {describeOfficeError(query.error, "보낸 초대를 불러오지 못했습니다.")}
            </FormAlert>
            <Button variant="neutral" size="sm" onClick={() => void query.refetch()}>
              보낸 초대 다시 불러오기
            </Button>
          </div>
        ) : items.length === 0 ? (
          <EmptyState title="보낸 초대가 없습니다." />
        ) : (
          <ul aria-label="보낸 초대 목록" className="flex flex-col">
            {items.map((item) => {
              const status = STATUS[item.status];
              return (
                <li
                  key={item.invitationId}
                  className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3"
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2 text-body font-semibold text-ink">
                      <span className="min-w-0 break-all">{item.email}</span>
                      <Badge tone={status?.tone ?? "gray"} statusGroup={null}>
                        {status?.label ?? "확인 필요"}
                      </Badge>
                    </span>
                    <span className="text-caption text-ink-2">
                      {labelOf(ROLE_LABEL, item.role)} · 보낸 시각{" "}
                      {formatSeoulDateTime(item.requestedAt)}
                      {item.status === "SENT"
                        ? ` · ${formatSeoulDateTime(item.expiresAt)}까지 수락 가능`
                        : ""}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {item.status === "SENT" || item.status === "EXPIRED" ? (
                      <Button
                        variant="outlined"
                        size="sm"
                        disabled={isReadOnly || !canInvite}
                        isLoading={
                          resend.isPending && resend.variables.invitationId === item.invitationId
                        }
                        aria-label={`${item.email} 초대 다시 보내기`}
                        onClick={() => {
                          cancel.reset();
                          resend.mutate(item);
                        }}
                      >
                        다시 보내기
                      </Button>
                    ) : null}
                    {item.status === "SENT" ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={isReadOnly}
                        aria-label={`${item.email} 초대 취소`}
                        onClick={() => {
                          cancel.reset();
                          resend.reset();
                          setTarget(item);
                        }}
                      >
                        초대 취소
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {query.hasNextPage ? (
          <Button
            variant="ghost"
            size="sm"
            className="self-center"
            isLoading={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            이전 초대 더 보기
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        isOpen={target !== null}
        title="초대 취소"
        message={`${target?.email ?? ""}로 보낸 초대를 취소합니다. 취소한 초대는 수락할 수 없습니다.`}
        confirmLabel="초대 취소"
        cancelLabel="닫기"
        isPending={cancel.isPending}
        onConfirm={() => {
          if (target) cancel.mutate(target);
        }}
        onCancel={() => setTarget(null)}
      />
    </Card>
  );
}

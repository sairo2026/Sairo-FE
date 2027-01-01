"use client";
import { useCanOfferWebPurchase } from "@/shared/lib/native-app";

import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Button, ButtonLink } from "@/shared/components/ui/button";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import type { OfficeRegistrationStatusResponse } from "@/lib/api/contracts/office.schema";
import { cancelRegistration, startReapplication } from "../api/office.api";
import { useLatestRegistration, useRefreshOfficeState } from "../hooks/office-queries";
import { REGISTRATION_STATUS_LABEL, REGISTRATION_STATUS_TONE } from "../model/labels";
import { REVIEW_STATUS_COPY } from "../model/legal-copy";
import { describeOfficeError } from "../model/messages";
import {
  ButtonRow,
  DetailList,
  FlowFrame,
  MutedNote,
  StatusBadge,
} from "@/shared/components/feedback/page-parts";
import { AccountNotifications, useAccountNotifications } from "./account-notifications";

const REVIEW_TARGET_NOTE = REVIEW_STATUS_COPY.pending;
/** 가장 많이 묻는 예상 소요 시간까지 두 문장을 보이고 나머지는 자세히 보기로 접는다. */
const REVIEW_SENTENCES = REVIEW_TARGET_NOTE.split(/(?<=\.)\s+/);
const REVIEW_SUMMARY = REVIEW_SENTENCES.slice(0, 2).join(" ");
const REVIEW_DETAIL = REVIEW_SENTENCES.slice(2).join(" ");
// 화면이 스스로 바뀌는 것만 약속한다.
const RESULT_NOTE =
  "심사 결과는 이 화면에 표시됩니다. 열어 두면 자동으로 바뀌고, 나중에 다시 접속해도 확인할 수 있습니다.";
// 본인 알림을 주지 않는 서버는 승인·보완·반려 때 메일이나 알림도 보내지 않는다.
const NO_ALERT_NOTE = "따로 알림을 보내지는 않습니다.";
const REREVIEW_NOTE =
  "인증 완료 뒤에도 핵심 정보가 바뀌거나 허위 확인이 드러나면 재심사하거나 인증이 회수될 수 있습니다.";

const CANCELLABLE = ["DRAFT", "PENDING_REVIEW", "SUPPLEMENT_REQUESTED"];

/**
 * 심사 안내는 예상 소요 시간까지 보이고 나머지는 '심사 안내 자세히 보기'에 접는다(규칙 1.1). 내용은 지우지 않는다.
 * 작성 중·보완 요청 상태에서는 '서류를 확인하고 있습니다'가 화면 제목·안내와 어긋나므로 요약 문장을 빼고 전체를 접어 둔다.
 */
function ReviewTargetNote({
  extra,
  isSummaryShown = true,
}: {
  extra?: string;
  isSummaryShown?: boolean;
}) {
  return (
    <>
      {isSummaryShown ? <MutedNote>{REVIEW_SUMMARY}</MutedNote> : null}
      <details className="text-caption text-ink-2">
        <summary className="w-fit cursor-pointer rounded-sm font-semibold text-primary clickable-link focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          심사 안내 자세히 보기
        </summary>
        <div className="mt-2 flex flex-col gap-2">
          <p>{isSummaryShown ? REVIEW_DETAIL : REVIEW_TARGET_NOTE}</p>
          {extra ? <p>{extra}</p> : null}
        </div>
      </details>
    </>
  );
}

function evidenceHref(registrationId: number) {
  return `/office/register/evidence?registrationId=${registrationId}`;
}

function StatusBody({ registration }: { registration: OfficeRegistrationStatusResponse }) {
  const router = useRouter();
  const purchase = useCanOfferWebPurchase();
  const { role } = useOfficeAccess();
  const refresh = useRefreshOfficeState();
  const accountNotifications = useAccountNotifications();
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const cancelMutation = useMutation({
    mutationFn: () => cancelRegistration(registration.registrationId),
    onSuccess: async () => {
      setConfirmingCancel(false);
      setNotice("신청을 철회했습니다.");
      await refresh();
    },
    onError: (caught) => {
      setConfirmingCancel(false);
      setError(describeOfficeError(caught, "신청을 철회하지 못했습니다. 다시 시도해 주세요."));
    },
  });

  const reapplyMutation = useMutation({
    mutationFn: () => startReapplication(registration.registrationId),
    onSuccess: async () => {
      await refresh();
      router.push("/office/start");
    },
    onError: (caught) =>
      setError(describeOfficeError(caught, "재신청을 시작하지 못했습니다. 다시 시도해 주세요.")),
  });

  const status = registration.status;
  const details: Array<{ label: string; value: string }> = [];
  if (status === "SUPPLEMENT_REQUESTED") {
    if (registration.supplementReason) {
      details.push({ label: "보완 사유", value: registration.supplementReason });
    }
    if (registration.supplementDueAt) {
      details.push({
        label: "보완 기한",
        value: formatSeoulDateTime(registration.supplementDueAt),
      });
    }
  }
  if (status === "REJECTED" && registration.rejectionReason) {
    details.push({ label: "반려 사유", value: registration.rejectionReason });
  }
  if (status === "REVOKED") {
    if (registration.revocationReason) {
      details.push({ label: "회수 사유", value: registration.revocationReason });
    }
    if (registration.revokedAt) {
      details.push({ label: "회수 시각", value: formatSeoulDateTime(registration.revokedAt) });
    }
  }

  const headline: Record<typeof status, string> = {
    DRAFT: "신규 사무소 신청을 작성 중입니다.",
    PENDING_REVIEW: "서류를 확인하고 있습니다.",
    SUPPLEMENT_REQUESTED: REVIEW_STATUS_COPY.supplement,
    APPROVED: REVIEW_STATUS_COPY.approved,
    REJECTED: REVIEW_STATUS_COPY.rejected,
    REVOKED: REVIEW_STATUS_COPY.revoked,
    CANCELLED: "신청을 철회했습니다.",
  };

  const isRejectedOpen = status === "REJECTED" && registration.resolved !== true;

  const cancelDialog = (
    <ConfirmDialog
      isOpen={confirmingCancel}
      title="신청을 철회하시겠습니까"
      message="철회하면 지금까지 올린 서류로는 심사를 이어갈 수 없고 새로 신청해야 합니다."
      confirmLabel="철회"
      isPending={cancelMutation.isPending}
      onConfirm={() => cancelMutation.mutate()}
      onCancel={() => setConfirmingCancel(false)}
    />
  );

  if (status === "PENDING_REVIEW") {
    return (
      <div className="flex flex-col items-start gap-8">
        <div className="flex flex-col gap-3 text-left">
          <ReviewTargetNote extra={REREVIEW_NOTE} />
          <MutedNote>
            {accountNotifications.data === null ? `${RESULT_NOTE} ${NO_ALERT_NOTE}` : RESULT_NOTE}
          </MutedNote>
          {purchase ? (
            <MutedNote>
              심사 승인 후 구독·결제에서 요금제와 그때 신청할 수 있는 혜택을 확인할 수 있습니다.
            </MutedNote>
          ) : null}
          {notice ? <FormNotice>{notice}</FormNotice> : null}
          {error ? <FormAlert>{error}</FormAlert> : null}
        </div>
        <ButtonRow>
          <Button onClick={() => router.push("/access")}>확인</Button>
          <Button variant="ghost" onClick={() => setConfirmingCancel(true)}>
            신청 철회
          </Button>
        </ButtonRow>
        {cancelDialog}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge
          tone={REGISTRATION_STATUS_TONE[status]}
          label={REGISTRATION_STATUS_LABEL[status]}
        />
        <p className="text-body font-semibold text-ink">{headline[status]}</p>
      </div>

      {details.length > 0 ? <DetailList items={details} /> : null}

      {status === "DRAFT" ? (
        <MutedNote>증빙을 제출하면 심사가 시작됩니다. 이어서 증빙을 올려 주세요.</MutedNote>
      ) : null}
      {status === "SUPPLEMENT_REQUESTED" ? (
        <MutedNote>안내된 서류를 다시 올리면 심사가 이어집니다.</MutedNote>
      ) : null}
      {status === "REJECTED" ? <MutedNote>{REVIEW_STATUS_COPY.rejectedTail}</MutedNote> : null}
      {status === "REVOKED" ? <MutedNote>{REVIEW_STATUS_COPY.revokedTail}</MutedNote> : null}
      {status === "DRAFT" || status === "SUPPLEMENT_REQUESTED" ? (
        <ReviewTargetNote isSummaryShown={false} />
      ) : null}
      {status === "APPROVED" ? (
        <>
          <MutedNote>{REREVIEW_NOTE}</MutedNote>
          {role === "OWNER" && purchase ? (
            <MutedNote>
              구독·결제에서 사무소 인원에 맞는 요금제와 출시 혜택을 확인해 주세요.
            </MutedNote>
          ) : null}
        </>
      ) : null}

      {notice ? <FormNotice>{notice}</FormNotice> : null}
      {error ? <FormAlert>{error}</FormAlert> : null}

      <ButtonRow>
        {status === "DRAFT" ? (
          <Button onClick={() => router.push(evidenceHref(registration.registrationId))}>
            증빙 업로드 이어가기
          </Button>
        ) : null}
        {status === "SUPPLEMENT_REQUESTED" ? (
          <Button onClick={() => router.push(evidenceHref(registration.registrationId))}>
            보완 서류 재제출
          </Button>
        ) : null}
        {isRejectedOpen ? (
          <Button isLoading={reapplyMutation.isPending} onClick={() => reapplyMutation.mutate()}>
            재신청 시작
          </Button>
        ) : null}
        {status === "REVOKED" || status === "CANCELLED" ? (
          <Button onClick={() => router.push("/office/start")}>새 신청 시작</Button>
        ) : null}
        {status === "APPROVED" && role === "OWNER" ? (
          <>
            <ButtonLink href="/billing" variant="submit" size="form">
              {purchase ? "구독·결제 시작" : "구독 현황 확인"}
            </ButtonLink>
            <ButtonLink href="/members/requests" variant="ghost" size="form">
              직원 초대·참여 승인
            </ButtonLink>
          </>
        ) : null}
        {status === "APPROVED" && role !== "OWNER" ? (
          <ButtonLink href="/access">이용 상태 확인</ButtonLink>
        ) : null}
        {CANCELLABLE.includes(status) ? (
          <Button variant="cancel" onClick={() => setConfirmingCancel(true)}>
            신청 철회
          </Button>
        ) : null}
      </ButtonRow>

      {cancelDialog}
    </div>
  );
}

export function OfficeReviewScreen() {
  const query = useLatestRegistration();
  const isPendingReview = query.data?.status === "PENDING_REVIEW";
  return (
    <FlowFrame
      title={isPendingReview ? "신규 사무소 등록 심사 진행 중입니다." : "사무소 인증 심사 상태"}
    >
      <QueryGate query={query} loadingLabel="심사 상태를 불러오는 중입니다.">
        {(registration) =>
          registration === null ? (
            <div className="flex flex-col gap-4">
              <p className="text-body text-ink-2">진행 중인 사무소 인증 신청이 없습니다.</p>
              <div>
                <ButtonLink href="/office/start" variant="outlined">
                  사무소 생성/참여 선택으로 이동
                </ButtonLink>
              </div>
            </div>
          ) : (
            <StatusBody registration={registration} />
          )
        }
      </QueryGate>
      <AccountNotifications />
    </FlowFrame>
  );
}

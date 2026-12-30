"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { HANDOVER_KINDS } from "@/lib/api/contracts/member-handover.schema";
import type {
  HandoverKind,
  WorkHandoverRequest,
  WorkHandoverResponse,
} from "@/lib/api/contracts/member-handover.schema";
import type { MembershipDetailResponse } from "@/lib/api/contracts/office.schema";
import { ApiError, createRequestId } from "@/shared/api/client";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { MutedNote } from "@/shared/components/feedback/page-parts";
import { describeWait } from "@/shared/components/feedback/wait-button";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { Checkbox } from "@/shared/components/ui/select-field";
import { isFreshQuery } from "@/shared/lib/query-fresh";
import {
  blockHeldKeyRepeat,
  isDecidedRejection,
  isWriteOutcomeUnknown,
  withWriteReference,
} from "@/shared/lib/write-outcome";
import { useAllApprovedMemberships } from "@/shared/session/assignable-members";
import { authContextQueryKey } from "@/shared/session/auth-context-key";
import {
  readConfirmedSessionPrincipal,
  readTabPrincipalEpoch,
} from "@/shared/session/session-principal";
import type { SessionPrincipal } from "@/shared/session/session-principal";
import {
  HANDOVER_KEY_TTL_MS,
  forgetUnconfirmedHandover,
  rememberUnconfirmedHandover,
} from "@/shared/session/unconfirmed-handover";
import type { UnconfirmedHandover } from "@/shared/session/unconfirmed-handover";
import { countHandoverTasks, fetchMembershipDetail, handOverWork } from "../api/office.api";
import { useHandoverTaskCount } from "../hooks/office-queries";
import { describeOfficeError, isApiCode, isApiStatus } from "../model/messages";

const KIND_LABEL: Record<HandoverKind, string> = {
  CUSTOMER: "진행 고객",
  PROPERTY: "매물",
  TASK: "업무",
};

/** sending은 처음 보내는 중, rechecking은 결과를 모르는 요청을 다시 확인하는 중이다. */
export type HandoverPhase = "idle" | "sending" | "rechecking";

/** 남은 담당만 "진행 고객 4건, 매물 7건"처럼 적는다. */
function describeRemaining(kinds: readonly HandoverKind[], counts: HandoverCounts): string {
  return kinds
    .filter((kind) => counts[kind] > 0)
    .map((kind) => `${KIND_LABEL[kind]} ${counts[kind]}건`)
    .join(", ");
}

type HandoverCounts = Record<HandoverKind, number>;

/** 다시 보내기 직전의 담당 건수. 화면에 남은 건수는 처음 누른 때의 것일 수 있어 새로 읽는다. 읽지 못하면 null이다. */
async function readLatestCounts(membershipId: number): Promise<HandoverCounts | null> {
  try {
    const [latest, manualTasks] = await Promise.all([
      fetchMembershipDetail(membershipId),
      countHandoverTasks(membershipId).catch(() => null),
    ]);
    return {
      CUSTOMER: latest.assignedCounts.customers,
      PROPERTY: latest.assignedCounts.properties,
      TASK: manualTasks ?? latest.assignedCounts.tasks,
    };
  } catch {
    return null;
  }
}

type Attempt = {
  handover: UnconfirmedHandover;
  principal: SessionPrincipal;
  membershipId: number;
  isRecheck: boolean;
  /** 다시 보내도 된다고 확인받은 건수. 아직 묻지 않았으면 null, 건수를 읽지 못한 채 확인받았으면 "unread"다. */
  accepted: HandoverCounts | "unread" | null;
};

const UNCONFIRMED_MESSAGE =
  "넘어갔는지 확인하지 못했습니다. ‘인계 결과 다시 확인’을 누르면 같은 인계를 두 번 처리하지 않고 결과를 확인합니다.";

const STORAGE_BLOCKED_MESSAGE =
  "브라우저가 이 사이트의 저장을 막고 있어 업무를 넘기지 않았습니다. 저장하지 못하면 중간에 연결이 끊겼을 때 넘어갔는지 확인할 수 없습니다. 브라우저 설정에서 이 사이트의 데이터 저장을 허용하거나 다른 브라우저에서 다시 넘겨 주세요.";

function isExpired(handover: UnconfirmedHandover): boolean {
  return new Date().getTime() - handover.sentAt >= HANDOVER_KEY_TTL_MS;
}

/** 누른 뒤 실제로 보내기 전에 기간이 지나 서버에 보내지 않았다. */
class HandoverExpiredError extends Error {}

/** 다시 보내면 확인받지 않은 담당까지 넘어갈 수 있어 서버에 보내지 않았다. */
class HandoverRecheckError extends Error {
  constructor(readonly counts: HandoverCounts | null) {
    super("다시 보내기 전에 확인이 필요하다.");
  }
}

/**
 * 처음 요청이 서버에 닿지 않았으면 다시 보낼 때 처음으로 인계되고, 그사이 새로 맡은 것까지 넘어간다.
 * 연결을 기다리느라 늦게 보낼 수도 있어 보내기 직전에 건수를 새로 읽고, 확인받은 것보다 많으면 멈춘다.
 */
async function assertAccepted({ handover, membershipId, accepted }: Attempt): Promise<void> {
  if (accepted === "unread") return;
  const latest = await readLatestCounts(membershipId);
  const isCovered =
    latest !== null &&
    handover.request.kinds.every((kind) => latest[kind] <= (accepted?.[kind] ?? 0));
  if (!isCovered) throw new HandoverRecheckError(latest);
}

/** 결과를 여전히 모를 때, 오류에 따라 무엇을 하면 확인할 수 있는지 알린다. */
function describeUnconfirmed(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return "로그인이 끝나 인계 결과를 확인하지 못했습니다. 같은 계정으로 다시 로그인한 뒤 이 화면에서 ‘인계 결과 다시 확인’을 눌러 주세요.";
    }
    if (error.status === 403) {
      return "지금 권한으로는 인계 결과를 확인할 수 없습니다. 대표 권한과 사무소 이용 상태를 확인한 뒤 ‘인계 결과 다시 확인’을 눌러 주세요.";
    }
    if (error.status === 429) {
      const seconds = error.retryAfterSeconds ?? 0;
      const wait = seconds > 0 ? `${describeWait(seconds)} 뒤에` : "잠시 뒤에";
      return `요청이 많아 인계 결과를 확인하지 못했습니다. ${wait} ‘인계 결과 다시 확인’을 눌러 주세요.`;
    }
  }
  return UNCONFIRMED_MESSAGE;
}

function resultText(result: WorkHandoverResponse, receiver: string): string {
  const moved = HANDOVER_KINDS.flatMap((kind) => {
    const count = result.handedOver[kind];
    return count === undefined ? [] : [`${KIND_LABEL[kind]} ${count}건`];
  }).join(", ");
  const rest = [
    result.contractsNotHandedOver > 0 ? `계약 ${result.contractsNotHandedOver}건` : "",
    result.visitsNotHandedOver > 0 ? `방문 ${result.visitsNotHandedOver}건` : "",
  ].filter(Boolean);
  const left =
    rest.length > 0
      ? ` ${rest.join(", ")}은 넘기지 않았으며, 접근을 정지하거나 내보낼 때 대표에게 넘어갑니다.`
      : "";
  return `${receiver}에게 ${moved}을 넘겼습니다.${left}`;
}

/** 접근 정지·내보내기 전에 받을 사람을 정해 고객·매물·업무를 넘긴다. */
export function WorkHandoverCard({
  detail,
  unconfirmed,
  onPhaseChange,
  onChanged,
  onConflict,
}: {
  detail: MembershipDetailResponse;
  /** 넘어갔는지 모르는 요청. 같은 키로 같은 내용만 다시 보낸다. 화면이 이 값으로 2단계도 잠근다. */
  unconfirmed: UnconfirmedHandover | null;
  onPhaseChange: (phase: HandoverPhase) => void;
  onChanged: () => Promise<void>;
  /** 구성원의 상태가 바뀌면 이 카드가 사라지므로 안내는 화면 위쪽에 남긴다. 다시 넘기면 지운다. */
  onConflict: (message: string | undefined) => void;
}) {
  const queryClient = useQueryClient();
  const members = useAllApprovedMemberships();
  const taskCount = useHandoverTaskCount(detail.membershipId);
  const [receiverId, setReceiverId] = useState("");
  const [excluded, setExcluded] = useState<HandoverKind[]>([]);
  const [receiverError, setReceiverError] = useState<string>();
  const [kindError, setKindError] = useState<string>();
  const [error, setError] = useState<string>();
  // 화면을 열어 둔 채 기간이 지난 것을 누른 순간 알게 된 요청의 키. 이때는 안내만 하고 잠금은 그대로 둔다.
  const [expiredKey, setExpiredKey] = useState<string>();
  const [result, setResult] = useState<string>();
  const [confirming, setConfirming] = useState<WorkHandoverRequest | null>(null);
  // 결과를 모르는 요청을 다시 보내기 전에 묻는 내용. counts가 null이면 지금 건수를 읽지 못했다.
  const [resending, setResending] = useState<{
    sent: UnconfirmedHandover;
    counts: HandoverCounts | null;
  } | null>(null);
  const [epoch] = useState(() => readTabPrincipalEpoch("member"));
  const sending = useRef(false);
  const messageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (error || result) messageRef.current?.focus();
  }, [error, result]);

  const openTasks = detail.assignedCounts.tasks;
  // 세지 못했으면 null이다. 그때는 자동 업무가 섞인 전체 건수를 보이고 그 사실을 알린다.
  const manualTasks = isFreshQuery(taskCount) ? taskCount.data : null;
  const autoTasks = manualTasks === null ? 0 : Math.max(0, openTasks - manualTasks);
  const counts: Record<HandoverKind, number> = {
    CUSTOMER: detail.assignedCounts.customers,
    PROPERTY: detail.assignedCounts.properties,
    TASK: manualTasks ?? openTasks,
  };
  const available = HANDOVER_KINDS.filter((kind) => counts[kind] > 0);
  const chosen = available.filter((kind) => !excluded.includes(kind));
  const membersFresh = isFreshQuery(members);
  const fresh = membersFresh && !taskCount.isFetching;
  // 서버는 승인된 대표와 소속공인중개사에게만 넘긴다.
  const candidates = (membersFresh ? members.data.items : []).filter(
    (item) =>
      item.membershipId !== detail.membershipId && (item.role === "OWNER" || item.role === "AGENT"),
  );

  function receiverOf(membershipId: number): string {
    const name = members.data?.items.find(
      (item) => item.membershipId === membershipId,
    )?.displayName;
    return name ? `${name}님` : "받을 사람";
  }

  const handover = useMutation({
    retry: false,
    mutationFn: async (attempt: Attempt) => {
      const { handover: sent, membershipId } = attempt;
      if (attempt.isRecheck) await assertAccepted(attempt);
      // 연결을 기다리느라 늦게 실행될 수 있으므로 누른 때가 아니라 보내기 직전에 다시 본다.
      if (isExpired(sent)) throw new HandoverExpiredError();
      return handOverWork(membershipId, sent.request, sent.key);
    },
    onSuccess: async (response, { handover: sent, principal, membershipId }) => {
      forgetUnconfirmedHandover(principal, membershipId, sent.key);
      // 확인 창을 먼저 닫아야 결과 안내로 옮긴 포커스가 되돌려지지 않는다.
      closeDialogs();
      if (epoch !== readTabPrincipalEpoch("member")) return;
      setResult(resultText(response, receiverOf(response.toMembershipId)));
      setReceiverId("");
      setExcluded([]);
      await onChanged();
    },
    onError: async (caught, { handover: sent, principal, membershipId, isRecheck }) => {
      if (caught instanceof HandoverRecheckError) {
        onPhaseChange("idle");
        setResending({ sent, counts: caught.counts });
        return;
      }
      closeDialogs();
      if (caught instanceof HandoverExpiredError) {
        // 처음 보내는 인계였으면 서버에 간 적이 없으므로 확인할 결과도 없다.
        if (!isRecheck) forgetUnconfirmedHandover(principal, membershipId, sent.key);
        if (epoch !== readTabPrincipalEpoch("member")) return;
        onPhaseChange("idle");
        if (isRecheck) setExpiredKey(sent.key);
        else
          setError(
            "연결을 기다리는 동안 시간이 오래 지나 업무를 넘기지 않았습니다. 건수를 확인한 뒤 다시 넘겨 주세요.",
          );
        return;
      }
      // 서버는 권한과 요청 횟수를 먼저 보므로, 다시 확인하다 거절되어도 처음 인계가 실패했다는 뜻은 아니다.
      const isUnknown = isWriteOutcomeUnknown(caught) || (isRecheck && !isDecidedRejection(caught));
      // 그사이 로그인이 끝났어도 처리되지 않은 것이 확실하면 남기지 않는다.
      if (!isUnknown) forgetUnconfirmedHandover(principal, membershipId, sent.key);
      if (epoch !== readTabPrincipalEpoch("member")) return;
      if (isUnknown) {
        onPhaseChange("idle");
        setError(withWriteReference(describeUnconfirmed(caught), caught));
        return;
      }
      if (isApiStatus(caught, 429)) {
        // 잠시 뒤 같은 내용으로 다시 누를 수 있게 고른 값을 그대로 둔다.
        setError(describeOfficeError(caught, "업무를 넘기지 못했습니다."));
        return;
      }
      if (isApiStatus(caught, 409)) {
        onConflict(
          "그사이 구성원의 상태나 담당이 바뀌어 넘기지 못했습니다. 바뀐 담당은 없습니다. 새로 불러온 건수를 확인한 뒤 다시 넘겨 주세요.",
        );
      } else if (isApiStatus(caught, 400) || isApiCode(caught, "RESOURCE_NOT_FOUND")) {
        setReceiverId("");
        setReceiverError("지금 받을 수 없는 구성원입니다. 다른 사람을 골라 주세요.");
        setError("받을 사람을 확인하지 못해 넘기지 못했습니다. 바뀐 담당은 없습니다.");
      } else {
        setError(describeOfficeError(caught, "업무를 넘기지 못했습니다. 다시 시도해 주세요."));
        return;
      }
      await onChanged();
    },
    onSettled: () => {
      sending.current = false;
      onPhaseChange("idle");
    },
  });

  function closeDialogs() {
    setConfirming(null);
    setResending(null);
  }

  function send(
    sent: UnconfirmedHandover,
    isRecheck: boolean,
    accepted: Attempt["accepted"] = null,
  ) {
    if (sending.current) return;
    setError(undefined);
    setResult(undefined);
    onConflict(undefined);
    if (epoch !== readTabPrincipalEpoch("member")) {
      closeDialogs();
      setError("로그인한 계정이 바뀌었습니다. 화면을 새로 열어 주세요.");
      return;
    }
    const principal = readConfirmedSessionPrincipal("member");
    if (principal === null) {
      // 누구의 요청인지 모르면 새로고침 뒤에 결과를 다시 확인할 수 없으므로 보내지 않는다.
      closeDialogs();
      setError("로그인한 계정을 아직 확인하지 못했습니다. 잠시 뒤 다시 눌러 주세요.");
      void queryClient.invalidateQueries({ queryKey: authContextQueryKey });
      return;
    }
    if (!isRecheck && !rememberUnconfirmedHandover(principal, detail.membershipId, sent)) {
      closeDialogs();
      setError(STORAGE_BLOCKED_MESSAGE);
      return;
    }
    sending.current = true;
    onPhaseChange(isRecheck ? "rechecking" : "sending");
    handover.mutate({
      handover: sent,
      principal,
      membershipId: detail.membershipId,
      isRecheck,
      accepted,
    });
  }

  /** 서버가 멱등 키를 버린 뒤에는 같은 요청으로 결과를 알 수 없어, 대표가 건수를 직접 확인하고 푼다. */
  function closeExpired(sent: UnconfirmedHandover) {
    const principal = readConfirmedSessionPrincipal("member");
    setError(undefined);
    if (principal) forgetUnconfirmedHandover(principal, detail.membershipId, sent.key);
  }

  function review() {
    setReceiverError(receiverId === "" ? "받을 사람을 골라 주세요." : undefined);
    setKindError(chosen.length === 0 ? "넘길 업무를 하나 이상 골라 주세요." : undefined);
    if (receiverId === "" || chosen.length === 0) return;
    setError(undefined);
    setResult(undefined);
    setConfirming({ toMembershipId: Number(receiverId), kinds: chosen });
  }

  const locked = handover.isPending;
  const expired =
    unconfirmed !== null &&
    !handover.isPending &&
    (unconfirmed.key === expiredKey || isExpired(unconfirmed));
  // 새로고침한 뒤에는 오류가 남아 있지 않으므로 왜 확인이 필요한지 다시 알린다.
  const alert = expired
    ? "보낸 지 하루 가까이 지나 인계 결과를 자동으로 확인할 수 없습니다. 위의 담당 건수와 받을 사람의 업무를 직접 확인해 주세요."
    : (error ?? (unconfirmed ? UNCONFIRMED_MESSAGE : undefined));
  const failed = members.isError && !members.isFetching;

  return (
    <Card title="1단계. 업무 인계">
      <div className="flex flex-col gap-5">
        <MutedNote>
          퇴사나 휴직 전에 받을 사람을 정해 고객·매물·업무를 넘깁니다. 하나라도 넘기지 못하면
          아무것도 바뀌지 않습니다.
        </MutedNote>
        <div ref={messageRef} tabIndex={-1} className="outline-none empty:hidden">
          {result ? <FormNotice>{result}</FormNotice> : null}
          {alert ? <FormAlert>{alert}</FormAlert> : null}
        </div>
        {unconfirmed ? (
          // 구성원 목록이나 건수를 불러오지 못해도 결과는 다시 확인할 수 있어야 한다.
          <div className="flex flex-col items-start gap-3">
            <p className="text-body text-ink">
              확인할 인계: {receiverOf(unconfirmed.request.toMembershipId)}에게{" "}
              {unconfirmed.request.kinds.map((kind) => KIND_LABEL[kind]).join("·")} 넘기기
            </p>
            <Button
              size="form"
              onClick={(event) => {
                if (expired) {
                  // 두 번 누르기로 안내를 읽기 전에 잠금이 풀리지 않게 한다.
                  if (event.detail <= 1) closeExpired(unconfirmed);
                } else if (isExpired(unconfirmed)) {
                  setExpiredKey(unconfirmed.key);
                } else {
                  send(unconfirmed, true);
                }
              }}
              onKeyDown={blockHeldKeyRepeat}
              isLoading={handover.isPending}
            >
              {expired ? "직접 확인했습니다" : "인계 결과 다시 확인"}
            </Button>
          </div>
        ) : available.length === 0 ? (
          <p role="status" className="text-body text-ink-2">
            넘길 고객·매물·업무가 없습니다. 바로 2단계로 진행할 수 있습니다.
            {autoTasks > 0
              ? ` 자동으로 만들어진 업무 ${autoTasks}건은 2단계를 진행할 때 대표에게 넘어갑니다.`
              : ""}
          </p>
        ) : failed ? (
          <p role="alert" className="text-caption text-status-danger-text">
            받을 수 있는 구성원을 불러오지 못했습니다.{" "}
            <button
              type="button"
              className="underline clickable-link"
              onClick={() => void members.refetch()}
            >
              다시 불러오기
            </button>
          </p>
        ) : membersFresh && candidates.length === 0 ? (
          <p role="status" className="text-body text-ink-2">
            지금 업무를 받을 수 있는 구성원이 없습니다. 승인된 대표와 소속공인중개사만 받을 수
            있습니다. 이대로 2단계를 진행하면 남은 담당은 대표에게 넘어갑니다.
          </p>
        ) : (
          <>
            <MemberSelectField
              label="받을 사람"
              searchableMembers={candidates}
              value={receiverId}
              options={[
                { value: "", label: fresh ? "받을 사람 선택" : "불러오는 중" },
                ...candidates.map((item) => ({
                  value: String(item.membershipId),
                  label: item.displayName,
                })),
              ]}
              onValueChange={(value) => {
                setReceiverId(value);
                setReceiverError(undefined);
              }}
              error={receiverError}
              disabled={locked || !fresh}
            />
            <fieldset disabled={locked} className="flex min-w-0 flex-col gap-1">
              <legend className="mb-1 text-caption font-semibold text-ink">넘길 업무</legend>
              {available.map((kind) => (
                <Checkbox
                  key={kind}
                  label={`${KIND_LABEL[kind]} ${counts[kind]}건`}
                  checked={!excluded.includes(kind)}
                  disabled={locked}
                  onCheckedChange={(checked) => {
                    setExcluded((current) =>
                      checked ? current.filter((item) => item !== kind) : [...current, kind],
                    );
                    setKindError(undefined);
                  }}
                />
              ))}
              {kindError ? (
                <p role="alert" className="text-caption text-danger">
                  {kindError}
                </p>
              ) : null}
            </fieldset>
            {membersFresh && members.data.truncated ? (
              <MutedNote>구성원이 많아 받을 사람이 일부만 보입니다.</MutedNote>
            ) : null}
            <MutedNote>
              {manualTasks === null && openTasks > 0
                ? "업무 건수에는 방문·잔금·만기에서 자동으로 만들어진 업무도 들어 있어 실제로 넘어가는 건수가 더 적을 수 있습니다. "
                : autoTasks > 0
                  ? `자동으로 만들어진 업무 ${autoTasks}건은 여기서 넘어가지 않습니다. `
                  : ""}
              계약과 방문은 여기서 넘어가지 않고, 접근을 정지하거나 내보낼 때 대표에게 넘어갑니다.
            </MutedNote>
            <div>
              <Button
                size="form"
                onClick={review}
                onKeyDown={blockHeldKeyRepeat}
                isLoading={handover.isPending}
                disabled={!fresh}
              >
                업무 넘기기
              </Button>
            </div>
          </>
        )}
      </div>
      <ConfirmDialog
        isOpen={confirming !== null}
        title="업무를 넘기시겠습니까?"
        message={
          confirming ? (
            <p>
              {detail.displayName}님이 맡은{" "}
              {confirming.kinds.map((kind) => `${KIND_LABEL[kind]} ${counts[kind]}건`).join(", ")}의
              담당을 {receiverOf(confirming.toMembershipId)}으로 바꿉니다.
            </p>
          ) : null
        }
        confirmLabel="넘기기"
        isPending={handover.isPending}
        guardConfirm
        onConfirm={() => {
          if (confirming) {
            send(
              { request: confirming, key: createRequestId(), sentAt: new Date().getTime() },
              false,
            );
          }
        }}
        onCancel={() => {
          if (!handover.isPending) setConfirming(null);
        }}
      />
      <ConfirmDialog
        isOpen={resending !== null}
        title="인계 결과를 다시 확인할까요?"
        message={
          resending ? (
            <div className="flex flex-col gap-2">
              <p>앞선 인계가 처리됐으면 결과만 확인하고 담당은 더 바뀌지 않습니다.</p>
              <p>
                처리되지 않았으면 {detail.displayName}님이 지금 맡은{" "}
                {resending.counts
                  ? describeRemaining(resending.sent.request.kinds, resending.counts)
                  : resending.sent.request.kinds.map((kind) => KIND_LABEL[kind]).join("·")}
                의 담당을 {receiverOf(resending.sent.request.toMembershipId)}으로 바꿉니다. 처음
                넘긴 뒤에 새로 맡은 것도 함께 넘어갑니다.
              </p>
              {resending.counts ? null : (
                <p>지금 맡은 건수를 읽지 못했습니다. 건수를 확인하고 넘기려면 취소해 주세요.</p>
              )}
            </div>
          ) : null
        }
        confirmLabel="다시 확인하기"
        isPending={handover.isPending}
        guardConfirm
        onConfirm={() => {
          if (resending) send(resending.sent, true, resending.counts ?? "unread");
        }}
        onCancel={() => {
          if (!handover.isPending) setResending(null);
        }}
      />
    </Card>
  );
}

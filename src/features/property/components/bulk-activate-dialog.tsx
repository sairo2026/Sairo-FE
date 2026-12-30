"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/shared/api/api-error";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { WaitButton } from "@/shared/components/feedback/wait-button";
import { Button } from "@/shared/components/ui/button";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { Modal } from "@/shared/components/ui/modal";
import { useUnsavedChangesGuard } from "@/shared/hooks/use-unsaved-changes-guard";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { refreshPropertyQueries } from "../hooks/property-queries";
import {
  BULK_ACTIVATE_LIMIT,
  hasAddress,
  runActivation,
  skipOutcome,
} from "../model/bulk-activate";
import type {
  ActivateOutcome,
  ActivateStop,
  ActivateTarget,
  Leftover,
} from "../model/bulk-activate";
import { LIST_BLOCKED } from "../model/messages";
import { BlockedRetryNotice } from "./blocked-retry-notice";
import type { BlockedList } from "./blocked-retry-notice";
import { ResultList } from "./bulk-result-list";

/** 어떤 매물을 대상으로 하는지. selection은 지금 쪽에서 고른 매물, all은 조회 조건에 맞는 모든 쪽이다. */
export type ActivateScope =
  { kind: "selection" } | { kind: "all"; conditions: readonly string[]; leftover: Leftover };

function describeScope(scope: ActivateScope): string {
  if (scope.kind === "selection") return "지금 쪽에서 선택한 매물 중 임시저장 매물";
  return scope.conditions.length > 0
    ? `조회 결과 전체의 임시저장 매물 (${scope.conditions.join(", ")})`
    : "사무소의 임시저장 매물 전체";
}

/** 이번 대상에 담지 못한 매물과 이어서 처리하는 방법. 남은 매물이 없으면 비어 있다. */
function describeLeftover(scope: ActivateScope): string[] {
  if (scope.kind === "selection") return [];
  const { deferred, unread } = scope.leftover;
  const texts: string[] = [];
  if (unread) {
    const count =
      unread.count === null
        ? ""
        : ` ${unread.count.toLocaleString("ko-KR")}건${unread.isMinimum ? " 이상" : ""}`;
    texts.push(
      `한 번에 주소가 있는 매물 ${BULK_ACTIVATE_LIMIT.toLocaleString("ko-KR")}건까지만 등록합니다. 아직 확인하지 않은 임시저장 매물이${count} 더 있습니다. 끝난 뒤 이 화면에서 다시 실행하면 등록하지 못한 매물은 뒤로 미루고 그다음 매물부터 모읍니다.`,
    );
  }
  if (deferred > 0) {
    texts.push(
      `앞서 등록하지 못한 ${deferred.toLocaleString("ko-KR")}건은 이번 대상에서 뺐습니다. 다른 매물을 모두 시도한 뒤 다시 실행하면 대상에 넣습니다.`,
    );
  }
  return texts;
}

const STOP_GUIDE: Record<ActivateStop["kind"], string> = {
  user: "요청하신 대로 멈췄습니다.",
  "rate-limited": "요청이 많아 중간에 멈췄습니다. 잠시 뒤 남은 매물을 다시 시도해 주세요.",
  unknown:
    "등록 결과를 확인하지 못한 매물이 이어져 멈췄습니다. 인터넷 연결을 확인한 뒤 남은 매물을 다시 시도해 주세요.",
  denied: "지금은 매물을 등록할 수 없어 멈췄습니다. 로그인과 사무소 이용 상태를 확인해 주세요.",
};

type Phase =
  | { kind: "confirm" }
  | { kind: "running"; total: number }
  | { kind: "result"; outcomes: ActivateOutcome[]; stop?: ActivateStop };

/**
 * 임시저장 매물 여러 건을 한 건씩 차례로 활성 등록한다. 서버에는 한 건씩 저장하는 기능만 있으므로 일부가 실패해도
 * 나머지는 계속 처리하고, 처리하지 못한 매물은 이유와 함께 알린 뒤 그 매물만 다시 시도할 수 있게 한다.
 */
export function BulkActivateDialog({
  targets,
  scope,
  blocked,
  onClose,
  onFinished,
}: {
  targets: ActivateTarget[];
  scope: ActivateScope;
  /** 매물 목록 조회가 거부된 동안에는 새로 시작하거나 다시 시도하지 않는다. */
  blocked: BlockedList | null;
  onClose: () => void;
  /** 결과 안내의 확인을 누를 때 활성 등록한 매물과, 시도했지만 등록을 확인하지 못한 매물의 번호를 넘긴다. */
  onFinished: (activatedIds: number[], triedIds: number[]) => void;
}) {
  const client = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const members = useAssignableMembers();
  const [epoch] = useState(() => readTabPrincipalEpoch("member"));
  const running = useRef(false);
  const stopRequested = useRef(false);
  const [phase, setPhase] = useState<Phase>({ kind: "confirm" });
  const [isStopping, setIsStopping] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [done, setDone] = useState(0);
  const [picked, setPicked] = useState<string>();
  useUnsavedChangesGuard(phase.kind === "running");
  useEffect(() => {
    // 화면을 떠나면 보이지 않는 곳에서 남은 매물을 계속 보내지 않는다.
    stopRequested.current = false;
    return () => {
      stopRequested.current = true;
    };
  }, []);

  const assignable = members.data ?? [];
  const assignableIds = new Set(assignable.map((member) => member.membershipId));
  // 담당자가 없거나 지금은 담당할 수 없는 구성원이면 새로 지정한다. 그 밖의 담당자는 바꾸지 않는다.
  const needsManager = (target: ActivateTarget) =>
    !assignableIds.has(target.managingMembershipId ?? 0);
  const only = assignable.length === 1 ? String(assignable[0]?.membershipId) : "";
  const manager = picked ?? only;

  async function run(all: ActivateOutcome[], isRetry: boolean) {
    // 화면이 다시 그려지기 전의 연속 클릭으로 두 번 보내지 않는다.
    if (running.current) return;
    if (readTabPrincipalEpoch("member") !== epoch) {
      onClose();
      return;
    }
    running.current = true;
    stopRequested.current = false;
    const items = all.filter(isRemaining);
    setDone(0);
    setIsStopping(false);
    setPhase({ kind: "running", total: items.length });
    try {
      const result = await runActivation(items, {
        isRetry,
        needsManager,
        managerId: manager === "" ? null : Number(manager),
        shouldStop: () => stopRequested.current,
        onProgress: setDone,
      });
      if (!result) {
        onClose();
        return;
      }
      const updated = new Map(result.outcomes.map((item) => [item.target.propertyId, item]));
      // 결과는 바로 보여 주되, 목록을 다시 읽어 처리할 수 있는 상태인지 확인할 때까지 다시 시도를 막는다.
      setIsRefreshing(true);
      setPhase({
        kind: "result",
        outcomes: all.map((item) => updated.get(item.target.propertyId) ?? item),
        stop: result.stop,
      });
    } finally {
      running.current = false;
    }
    await refreshPropertyQueries(client);
    setIsRefreshing(false);
  }

  const membersError = members.isError ? (
    <FormAlert>
      담당자 목록을 불러오지 못했습니다.
      <Button variant="outlined" size="sm" onClick={() => void members.refetch()}>
        다시 불러오기
      </Button>
    </FormAlert>
  ) : null;

  function managerField(label: string) {
    return (
      <>
        <MemberSelectField
          label={label}
          value={manager}
          options={[
            { value: "", label: "선택해 주세요" },
            ...assignable.map((member) => ({
              value: String(member.membershipId),
              label: member.displayName,
            })),
          ]}
          onValueChange={setPicked}
        />
        <p className="text-caption text-ink-2">
          담당자가 없거나 지금 담당할 수 없는 구성원인 매물에만 지정하고, 그 밖의 담당자는 바꾸지
          않습니다. 다른 구성원을 고르면 매물마다 담당자 지정 알림이 갑니다.
        </p>
      </>
    );
  }

  if (phase.kind === "running") {
    return (
      <Modal
        key="running"
        size="form"
        isOpen
        title="매물을 활성 등록하고 있습니다."
        onClose={() => undefined}
        footer={
          <Button
            variant="cancel"
            isLoading={isStopping}
            guardDoubleClick
            onClick={() => {
              stopRequested.current = true;
              setIsStopping(true);
            }}
          >
            {isStopping ? "멈추는 중" : "멈추기"}
          </Button>
        }
      >
        <p role="status">
          {phase.total.toLocaleString("ko-KR")}건 중 {done.toLocaleString("ko-KR")}건을
          처리했습니다. 끝날 때까지 이 화면을 닫지 마세요.
        </p>
        <p className="mt-3 text-caption">
          멈추기를 누르면 지금 보낸 매물까지만 처리하고 나머지는 그대로 둡니다.
        </p>
      </Modal>
    );
  }

  if (phase.kind === "result") {
    const { outcomes, stop } = phase;
    const of = (status: ActivateOutcome["status"]) =>
      outcomes.filter((item) => item.status === status);
    const activated = of("done");
    const remaining = outcomes.filter(isRemaining);
    const unassigned = remaining.filter((item) => needsManager(item.target));
    const finish = () =>
      onFinished(
        activated.map((item) => item.target.propertyId),
        [...of("failed"), ...of("unknown")].map((item) => item.target.propertyId),
      );
    const stopError = stop?.error;
    const canRetry = remaining.length > 0 && !isReadOnly;
    const isRetryBusy =
      isRefreshing ||
      blocked !== null ||
      !members.isSuccess ||
      (unassigned.length > 0 && manager === "");
    return (
      <Modal
        key="result"
        size="form"
        isOpen
        title={
          activated.length > 0
            ? `매물 ${activated.length.toLocaleString("ko-KR")}건을 활성 등록했습니다.`
            : "활성 등록을 확인한 매물이 없습니다."
        }
        onClose={finish}
        footer={
          <>
            {canRetry ? (
              <WaitButton
                size="md"
                waitSeconds={stopError instanceof ApiError ? (stopError.retryAfterSeconds ?? 0) : 0}
                error={stopError}
                busy={isRetryBusy}
                label={`남은 ${remaining.length.toLocaleString("ko-KR")}건 다시 시도`}
                busyLabel={`남은 ${remaining.length.toLocaleString("ko-KR")}건 다시 시도`}
                onClick={() => {
                  if (!isRetryBusy) void run(outcomes, true);
                }}
              />
            ) : null}
            <Button onClick={finish}>확인</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {stop ? <FormNotice>{STOP_GUIDE[stop.kind]}</FormNotice> : null}
          <CountSummary
            items={[
              ["대상", outcomes.length],
              ["등록", activated.length],
              ["실패", of("failed").length],
              ["확인 못 함", of("unknown").length],
              ["건너뜀", of("skipped").length],
              ["처리하지 않음", of("pending").length],
            ]}
          />
          <ResultList
            label="결과를 확인하지 못한 매물"
            guide={(count) =>
              `${count}건은 등록됐는지 확인하지 못했습니다. 다시 시도하면 등록 단계를 먼저 확인하고, 아직 임시저장인 매물만 등록합니다.`
            }
            items={of("unknown")}
          />
          <ResultList
            label="처리하지 못한 매물"
            guide={(count) => `${count}건은 처리하지 못했습니다.`}
            items={[...of("failed"), ...of("skipped")]}
          />
          <ResultList
            label="처리하지 않은 매물"
            guide={(count) => `${count}건은 멈춘 뒤라 처리하지 않았습니다.`}
            items={of("pending")}
          />
          {describeLeftover(scope).map((text) => (
            <FormNotice key={text} announce={false}>
              {text}
            </FormNotice>
          ))}
          {canRetry && isRefreshing ? (
            <p role="status" className="text-caption">
              매물 목록을 다시 확인하고 있습니다. 끝나면 다시 시도할 수 있습니다.
            </p>
          ) : null}
          {canRetry && blocked && !isRefreshing ? <BlockedRetryNotice blocked={blocked} /> : null}
          {canRetry ? membersError : null}
          {members.isSuccess && unassigned.length > 0 && !isReadOnly
            ? managerField(`다시 시도할 매물 중 ${unassigned.length}건에 지정할 담당자`)
            : null}
        </div>
      </Modal>
    );
  }

  const sendable = targets.filter(hasAddress);
  const withoutAddress = targets.filter((target) => !hasAddress(target));
  const unassigned = sendable.filter(needsManager);
  const canStart =
    !isReadOnly &&
    blocked === null &&
    members.isSuccess &&
    sendable.length > 0 &&
    (unassigned.length === 0 || manager !== "");
  return (
    <Modal
      key="confirm"
      size="form"
      isOpen
      title={
        sendable.length > 0
          ? `임시저장 매물 ${sendable.length.toLocaleString("ko-KR")}건을 활성 등록하시겠습니까?`
          : "활성 등록할 수 있는 매물이 없습니다."
      }
      onClose={onClose}
      footer={
        <>
          <Button variant="cancel" onClick={onClose}>
            취소
          </Button>
          <Button
            disabled={!canStart}
            onClick={() => {
              if (!canStart) return;
              void run(
                targets.map((target) =>
                  hasAddress(target) ? { target, status: "pending" } : skipOutcome(target),
                ),
                false,
              );
            }}
          >
            활성 등록
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {blocked ? <FormAlert>{LIST_BLOCKED}</FormAlert> : null}
        <p className="break-words">범위: {describeScope(scope)}</p>
        {describeLeftover(scope).map((text) => (
          <FormNotice key={text} announce={false}>
            {text}
          </FormNotice>
        ))}
        <CountSummary
          items={[
            ["등록할 매물", sendable.length],
            ["주소가 없어 건너뛸 매물", withoutAddress.length],
          ]}
        />
        <ResultList
          label="주소가 없는 매물"
          guide={(count) =>
            `주소가 없는 ${count}건은 등록하지 않습니다. 매물 수정에서 주소를 입력한 뒤 다시 등록해 주세요.`
          }
          items={withoutAddress.map((target) => ({ target }))}
        />
        {membersError}
        {members.isSuccess && unassigned.length > 0
          ? managerField(`담당자 지정이 필요한 ${unassigned.length}건의 담당자`)
          : null}
      </div>
    </Modal>
  );
}

/** 다시 시도할 매물. 이미 등록했거나 주소가 없어 건너뛴 매물은 빼고 보낸다. */
function isRemaining(item: ActivateOutcome): boolean {
  return item.status === "failed" || item.status === "unknown" || item.status === "pending";
}

function CountSummary({ items }: { items: ReadonlyArray<readonly [string, number]> }) {
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-2 rounded-control bg-surface px-4 py-3 text-caption">
      {items.map(([label, count]) => (
        <div key={label} className="flex gap-2">
          <dt>{label}</dt>
          <dd className="font-semibold text-ink">{count.toLocaleString("ko-KR")}건</dd>
        </div>
      ))}
    </dl>
  );
}

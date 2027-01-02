"use client";

import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { propertyKeys } from "@/features/property/hooks/property-queries";
import { ApiError } from "@/shared/api/api-error";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { TextLink } from "@/shared/components/feedback/page-parts";
import { WaitButton } from "@/shared/components/feedback/wait-button";
import { Button } from "@/shared/components/ui/button";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import {
  subscribeLocalSessionChanges,
  subscribeSessionChanges,
  type SessionChange,
} from "@/shared/session/session-broadcast";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { isImportForbidden, reportImportForbidden } from "../api/import-permission";
import {
  activateProperties,
  activationKey,
  readActivation,
  type ActivationInput,
} from "../api/property-activation.api";
import {
  ACTIVATION_STATUS_TEXT,
  STAFF_MANAGER_CHECK_TEXT,
  UNRESOLVED_MANAGER_TEXT,
  activationResultText,
  isActivationEditDenied,
} from "../model/labels";
import { describeMigrationError } from "../model/messages";

/** 서버가 한 번에 받는 최대 건수. 목록도 같은 크기로 읽는다. */
const CHUNK = 100;
/** 결과 목록에 한 번에 더 그리는 매물 수. */
const LIST_STEP = 50;

type Target = { propertyId: number; name: string; version: number; needsManager: boolean };
type Outcome = {
  propertyId: number;
  name: string;
  /** unknown은 서버가 저장했는지 알 수 없는 매물, unsent는 요청을 멈춰 처리하지 않은 매물이다. */
  status: "done" | "already" | "failed" | "unknown" | "unsent" | "skipped";
  reason?: string;
};
type Plan = {
  epoch: number;
  seen: number;
  targets: Target[];
  rest: Outcome[];
  /** 서버가 알려 준 기본 담당자(대표). 다른 담당자를 고르지 않으면 담당자 없는 매물에 지정한다. */
  owner?: number | null;
};
type Report = {
  epoch: number;
  outcomes: Outcome[];
  /** 등록을 시작할 때 확인한 담당자. 다시 시도할 때도 이 값만 쓴다. */
  managerId?: number;
  notice?: string;
  limited?: ApiError;
};
type Request =
  | { kind: "scan" }
  | { kind: "send"; plan: Plan; managerId?: number }
  | { kind: "retry"; previous: Outcome[]; managerId?: number };

const RETRYABLE: ReadonlyArray<Outcome["status"]> = ["failed", "unknown", "unsent"];

/** 다시 시도한 매물을 볼 수 없거나 버전이 달라졌다는 답. 앞선 요청의 결과를 알려 주지는 않는다. */
const INCONCLUSIVE: readonly string[] = ["VERSION_CONFLICT", "RESOURCE_NOT_FOUND"];

class SessionChanged extends Error {}
class ReadingStopped extends Error {}

/** 이 가져오기로 만든 매물을 끝까지 읽어 활성 등록할 매물과 건너뛸 매물로 나눈다. `only`가 있으면 그 매물만 본다. */
async function readTargets(
  batchId: number,
  signal: AbortSignal,
  assertActive: () => void,
  managerCheckText: string | undefined,
  only?: ReadonlyMap<number, Outcome>,
): Promise<Omit<Plan, "epoch">> {
  const targets: Target[] = [];
  const rest: Outcome[] = [];
  const seen = new Set<number>();
  let owner: number | null | undefined;
  for (let page = 0; ; page += 1) {
    assertActive();
    const data = await readActivation(batchId, page, CHUNK, signal);
    assertActive();
    if (!data) throw new Error("activation is not supported");
    owner = data.defaultManagingMembershipId;
    for (const row of data.items) {
      if (seen.has(row.propertyId) || (only && !only.has(row.propertyId))) continue;
      seen.add(row.propertyId);
      const item = { propertyId: row.propertyId, name: row.name };
      const needsManager =
        row.managingMembershipId === null || row.managingMembershipId === undefined;
      if (row.registrationStage === "ACTIVE") rest.push({ ...item, status: "already" });
      else if (!row.address?.trim())
        rest.push({
          ...item,
          status: "skipped",
          reason: ACTIVATION_STATUS_TEXT.ADDRESS_REQUIRED,
        });
      else if (needsManager && row.managerIssue)
        rest.push({ ...item, status: "skipped", reason: UNRESOLVED_MANAGER_TEXT });
      else if (!needsManager && row.reason === "MANAGER_UNAVAILABLE")
        rest.push({
          ...item,
          status: "skipped",
          reason: managerCheckText,
        });
      else targets.push({ ...item, version: row.version, needsManager });
    }
    if (!data.hasNext || data.items.length === 0) break;
  }
  for (const [propertyId, { name, status }] of only ?? []) {
    if (!seen.has(propertyId))
      rest.push({
        propertyId,
        name,
        status: status === "unknown" ? "unknown" : "failed",
        reason: ACTIVATION_STATUS_TEXT.RESOURCE_NOT_FOUND,
      });
  }
  return { seen: seen.size, targets, rest, owner };
}

/**
 * 한 가져오기에서 만든 임시저장 매물을 쪽 구분 없이 활성 등록한다. 서버는 한 번에 100건까지만 받으므로 나누어 보내고,
 * 요청이 막히면 남은 매물을 보내지 않는다. 결과는 매물 목록 조회와 따로 두어 목록을 다시 읽지 못해도 남는다.
 */
export function ActivateAllDrafts({
  batchId,
  officeId,
  draftCount,
  isOffered,
  isBlocked,
  isListFailed,
}: {
  batchId: number;
  officeId: number;
  draftCount: number;
  /** 임시저장 매물이 여러 쪽일 때만 시작 버튼을 보인다. 확인 내용과 결과는 이 값과 상관없이 남긴다. */
  isOffered: boolean;
  isBlocked: boolean;
  /** 매물 상태 조회가 거부되거나 실패한 동안에는 새로 보내지 않는다. 결과는 그대로 둔다. */
  isListFailed: boolean;
}) {
  const client = useQueryClient();
  const { role } = useOfficeAccess();
  const managerCheckText =
    role === "OWNER" ? ACTIVATION_STATUS_TEXT.MANAGER_UNAVAILABLE : STAFF_MANAGER_CHECK_TEXT;
  const key = activationKey(officeId, batchId);
  const [plan, setPlan] = useState<Plan>();
  // 쪽별 등록의 담당자와 따로 둔다. 함께 쓰면 확인한 뒤 바뀐 담당자가 남은 매물에 지정된다.
  const [picked, setPicked] = useState<number>();
  const [report, setReport] = useState<Report>();
  const [message, setMessage] = useState<{ text: string; limited?: ApiError }>();
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const started = useRef(false);
  const stop = useRef(false);
  const reader = useRef<AbortController | null>(null);

  useEffect(() => {
    stop.current = false;
    function onSession(change: SessionChange) {
      if (change.scope !== "member") return;
      stop.current = true;
      reader.current?.abort();
      setPlan(undefined);
      setReport(undefined);
      setMessage(undefined);
    }
    const unsubscribeLocal = subscribeLocalSessionChanges(onSession);
    const unsubscribeTabs = subscribeSessionChanges(onSession);
    return () => {
      // 화면을 떠나면 남은 매물을 보내지 않는다. 이미 보낸 요청은 서버가 끝까지 처리한다.
      stop.current = true;
      reader.current?.abort();
      unsubscribeLocal();
      unsubscribeTabs();
    };
  }, []);

  async function send(
    targets: Target[],
    managerId: number | undefined,
    assertSession: () => void,
    signal: AbortSignal,
    previous?: ReadonlyMap<number, Outcome>,
  ) {
    const outcomes: Outcome[] = [];
    // 앞선 요청의 결과를 모르는 매물은 이번에 분명히 확인하기 전까지 다른 상태로 바꾸지 않는다.
    const wasUnknown = (item: Target) => previous?.get(item.propertyId)?.status === "unknown";
    const unsent = (item: Target): Outcome => ({
      ...item,
      status: wasUnknown(item) ? "unknown" : "unsent",
    });
    let notice: string | undefined;
    let limited: ApiError | undefined;
    setProgress({ done: 0, total: targets.length });
    for (let from = 0; from < targets.length; from += CHUNK) {
      const chunk = targets.slice(from, from + CHUNK);
      assertSession();
      if (stop.current || notice) {
        notice ??= "남은 매물의 처리를 멈췄습니다.";
        outcomes.push(...chunk.map(unsent));
        continue;
      }
      try {
        const items: ActivationInput[] = chunk.map((item) => ({
          propertyId: item.propertyId,
          version: item.version,
          ...(item.needsManager && managerId ? { managingMembershipId: managerId } : {}),
        }));
        const result = await activateProperties(batchId, items, true, signal);
        const byId = new Map(result.items.map((item) => [item.propertyId, item]));
        for (const item of chunk) {
          const answer = byId.get(item.propertyId);
          const status = answer?.status;
          if (answer && isActivationEditDenied(answer)) {
            // 다시 보내도 결과가 같으므로 다시 시도할 매물에 넣지 않는다.
            outcomes.push({ ...item, status: "skipped", reason: activationResultText(answer) });
            continue;
          }
          outcomes.push(
            status === "ACTIVATED"
              ? { ...item, status: "done" }
              : status === "ALREADY_ACTIVE"
                ? { ...item, status: "already" }
                : {
                    ...item,
                    status:
                      wasUnknown(item) && INCONCLUSIVE.includes(status ?? "")
                        ? "unknown"
                        : "failed",
                    reason: ACTIVATION_STATUS_TEXT[status ?? ""],
                  },
          );
        }
      } catch (caught) {
        assertSession();
        if (isImportForbidden(caught)) reportImportForbidden();
        if (caught instanceof ApiError && caught.isRateLimited) {
          limited = caught;
          notice = "요청이 많아 남은 매물의 처리를 멈췄습니다. 잠시 뒤 이어서 시도해 주세요.";
          outcomes.push(...chunk.map(unsent));
        } else {
          // 서버는 한 건씩 저장하므로 오류로 답해도 이 묶음의 일부는 이미 등록됐을 수 있다.
          notice = `${describeMigrationError(caught, "활성 등록 결과를 확인하지 못했습니다.")} 남은 매물은 보내지 않았습니다.`;
          outcomes.push(...chunk.map((item) => ({ ...item, status: "unknown" as const })));
        }
      }
      setProgress({ done: Math.min(from + CHUNK, targets.length), total: targets.length });
    }
    assertSession();
    return { outcomes, notice, limited };
  }

  const run = useMutation({
    mutationKey: key,
    retry: false,
    mutationFn: async (request: Request) => {
      const epoch = readTabPrincipalEpoch("member");
      const controller = new AbortController();
      reader.current = controller;
      const assertSession = () => {
        if (controller.signal.aborted || readTabPrincipalEpoch("member") !== epoch) {
          throw new SessionChanged();
        }
      };
      // 최신 상태를 읽는 사이 멈추거나 화면을 떠나거나 계정이 바뀌면 이어지는 쓰기를 보내지 않는다.
      const assertActive = () => {
        assertSession();
        if (stop.current) throw new ReadingStopped();
      };
      if (request.kind === "scan") {
        const found = await readTargets(batchId, controller.signal, assertActive, managerCheckText);
        setPicked(undefined);
        setPlan({ epoch, ...found });
        return;
      }
      if (request.kind === "send") {
        if (request.plan.epoch !== epoch) throw new SessionChanged();
        const { managerId, plan: confirmed } = request;
        const sent = await send(confirmed.targets, managerId, assertSession, controller.signal);
        setPlan(undefined);
        setReport({
          ...sent,
          epoch,
          managerId,
          outcomes: [...sent.outcomes, ...confirmed.rest],
        });
        return;
      }
      const again = new Map(
        request.previous
          .filter((item) => RETRYABLE.includes(item.status))
          .map((item) => [item.propertyId, item]),
      );
      // 다른 곳에서 바뀐 매물도 있으므로 최신 상태를 읽은 뒤 아직 임시저장인 매물만 보낸다.
      const found = await readTargets(
        batchId,
        controller.signal,
        assertActive,
        managerCheckText,
        again,
      );
      const sent = await send(
        found.targets,
        request.managerId,
        assertSession,
        controller.signal,
        again,
      );
      setReport({
        ...sent,
        epoch,
        managerId: request.managerId,
        outcomes: [
          ...request.previous.filter((item) => !again.has(item.propertyId)),
          ...sent.outcomes,
          ...found.rest,
        ],
      });
    },
    onError: (caught, request) => {
      // 읽는 중에 끊은 요청은 통신 오류로 돌아오므로 중단 신호도 함께 본다.
      if (caught instanceof SessionChanged || reader.current?.signal.aborted) {
        setPlan(undefined);
        setReport(undefined);
        return;
      }
      const reason =
        caught instanceof ReadingStopped
          ? "확인을 멈췄습니다."
          : describeMigrationError(caught, "임시저장 매물을 확인하지 못했습니다.");
      setMessage({
        text: `${reason} ${
          request.kind === "retry"
            ? "다시 보낸 매물은 없으며 앞의 결과는 그대로입니다."
            : "아직 활성 등록한 매물은 없습니다."
        }`,
        limited: caught instanceof ApiError && caught.isRateLimited ? caught : undefined,
      });
    },
    onSettled: (_data, _error, request) => {
      started.current = false;
      reader.current = null;
      setProgress(undefined);
      if (request.kind === "scan") return;
      void client.invalidateQueries({ queryKey: key });
      void client.invalidateQueries({ queryKey: propertyKeys.all });
    },
  });

  const writingElsewhere = useIsMutating({ mutationKey: key }) > 0 && !run.isPending;
  const disabled = isBlocked || isListFailed || writingElsewhere;
  function start(request: Request) {
    if (disabled || started.current || run.isPending) return;
    started.current = true;
    stop.current = false;
    setMessage(undefined);
    run.mutate(request);
  }

  const epoch = readTabPrincipalEpoch("member");
  const shownPlan = plan?.epoch === epoch ? plan : undefined;
  const shownReport = report?.epoch === epoch ? report : undefined;
  if (!isOffered && !shownPlan && !shownReport && !run.isPending && !message) return null;

  const pick = (outcomes: Outcome[], ...statuses: Outcome["status"][]) =>
    outcomes.filter((item) => statuses.includes(item.status));
  const skipped = shownPlan ? pick(shownPlan.rest, "skipped") : [];
  const withoutManager = shownPlan?.targets.filter((item) => item.needsManager).length ?? 0;
  const retryable = shownReport ? pick(shownReport.outcomes, ...RETRYABLE) : [];
  // 담당자가 없는 매물이 없으면 확인받은 담당자도 없으므로 보내지 않는다.
  const planManager = withoutManager > 0 ? (picked ?? shownPlan?.owner ?? undefined) : undefined;

  return (
    <section
      aria-label="임시저장 매물 전체 활성 등록"
      className="grid gap-3 rounded-card-flat border border-line bg-surface p-4"
    >
      <h3 className="text-body font-semibold text-ink">전체 임시저장 매물 활성 등록</h3>
      {message ? <FormAlert>{message.text}</FormAlert> : null}
      {isListFailed && !run.isPending && (shownPlan || retryable.length > 0) ? (
        <FormAlert>
          매물 상태를 불러오지 못해 지금은 이어서 등록할 수 없습니다. 아래에서 매물 상태를 다시
          확인해 주세요.
        </FormAlert>
      ) : null}
      {run.isPending ? (
        <>
          <p role="status">
            {progress
              ? `${progress.total}건 중 ${progress.done}건을 처리했습니다. 끝날 때까지 이 화면을 닫지 마세요.`
              : "모든 쪽의 임시저장 매물을 확인하고 있습니다."}
          </p>
          <div>
            <Button
              variant="outlined"
              size="sm"
              onClick={() => {
                stop.current = true;
              }}
            >
              {progress ? "남은 매물 멈추기" : "확인 멈추기"}
            </Button>
          </div>
        </>
      ) : shownPlan ? (
        <>
          <p role="status">
            이 가져오기의 매물 {shownPlan.seen}건을 모두 확인했습니다. 대상{" "}
            {shownPlan.targets.length}건 · 건너뜀 {skipped.length}건 · 이미 활성{" "}
            {shownPlan.rest.length - skipped.length}건
          </p>
          <OutcomeList
            title={`건너뛰는 매물 ${skipped.length}건`}
            guide="주소를 입력하거나 담당자를 확인한 뒤 다시 등록해 주세요."
            items={skipped}
          />
          {withoutManager > 0 ? (
            <DraftManager
              label={`담당자가 없는 ${withoutManager}건에 지정할 담당자`}
              owner={shownPlan.owner}
              value={planManager}
              disabled={disabled}
              onChange={setPicked}
            />
          ) : null}
          <div className="flex flex-wrap gap-2">
            {shownPlan.targets.length > 0 ? (
              <Button
                disabled={disabled}
                guardDoubleClick
                onClick={() => start({ kind: "send", plan: shownPlan, managerId: planManager })}
              >
                대상 {shownPlan.targets.length}건 활성 등록
              </Button>
            ) : null}
            <Button variant="outlined" onClick={() => setPlan(undefined)}>
              {shownPlan.targets.length > 0 ? "취소" : "닫기"}
            </Button>
          </div>
        </>
      ) : shownReport ? (
        <>
          <FormNotice>
            {`최종 결과 · 활성 등록 ${pick(shownReport.outcomes, "done").length}건 · 이미 활성 ${pick(shownReport.outcomes, "already").length}건 · 처리하지 못함 ${pick(shownReport.outcomes, "failed").length}건 · 결과 확인 필요 ${pick(shownReport.outcomes, "unknown").length}건 · 남은 매물 ${pick(shownReport.outcomes, "unsent").length}건 · 건너뜀 ${pick(shownReport.outcomes, "skipped").length}건`}
          </FormNotice>
          {shownReport.notice ? <FormAlert>{shownReport.notice}</FormAlert> : null}
          <OutcomeList
            title={`처리하지 못한 매물 ${pick(shownReport.outcomes, "failed").length}건`}
            guide="이유를 확인한 뒤 다시 시도해 주세요."
            items={pick(shownReport.outcomes, "failed")}
          />
          <OutcomeList
            title={`결과를 확인하지 못한 매물 ${pick(shownReport.outcomes, "unknown").length}건`}
            guide="일부는 이미 등록됐을 수 있습니다. 다시 시도하면 최신 상태를 먼저 확인하고 임시저장인 매물만 보냅니다."
            items={pick(shownReport.outcomes, "unknown")}
          />
          <OutcomeList
            title={`건너뛴 매물 ${pick(shownReport.outcomes, "skipped").length}건`}
            guide="주소를 입력하거나 담당자를 확인한 뒤 다시 등록해 주세요."
            items={pick(shownReport.outcomes, "skipped")}
          />
          {retryable.length > 0 && !isBlocked && shownReport.managerId !== undefined ? (
            <p className="text-caption text-ink-2">
              다시 시도해도 담당자가 없는 매물에는 처음 확인한 담당자를 지정합니다. 담당자를
              바꾸려면 결과를 닫고 대상을 다시 확인해 주세요.
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            {retryable.length > 0 && !isBlocked ? (
              <WaitButton
                variant="submit"
                waitSeconds={(message?.limited ?? shownReport.limited)?.retryAfterSeconds ?? 0}
                error={message?.limited ?? shownReport.limited}
                busy={disabled}
                label={`끝나지 않은 ${retryable.length}건만 다시 시도`}
                busyLabel={
                  writingElsewhere
                    ? "다른 작업 처리 중"
                    : `끝나지 않은 ${retryable.length}건만 다시 시도`
                }
                onClick={() =>
                  start({
                    kind: "retry",
                    previous: shownReport.outcomes,
                    managerId: shownReport.managerId,
                  })
                }
              />
            ) : null}
            <Button
              variant="outlined"
              size="sm"
              onClick={() => {
                setReport(undefined);
                setMessage(undefined);
              }}
            >
              결과 닫기
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-caption text-ink-2">
            지금 보는 쪽뿐 아니라 이 가져오기의 임시저장 매물 {draftCount}건 전체가 범위입니다. 먼저
            대상과 건너뛸 매물을 확인하고, 100건씩 나누어 등록합니다.
          </p>
          <div>
            <WaitButton
              waitSeconds={message?.limited?.retryAfterSeconds ?? 0}
              error={message?.limited}
              busy={disabled}
              label={`전체 ${draftCount}건 대상 확인`}
              busyLabel={`전체 ${draftCount}건 대상 확인`}
              onClick={() => start({ kind: "scan" })}
            />
          </div>
        </>
      )}
    </section>
  );
}

function OutcomeList({ title, guide, items }: { title: string; guide: string; items: Outcome[] }) {
  const [limit, setLimit] = useState(LIST_STEP);
  if (items.length === 0) return null;
  return (
    <details>
      <summary className="cursor-pointer text-caption font-semibold text-ink">{title}</summary>
      <p className="mt-2 text-caption text-ink-2">{guide}</p>
      <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-caption">
        {items.slice(0, limit).map((item) => (
          <li key={item.propertyId}>
            <PropertyLink propertyId={item.propertyId}>{item.name}</PropertyLink>
            {item.reason ? ` · ${item.reason}` : null}
          </li>
        ))}
      </ul>
      {items.length > limit ? (
        <Button
          variant="outlined"
          size="sm"
          className="mt-2"
          onClick={() => setLimit(limit + LIST_STEP)}
        >
          {`${Math.min(LIST_STEP, items.length - limit)}건 더 보기 (${items.length}건 중 ${limit}건 표시)`}
        </Button>
      ) : null}
    </details>
  );
}

type DraftManagerProps = {
  label: string;
  owner?: number | null;
  value?: number | null;
  disabled: boolean;
  onChange: (id: number) => void;
};

/** 매물 상세로 가는 링크. 매물 화면을 열 수 없는 중개보조원에게는 이름만 보인다. */
export function PropertyLink({
  propertyId,
  children,
}: {
  propertyId: number;
  children: ReactNode;
}) {
  const { role } = useOfficeAccess();
  if (role === "DEPUTY") return <>{children}</>;
  return <TextLink href={`/properties/${propertyId}`}>{children}</TextLink>;
}

/** 담당자가 없는 매물에 지정할 담당자. 중개보조원이 가져온 매물은 대표가 담당하므로 고르게 하지 않는다. */
export function DraftManager({ label, owner, value, disabled, onChange }: DraftManagerProps) {
  const { role } = useOfficeAccess();
  if (role === "DEPUTY") {
    return <p className="text-caption text-ink-2">담당자가 없는 매물은 대표가 담당합니다.</p>;
  }
  return (
    <DraftManagerSelect
      label={label}
      owner={owner}
      value={value}
      disabled={disabled}
      onChange={onChange}
    />
  );
}

function DraftManagerSelect({ label, owner, value, disabled, onChange }: DraftManagerProps) {
  const members = useAssignableMembers();
  return (
    <MemberSelectField
      label={label}
      disabled={disabled || !members.isSuccess}
      value={String(value ?? "")}
      placeholder="담당자 선택"
      options={(members.data ?? []).map((m) => ({
        value: String(m.membershipId),
        // 기본 담당자는 서버가 정한다. 직원이 보면 대표가 아니라 본인일 수 있어 역할을 적지 않는다.
        label: m.displayName + (owner === m.membershipId ? " (기본)" : ""),
      }))}
      onValueChange={(id) => {
        if (id) onChange(Number(id));
      }}
    />
  );
}

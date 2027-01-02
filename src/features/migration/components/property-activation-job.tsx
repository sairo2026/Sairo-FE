"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { propertyKeys } from "@/features/property/hooks/property-queries";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import {
  activationJobsKey,
  changeActivationJob,
  fetchFailedActivations,
  fetchLatestActivationJob,
  isActivationJobActive,
  previewActivationJob,
  startActivationJob,
} from "../api/property-activation-jobs.api";
import type {
  ActivationJob,
  ActivationManagers,
  ActivationPreview,
  ActivationScope,
} from "../api/property-activation-jobs.api";
import { useCanActivateImported } from "../hooks/use-staff-activation";
import {
  ACTIVATION_JOB_STOP_TEXT,
  activationJobReason,
  activationManagerIssue,
} from "../model/activation-job-copy";
import { describeMigrationError, isOutcomeUncertain } from "../model/messages";
import { PropertyLink } from "./activate-all-drafts";

/** 진행 중인 작업을 다시 묻는 간격. 서버가 3초보다 자주 묻지 말라고 정했다. */
const POLL_MS = 4_000;
/** 상태를 읽지 못했을 때 다시 묻는 간격. */
const POLL_AFTER_ERROR_MS = 30_000;
const number = (value: number) => value.toLocaleString("ko-KR");

/** 이 서버가 활성 등록 작업을 맡는지와 가장 최근 작업. */
export function useActivationJob(scope: ActivationScope, enabled: boolean) {
  const { context } = useOfficeAccess();
  const allowed = useCanActivateImported(enabled);
  const query = useQuery({
    queryKey: [
      ...activationJobsKey(context.officeId ?? null, scope),
      readTabPrincipalEpoch("member"),
    ],
    queryFn: ({ signal }) => fetchLatestActivationJob(scope, signal),
    enabled: allowed,
    retry: false,
    refetchInterval: ({ state }) =>
      state.data?.job && isActivationJobActive(state.data.job)
        ? state.status === "error"
          ? POLL_AFTER_ERROR_MS
          : POLL_MS
        : false,
  });
  return { query, allowed, isSupported: !!query.data };
}

/**
 * 가져온 매물을 한 번에 활성 등록한다. 서버가 끝까지 처리하므로 화면을 닫아도 되고, 다시 열면 최근 작업을 보인다.
 * 이 기능이 없는 서버에서는 아무것도 보이지 않고 기존 100건씩 등록이 남는다.
 */
export function PropertyActivationJob({
  scope,
  enabled,
  isLocked,
}: {
  scope: ActivationScope;
  enabled: boolean;
  isLocked: boolean;
}) {
  const { query, allowed } = useActivationJob(scope, enabled);
  const { context } = useOfficeAccess();
  if (!allowed || query.isPending || query.data === null) return null;
  if (!query.data) {
    return (
      <Card title="가져온 매물 한 번에 활성 등록">
        <div className="flex flex-wrap items-center gap-3">
          <FormAlert>활성 등록 상태를 불러오지 못했습니다.</FormAlert>
          <Button size="sm" variant="outlined" onClick={() => void query.refetch()}>
            다시 불러오기
          </Button>
        </div>
      </Card>
    );
  }
  return (
    <JobBody
      key={`${context.officeId}:${readTabPrincipalEpoch("member")}`}
      scope={scope}
      job={query.data.job}
      isStale={query.isError}
      isLocked={isLocked}
    />
  );
}

function JobBody({
  scope,
  job,
  isStale,
  isLocked,
}: {
  scope: ActivationScope;
  job: ActivationJob | undefined;
  /** 최신 상태를 읽지 못해 앞서 읽은 값을 보이고 있는지. */
  isStale: boolean;
  isLocked: boolean;
}) {
  const client = useQueryClient();
  const { context } = useOfficeAccess();
  const key = activationJobsKey(context.officeId ?? null, scope);
  const [preview, setPreview] = useState<ActivationPreview>();
  const [managers, setManagers] = useState<ActivationManagers>({});
  const [asking, setAsking] = useState<{ activationId: number; action: "cancel" | "undo" }>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const members = useAssignableMembers();
  const running = job !== undefined && isActivationJobActive(job);
  // 확인창을 연 뒤 작업이 끝났거나 다른 작업으로 바뀌었으면 창을 닫는다. 그대로 누르면 보지 않은 작업을 멈추거나 되돌린다.
  const confirming =
    asking &&
    job?.activationId === asking.activationId &&
    (asking.action === "cancel" ? running && job.cancellable : job.undoable)
      ? asking
      : undefined;

  // 작업이 끝나면 매물 목록과 파일별 등록 상태를 다시 읽게 한다. 첫 조회보다 먼저 끝난 작업도 놓치지 않게 번호와 함께 본다.
  const state = job && !running ? job.activationId : "running";
  const seen = useRef(state);
  useEffect(() => {
    if (seen.current !== state && state !== "running") {
      void client.invalidateQueries({ queryKey: propertyKeys.all });
      void client.invalidateQueries({ queryKey: ["migration", "property-activation"] });
    }
    seen.current = state;
  }, [state, client]);

  const refresh = () => client.invalidateQueries({ queryKey: key });
  const check = useMutation({
    retry: false,
    mutationFn: (next: ActivationManagers) => previewActivationJob(scope, next),
    onMutate: () => {
      setError(undefined);
      setNotice(undefined);
    },
    onSuccess: async (found, next) => {
      setManagers(next);
      if (found.activeActivationId) {
        setPreview(undefined);
        await refresh();
      } else setPreview(found);
    },
    onError: (caught) =>
      setError(describeMigrationError(caught, "활성 등록할 매물을 확인하지 못했습니다.")),
  });
  const start = useMutation({
    retry: false,
    mutationFn: () =>
      startActivationJob(scope, {
        ...managers,
        // 화면에 이름을 보인 사람으로 확정한다. 누르는 사이 서버의 기본값이 바뀌어도 다른 사람이 들어가지 않는다.
        managingMembershipId:
          managers.managingMembershipId ?? preview?.suggestedManager?.membershipId,
      }),
    onMutate: () => setError(undefined),
    onSuccess: (started) => {
      setPreview(undefined);
      if (!started.alreadyRunning) return;
      const nameOf = (id: number | null | undefined) =>
        members.data?.find(({ membershipId }) => membershipId === id)?.displayName;
      const assigned = nameOf(started.managingMembershipId);
      setNotice(
        `이미 시작한 활성 등록이 있어 그 작업을 보입니다. 방금 고른 담당자는 적용되지 않았습니다.${
          assigned ? ` 담당자가 비어 있는 매물은 ${assigned} 담당으로 등록합니다.` : ""
        }`,
      );
    },
    onError: (caught) => {
      if (!isOutcomeUncertain(caught)) {
        setError(describeMigrationError(caught, "활성 등록을 시작하지 못했습니다."));
        return;
      }
      // 이미 시작해 끝났을 수도 있다. 앞서 센 건수로 다시 시작하지 않도록 매물 확인부터 다시 하게 한다.
      setPreview(undefined);
      setError(
        "활성 등록을 시작했는지 확인하지 못했습니다. 아래 상태를 확인하고, 시작하지 않았으면 매물을 다시 확인해 주세요.",
      );
    },
    onSettled: refresh,
  });
  const change = useMutation({
    retry: false,
    mutationFn: (request: { activationId: number; action: "cancel" | "undo" }) =>
      changeActivationJob(request.activationId, request.action),
    onMutate: () => setError(undefined),
    onError: (caught, { action }) =>
      setError(
        isOutcomeUncertain(caught)
          ? "처리됐는지 확인하지 못했습니다. 아래 상태를 확인해 주세요."
          : describeMigrationError(
              caught,
              action === "cancel"
                ? "활성 등록을 멈추지 못했습니다."
                : "활성 등록을 되돌리지 못했습니다.",
            ),
      ),
    onSettled: async () => {
      setAsking(undefined);
      await refresh();
    },
  });
  const busy = check.isPending || start.isPending || change.isPending;
  const disabled = isLocked || isStale || busy;

  return (
    <Card title="가져온 매물 한 번에 활성 등록">
      <div className="grid gap-4">
        <p className="text-caption text-ink-2">
          주소와 담당자가 있는 매물을 사무소에서 쓸 수 있게 등록합니다. 외부에 광고하거나 공개하지
          않습니다. 시작하면 화면을 닫아도 끝까지 진행합니다.
        </p>
        {error ? <FormAlert>{error}</FormAlert> : null}
        {notice ? <FormNotice>{notice}</FormNotice> : null}
        {isStale ? (
          <div className="flex flex-wrap items-center gap-3">
            <FormAlert>최신 상태를 읽지 못해 앞서 확인한 내용을 보이고 있습니다.</FormAlert>
            <Button size="sm" variant="outlined" onClick={() => void refresh()}>
              상태 다시 확인
            </Button>
          </div>
        ) : null}
        {job ? <JobStatus job={job} /> : null}
        {running ? (
          job.cancellable && !isLocked ? (
            <div>
              <Button
                size="sm"
                variant="outlined"
                disabled={disabled}
                onClick={() => setAsking({ activationId: job.activationId, action: "cancel" })}
              >
                남은 매물 멈추기
              </Button>
            </div>
          ) : null
        ) : preview ? (
          <PreviewBody
            preview={preview}
            managers={managers}
            disabled={disabled}
            isStarting={start.isPending}
            onManagers={(next) => check.mutate(next)}
            onStart={() => start.mutate()}
            onClose={() => setPreview(undefined)}
          />
        ) : isLocked ? null : (
          <div className="flex flex-wrap gap-3">
            <Button
              disabled={disabled}
              isLoading={check.isPending}
              guardDoubleClick
              onClick={() => check.mutate({})}
            >
              {job && job.addedFiles > 0
                ? "다시 등록"
                : job
                  ? "남은 매물 확인"
                  : "활성 등록할 매물 확인"}
            </Button>
            {job?.undoable ? (
              <Button
                variant="outlined"
                disabled={disabled}
                onClick={() => setAsking({ activationId: job.activationId, action: "undo" })}
              >
                활성 등록 되돌리기
              </Button>
            ) : null}
          </div>
        )}
      </div>
      <ConfirmDialog
        isOpen={confirming !== undefined}
        title={
          asking?.action === "undo"
            ? "활성 등록을 되돌리시겠습니까?"
            : "남은 매물을 멈추시겠습니까?"
        }
        message={
          asking?.action === "undo"
            ? "이 작업으로 활성 등록한 매물을 임시저장으로 되돌립니다. 이때 채운 주소와 담당자는 비워집니다. 그 뒤에 고쳤거나 방문·계약 등에 쓴 매물은 그대로 둡니다."
            : "이미 활성 등록한 매물은 그대로 두고 남은 매물만 멈춥니다. 나중에 남은 매물을 이어서 등록할 수 있습니다."
        }
        confirmLabel={asking?.action === "undo" ? "되돌리기" : "멈추기"}
        isPending={change.isPending}
        guardConfirm
        onConfirm={() => {
          if (confirming && !disabled) change.mutate(confirming);
        }}
        onCancel={() => {
          if (!change.isPending) setAsking(undefined);
        }}
      />
    </Card>
  );
}

function JobStatus({ job }: { job: ActivationJob }) {
  const undo = job.kind === "UNDO";
  const word = undo ? "되돌리기" : "활성 등록";
  const particle = undo ? "를" : "을";
  const active = isActivationJobActive(job);
  const counting = job.total === null || job.total === undefined;
  return (
    <div className="grid gap-3 rounded-card-flat border border-line p-4">
      <p role="status" className="text-body font-semibold text-ink">
        {job.status === "WAITING"
          ? "가져오기가 끝나기를 기다리고 있습니다."
          : job.status === "RUNNING"
            ? counting
              ? `${word}할 매물을 세고 있습니다.`
              : `${word} 중입니다. ${number(job.total ?? 0)}건 중 ${number(job.processed)}건을 처리했습니다.`
            : job.status === "COMPLETED"
              ? `${word}${particle} 마쳤습니다.`
              : job.status === "CANCELLED"
                ? `${word}${particle} 중간에 멈췄습니다.`
                : (ACTIVATION_JOB_STOP_TEXT[job.stopReason ?? ""] ??
                  "작업이 중간에 멈췄습니다. 이미 처리한 매물은 그대로입니다.")}
      </p>
      {active && !counting ? (
        <progress
          className="w-full"
          aria-label={`${word} 진행률`}
          max={Math.max(job.total ?? 0, 1)}
          value={job.processed}
        />
      ) : null}
      {!counting || !active ? (
        <p className="text-caption text-ink-2">
          {undo ? "임시저장으로 되돌림" : "활성 등록"} {number(job.succeeded)}건 ·{" "}
          {undo ? "이미 임시저장" : "이미 활성"} {number(job.unchanged)}건 ·{" "}
          {undo ? "되돌리지 못함" : "임시저장으로 남음"} {number(job.failed)}건
        </p>
      ) : null}
      {active && job.waitingFiles > 0 ? (
        <p className="text-caption text-ink-2">
          아직 가져오지 않은 매물 파일 {number(job.waitingFiles)}개를 기다립니다. 가져오기가 끝나는
          파일부터 이어서 등록합니다.
          {job.waitingUntil
            ? ` ${formatSeoulDateTime(job.waitingUntil)}까지 시작하지 않으면 기다리기를 마칩니다.`
            : ""}
        </p>
      ) : null}
      {!active && job.addedFiles > 0 ? (
        <FormNotice>
          이 작업이 다루지 않은 매물 파일 {number(job.addedFiles)}개가 묶음에 있습니다. 아래에서
          남은 매물을 확인해 이어서 등록해 주세요.
        </FormNotice>
      ) : null}
      {job.reasons.map(({ reason, count }) => (
        <FailedItems
          key={`${job.activationId}:${reason}`}
          activationId={job.activationId}
          reason={reason}
          count={count}
        />
      ))}
    </div>
  );
}

/** 처리하지 못한 매물을 이유별로 펼쳐 본다. 펼칠 때만 읽는다. */
function FailedItems({
  activationId,
  reason,
  count,
}: {
  activationId: number;
  reason: string;
  count: number;
}) {
  const [isOpen, setOpen] = useState(false);
  const items = useInfiniteQuery({
    queryKey: ["migration", "property-activation-job-items", activationId, reason, count],
    queryFn: ({ pageParam, signal }) =>
      fetchFailedActivations(activationId, reason, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: isOpen,
    retry: false,
  });
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-caption font-semibold text-ink">
        {activationJobReason(reason)} {number(count)}건
      </summary>
      <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-caption">
        {items.data?.pages.flatMap((page) =>
          page.items.map((item) => (
            <li key={item.propertyId}>
              <PropertyLink propertyId={item.propertyId}>{item.name}</PropertyLink>
            </li>
          )),
        )}
      </ul>
      {items.isPending && isOpen ? <p role="status">매물을 불러오는 중입니다.</p> : null}
      {items.isError ? <FormAlert>매물 목록을 불러오지 못했습니다.</FormAlert> : null}
      {items.isError || items.hasNextPage ? (
        <Button
          size="sm"
          variant="outlined"
          className="mt-2"
          disabled={items.isFetching}
          onClick={() =>
            void (items.hasNextPage
              ? items.fetchNextPage()
              : items.refetch({ cancelRefetch: false }))
          }
        >
          {items.isError ? "다시 불러오기" : "더 보기"}
        </Button>
      ) : null}
    </details>
  );
}

function PreviewBody({
  preview,
  managers,
  disabled,
  isStarting,
  onManagers,
  onStart,
  onClose,
}: {
  preview: ActivationPreview;
  managers: ActivationManagers;
  disabled: boolean;
  isStarting: boolean;
  onManagers: (managers: ActivationManagers) => void;
  onStart: () => void;
  onClose: () => void;
}) {
  const { role } = useOfficeAccess();
  const blocked = preview.reasons.filter(({ reason, count }) => reason !== "READY" && count > 0);
  const canStart = preview.ready > 0 || preview.waitingFiles > 0;
  const suggested = preview.suggestedManager;
  // 아직 가져오지 않은 파일에도 담당자가 비어 있는 매물이 있을 수 있어, 지금 0건이어도 누구에게 들어가는지 보인다.
  const showsManager = preview.unassigned > 0 || preview.waitingFiles > 0;
  const unassigned =
    preview.unassigned > 0
      ? `담당자가 비어 있는 ${number(preview.unassigned)}건`
      : "기다리는 파일에서 담당자가 비어 있는 매물";
  return (
    <div className="grid gap-4">
      <p role="status" className="text-body text-ink">
        임시저장 매물 {number(preview.total)}건 가운데 {number(preview.ready)}건을 활성 등록할 수
        있습니다.
        {preview.waitingFiles > 0
          ? ` 아직 가져오지 않은 매물 파일 ${number(preview.waitingFiles)}개는 가져오기가 끝나면 이어서 등록합니다.`
          : ""}
      </p>
      {blocked.length > 0 ? (
        <ul
          aria-label="임시저장으로 남는 매물"
          className="flex list-disc flex-col gap-1 pl-5 text-caption text-ink-2"
        >
          {blocked.map(({ reason, count }) => (
            <li key={reason}>
              {activationJobReason(reason)} {number(count)}건
            </li>
          ))}
        </ul>
      ) : null}
      {showsManager ? (
        role === "DEPUTY" ? (
          <p className="text-caption text-ink-2">
            {unassigned}은{" "}
            {suggested
              ? `${suggested.name} 담당으로 등록합니다.`
              : "담당할 사람이 없어 임시저장으로 남습니다."}
          </p>
        ) : (
          <ManagerChoice
            label={`${unassigned}의 담당자`}
            value={managers.managingMembershipId ?? suggested?.membershipId}
            fallback={suggested}
            placeholder="담당자 선택"
            disabled={disabled}
            onChange={(managingMembershipId) => onManagers({ ...managers, managingMembershipId })}
          />
        )
      ) : null}
      {preview.unresolvedManagers > 0 ? (
        <div className="grid gap-2">
          <FormNotice>
            <span className="block">
              파일에 적힌 담당자를 찾지 못한 매물이 {number(preview.unresolvedManagers)}건 있습니다.
              다른 직원의 매물일 수 있어 저절로 넣지 않습니다.
            </span>
            {preview.managerIssues.map(({ reason, count }) => (
              <span key={reason} className="block">
                {activationManagerIssue(reason)} {number(count)}건
              </span>
            ))}
          </FormNotice>
          {role === "DEPUTY" ? null : (
            <ManagerChoice
              label={`담당자를 찾지 못한 ${number(preview.unresolvedManagers)}건의 담당자`}
              value={managers.unresolvedManagerMembershipId}
              placeholder="고르지 않고 임시저장으로 남기기"
              disabled={disabled}
              onChange={(unresolvedManagerMembershipId) =>
                onManagers({ ...managers, unresolvedManagerMembershipId })
              }
            />
          )}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-3">
        {canStart ? (
          <Button disabled={disabled} isLoading={isStarting} guardDoubleClick onClick={onStart}>
            {preview.ready > 0
              ? `${number(preview.ready)}건 활성 등록`
              : "가져오기가 끝나면 활성 등록"}
          </Button>
        ) : null}
        <Button variant="outlined" disabled={isStarting} onClick={onClose}>
          닫기
        </Button>
      </div>
    </div>
  );
}

function ManagerChoice({
  label,
  value,
  fallback,
  placeholder,
  disabled,
  onChange,
}: {
  label: string;
  value: number | undefined;
  /** 직원 목록을 읽기 전이나 목록에 없을 때도 이름을 보일 사람. */
  fallback?: { membershipId: number; name: string } | null;
  placeholder: string;
  disabled: boolean;
  onChange: (membershipId: number | undefined) => void;
}): ReactNode {
  const members = useAssignableMembers();
  const people = (members.data ?? []).map((member) => ({
    value: String(member.membershipId),
    label: member.displayName,
  }));
  if (fallback && !people.some(({ value: known }) => known === String(fallback.membershipId)))
    people.unshift({ value: String(fallback.membershipId), label: fallback.name });
  // 기본으로 넣을 사람이 없으면 고르지 않은 상태로 되돌릴 수 있어야 한다.
  const options = fallback ? people : [{ value: "", label: placeholder }, ...people];
  return (
    <MemberSelectField
      label={label}
      disabled={disabled || !members.isSuccess}
      value={value === undefined ? "" : String(value)}
      options={options}
      onValueChange={(next) => onChange(next ? Number(next) : undefined)}
    />
  );
}

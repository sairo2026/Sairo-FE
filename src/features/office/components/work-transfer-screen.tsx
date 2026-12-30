"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { TRANSFER_KINDS } from "@/lib/api/contracts/work-transfer.schema";
import type {
  TransferItem,
  TransferKind,
  TransferPreviewResponse,
} from "@/lib/api/contracts/work-transfer.schema";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { MutedNote } from "@/shared/components/feedback/page-parts";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Chip } from "@/shared/components/ui/chip";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SecondaryLink } from "@/shared/components/ui/secondary-link";
import { Checkbox, RadioGroup } from "@/shared/components/ui/select-field";
import { fieldErrorMap } from "@/shared/lib/api-messages";
import { formatSeoulDate } from "@/shared/lib/format";
import { isFreshQuery } from "@/shared/lib/query-fresh";
import { blockHeldKeyRepeat, withWriteReference } from "@/shared/lib/write-outcome";
import { invalidateAssignmentCaches } from "@/shared/session/assignment-caches";
import { useAllApprovedMemberships } from "@/shared/session/assignable-members";
import { authContextQueryKey } from "@/shared/session/auth-context-key";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import {
  readConfirmedSessionPrincipal,
  readTabPrincipalEpoch,
} from "@/shared/session/session-principal";
import {
  forgetUnconfirmedTransfer,
  rememberUnconfirmedTransfer,
} from "@/shared/session/unconfirmed-handover";
import type { TransferJob } from "@/shared/session/unconfirmed-handover";
import { transferWork } from "../api/work-transfer.api";
import { useUnconfirmedTransfer } from "../hooks/use-unconfirmed-transfer";
import { transferKeys, useTransferItems, useTransferPreview } from "../hooks/work-transfer-queries";
import { describeOfficeError, isApiCode } from "../model/messages";
import {
  DELEGATIONS_PATH,
  TRANSFER_KIND_LABEL,
  TRANSFER_SELECT_LIMIT,
  countText,
  createTransferJob,
  describeUnknownResult,
  isTransferExpired,
  itemKey,
  itemTitle,
  resultText,
  runTransfer,
  seoulDateAfter,
} from "../model/work-transfer";
import type { TransferOutcome } from "../model/work-transfer";

const RECHECK_LABEL = "결과 다시 확인";
const EXPIRED_MESSAGE =
  "보낸 지 하루 가까이 지나 결과를 자동으로 확인할 수 없습니다. 아래 목록과 받을 사람의 업무를 직접 확인해 주세요.";
const STORAGE_BLOCKED_MESSAGE =
  "브라우저가 이 사이트의 저장을 막고 있어 업무를 넘기지 않았습니다. 저장하지 못하면 중간에 연결이 끊겼을 때 넘어갔는지 확인할 수 없습니다. 브라우저 설정에서 이 사이트의 데이터 저장을 허용하거나 다른 브라우저에서 다시 넘겨 주세요.";

type Failure = { key: string; title: string; reason: string };
type Result = { text: string; isLeave: boolean; needsReschedule: number; failures: Failure[] };

/** 넘길 업무를 하나씩 골라 완전히 넘기거나 휴가 동안 맡긴다. 대표만 쓸 수 있다. */
export function WorkTransferScreen({ membershipId }: { membershipId: number }) {
  const { role } = useOfficeAccess();
  if (role !== "OWNER") return <ErrorScreen kind="forbidden" />;
  return <TransferLoader membershipId={membershipId} />;
}

function TransferLoader({ membershipId }: { membershipId: number }) {
  const query = useTransferPreview(membershipId);
  return (
    <QueryGate query={query} loadingLabel="넘길 업무를 불러오는 중입니다.">
      {(preview) => <TransferBody preview={preview} />}
    </QueryGate>
  );
}

function TransferBody({ preview }: { preview: TransferPreviewResponse }) {
  const fromId = preview.fromMembershipId;
  const fromName = preview.fromName ? `${preview.fromName}님` : "이 구성원";
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const members = useAllApprovedMemberships();
  const [kind, setKind] = useState<TransferKind>(
    () =>
      TRANSFER_KINDS.find((item) =>
        preview.kinds.some((count) => count.targetType === item && count.count > 0),
      ) ?? "CUSTOMER",
  );
  const [selected, setSelected] = useState<ReadonlyMap<string, TransferItem>>(new Map());
  const [mode, setMode] = useState("TRANSFER");
  const [returnOn, setReturnOn] = useState("");
  const [earliest] = useState(() => seoulDateAfter(1));
  const [receiverId, setReceiverId] = useState("");
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<Result>();
  const [confirming, setConfirming] = useState(false);
  const [isSending, setIsSending] = useState(false);
  // 화면을 열어 둔 채 기간이 지난 것을 누른 순간 알게 된 요청의 키.
  const [expiredKey, setExpiredKey] = useState<string>();
  const [epoch] = useState(() => readTabPrincipalEpoch("member"));
  // 고를 때와 응답에서 받은 이름을 기억해 두었다가 안내에 쓴다. 저장소에는 남기지 않는다.
  const titles = useRef(new Map<string, string>());
  const sending = useRef(false);
  const messageRef = useRef<HTMLDivElement>(null);
  const stored = useUnconfirmedTransfer(fromId);
  // 이 화면에서 보내 응답을 기다리는 동안에는 아직 미확인으로 알리지 않는다.
  const unconfirmed = isSending ? null : stored;
  const isLeave = mode === "LEAVE";
  const locked = isSending || unconfirmed !== null || isReadOnly;

  useEffect(() => {
    if (error || result) messageRef.current?.focus();
  }, [error, result]);

  const membersFresh = isFreshQuery(members);
  // 서버는 승인된 대표와 소속공인중개사에게만 넘긴다.
  const candidates = (membersFresh ? members.data.items : []).filter(
    (item) => item.membershipId !== fromId && (item.role === "OWNER" || item.role === "AGENT"),
  );
  const chosen = [...selected.values()];
  const visits = chosen.filter((item) => item.targetType === "VISIT").length;

  function receiverOf(membershipId: number): string {
    const name = members.data?.items.find(
      (item) => item.membershipId === membershipId,
    )?.displayName;
    return name ? `${name}님` : "받을 사람";
  }

  function changeSelection(items: readonly TransferItem[], checked: boolean) {
    for (const item of items) {
      if (item.title) titles.current.set(itemKey(item), item.title);
    }
    setSelected((current) => {
      const next = new Map(current);
      for (const item of items) {
        if (!checked) next.delete(itemKey(item));
        else if (next.size < TRANSFER_SELECT_LIMIT) next.set(itemKey(item), item);
      }
      return next;
    });
    setErrors((current) => ({ ...current, items: undefined }));
  }

  function toResult(job: TransferJob): Result {
    const receiver = receiverOf(job.toMembershipId);
    const verb = job.mode === "LEAVE" ? "맡겼습니다" : "넘겼습니다";
    const failed = job.failures.length > 0 ? ` ${job.failures.length}건은 그대로 있습니다.` : "";
    // 하나도 맡기지 못하면 서버는 위임을 만들지 않는다.
    const none =
      job.mode === "LEAVE"
        ? "맡긴 업무가 없어 휴가 위임을 만들지 않았습니다."
        : "담당이 바뀐 업무가 없습니다.";
    return {
      text:
        job.moved > 0
          ? `${receiver}에게 ${job.moved}건을 ${verb}.${failed}`
          : `${none}${failed}`,
      isLeave: job.mode === "LEAVE" && job.moved > 0,
      needsReschedule: job.needsReschedule,
      failures: job.failures.map((item) => ({
        key: itemKey(item),
        title: itemTitle(item.targetType, titles.current.get(itemKey(item))),
        reason: resultText(item.result),
      })),
    };
  }

  /** 아직 보내지 못한 항목만 골라 둔 채로 남기고, 내용이 바뀐 항목은 새 version으로 다시 고른 상태로 둔다. */
  function keepRest(job: TransferJob, includesUnsent: boolean) {
    const rest = new Map<string, TransferItem>();
    const put = (item: { targetType: string; targetId: number; version: number }) => {
      const targetType = TRANSFER_KINDS.find((value) => value === item.targetType);
      if (!targetType) return;
      const key = itemKey(item);
      rest.set(key, {
        targetType,
        targetId: item.targetId,
        version: item.version,
        title: titles.current.get(key) ?? null,
      });
    };
    if (includesUnsent) job.batches.flat().forEach(put);
    for (const { version, ...item } of job.failures) {
      if (item.result === "VERSION_CONFLICT" && version !== null) put({ ...item, version });
    }
    setSelected(rest);
  }

  function showOutcome({ status, job, isRecheck, error: caught }: TransferOutcome) {
    if (status === "switched") return;
    if (status === "unknown") {
      setError(withWriteReference(describeUnknownResult(caught, RECHECK_LABEL), caught));
      return;
    }
    if (status === "expired" && isRecheck) {
      setExpiredKey(job.key);
      return;
    }
    keepRest(job, status !== "done");
    // 나눠 보낸 앞 묶음은 이미 넘어갔으므로 뒤에서 멈춰도 그 결과를 함께 알린다.
    if (status === "done" || job.moved > 0 || job.failures.length > 0) setResult(toResult(job));
    if (status === "done") return;
    if (status === "blocked") {
      setError(STORAGE_BLOCKED_MESSAGE);
      return;
    }
    if (status === "expired") {
      setError(
        "연결을 기다리는 동안 시간이 오래 지나 남은 업무를 보내지 않았습니다. 고른 업무를 확인한 뒤 다시 넘겨 주세요.",
      );
      return;
    }
    const fields = fieldErrorMap(caught);
    if (fields.toMembershipId || isApiCode(caught, "RESOURCE_NOT_FOUND")) {
      setReceiverId("");
      setErrors({ receiver: "지금 받을 수 없는 구성원입니다. 다른 사람을 골라 주세요." });
      setError("받을 사람을 확인하지 못해 고른 업무를 넘기지 못했습니다.");
    } else if (fields.returnOn) {
      setErrors({ returnOn: "돌려받을 날은 내일 이후로 골라 주세요." });
      setError("돌려받을 날을 확인해 주세요. 고른 업무는 넘기지 않았습니다.");
    } else if (fields.delegationId) {
      setError(
        "나눠 맡기는 사이 이 휴가 위임이 끝나 남은 업무를 맡기지 못했습니다. 남은 업무를 확인한 뒤 다시 맡겨 주세요.",
      );
    } else {
      setError(describeOfficeError(caught, "고른 업무를 넘기지 못했습니다. 다시 시도해 주세요."));
    }
  }

  async function start(job: TransferJob, isRecheck: boolean) {
    if (sending.current || isReadOnly) return;
    setError(undefined);
    setResult(undefined);
    if (epoch !== readTabPrincipalEpoch("member")) {
      setConfirming(false);
      setError("로그인한 계정이 바뀌었습니다. 화면을 새로 열어 주세요.");
      return;
    }
    const principal = readConfirmedSessionPrincipal("member");
    if (principal === null) {
      // 누구의 요청인지 모르면 새로고침 뒤에 결과를 다시 확인할 수 없으므로 보내지 않는다.
      setConfirming(false);
      setError("로그인한 계정을 아직 확인하지 못했습니다. 잠시 뒤 다시 눌러 주세요.");
      void queryClient.invalidateQueries({ queryKey: authContextQueryKey });
      return;
    }
    sending.current = true;
    setIsSending(true);
    const outcome = await runTransfer({
      fromMembershipId: fromId,
      job,
      isRecheck,
      send: async (request, key) => {
        const response = await transferWork(request, key);
        // 새로고침한 뒤 확인한 결과에도 이름을 붙인다.
        for (const item of response.items) {
          if (item.title) titles.current.set(itemKey(item), item.title);
        }
        return response;
      },
      remember: (next) => rememberUnconfirmedTransfer(principal, fromId, next),
      isSameAccount: () => epoch === readTabPrincipalEpoch("member"),
    });
    const isStillUnknown =
      outcome.status === "unknown" || (outcome.status === "expired" && outcome.isRecheck);
    if (!isStillUnknown) forgetUnconfirmedTransfer(principal, fromId);
    sending.current = false;
    setIsSending(false);
    setConfirming(false);
    if (epoch !== readTabPrincipalEpoch("member")) return;
    showOutcome(outcome);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: transferKeys.all }),
      invalidateAssignmentCaches(queryClient),
    ]);
  }

  /** 서버가 멱등 키를 버린 뒤에는 결과를 알 수 없어, 대표가 담당을 직접 확인하고 푼다. */
  function closeExpired() {
    const principal = readConfirmedSessionPrincipal("member");
    setError(undefined);
    setSelected(new Map());
    if (principal) forgetUnconfirmedTransfer(principal, fromId);
  }

  function review() {
    const next = {
      receiver: receiverId === "" ? "받을 사람을 골라 주세요." : undefined,
      items: chosen.length === 0 ? "넘길 업무를 하나 이상 골라 주세요." : undefined,
      returnOn:
        isLeave && (returnOn === "" || returnOn < seoulDateAfter(1))
          ? "돌려받을 날은 내일 이후로 골라 주세요."
          : undefined,
    };
    setErrors(next);
    if (Object.values(next).some(Boolean)) return;
    setError(undefined);
    setResult(undefined);
    setConfirming(true);
  }

  const expired =
    unconfirmed !== null &&
    (unconfirmed.key === expiredKey || isTransferExpired(unconfirmed.sentAt));
  // 새로고침한 뒤에는 오류가 남아 있지 않으므로 왜 확인이 필요한지 다시 알린다.
  const alert = expired
    ? EXPIRED_MESSAGE
    : (error ?? (unconfirmed ? describeUnknownResult(undefined, RECHECK_LABEL) : undefined));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="업무 골라 넘기기"
        description={`${fromName}이 맡은 업무 가운데 넘길 것을 고릅니다.`}
        descriptionSize="caption"
        actions={
          <div className="flex flex-wrap gap-2">
            <SecondaryLink href={DELEGATIONS_PATH}>휴가 위임</SecondaryLink>
            <SecondaryLink href={`/members/${fromId}`}>구성원 상세</SecondaryLink>
          </div>
        }
      />
      <div ref={messageRef} tabIndex={-1} className="flex flex-col gap-3 outline-none empty:hidden">
        {result ? <TransferResult result={result} /> : null}
        {alert ? <FormAlert>{alert}</FormAlert> : null}
      </div>
      {unconfirmed ? (
        <div className="flex flex-col items-start gap-3 rounded-card-flat border border-line bg-white p-5">
          <p className="min-w-0 break-words text-body text-ink">
            확인할 요청: {receiverOf(unconfirmed.toMembershipId)}에게{" "}
            {countText(unconfirmed.batches.flat())}{" "}
            {unconfirmed.mode === "LEAVE" ? "맡기기" : "넘기기"}
            {unconfirmed.moved > 0 ? ` (앞서 ${unconfirmed.moved}건은 넘어갔습니다)` : ""}
          </p>
          <Button
            size="form"
            disabled={isReadOnly}
            onClick={(event) => {
              if (expired) {
                // 두 번 누르기로 안내를 읽기 전에 잠금이 풀리지 않게 한다.
                if (event.detail <= 1) closeExpired();
              } else void start(unconfirmed, true);
            }}
            onKeyDown={blockHeldKeyRepeat}
          >
            {expired ? "직접 확인했습니다" : RECHECK_LABEL}
          </Button>
        </div>
      ) : null}
      <Card title="1. 넘길 업무">
        <div className="flex flex-col gap-5">
          <div role="group" aria-label="업무 종류" className="flex flex-wrap gap-2">
            {TRANSFER_KINDS.map((item) => {
              const count = preview.kinds.find((value) => value.targetType === item);
              return (
                <Chip key={item} isSelected={kind === item} onClick={() => setKind(item)}>
                  {TRANSFER_KIND_LABEL[item]}
                  {count
                    ? ` ${count.count.toLocaleString("ko-KR")}건${count.capped ? " 이상" : ""}`
                    : ""}
                </Chip>
              );
            })}
          </div>
          <ItemPicker
            key={kind}
            fromId={fromId}
            kind={kind}
            selected={selected}
            disabled={locked}
            onChange={changeSelection}
          />
          <div className="flex flex-wrap items-center gap-3">
            <p role="status" className="text-body text-ink">
              {chosen.length > 0 ? `고른 업무: ${countText(chosen)}` : "고른 업무가 없습니다."}
            </p>
            {chosen.length > 0 && !locked ? (
              <button
                type="button"
                className="text-caption font-semibold text-primary clickable-link"
                onClick={() => setSelected(new Map())}
              >
                고른 업무 지우기
              </button>
            ) : null}
          </div>
          {chosen.length >= TRANSFER_SELECT_LIMIT ? (
            <MutedNote>
              한 번에 1,000건까지 고를 수 있습니다. 먼저 넘긴 뒤 이어서 골라 주세요.
            </MutedNote>
          ) : null}
          {errors.items ? (
            <p role="alert" className="text-caption text-danger">
              {errors.items}
            </p>
          ) : null}
          <MutedNote>
            방문·잔금·만기에서 자동으로 만들어진 업무는 방문과 계약의 담당자를 따라가므로 여기에
            보이지 않습니다.
          </MutedNote>
        </div>
      </Card>
      <Card title="2. 받을 사람과 방법">
        <div className="flex flex-col gap-5">
          {members.isError && !members.isFetching ? (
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
              있습니다.
            </p>
          ) : (
            <MemberSelectField
              label="받을 사람"
              searchableMembers={candidates}
              value={receiverId}
              options={[
                { value: "", label: membersFresh ? "받을 사람 선택" : "불러오는 중" },
                ...candidates.map((item) => ({
                  value: String(item.membershipId),
                  label: item.displayName,
                })),
              ]}
              onValueChange={(value) => {
                setReceiverId(value);
                setErrors((current) => ({ ...current, receiver: undefined }));
              }}
              error={errors.receiver}
              disabled={locked || !membersFresh}
            />
          )}
          {membersFresh && members.data.truncated ? (
            <MutedNote>구성원이 많아 받을 사람이 일부만 보입니다.</MutedNote>
          ) : null}
          <RadioGroup
            legend="넘기는 방법"
            name="transfer-mode"
            value={mode}
            options={[
              { value: "TRANSFER", label: "완전히 넘기기", isDisabled: locked },
              { value: "LEAVE", label: "휴가 동안 맡기기", isDisabled: locked },
            ]}
            onValueChange={(value) => {
              setMode(value);
              setErrors((current) => ({ ...current, returnOn: undefined }));
            }}
          />
          {isLeave ? (
            <div className="flex flex-col gap-3">
              <DateTimeField
                label="돌려받을 날"
                kind="date"
                required
                min={earliest}
                value={returnOn}
                onValueChange={(value) => {
                  setReturnOn(value);
                  setErrors((current) => ({ ...current, returnOn: undefined }));
                }}
                error={errors.returnOn}
                disabled={locked}
                className="sm:max-w-xs"
              />
              <MutedNote>
                이날이 되어도 자동으로 돌아오지 않습니다. 대표가 휴가 위임 화면에서 돌려받기를
                눌러야 합니다. 그사이 담당이 다시 바뀐 업무는 돌아오지 않습니다.
              </MutedNote>
            </div>
          ) : null}
          <div>
            <Button
              size="form"
              onClick={review}
              onKeyDown={blockHeldKeyRepeat}
              isLoading={isSending}
              disabled={locked || !membersFresh}
            >
              {isLeave ? "고른 업무 맡기기" : "고른 업무 넘기기"}
            </Button>
          </div>
        </div>
      </Card>
      <ConfirmDialog
        isOpen={confirming}
        title={isLeave ? "휴가 동안 맡기시겠습니까?" : "고른 업무를 넘기시겠습니까?"}
        message={
          <div className="flex flex-col gap-3">
            <p>
              {fromName}이 맡은 {countText(chosen)}의 담당을 {receiverOf(Number(receiverId))}으로
              바꿉니다.
            </p>
            {isLeave && returnOn !== "" ? (
              <p>
                돌려받을 날은 {formatSeoulDate(returnOn)}입니다. 자동으로 돌아오지 않고, 그사이
                담당이 다시 바뀐 업무는 돌아오지 않습니다.
              </p>
            ) : null}
            {visits > 0 ? (
              <p>
                방문 {visits}건은 지금 고객에게 보낸 링크가 끝납니다. 새 담당자가 링크를 다시 보내야
                합니다.
              </p>
            ) : null}
          </div>
        }
        confirmLabel={isLeave ? "맡기기" : "넘기기"}
        isPending={isSending}
        guardConfirm
        onConfirm={() =>
          void start(
            createTransferJob({
              toMembershipId: Number(receiverId),
              returnOn: isLeave ? returnOn : null,
              items: chosen,
            }),
            false,
          )
        }
        onCancel={() => {
          if (!isSending) setConfirming(false);
        }}
      />
    </div>
  );
}

function TransferResult({ result }: { result: Result }) {
  return (
    <>
      <FormNotice>
        {result.text}
        {result.needsReschedule > 0
          ? ` 방문 ${result.needsReschedule}건은 새 담당자의 다른 일정과 겹쳐 시간을 다시 잡아야 합니다.`
          : ""}
        {result.isLeave ? (
          <>
            {" "}
            <Link href={DELEGATIONS_PATH} className="font-semibold text-primary clickable-link">
              휴가 위임 보기
            </Link>
          </>
        ) : null}
      </FormNotice>
      {result.failures.length > 0 ? (
        <section
          aria-label="넘기지 못한 업무"
          className="rounded-control border border-line bg-white p-4"
        >
          <h2 className="text-body font-semibold text-ink">
            넘기지 못한 업무 {result.failures.length}건
          </h2>
          <ul className="mt-3 flex max-h-72 flex-col gap-2 overflow-y-auto">
            {result.failures.map((item) => (
              <li key={item.key} className="min-w-0 break-words text-caption text-ink-2">
                <span className="font-semibold text-ink">{item.title}</span> {item.reason}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

function ItemPicker({
  fromId,
  kind,
  selected,
  disabled,
  onChange,
}: {
  fromId: number;
  kind: TransferKind;
  selected: ReadonlyMap<string, TransferItem>;
  disabled: boolean;
  onChange: (items: readonly TransferItem[], checked: boolean) => void;
}) {
  const query = useTransferItems(fromId, kind);
  const label = TRANSFER_KIND_LABEL[kind];
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  if (query.isPending) {
    return (
      <p role="status" className="text-body text-ink-2">
        {label} 목록을 불러오고 있습니다.
      </p>
    );
  }
  const allChosen = items.length > 0 && items.every((item) => selected.has(itemKey(item)));
  const isFull = selected.size >= TRANSFER_SELECT_LIMIT;
  return (
    <div className="flex min-w-0 flex-col items-start gap-3">
      {query.isError ? (
        <p role="alert" className="text-caption text-status-danger-text">
          {describeOfficeError(query.error, `${label} 목록을 불러오지 못했습니다.`)}{" "}
          <button
            type="button"
            className="underline clickable-link"
            onClick={() =>
              void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())
            }
          >
            다시 불러오기
          </button>
        </p>
      ) : items.length === 0 ? (
        <p role="status" className="text-body text-ink-2">
          넘길 {label} 항목이 없습니다.
        </p>
      ) : null}
      {items.length > 0 ? (
        <>
          <Checkbox
            label={`불러온 ${label} ${items.length}건 모두 고르기`}
            checked={allChosen}
            disabled={disabled || (isFull && !allChosen)}
            onCheckedChange={(checked) => onChange(items, checked)}
          />
          <ul
            aria-label={`${label} 목록`}
            className="flex max-h-80 w-full min-w-0 flex-col overflow-y-auto rounded-control border border-line px-4 py-2"
          >
            {items.map((item) => {
              const checked = selected.has(itemKey(item));
              return (
                <li key={itemKey(item)} className="min-w-0">
                  <Checkbox
                    label={
                      <span className="min-w-0 break-words">
                        {item.title ??
                          (kind === "VISIT" ? "고객을 정하지 않은 방문" : `이름 없는 ${label}`)}
                      </span>
                    }
                    checked={checked}
                    disabled={disabled || (isFull && !checked)}
                    onCheckedChange={(next) => onChange([item], next)}
                  />
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
      {query.hasNextPage && !query.isError ? (
        <Button
          variant="ghost"
          size="sm"
          isLoading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {label} 더 보기
        </Button>
      ) : null}
    </div>
  );
}

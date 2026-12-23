"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { WithdrawalPreviewResponse } from "@/lib/api/contracts/auth.schema";
import { ApiError, ApiNetworkError } from "@/shared/api/client";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { PageHeader } from "@/shared/components/ui/page-header";
import { Checkbox } from "@/shared/components/ui/select-field";
import { TableScroll } from "@/shared/components/ui/table-scroll";
import { fetchWithdrawalPreview, probeSessionAccount, withdrawAccount } from "../api/account.api";
import { WITHDRAWAL_COPY, describeRetentionPeriod } from "../model/withdrawal-copy";
import {
  getWithdrawalLock,
  setWithdrawalLock,
  useWithdrawalLock,
  type WithdrawalLock,
} from "../model/withdrawal-lock";
import { announceSessionChange } from "@/shared/session/session-broadcast";

const previewQueryKey = ["auth", "withdrawal-preview"] as const;
// 탈퇴 요청의 진행·미확정 잠금은 ../model/withdrawal-lock.ts의 탭 메모리에 둔다(다시 로그인해 쿼리 캐시가 비워져도 남는다).
// 탈퇴 상태를 묻는 API가 없어 응답 유실 뒤의 로그인 종료는 탈퇴와 일반 세션 만료를 구분할 수 없으므로 성공으로 보지 않는다.

/** 탈퇴를 보내기 전에 이미 세션이 끝나 있었다. 탈퇴가 처리된 것이 아니다. */
class SessionEndedBeforeError extends Error {
  constructor() {
    super("session ended before withdrawal");
    this.name = "SessionEndedBeforeError";
  }
}

/** 계정을 확인하지 못했다(조회 실패·지연). 아무것도 보내지 않는다. */
class AccountUnverifiedError extends Error {
  constructor(readonly isOpenedAccountUnknown = false) {
    super("account-unverified");
    this.name = "AccountUnverifiedError";
  }
}

/** 탈퇴를 확인한 뒤 보내기 전에 로그인한 계정이 바뀌었다. 아무것도 보내지 않는다. */
class AccountChangedError extends Error {
  constructor() {
    super("account changed before withdrawal");
    this.name = "AccountChangedError";
  }
}

function isLastOwnerError(error: unknown): boolean {
  return error instanceof ApiError && error.code === "LAST_OWNER";
}

/** 서버가 요청을 읽고 거절했음이 확인된 오류(4xx)인지. 408은 응답을 못 받은 경우라 제외한다. */
function isDefiniteRejection(error: unknown): boolean {
  return (
    error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408
  );
}

function describeWithdrawalError(error: unknown): string {
  if (error instanceof ApiError && error.code === "STEP_UP_REQUIRED") {
    return WITHDRAWAL_COPY.errors.stepUp;
  }
  // 응답을 받지 못했거나 서버 오류면 서버가 탈퇴를 처리하고 세션을 끝냈을 수 있어 "변경되지 않았다"고 말하지 않는다.
  return isDefiniteRejection(error)
    ? WITHDRAWAL_COPY.errors.failed
    : WITHDRAWAL_COPY.errors.unconfirmed;
}

function RetainedItemsTable({ items }: { items: WithdrawalPreviewResponse["retainedItems"] }) {
  if (items.length === 0) return null;
  return (
    <section aria-label={WITHDRAWAL_COPY.retainedTitle} className="flex flex-col gap-3">
      <h2 className="text-h3 font-semibold text-ink">{WITHDRAWAL_COPY.retainedTitle}</h2>
      <p className="text-caption text-ink-2">{WITHDRAWAL_COPY.retainedIntro}</p>
      <TableScroll
        label={WITHDRAWAL_COPY.retainedTitle}
        className="rounded-control border border-line"
      >
        <table className="w-full min-w-[34rem] border-collapse text-left text-caption">
          <caption className="sr-only">{WITHDRAWAL_COPY.retainedTitle}</caption>
          <thead className="bg-surface">
            <tr>
              {WITHDRAWAL_COPY.retainedColumns.map((column) => (
                <th key={column} scope="col" className="px-3 py-2 font-semibold text-ink">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.itemCode} className="border-t border-line align-top">
                <td className="px-3 py-2 text-ink">{item.itemName}</td>
                <td className="px-3 py-2 text-ink-2">{item.reason}</td>
                <td className="px-3 py-2 text-ink-2">{item.reviewTargetLaws.join(", ")}</td>
                <td className="px-3 py-2 text-ink-2">
                  {describeRetentionPeriod(item.retentionDays, item.anchorEvent)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      <p className="text-caption text-ink-2">{WITHDRAWAL_COPY.retainedFooter}</p>
    </section>
  );
}

function LastOwnerRestriction() {
  return (
    <section
      role="alert"
      className="flex flex-col gap-3 rounded-control bg-primary-soft px-4 py-4 text-ink"
    >
      <p className="text-body">{WITHDRAWAL_COPY.lastOwner.body}</p>
      <div className="flex flex-wrap gap-4 text-body font-semibold">
        <Link href="/members/owner-transfer" className="underline clickable-link">
          {WITHDRAWAL_COPY.lastOwner.transfer}
        </Link>
        <Link href="/office/close" className="underline clickable-link">
          {WITHDRAWAL_COPY.lastOwner.close}
        </Link>
      </div>
    </section>
  );
}

function WithdrawalView({ preview }: { preview: WithdrawalPreviewResponse }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [isConfirmed, setIsConfirmed] = useState(false);
  const [error, setError] = useState<string>();
  const [isSessionEnded, setIsSessionEnded] = useState(false);
  const [isBlockedByOwner, setIsBlockedByOwner] = useState(false);
  // 결과 미확정 잠금은 화면이 바뀌거나 다시 로그인해도 남아 있어야 하므로 탭 메모리 저장소에서 읽는다.
  const lock = useWithdrawalLock();
  const isUnconfirmed = lock === "unconfirmed";
  const setLock = setWithdrawalLock;
  // 이 화면을 열었을 때 로그인해 있던 계정. 확인 뒤 다른 계정으로 바뀌면 탈퇴 요청을 보내지 않는다.
  // 확인하지 못했다면(undefined) 탈퇴 요청을 보내지 않는다(되돌릴 수 없는 요청이라 확인된 경우에만 보낸다).
  const openedAccountRef = useRef<string | number>(undefined);
  const [isAccountChecked, setIsAccountChecked] = useState(false);
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const captureOpenedAccount = useCallback(async () => {
    const probe = await probeSessionAccount();
    if (probe.state === "active" && probe.accountId !== undefined) {
      if (openedAccountRef.current === undefined) openedAccountRef.current = probe.accountId;
    }
    if (isMountedRef.current) setIsAccountChecked(true);
  }, []);
  useEffect(() => {
    void captureOpenedAccount();
  }, [captureOpenedAccount]);

  const mutation = useMutation({
    mutationFn: async (previousLock: WithdrawalLock) => {
      // 요청을 시작하는 순간 잠금을 건다. 화면이 바뀌어도 새 화면이 같은 요청을 다시 보내지 못한다.
      setLock("pending");
      const { state: probe, accountId } = await probeSessionAccount();
      const openedAccount = openedAccountRef.current;
      if (probe === "active") {
        if (openedAccount === undefined) {
          // 화면을 열 때의 계정을 알 수 없다. 기준을 새로 채택하지 않고 이 화면에서는 계속 보내지 않는다(다시 열면 진입 시 확인).
          setLock(previousLock === "unconfirmed" ? "unconfirmed" : false);
          throw new AccountUnverifiedError(true);
        }
        if (accountId === undefined) {
          // 지금 계정을 확인하지 못했다. 확인된 경우에만 보낸다.
          setLock(previousLock === "unconfirmed" ? "unconfirmed" : false);
          throw new AccountUnverifiedError();
        }
        if (accountId !== openedAccount) {
          // 다른 계정의 세션으로 DELETE가 나가지 않게 한다. 앞선 요청의 미확정 상태는 그대로 둔다.
          setLock(previousLock === "unconfirmed" ? "unconfirmed" : false);
          throw new AccountChangedError();
        }
      }
      if (probe === "ended") {
        if (previousLock === "unconfirmed") {
          // 앞선 요청의 결과를 모르는데 로그인이 끝나 있다. 탈퇴인지 세션 만료인지 가를 수 없어 성공이라고 하지 않는다.
          setLock("unconfirmed");
          throw new ApiNetworkError("network");
        }
        // 보내기 전부터 로그인이 끝나 있었다. 아무것도 보내지 않았다.
        setLock(false);
        throw new SessionEndedBeforeError();
      }
      // 앞선 시도의 결과를 모르는데 상태도 확인하지 못하면 이미 처리됐을 수 있는 요청을 다시 보내지 않는다.
      if (probe === "unknown" && previousLock === "unconfirmed") {
        setLock("unconfirmed");
        throw new ApiNetworkError("network");
      }
      // 계정을 확인하지 못했으면(연결 실패·지연 등) 되돌릴 수 없는 탈퇴 요청을 보내지 않는다.
      if (probe === "unknown") {
        setLock(false);
        throw new AccountUnverifiedError(openedAccount === undefined);
      }
      try {
        await withdrawAccount();
      } catch (caught) {
        // 응답을 받지 못했다면 처리 여부를 모른다. 확인 조회에서 로그인이 끝나 있어도 탈퇴로 단정하지 않는다.
        // 앞선 요청의 결과를 모르는 채로 보낸 재요청이 거절돼도 앞선 요청의 처리 여부는 가려지지 않는다.
        setLock(
          isDefiniteRejection(caught) && previousLock !== "unconfirmed" ? false : "unconfirmed",
        );
        throw caught;
      }
    },
    onSuccess: () => {
      setLock(false);
      announceSessionChange({ type: "signed-out", scope: "member" });
      queryClient.clear();
      router.replace("/login?notice=withdrawn");
    },
    onError: (caught) => {
      if (caught instanceof AccountChangedError) {
        setError(WITHDRAWAL_COPY.errors.accountChanged);
        return;
      }
      if (caught instanceof AccountUnverifiedError) {
        setError(
          caught.isOpenedAccountUnknown
            ? WITHDRAWAL_COPY.errors.accountUnverifiedReopen
            : WITHDRAWAL_COPY.errors.accountUnverified,
        );
        return;
      }
      if (caught instanceof SessionEndedBeforeError) {
        setLock(false);
        setIsSessionEnded(true);
        setError(WITHDRAWAL_COPY.errors.sessionEnded);
        return;
      }
      // 잠금은 mutationFn이 정한다(응답을 못 받았거나 앞선 요청의 결과를 모르는 시도는 남기고 4xx 거절은 푼다).
      // 마지막 대표 거절도 재요청에 대한 답일 뿐이라 앞선 요청이 미확정이었다면 그 상태를 지우지 않는다.
      if (isLastOwnerError(caught)) {
        setIsBlockedByOwner(true);
        return;
      }
      const isStillUnconfirmed = getWithdrawalLock() === "unconfirmed";
      const isStepUp = caught instanceof ApiError && caught.code === "STEP_UP_REQUIRED";
      setError(
        isStillUnconfirmed && !isStepUp
          ? WITHDRAWAL_COPY.errors.unconfirmed
          : describeWithdrawalError(caught),
      );
    },
  });

  // 진입 시 계정 확인이 끝나기 전에는 누를 수 없게 로딩으로 둔다.
  const isInFlight = lock === "pending" || mutation.isPending;
  const isWaitingAccount = !isAccountChecked;

  function submit() {
    if (!isConfirmed) {
      setError(WITHDRAWAL_COPY.errors.confirmRequired);
      return;
    }
    // 이미 보낸 요청(다른 화면에서 시작한 것 포함)의 결과를 기다리는 중에는 다시 보내지 않는다.
    if (isInFlight || isWaitingAccount) return;
    setError(undefined);
    setIsSessionEnded(false);
    mutation.mutate(lock);
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <div className="flex flex-col gap-3">
          {WITHDRAWAL_COPY.paragraphs.map((paragraph) => (
            <p key={paragraph} className="text-body text-ink">
              {paragraph}
            </p>
          ))}
          {preview.kakaoLinked ? (
            <p className="text-body text-ink">{WITHDRAWAL_COPY.kakao}</p>
          ) : null}
        </div>
      </Card>
      <Card>
        <RetainedItemsTable items={preview.retainedItems} />
      </Card>
      {preview.isLastOwner || isBlockedByOwner ? (
        <>
          {isUnconfirmed ? (
            <FormAlert>{WITHDRAWAL_COPY.errors.unconfirmedBeforeLastOwner}</FormAlert>
          ) : null}
          <LastOwnerRestriction />
        </>
      ) : (
        <Card>
          <div className="flex flex-col gap-4">
            <Checkbox
              checked={isConfirmed}
              onCheckedChange={(checked) => {
                setIsConfirmed(checked);
                setError(undefined);
              }}
              label={WITHDRAWAL_COPY.confirmLabel}
              requirement="required"
            />
            {(error ?? (isUnconfirmed ? WITHDRAWAL_COPY.errors.unconfirmed : undefined)) ? (
              <FormAlert>{error ?? WITHDRAWAL_COPY.errors.unconfirmed}</FormAlert>
            ) : null}
            {isSessionEnded ? (
              <Link href="/login" className="text-caption font-semibold text-primary underline">
                {WITHDRAWAL_COPY.errors.sessionEndedLogin}
              </Link>
            ) : null}
            {isUnconfirmed ? (
              <Link href="/login" className="text-caption font-semibold text-primary underline">
                {WITHDRAWAL_COPY.errors.unconfirmedLogin}
              </Link>
            ) : null}
            <div className="flex gap-3">
              <Button isLoading={isInFlight || isWaitingAccount} onClick={submit}>
                {WITHDRAWAL_COPY.submit}
              </Button>
              <Button variant="cancel" onClick={() => router.back()}>
                {WITHDRAWAL_COPY.cancel}
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

export function WithdrawalScreen() {
  const query = useQuery({ queryKey: previewQueryKey, queryFn: fetchWithdrawalPreview });
  if (query.isPending) return <PageSkeleton label="탈퇴 안내를 불러오는 중입니다." />;
  if (query.isError) {
    return (
      <ErrorScreen
        kind={toErrorScreenKind(query.error)}
        traceId={query.error instanceof ApiError ? query.error.traceId : undefined}
        onRetry={() => void query.refetch()}
      />
    );
  }
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-4 py-10">
      <PageHeader title={WITHDRAWAL_COPY.title} />
      <WithdrawalView preview={query.data} />
    </main>
  );
}

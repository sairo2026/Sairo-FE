"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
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
import { fetchWithdrawalPreview, probeSession, withdrawAccount } from "../api/account.api";
import { WITHDRAWAL_COPY, describeRetentionPeriod } from "../model/withdrawal-copy";
import { announceSessionChange } from "@/shared/session/session-broadcast";

const previewQueryKey = ["auth", "withdrawal-preview"] as const;
/**
 * 탈퇴 요청의 진행·미확정 잠금. 화면이 오류 화면 등으로 교체돼도 이어지도록 탭 메모리(쿼리 캐시)에 둔다(개인정보를 담지 않는다).
 * "pending"은 요청을 보내고 응답과 확인 조회를 기다리는 중, "unconfirmed"는 응답을 받지 못해 처리 여부를 모르는 상태다.
 * 탈퇴 완료는 서버의 명시적 성공 응답을 받았을 때만 표시한다. 탈퇴 상태를 묻는 API가 없어 응답 유실 뒤의 로그인 종료는
 * 탈퇴와 일반 세션 만료를 구분할 수 없으므로 성공으로 보지 않는다.
 */
const uncertainKey = ["auth", "withdrawal-uncertain"] as const;
type WithdrawalLock = false | "pending" | "unconfirmed";

/** 탈퇴를 보내기 전에 이미 세션이 끝나 있었다. 탈퇴가 처리된 것이 아니다. */
class SessionEndedBeforeError extends Error {
  constructor() {
    super("session ended before withdrawal");
    this.name = "SessionEndedBeforeError";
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
  // 결과 미확정 잠금은 화면이 바뀌어도 남아 있어야 하므로 쿼리 캐시에서 읽는다.
  const lock = useQuery<WithdrawalLock>({
    queryKey: uncertainKey,
    queryFn: () => false,
    enabled: false,
    initialData: false,
    staleTime: Infinity,
    gcTime: Infinity,
  }).data;
  const isUnconfirmed = lock === "unconfirmed";
  const setLock = (next: WithdrawalLock) => queryClient.setQueryData(uncertainKey, next);

  const mutation = useMutation({
    mutationFn: async (previousLock: WithdrawalLock) => {
      // 요청을 시작하는 순간 잠금을 건다. 화면이 바뀌어도 새 화면이 같은 요청을 다시 보내지 못한다.
      setLock("pending");
      const probe = await probeSession();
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
      if (caught instanceof SessionEndedBeforeError) {
        setLock(false);
        setIsSessionEnded(true);
        setError(WITHDRAWAL_COPY.errors.sessionEnded);
        return;
      }
      if (isLastOwnerError(caught)) {
        setLock(false);
        setIsBlockedByOwner(true);
        return;
      }
      // 잠금은 mutationFn이 정한다(응답을 못 받았거나 앞선 요청의 결과를 모르는 시도는 남기고 4xx 거절은 푼다).
      const isStillUnconfirmed = queryClient.getQueryData(uncertainKey) === "unconfirmed";
      const isStepUp = caught instanceof ApiError && caught.code === "STEP_UP_REQUIRED";
      setError(
        isStillUnconfirmed && !isStepUp
          ? WITHDRAWAL_COPY.errors.unconfirmed
          : describeWithdrawalError(caught),
      );
    },
  });

  const isInFlight = lock === "pending" || mutation.isPending;

  function submit() {
    if (!isConfirmed) {
      setError(WITHDRAWAL_COPY.errors.confirmRequired);
      return;
    }
    // 이미 보낸 요청(다른 화면에서 시작한 것 포함)의 결과를 기다리는 중에는 다시 보내지 않는다.
    if (isInFlight) return;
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
        <LastOwnerRestriction />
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
              <Button isLoading={isInFlight} onClick={submit}>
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

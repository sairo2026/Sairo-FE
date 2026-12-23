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
  const [isUnconfirmed, setIsUnconfirmed] = useState(false);
  const [isBlockedByOwner, setIsBlockedByOwner] = useState(false);

  const mutation = useMutation({
    mutationFn: async (previousOutcomeUnknown: boolean) => {
      // 앞선 시도의 결과를 모르는 채 다시 누른 경우, 이미 탈퇴됐다면 두 번째 요청이 401로 끝나 "변경되지 않았습니다"로 잘못 읽힌다. 먼저 상태를 본다.
      if (previousOutcomeUnknown) {
        const probe = await probeSession();
        if (probe === "ended") return;
        // 상태를 확인하지 못하면 이미 처리됐을 수 있는 요청을 다시 보내지 않고 확인하지 못했다는 안내를 유지한다.
        if (probe === "unknown") throw new ApiNetworkError("network");
      }
      try {
        await withdrawAccount();
      } catch (caught) {
        // 응답을 받지 못했다면 세션이 이미 끝났는지(401) 확인해 탈퇴가 처리된 경우를 성공으로 본다.
        if (!isDefiniteRejection(caught) && (await probeSession()) === "ended") return;
        throw caught;
      }
    },
    onSuccess: () => {
      announceSessionChange({ type: "signed-out", scope: "member" });
      queryClient.clear();
      router.replace("/login?notice=withdrawn");
    },
    onError: (caught) => {
      if (isLastOwnerError(caught)) {
        setIsBlockedByOwner(true);
        return;
      }
      setIsUnconfirmed(!isDefiniteRejection(caught));
      setError(describeWithdrawalError(caught));
    },
  });

  function submit() {
    if (!isConfirmed) {
      setError(WITHDRAWAL_COPY.errors.confirmRequired);
      return;
    }
    setError(undefined);
    setIsUnconfirmed(false);
    mutation.mutate(isUnconfirmed);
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
            {error ? <FormAlert>{error}</FormAlert> : null}
            {isUnconfirmed ? (
              <Link href="/login" className="text-caption font-semibold text-primary underline">
                {WITHDRAWAL_COPY.errors.unconfirmedLogin}
              </Link>
            ) : null}
            <div className="flex gap-3">
              <Button isLoading={mutation.isPending} onClick={submit}>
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

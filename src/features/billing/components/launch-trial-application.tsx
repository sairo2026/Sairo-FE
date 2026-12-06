"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/shared/components/ui/button";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { authContextQueryKey } from "@/shared/session/auth-context-key";
import { flatRateContractKey } from "../api/flat-rate-contract.api";
import { applyLaunchTrial } from "../api/launch-promotion.api";
import { billingKeys, useLaunchPromotion } from "../hooks/billing-queries";
import { describeBillingError } from "../model/messages";

export function LaunchTrialApplication({ quoteId }: { quoteId: string }) {
  const query = useLaunchPromotion(quoteId);
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const apply = useMutation({
    mutationFn: applyLaunchTrial,
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: billingKeys.launchPromotion }),
        client.invalidateQueries({ queryKey: flatRateContractKey }),
        client.invalidateQueries({ queryKey: billingKeys.subscription }),
        client.invalidateQueries({ queryKey: billingKeys.seatCapacity }),
        client.invalidateQueries({ queryKey: authContextQueryKey }),
      ]);
    },
  });

  const application = query.data?.application;
  const issued = application?.issuedTrial;
  const trial = issued ?? apply.data;
  const canApply =
    query.isSuccess &&
    query.fetchStatus === "idle" &&
    application?.enabled === true &&
    application.canApply &&
    !issued &&
    !apply.isPending;

  if (trial) {
    return (
      <p role="status" className="text-caption text-ink-2">
        무료 이용권 발급 내역이 있습니다. 종료 시각은 {formatSeoulDateTime(trial.endsAt)}입니다.
      </p>
    );
  }
  if (!application && !query.isError) return null;

  return (
    <div className="flex flex-col items-start gap-2 border-t border-line pt-4">
      {apply.isError ? (
        <FormAlert variant="notice">
          {describeBillingError(apply.error, "무료 이용 신청을 확인하지 못했습니다.")}
        </FormAlert>
      ) : null}
      {query.isError ? (
        <p role="status" className="text-caption text-ink-2">
          무료 이용 신청 가능 여부를 확인하지 못했습니다.
        </p>
      ) : null}
      {canApply || apply.isPending ? (
        <Button size="form" disabled={apply.isPending} onClick={() => setConfirming(true)}>
          {apply.isPending ? "신청 확인 중" : "0원 무료 이용 신청"}
        </Button>
      ) : query.isError ? null : (
        <p className="text-caption text-ink-2">
          {query.isFetching
            ? "무료 이용 신청 가능 여부를 확인하고 있습니다."
            : "현재 이 견적으로는 무료 이용을 신청할 수 없습니다."}
        </p>
      )}
      {query.isError ? (
        <Button size="action" variant="neutral" onClick={() => void query.refetch()}>
          신청 상태 다시 확인
        </Button>
      ) : null}
      <ConfirmDialog
        isOpen={confirming && canApply}
        title="무료 이용 신청"
        message={
          <span className="text-caption">
            확인한 요금제 정원으로 무료 이용을 시작합니다. 이번 신청에서 결제되는 금액은 0원입니다.
          </span>
        }
        buttonSize="form"
        confirmLabel="무료 이용 시작"
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          if (canApply) apply.mutate(quoteId);
        }}
      />
    </div>
  );
}

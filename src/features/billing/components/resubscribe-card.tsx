"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { DetailList, MutedNote, TextLink } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { formatKrw } from "@/shared/lib/format";
import { useCanOfferWebPurchase } from "@/shared/lib/native-app";
import { requestFirstPayment } from "../api/billing.api";
import { flatRateContractKey } from "../api/flat-rate-contract.api";
import {
  flatRatePaidConversionKey,
  type FlatRatePaidConversion,
} from "../api/flat-rate-paid-conversion.api";
import type { SubscriptionCurrent } from "../api/wire";
import { billingKeys, isPaymentInFlight } from "../hooks/billing-queries";
import { useAcceptedQuoteId } from "../hooks/use-accepted-quote";
import { useFlatRateContract } from "../hooks/use-flat-rate-contract";
import { describeGeneralFirstPaid } from "../model/general-first-paid";
import { cardLabel } from "../model/card-issuer";
import { PLAN_LABEL } from "../model/labels";
import { useFlatRatePaidConversion } from "./flat-rate-paid-conversion-card";
import { PurchasePolicyLinks } from "./purchase-policy-links";
import { useOfficePayment } from "./use-office-payment";

/**
 * 끝난 구독을 새 계약으로 다시 시작할 수 있는지. 서버가 연 사무소에서만 값이 있다.
 * open은 진행할 수 있는 단계, checking은 앞선 결제를 확인하는 중, review는 사람이 먼저 확인해야 하는 상태다.
 */
export function useResubscription(subscription: SubscriptionCurrent) {
  const purchase = useCanOfferWebPurchase();
  const asks = purchase && subscription.status === "ENDED" && subscription.isInReturnPeriod;
  const contract = useFlatRateContract(useAcceptedQuoteId(), asks);
  const step = asks ? (contract.data?.generalFirstPaid ?? null) : null;
  const kind = !step
    ? null
    : step.available
      ? ("open" as const)
      : step.reason === "PAYMENT_VERIFYING"
        ? ("checking" as const)
        : step.reason === "ELIGIBILITY_UNDER_REVIEW"
          ? ("review" as const)
          : null;
  return { contract, step, kind };
}
export type Resubscription = ReturnType<typeof useResubscription>;

/** 지금 결제할 계약. 동의를 마쳤고 서버가 결제할 수 있다고 알린 계약만 돌려준다. */
function payableOf(
  rate: FlatRatePaidConversion | undefined,
): (FlatRatePaidConversion & { contractId: string; priceRevision: number }) | null {
  return rate?.enabled === true &&
    rate.state === "CONSENTED" &&
    rate.firstPaymentAvailable === true &&
    rate.contractId &&
    typeof rate.priceRevision === "number" &&
    rate.monthlyAmountWon > 0
    ? { ...rate, contractId: rate.contractId, priceRevision: rate.priceRevision }
    : null;
}

export function ResubscribeCard({
  subscription,
  resubscription,
}: {
  subscription: SubscriptionCurrent;
  resubscription: Resubscription;
}) {
  const { contract, step, kind } = resubscription;
  const client = useQueryClient();
  const conversion = useFlatRatePaidConversion();
  const payment = useOfficePayment("subscription");
  const [review, setReview] = useState<string | null>(null);
  const [problem, setProblem] = useState<string>();
  if (kind === null || !step) return null;
  const refresh = () =>
    Promise.all(
      [
        billingKeys.subscription,
        billingKeys.seatCapacity,
        flatRateContractKey,
        flatRatePaidConversionKey,
      ].map((queryKey) => client.invalidateQueries({ queryKey })),
    );
  const recheck = (
    <Button
      variant="outlined"
      size="sm"
      isLoading={contract.isFetching || conversion.isFetching}
      onClick={() => void refresh()}
    >
      다시 확인
    </Button>
  );

  // 이 화면에서 보낸 결제의 결과를 모르는 동안에는 위 구독 현황이 확인 방법을 안내한다.
  if (kind === "checking" || payment.locked || isPaymentInFlight(subscription)) {
    return (
      <Card title="다시 구독하기" tone="panel">
        <div className="flex flex-col items-start gap-3">
          <p role="status" className="text-body text-ink-2">
            앞선 결제 결과를 확인하고 있습니다. 확인이 끝날 때까지 다시 결제하지 마세요.
          </p>
          {recheck}
        </div>
      </Card>
    );
  }
  if (kind === "review") {
    return (
      <Card title="다시 구독하기" tone="panel">
        <div className="flex flex-col items-start gap-3">
          <p role="status" className="text-body text-ink-2">
            재구독 전에 확인할 내용이 있습니다. 고객지원으로 문의해 주세요.
          </p>
          <TextLink href="/support">재구독 문의하기</TextLink>
        </div>
      </Card>
    );
  }

  const ready = step.firstPaymentReady && !step.reason;
  const rate = ready ? payableOf(conversion.data) : null;
  const isCurrent =
    contract.isSuccess &&
    contract.fetchStatus === "idle" &&
    conversion.isSuccess &&
    conversion.fetchStatus === "idle";
  const card = subscription.paymentMethod
    ? cardLabel(subscription.paymentMethod.cardIssuer, subscription.paymentMethod.cardLast4)
    : null;
  const planName = rate?.planName ?? (rate?.planCode ? PLAN_LABEL[rate.planCode] : undefined);
  // 확인 창을 연 뒤 금액이나 카드가 바뀌면 그대로 결제하지 않는다.
  const reviewKey = JSON.stringify([
    rate?.contractId,
    rate?.priceRevision,
    rate?.monthlyAmountWon,
    rate?.termsVersion,
    subscription.paymentMethod?.registeredAt,
  ]);
  const guide = ready ? null : describeGeneralFirstPaid(step);

  return (
    <Card
      title="다시 구독하기"
      description="지금 요금으로 새로 계약합니다. 전에 받은 할인이나 무료 기간은 이어지지 않습니다."
      tone="panel"
    >
      <div className="flex flex-col items-start gap-3">
        {problem ? <FormAlert>{problem}</FormAlert> : null}
        {rate ? (
          <>
            <DetailList
              layout="stacked"
              items={[
                ...(planName ? [{ label: "요금제", value: planName }] : []),
                {
                  label: "지금 결제할 금액",
                  value: `${formatKrw(rate.monthlyAmountWon)}${rate.vatIncluded ? " (부가세 포함)" : ""}`,
                  emphasis: true,
                },
                ...(card ? [{ label: "결제 카드", value: card }] : []),
              ]}
            />
            <Button
              disabled={!isCurrent || payment.sending}
              onClick={() => {
                setProblem(undefined);
                setReview(reviewKey);
              }}
            >
              지금 결제
            </Button>
          </>
        ) : ready ? (
          <>
            <MutedNote>
              {conversion.isPending || conversion.isFetching
                ? "결제할 금액과 조건을 확인하고 있습니다."
                : "결제할 금액과 조건을 확인하지 못했습니다. 다시 확인해 주세요."}
            </MutedNote>
            {recheck}
          </>
        ) : (
          <>
            <p role="status" className="text-body text-ink-2">
              {step.reason === "CONSENT_REQUIRED"
                ? "아래 유료로 이어가기에서 금액과 문구를 확인하고 동의해 주세요. 동의해도 결제되지 않습니다."
                : (guide?.body ?? "지금은 이어서 진행할 수 없습니다. 고객지원으로 문의해 주세요.")}
            </p>
            <div className="flex flex-wrap items-center gap-4">
              {guide?.link && guide.link.href !== "/billing" ? (
                <TextLink href={guide.link.href}>{guide.link.label}</TextLink>
              ) : null}
              {recheck}
            </div>
          </>
        )}
      </div>
      <ConfirmDialog
        isOpen={review !== null && rate !== null}
        title="지금 결제"
        size="form"
        buttonSize="form"
        message={
          rate ? (
            <div className="flex flex-col gap-2">
              <p>
                {card ? `${card}로 ` : ""}
                {formatKrw(rate.monthlyAmountWon)}
                {rate.vatIncluded ? `(부가세 ${formatKrw(rate.vatAmountWon)} 포함)` : ""}을 지금
                결제합니다.
              </p>
              <p className="text-caption text-ink-2">
                결제가 승인되면 이용이 다시 시작되고 이후 매월 같은 금액이 자동결제됩니다.
              </p>
              <PurchasePolicyLinks termsVersion={rate.termsVersion} />
            </div>
          ) : null
        }
        confirmLabel="결제하기"
        isPending={payment.sending}
        guardConfirm
        onConfirm={() => {
          if (payment.locked || !rate) return;
          setReview(null);
          if (!isCurrent || review !== reviewKey) {
            setProblem("결제 조건이 바뀌었습니다. 최신 금액과 조건을 확인해 주세요.");
            return;
          }
          payment.submit(
            subscription,
            null,
            () =>
              requestFirstPayment({
                contractId: rate.contractId,
                expectedPriceRevision: rate.priceRevision,
                expectedAmountWon: rate.monthlyAmountWon,
              }),
            refresh,
          );
        }}
        onCancel={() => setReview(null)}
      />
    </Card>
  );
}

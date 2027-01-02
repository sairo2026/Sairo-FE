"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useIdempotencyKeyHolder } from "@/shared/api/idempotency-key";
import { DetailList, MutedNote, TextLink } from "@/shared/components/feedback/page-parts";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Checkbox } from "@/shared/components/ui/select-field";
import { formatKrw, formatSeoulDateTime } from "@/shared/lib/format";
import {
  acceptFlatRateQuote,
  createFlatRateQuote,
  type FlatRateQuote,
} from "../api/flat-rate-quote.api";
import { usePublicLaunchOffer } from "../hooks/billing-queries";
import { serverSplitOf } from "../model/amount-breakdown";
import { describeBillingError } from "../model/messages";
import { PLAN_LABEL } from "../model/labels";
import { firstPaidRefusalCopy } from "../model/general-first-paid";
import { rememberAcceptedQuote } from "../hooks/use-accepted-quote";
import {
  flatRateWriteKey,
  trackMemberSession,
  useFlatRateWriteLock,
} from "../hooks/use-request-scope";
import { LaunchTrialApplication } from "./launch-trial-application";

export function quoteTermsPath(url: string): string | null {
  const origin = "https://app.sairo.agency";
  try {
    const value = new URL(url, origin);
    if (value.origin === origin && value.pathname.startsWith("/legal/")) {
      return value.pathname + value.search + value.hash;
    }
  } catch {
    return null;
  }
  return null;
}

export function FlatRateQuoteCard({
  hasOfficeStatus = false,
  isStatusKnown = false,
}: {
  /** 서버가 사무소별 정상 요금 상태를 주는지. 주지 않는 서버에서는 전체 공개 여부도 함께 지킨다. */
  hasOfficeStatus?: boolean;
  /** 위 값을 서버에서 확인했는지. 확인 전에는 신청할 수 없다고 단정하지 않는다. */
  isStatusKnown?: boolean;
}) {
  const client = useQueryClient();
  const offer = usePublicLaunchOffer();
  const [quote, setQuote] = useState<FlatRateQuote | null>(null);
  const [requestedPlan, setRequestedPlan] = useState<FlatRateQuote["planCode"] | null>(null);
  const [agreed, setAgreed] = useState(false);
  const keys = useIdempotencyKeyHolder();
  // 수락한 견적 번호를 먼저 남겨, 응답이 오기 전에 화면을 떠났어도 계약 확정 카드가 새 견적으로 확정할 내용을 읽게 한다.
  function applyQuote(result: FlatRateQuote, isSameSession: () => boolean) {
    if (!isSameSession()) return;
    if (result.acceptedAt) rememberAcceptedQuote(client, result.quoteId);
    setQuote(result);
  }
  const create = useMutation({
    mutationFn: (planCode: FlatRateQuote["planCode"]) =>
      createFlatRateQuote(planCode, keys.keyFor({ planCode })),
    onMutate: trackMemberSession,
    onSuccess: (result, _, isSameSession) => {
      keys.discard();
      applyQuote(result, isSameSession);
    },
  });
  // 이 견적을 수락하는 동안에는 이전 견적의 계약 확정을, 계약을 확정하는 동안에는 견적 수락을 막는다.
  const write = useFlatRateWriteLock();
  const accept = useMutation({
    mutationKey: flatRateWriteKey,
    mutationFn: acceptFlatRateQuote,
    onMutate: trackMemberSession,
    onSuccess: (result, _, isSameSession) => applyQuote(result, isSameSession),
  });
  if (!offer.data?.published) return null;

  const busy = create.isPending || accept.isPending;
  const termsUrl = quote ? quoteTermsPath(quote.termsUrl) : null;
  const currentPlan = offer.data.plans.find((plan) => plan.planCode === requestedPlan);
  const quoteMismatch =
    quote !== null &&
    !quote.acceptedAt &&
    (!currentPlan ||
      quote.planCode !== requestedPlan ||
      quote.priceRevision !== currentPlan.priceRevision ||
      quote.memberLimit !== currentPlan.memberLimit ||
      quote.displayedMonthlyAmountWon !== currentPlan.monthlyAmountWon ||
      quote.totalAmountWon !== currentPlan.monthlyAmountWon ||
      quote.vatAmountWon > quote.totalAmountWon ||
      !quote.vatIncluded ||
      !currentPlan.vatIncluded);
  // 서버 분해가 믿을 수 있을 때만 공급가액 줄을 더한다. 없거나 어긋나면 기존 줄만 보인다.
  const quoteSplit =
    quote?.vatIncluded === true
      ? serverSplitOf(quote.totalAmountWon, quote.amountBreakdown, { vat: quote.vatAmountWon })
      : null;
  // 수락 가능 여부는 사무소마다 다르다. 사무소별 상태를 주는 서버에서는 전체 공개 값이 사무소별로 열린 견적을 막지 않게 한다.
  const acceptanceOpen =
    quote?.acceptanceEnabled === true && (hasOfficeStatus || offer.data.quoteAcceptanceEnabled);
  const canAccept = Boolean(
    !quoteMismatch &&
    offer.isSuccess &&
    !offer.isFetching &&
    acceptanceOpen &&
    !quote?.acceptedAt &&
    termsUrl,
  );
  const failure = create.error ?? accept.error ?? offer.error;

  function openQuote(planCode: FlatRateQuote["planCode"]) {
    setQuote(null);
    setRequestedPlan(planCode);
    setAgreed(false);
    accept.reset();
    void offer.refetch();
    create.mutate(planCode);
  }

  return (
    <Card
      title="신규 정액제 견적"
      description="서버가 확인한 견적과 사무소 인원을 표시하며, 수락해도 결제는 진행되지 않습니다."
      tone="panel"
    >
      <div className="flex flex-col gap-4">
        {isStatusKnown && !hasOfficeStatus && !offer.data.quoteAcceptanceEnabled ? (
          <FormAlert variant="notice">
            지금은 새 요금제를 신청할 수 없습니다. 견적에서는 금액만 확인할 수 있습니다.
          </FormAlert>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {offer.data.plans.map((plan) => (
            <Button
              variant="neutral"
              size="action"
              key={plan.planCode}
              disabled={busy}
              onClick={() => openQuote(plan.planCode)}
            >
              {plan.displayName} 견적 보기
            </Button>
          ))}
        </div>
        {failure ? (
          <FormAlert variant="notice">
            {firstPaidRefusalCopy(failure) ??
              describeBillingError(failure, "견적을 처리하지 못했습니다.")}
          </FormAlert>
        ) : null}
        {quoteMismatch ? (
          <FormAlert variant="notice">
            견적의 요금제 또는 금액이 현재 요금표와 다릅니다. 잠시 뒤에 견적을 다시 받아 주세요.
          </FormAlert>
        ) : quote ? (
          <>
            <DetailList
              layout="stacked"
              items={[
                { label: "요금제", value: PLAN_LABEL[quote.planCode] },
                {
                  label: "전체 사용자",
                  value: `현재 ${quote.occupiedSeats}명 · 최대 ${quote.memberLimit}명`,
                },
                {
                  label: "월 이용료",
                  value: `${formatKrw(quote.totalAmountWon)} (${quote.vatIncluded ? "부가세 포함" : "부가세 포함 최종 금액"})`,
                  emphasis: true,
                },
                ...(quoteSplit ? [{ label: "공급가액", value: formatKrw(quoteSplit.supply) }] : []),
                { label: "부가세", value: formatKrw(quote.vatAmountWon) },
                { label: "가격 버전", value: quote.priceRevision },
                { label: "견적 유효 시각", value: formatSeoulDateTime(quote.expiresAt) },
              ]}
            />
            {termsUrl ? (
              <TextLink href={termsUrl} className="inline-flex min-h-8 items-center self-start">
                견적 약관 {quote.termsVersion} 보기
              </TextLink>
            ) : null}
            {quote.acceptedAt ? (
              <>
                <div role="status" className="flex flex-col gap-1 text-caption text-ink-2">
                  <p>견적 수락을 기록했습니다. 결제는 진행되지 않았습니다.</p>
                  <time dateTime={quote.acceptedAt}>
                    {formatSeoulDateTime(quote.acceptedAt)} 수락
                  </time>
                </div>
                <LaunchTrialApplication key={quote.quoteId} quoteId={quote.quoteId} />
              </>
            ) : null}
            {!quote.acceptedAt && !acceptanceOpen ? (
              <MutedNote>금액을 확인하는 견적입니다. 지금은 수락할 수 없습니다.</MutedNote>
            ) : null}
            {canAccept ? (
              <>
                <Checkbox
                  label="견적 금액과 약관을 확인했고 견적 수락에 동의합니다."
                  markerSize="small"
                  checked={agreed}
                  onCheckedChange={setAgreed}
                />
                <div className="flex flex-col items-start gap-2">
                  <Button
                    size="form"
                    disabled={!agreed || busy || write.locked}
                    onClick={() => {
                      if (!write.isBusy()) accept.mutate(quote);
                    }}
                  >
                    견적 수락 기록
                  </Button>
                  {!agreed ? (
                    <MutedNote>견적 금액과 약관을 확인한 뒤 동의해 주세요.</MutedNote>
                  ) : null}
                </div>
              </>
            ) : null}
          </>
        ) : null}
      </div>
    </Card>
  );
}

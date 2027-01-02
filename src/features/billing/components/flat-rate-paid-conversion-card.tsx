"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError } from "@/shared/api/client";
import { flatRateContractKey } from "../api/flat-rate-contract.api";
import { useIdempotencyKeyHolder } from "@/shared/api/idempotency-key";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { DetailList } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { SecondaryLink } from "@/shared/components/ui/secondary-link";
import { formatKrw, formatSeoulDateTime } from "@/shared/lib/format";
import {
  consentFlatRatePaidConversion,
  flatRatePaidConversionKey,
  isConsentable,
  readFlatRatePaidConversion,
  requiresGeneralV2Evidence,
  type ConsentableConversion,
  type FlatRatePaidConversion,
} from "../api/flat-rate-paid-conversion.api";
import { trackMemberSession } from "../hooks/use-request-scope";
import { billingKeys, isPaymentInFlight } from "../hooks/billing-queries";
import { serverSplitOf } from "../model/amount-breakdown";
import type { SubscriptionCurrent } from "../api/wire";
import { firstPaidRefusalCopy } from "../model/general-first-paid";
import { PLAN_LABEL } from "../model/labels";
import { describeBillingError } from "../model/messages";
import type { FlatRateAcknowledgement } from "../api/flat-rate-check-items";
import { FlatRateConsentChecks } from "./flat-rate-consent-checks";

/** 서버가 보여 준 내용이 최신과 달라졌을 수 있는 거절이다. 다시 읽고 처음부터 다시 확인하게 한다. */
const STALE_CODES = [
  "CONSENT_TERMS_MISMATCH",
  "INVALID_REQUEST",
  "INVALID_TRANSITION",
  "PAYMENT_METHOD_REQUIRED",
  "OFFICE_SEAT_LIMIT_EXCEEDED",
  "RESOURCE_NOT_FOUND",
  "FEATURE_NOT_OPEN",
];

function failureCopy(error: unknown): string {
  const code = error instanceof ApiError ? error.code : undefined;
  if (code === "PAYMENT_METHOD_REQUIRED") {
    return "사용할 수 있는 카드가 확인되지 않아 동의를 기록하지 못했습니다. 카드를 등록하거나 교체한 뒤 다시 진행해 주세요.";
  }
  if (code === "OFFICE_SEAT_LIMIT_EXCEEDED") {
    return "현재 이용 인원이 이 요금제의 정원을 넘어 동의를 기록하지 못했습니다. 인원을 정리하거나 요금제를 다시 확인해 주세요.";
  }
  if (code !== undefined && STALE_CODES.includes(code)) {
    const refusal = firstPaidRefusalCopy(error);
    if (refusal) return refusal;
    return "화면에 보인 내용이 최신 내용과 달라 동의를 기록하지 못했습니다. 내용을 새로 불러왔으니 다시 확인해 주세요.";
  }
  return describeBillingError(error, "동의를 기록하지 못했습니다. 잠시 뒤에 다시 시도해 주세요.");
}

function terms(value: FlatRatePaidConversion) {
  const planName =
    value.planName ?? (value.planCode ? (PLAN_LABEL[value.planCode] ?? value.planCode) : null);
  // 서버 분해가 믿을 수 있을 때만 공급가액 줄을 더한다. 없거나 어긋나면 기존 줄만 보인다.
  const split = value.vatIncluded
    ? serverSplitOf(value.monthlyAmountWon, value.amountBreakdown, { vat: value.vatAmountWon })
    : null;
  return [
    ...(planName ? [{ label: "요금제", value: planName }] : []),
    { label: "업무 이용 정원", value: `최대 ${value.memberLimit}명` },
    {
      label: "월 이용료",
      value: `${formatKrw(value.monthlyAmountWon)} (${value.vatIncluded ? "부가세 포함" : "부가세 별도 표시 없음"})`,
      emphasis: true,
    },
    ...(split ? [{ label: "공급가액", value: formatKrw(split.supply) }] : []),
    { label: "부가세", value: formatKrw(value.vatAmountWon) },
    ...(value.termsVersion ? [{ label: "약관 버전", value: value.termsVersion }] : []),
  ];
}

export function useFlatRatePaidConversion() {
  return useQuery({
    queryKey: flatRatePaidConversionKey,
    queryFn: readFlatRatePaidConversion,
    retry: false,
  });
}

const PAID_STATUSES = ["ACTIVE", "PAST_DUE_GRACE", "PAST_DUE_RESTRICTED"];

/** 이미 유료인 사무소에서 대표가 바뀌어 이전 동의가 철회된 경우다. 같은 동의 화면을 다시 보이지만 첫 결제 단계는 없다. */
function isPaidReconsent(subscription: SubscriptionCurrent): boolean {
  return PAID_STATUSES.includes(subscription.status);
}

/**
 * 이어가기 안내가 의미 있는 구독 상태에서만 서버 응답을 돌려준다. 결제 전 상태에서는 결제가 끝났거나 결제 결과를 확인하는 중이거나
 * 구독이 끝난 뒤에 조회가 낡았더라도 "아직 결제되지 않았다"는 안내가 보이지 않게 구독 상태로 한 번 더 거른다.
 * 이미 유료인 사무소는 서버가 동의가 필요하다고 알린 경우(대표 변경으로 이전 동의 철회)에만 다시 동의를 받는다.
 */
export function visiblePaidConversion(
  conversion: FlatRatePaidConversion | undefined,
  subscription: SubscriptionCurrent,
  /** 끝난 구독을 새 계약으로 다시 시작하는 중인지. 서버가 연 사무소에서만 참이다. */
  isResubscribing = false,
): FlatRatePaidConversion | null {
  if (!conversion?.enabled) return null;
  if (
    conversion.state === "NOT_AVAILABLE" &&
    conversion.unavailableReason === "ELIGIBILITY_UNDER_REVIEW"
  ) {
    // 일반 사무소가 자격 확인 중이면 숨기지 않고 확인 중이라고만 알린다. 결제 전 상태에서만 의미가 있다.
    if (isPaidReconsent(subscription)) return null;
    if (subscription.status !== "TRIAL" && subscription.status !== "PRE_PAYMENT") return null;
    return isPaymentInFlight(subscription) ? null : conversion;
  }
  if (conversion.state === "NOT_AVAILABLE" || conversion.state === "PAID") return null;
  if (isPaidReconsent(subscription)) {
    return conversion.state === "READY_FOR_CONSENT" || conversion.state === "CARD_REQUIRED"
      ? conversion
      : null;
  }
  const isStarting =
    subscription.status === "TRIAL" ||
    subscription.status === "PRE_PAYMENT" ||
    (subscription.status === "ENDED" && isResubscribing);
  if (!isStarting) return null;
  if (isPaymentInFlight(subscription)) return null;
  return conversion;
}

const NO_AUTO_CHARGE =
  "무료 이용이 끝나도 자동으로 결제되지 않습니다. 유료 이용은 대표가 직접 선택해야 시작되고, 무료 종료 뒤 30일 안에 선택하지 않으면 구독이 종료됩니다.";

/**
 * 무료 이용 이후 유료로 이어가기. 대표만 읽을 수 있고, 서버가 열지 않았거나 해당하지 않으면 아무것도 보이지 않는다.
 * 동의는 청구가 아니다. 첫 결제는 동의한 뒤 구독 현황의 "지금 결제"를 대표가 직접 눌러야 시작되고, 결제가 성공하기 전에는 유료 이용이 열리지 않는다.
 */
export function FlatRatePaidConversionCard({
  subscription,
  receiptOnly = false,
  isResubscribing = false,
}: {
  subscription: SubscriptionCurrent;
  receiptOnly?: boolean;
  /** 결제 단추가 구독 현황이 아니라 다시 구독하기 카드에 있다. */
  isResubscribing?: boolean;
}) {
  const client = useQueryClient();
  const query = useFlatRatePaidConversion();
  const keys = useIdempotencyKeyHolder();
  const [confirmationAttempt, setConfirmationAttempt] = useState(0);
  const consent = useMutation({
    mutationFn: ({
      conversion,
      acknowledgement,
    }: {
      conversion: ConsentableConversion;
      acknowledgement: FlatRateAcknowledgement;
    }) =>
      consentFlatRatePaidConversion(
        conversion,
        acknowledgement,
        keys.keyFor({
          contractId: conversion.contractId,
          hash: conversion.statementHash,
          termsContentHash: conversion.termsContentHash,
          cardRegisteredAt: conversion.cardRegisteredAt,
          acknowledgement,
        }),
      ),
    onMutate: trackMemberSession,
    onSuccess: async (next, _, isSameSession) => {
      keys.discard();
      if (!isSameSession()) return;
      client.setQueryData(flatRatePaidConversionKey, next);
      // 구독 현황의 "지금 결제"가 방금 기록한 동의를 보고 열리도록 다시 읽는다.
      await Promise.all([
        client.invalidateQueries({ queryKey: billingKeys.subscription }),
        client.invalidateQueries({ queryKey: flatRateContractKey }),
      ]);
    },
    onError: (error) => {
      if (error instanceof ApiError && STALE_CODES.includes(error.code ?? "")) {
        keys.discard();
        setConfirmationAttempt((attempt) => attempt + 1);
        void client.invalidateQueries({ queryKey: flatRatePaidConversionKey });
        void client.invalidateQueries({ queryKey: flatRateContractKey });
      }
    },
  });

  const data = receiptOnly
    ? subscription.status === "PRE_PAYMENT" &&
      query.isSuccess &&
      query.data?.enabled &&
      query.data.state === "CONSENTED"
      ? query.data
      : null
    : visiblePaidConversion(query.data, subscription, isResubscribing);
  if (!data) return null;
  const reconsent = isPaidReconsent(subscription);

  if (data.state === "NOT_AVAILABLE") {
    return (
      <Card title="유료 이용 안내" tone="panel">
        <p role="status" className="text-caption text-ink-2">
          사무소 자격을 확인하고 있습니다. 확인이 끝난 뒤 이 화면에서 확인할 수 있습니다. 확인
          중에는 청구와 결제가 시작되지 않습니다.
        </p>
      </Card>
    );
  }

  if (data.state === "FREE_PERIOD") {
    return (
      <Card title="유료로 이어가기" tone="panel">
        <div className="flex flex-col gap-3">
          <DetailList layout="stacked" items={terms(data)} />
          <p className="text-caption text-ink-2">
            {data.chargeNotBefore
              ? `무료 이용이 끝난 뒤인 ${formatSeoulDateTime(data.chargeNotBefore)} 이후에 선택할 수 있습니다. `
              : "무료 이용이 끝난 뒤에 선택할 수 있습니다. "}
            {NO_AUTO_CHARGE}
          </p>
        </div>
      </Card>
    );
  }

  if (data.state === "CARD_REQUIRED") {
    return (
      <Card title="유료로 이어가기" tone="panel">
        <div className="flex flex-col gap-3">
          <DetailList layout="stacked" items={terms(data)} />
          <p role="status" className="text-caption text-ink-2">
            {reconsent
              ? "대표가 바뀌어 이전 동의가 철회되었습니다. 다시 동의하려면 사용할 수 있는 결제수단이 필요합니다. 카드를 등록해도 결제되지 않습니다."
              : "유료로 이어가려면 사용할 수 있는 결제수단이 필요합니다. 카드를 등록해도 결제되지 않고, 아래 단계에서 직접 동의하고 결제를 승인해야 유료 이용이 시작됩니다."}
          </p>
          <div>
            <SecondaryLink href="/billing/card" size="sm">
              카드 등록
            </SecondaryLink>
          </div>
        </div>
      </Card>
    );
  }

  if (data.state === "CONSENTED") {
    return (
      <Card title="유료로 이어가기" tone="panel">
        <div className="flex flex-col gap-4">
          <DetailList
            layout="stacked"
            items={[
              ...terms(data),
              ...(data.consentedAt
                ? [{ label: "동의 시각", value: formatSeoulDateTime(data.consentedAt) }]
                : []),
            ]}
          />
          {data.statement ? (
            <section aria-label="동의한 문구" className="flex flex-col gap-1">
              <p className="text-caption font-semibold text-ink">동의한 문구</p>
              <p className="whitespace-pre-line text-caption text-ink-2">{data.statement}</p>
            </section>
          ) : null}
          <p role="status" className="text-caption text-ink-2">
            {!receiptOnly && data.firstPaymentAvailable
              ? `동의를 기록했습니다. 동의만으로는 결제되지 않습니다. 위 ${isResubscribing ? "다시 구독하기" : "구독 현황"}의 지금 결제를 직접 눌러 승인해야 첫 결제가 진행되며, 결제가 성공하기 전에는 유료 이용이 시작되지 않습니다.`
              : "동의를 기록했습니다. 동의만으로는 결제되지 않습니다."}
          </p>
        </div>
      </Card>
    );
  }

  // READY_FOR_CONSENT
  if (!isConsentable(data)) return null;
  const requiresCheckItems = requiresGeneralV2Evidence(data);
  const missingTermsHash =
    (requiresCheckItems || Boolean(data.checkItems?.length)) && !data.termsContentHash;
  const missingCardVersion = requiresCheckItems && !data.cardRegisteredAt;
  const failure = consent.error ? failureCopy(consent.error) : null;
  return (
    <Card
      title="유료로 이어가기"
      description={
        reconsent
          ? "대표가 바뀌어 이전 동의가 철회되었습니다. 아래 내용을 확인하고 다시 동의해 주세요. 동의는 청구가 아닙니다."
          : "아래 내용을 확인하고 동의를 기록합니다. 동의는 청구가 아니며, 첫 결제는 이어서 직접 승인해야 시작됩니다."
      }
      tone="panel"
    >
      <div className="flex flex-col gap-4">
        <DetailList layout="stacked" items={terms(data)} />
        {reconsent ? (
          <p role="note" className="text-caption text-ink-2">
            이미 유료로 이용 중인 사무소입니다. 이번 동의는 대표가 바뀌어 철회된 동의를 다시 받는
            절차이며, 아래 문구는 서버가 정한 동의 문구 그대로입니다.
          </p>
        ) : null}
        <section aria-label="동의할 문구" className="flex flex-col gap-1">
          <p className="text-caption font-semibold text-ink">동의할 문구</p>
          <p className="whitespace-pre-line text-caption text-ink-2">{data.statement}</p>
        </section>
        {failure ? <FormAlert variant="notice">{failure}</FormAlert> : null}
        {missingCardVersion ? (
          <FormAlert variant="notice">
            최신 결제수단을 확인한 뒤 다시 동의해 주세요.
            <Button
              size="sm"
              variant="outlined"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              결제수단 다시 확인
            </Button>
          </FormAlert>
        ) : missingTermsHash ? (
          <FormAlert variant="notice">최신 약관 정보를 불러온 뒤 다시 시도해 주세요.</FormAlert>
        ) : (
          <FlatRateConsentChecks
            key={JSON.stringify([data, confirmationAttempt])}
            checkItems={data.checkItems}
            statementVersion={data.statementVersion}
            statementHash={data.statementHash}
            requiresCheckItems={requiresCheckItems}
            legacyLabel="위 요금, 정원, 약관과 동의 문구를 확인했고 유료로 이어가는 데 동의합니다."
            submitLabel="유료 이어가기 동의 기록"
            pending={consent.isPending}
            refreshing={query.isFetching}
            onConfirm={(acknowledgement) => consent.mutate({ conversion: data, acknowledgement })}
          />
        )}
      </div>
    </Card>
  );
}

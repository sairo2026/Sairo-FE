"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useIdempotencyKeyHolder } from "@/shared/api/idempotency-key";
import { ApiError } from "@/shared/api/client";
import { Button } from "@/shared/components/ui/button";
import { DetailList, TextLink } from "@/shared/components/feedback/page-parts";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Card } from "@/shared/components/ui/card";
import { formatKrw, formatSeoulDateTime } from "@/shared/lib/format";
import {
  confirmFlatRateContract,
  flatRateContractKey,
  type FlatRateContract,
  type FlatRateContractOffer,
  type FlatRateContractStatus,
} from "../api/flat-rate-contract.api";
import { serverSplitOf } from "../model/amount-breakdown";
import { describeBillingError } from "../model/messages";
import { PLAN_LABEL } from "../model/labels";
import { flatRatePaidConversionKey } from "../api/flat-rate-paid-conversion.api";
import {
  launchPaidPromotionKeys,
  readLaunchPaidPromotion,
  type LaunchPaidPromotion,
} from "../api/launch-paid-promotion.api";
import { isReplacedQuote } from "../hooks/use-accepted-quote";
import { flatRateContractStatusKey, useFlatRateContract } from "../hooks/use-flat-rate-contract";
import { describeGeneralFirstPaid, firstPaidRefusalCopy } from "../model/general-first-paid";
import {
  flatRateWriteKey,
  trackMemberSession,
  useFlatRateWriteLock,
  useRequestScope,
} from "../hooks/use-request-scope";
import { quoteTermsPath } from "./flat-rate-quote-card";
import type { FlatRateAcknowledgement } from "../api/flat-rate-check-items";
import { FlatRateConsentChecks } from "./flat-rate-consent-checks";

const STALE_OFFER_CODES = [
  "INVALID_REQUEST",
  "INVALID_TRANSITION",
  "OFFICE_SEAT_LIMIT_EXCEEDED",
  "RESOURCE_NOT_FOUND",
  "FEATURE_NOT_OPEN",
  "CONSENT_TERMS_MISMATCH",
];

const KIND_LABEL: Record<FlatRateContract["kind"], string> = {
  LAUNCH_TRIAL_CONTINUATION: "출시 무료 이용 이후 유료 이용",
  GENERAL_FIRST_PAID: "일반 사무소 첫 유료 이용",
};

/** 계약 상태는 확정 뒤의 결제 결과를 담지 않으므로 확정의 효과만 적고 청구 여부는 말하지 않는다. 서버가 알려 준 처리 단계만 풀어 쓰고, 모르는 단계는 만들어 내지 않는다. */
function statusNote(contract: FlatRateContract): string | null {
  if (contract.status === "AWAITING_CHARGE_APPROVAL") {
    return "계약 내용 확정을 기록했습니다. 이 확정만으로는 결제되지 않습니다.";
  }
  if (contract.status === "AWAITING_PAID_ELIGIBILITY_APPROVAL") {
    return "첫 유료 이용 후보로 확정을 기록했습니다. 이 확정만으로는 유료 이용이 시작되거나 결제되지 않습니다.";
  }
  return null;
}

function terms(
  value: Pick<
    FlatRateContractOffer,
    | "planCode"
    | "memberLimit"
    | "occupiedSeats"
    | "monthlyAmountWon"
    | "vatAmountWon"
    | "amountBreakdown"
    | "vatIncluded"
    | "termsVersion"
    | "firstChargeEligibleAt"
  >,
) {
  // 서버 분해가 믿을 수 있을 때만 공급가액 줄을 더한다. 없거나 어긋나면 기존 줄만 보인다.
  const split = value.vatIncluded
    ? serverSplitOf(value.monthlyAmountWon, value.amountBreakdown, { vat: value.vatAmountWon })
    : null;
  return [
    { label: "요금제", value: PLAN_LABEL[value.planCode] ?? value.planCode },
    { label: "전체 사용자", value: `현재 ${value.occupiedSeats}명 · 최대 ${value.memberLimit}명` },
    {
      label: "월 이용료",
      value: `${formatKrw(value.monthlyAmountWon)} (${value.vatIncluded ? "부가세 포함" : "부가세 별도 표시 없음"})`,
      emphasis: true,
    },
    ...(split ? [{ label: "공급가액", value: formatKrw(split.supply) }] : []),
    { label: "부가세", value: formatKrw(value.vatAmountWon) },
    {
      label: "첫 청구 가능일",
      value: value.firstChargeEligibleAt
        ? formatSeoulDateTime(value.firstChargeEligibleAt)
        : "정해지지 않음",
    },
    { label: "약관 버전", value: value.termsVersion },
  ];
}

/** 정상 요금 계약을 확정하기 전에 멈춘 이유와 안내. */
const PROMOTION_CHECK_COPY = {
  UNVERIFIED:
    "출시 프로모션 신청 가능 여부를 확인하지 못해 계약을 확정하지 않았습니다. 잠시 뒤 다시 시도해 주세요.",
  LEFT: "확인하는 사이 화면이 바뀌어 계약을 확정하지 않았습니다. 내용을 다시 확인해 주세요.",
  OPEN: "할인된 첫 결제 금액으로 시작할 수 있는 출시 프로모션이 열려 있어 정상 요금 계약을 확정하지 않았습니다. 구독·결제 화면에서 출시 프로모션을 신청해 주세요.",
};
class PromotionCheckError extends Error {
  constructor(readonly reason: keyof typeof PROMOTION_CHECK_COPY) {
    super(reason);
  }
}

/**
 * 유료 정액 계약을 대표가 견적 수락과 별도로 다시 확인하는 카드. 서버가 기능을 열지 않았고 확정 기록도 없으면 아무것도 보이지 않는다.
 * 확정은 금액·정원·약관·첫 청구 가능일·확정 문구를 기록할 뿐 청구서, 결제, 결제수단 사용을 시작하지 않는다.
 */
export function FlatRateContractCard({
  quoteId,
  recordOnly = false,
}: {
  quoteId?: string;
  /** 새 계약을 확정하는 양식은 숨기고 이미 확정한 기록만 보인다. */
  recordOnly?: boolean;
}) {
  const client = useQueryClient();
  const beginRequest = useRequestScope();
  const queryKey = flatRateContractStatusKey(quoteId);
  const status = useFlatRateContract(quoteId);
  const keys = useIdempotencyKeyHolder();
  const [confirmationAttempt, setConfirmationAttempt] = useState(0);
  // 거절 뒤 다시 읽었더니 확정할 내용이 없어져 카드가 사라져도 이유는 남긴다.
  const [stale, setStale] = useState(false);
  const write = useFlatRateWriteLock();
  const confirm = useMutation({
    mutationKey: flatRateWriteKey,
    mutationFn: async ({
      offer,
      acknowledgement,
    }: {
      offer: FlatRateContractOffer;
      acknowledgement: FlatRateAcknowledgement;
    }) => {
      // 화면을 열어 둔 사이 출시 프로모션이 열렸을 수 있다. 정상 요금 계약을 확정하면 할인 자격을 잃으므로 직전에 다시 확인한다.
      const promotionKey = launchPaidPromotionKeys.status(null);
      const cached = () => client.getQueryState<LaunchPaidPromotion | null>(promotionKey);
      const isCurrent = beginRequest();
      const updates = cached()?.dataUpdateCount;
      const promotion = await readLaunchPaidPromotion(null).catch(() => {
        throw new PromotionCheckError("UNVERIFIED");
      });
      if (!isCurrent()) {
        throw new PromotionCheckError("LEFT");
      }
      // 기다리는 사이 화면의 주기 조회가 먼저 신청 가능을 확인했으면 그 결과를 따른다.
      const latest = cached();
      const seen = latest?.dataUpdateCount === updates ? null : latest?.data;
      const open = [promotion, seen].find((item) => item?.enabled && item.state === "ELIGIBLE");
      if (open) {
        client.setQueryData(promotionKey, open);
        throw new PromotionCheckError("OPEN");
      }
      return confirmFlatRateContract(
        offer,
        acknowledgement,
        keys.keyFor({
          quoteId: offer.quoteId,
          hash: offer.statementHash,
          termsContentHash: offer.termsContentHash,
          acknowledgement,
        }),
      );
    },
    onMutate: trackMemberSession,
    onSuccess: (contract, _, isSameSession) => {
      keys.discard();
      if (!isSameSession()) return;
      setStale(false);
      const next: FlatRateContractStatus = {
        enabled: status.data?.enabled ?? true,
        contract,
        offer: null,
        chargeEnabled: false,
      };
      client.setQueryData(queryKey, next);
      // 정액 계약을 확정하면 서버가 출시 프로모션 신청 자격을 거둔다. 남은 신청 가능 상태가 결제 단추를 가리지 않게 다시 읽는다.
      void client.invalidateQueries({ queryKey: launchPaidPromotionKeys.all });
      void client.invalidateQueries({ queryKey: flatRatePaidConversionKey });
      // 다음 단계(카드 등록, 결제 동의)는 확정 응답에 없으므로 상태를 다시 읽는다.
      void client.invalidateQueries({ queryKey: flatRateContractKey });
    },
    onError: (error) => {
      // 견적 만료, 약관·요금표 변경, 정원 초과처럼 보인 내용이 최신과 달라졌을 수 있는 거절이면 다시 읽고 처음부터 다시 확인하게 한다.
      if (error instanceof ApiError && STALE_OFFER_CODES.includes(error.code ?? "")) {
        keys.discard();
        setConfirmationAttempt((attempt) => attempt + 1);
        setStale(true);
        void client.invalidateQueries({ queryKey: flatRateContractKey });
      }
    },
  });

  const data = status.data;
  // 기록만 보이는 자리에서 조회에 실패하면 확정한 계약이 없는 것처럼 보이지 않게 한다. 404는 기능이 없는 서버다.
  if (
    recordOnly &&
    !data &&
    status.isError &&
    !(status.error instanceof ApiError && status.error.status === 404)
  ) {
    return (
      <Card title="유료 정액 계약 기록">
        <p role="alert" className="mb-3 text-caption text-ink-2">
          확정한 계약이 있는지 확인하지 못했습니다. 다시 확인해 주세요.
        </p>
        <Button
          variant="outlined"
          size="sm"
          isLoading={status.isFetching}
          onClick={() => void status.refetch()}
        >
          계약 기록 다시 확인
        </Button>
      </Card>
    );
  }
  if (!data) return null;
  const { contract, offer } = data;
  if (recordOnly && !contract) return null;
  if (!contract && !(data.enabled && offer)) {
    if (data.enabled && data.newQuoteRequired) {
      return (
        <Card title="유료 정액 계약 확정" tone="panel">
          <FormAlert variant="notice">
            가격이나 약관이 바뀌어 이전에 받은 견적으로는 확정할 수 없습니다. 요금 안내에서 새
            견적을 받고 내용을 다시 확인해 주세요. 새 견적을 받았는데도 이 안내가 계속되면 요금제와
            사용자 수를 확인해 주세요. 새 견적을 받아도 청구와 결제는 시작되지 않습니다.
          </FormAlert>
        </Card>
      );
    }
    // 지금 확정할 수 없는 이유를 서버가 알려 주면 단계 안내가 대신 설명한다.
    if (!stale || describeGeneralFirstPaid(data.generalFirstPaid)) return null;
    return (
      <Card title="유료 정액 계약 확정" tone="panel">
        <FormAlert variant="notice">
          화면에 보인 내용이 최신 내용과 달라 확정하지 못했고, 지금은 확정할 수 있는 내용이
          없습니다. 견적과 사용자 수, 약관을 확인한 뒤 요금 안내에서 다시 진행해 주세요.
        </FormAlert>
      </Card>
    );
  }

  if (contract) {
    const note = statusNote(contract);
    return (
      <Card
        title="유료 정액 계약 확정"
        description="확정한 내용의 기록입니다. 실제 청구와 결제 결과는 구독 현황과 결제 내역에서 확인해 주세요."
        tone="panel"
      >
        <div className="flex flex-col gap-4">
          <DetailList
            layout="stacked"
            items={[
              { label: "구분", value: KIND_LABEL[contract.kind] },
              ...terms(contract),
              { label: "확정 시각", value: formatSeoulDateTime(contract.confirmedAt) },
            ]}
          />
          <section aria-label="확정한 문구" className="flex flex-col gap-1">
            <p className="text-caption font-semibold text-ink">확정한 문구</p>
            <p className="whitespace-pre-line text-caption text-ink-2">{contract.statement}</p>
          </section>
          {note ? (
            <p role="status" className="text-caption text-ink-2">
              {note}
            </p>
          ) : null}
        </div>
      </Card>
    );
  }

  if (!offer) return null;
  const termsUrl = quoteTermsPath(offer.termsUrl);
  const failure = confirm.error
    ? confirm.error instanceof PromotionCheckError
      ? PROMOTION_CHECK_COPY[confirm.error.reason]
      : confirm.error instanceof ApiError && STALE_OFFER_CODES.includes(confirm.error.code ?? "")
        ? (firstPaidRefusalCopy(confirm.error) ??
          "화면에 보인 내용이 최신 내용과 달라 확정하지 못했습니다. 내용을 새로 불러왔으니 다시 확인해 주세요.")
        : describeBillingError(
            confirm.error,
            "계약 내용을 확정하지 못했습니다. 잠시 뒤에 다시 시도해 주세요.",
          )
    : null;

  return (
    <Card
      title="유료 정액 계약 확정"
      description="견적 수락과 별도로 아래 내용을 다시 확인합니다. 확정해도 청구서 발행, 결제, 결제수단 사용은 시작되지 않습니다."
      tone="panel"
    >
      <div className="flex flex-col gap-4">
        <DetailList
          layout="stacked"
          items={[
            { label: "구분", value: KIND_LABEL[offer.kind] },
            { label: "요금제 이름", value: offer.planName },
            ...terms(offer),
            ...(typeof offer.trialQuoteMonthlyAmountWon === "number"
              ? [
                  {
                    label: "이전에 안내한 월 이용료",
                    value: formatKrw(offer.trialQuoteMonthlyAmountWon),
                  },
                ]
              : []),
          ]}
        />
        {offer.currentPriceRequote ? (
          <p role="note" className="text-caption text-ink-2">
            가격이나 약관이 바뀌어 현재 가격표로 다시 낸 견적입니다. 아래 금액과 문구를 새로 확인해
            주세요.
          </p>
        ) : null}
        {offer.freePeriodEnded ? (
          <p role="note" className="text-caption text-ink-2">
            무료 이용 기간은 이미 끝났습니다. 확정해도 청구와 결제는 시작되지 않습니다.
          </p>
        ) : null}
        {termsUrl ? (
          <TextLink href={termsUrl} className="inline-flex min-h-8 items-center self-start">
            약관 {offer.termsVersion} 보기
          </TextLink>
        ) : null}
        <section aria-label="확정할 문구" className="flex flex-col gap-1">
          <p className="text-caption font-semibold text-ink">확정할 문구</p>
          <p className="whitespace-pre-line text-caption text-ink-2">{offer.statement}</p>
        </section>
        {failure ? <FormAlert variant="notice">{failure}</FormAlert> : null}
        <FlatRateConsentChecks
          key={JSON.stringify([offer, confirmationAttempt])}
          checkItems={offer.checkItems}
          statementVersion={offer.statementVersion}
          statementHash={offer.statementHash}
          requiresCheckItems={
            offer.kind === "GENERAL_FIRST_PAID" && offer.statementVersion.endsWith("_V2")
          }
          legacyLabel="위 금액, 사용자 수, 약관, 첫 청구 가능일과 확정 문구를 확인했고 이 내용으로 확정합니다."
          submitLabel="계약 내용 확정 기록"
          pending={confirm.isPending}
          refreshing={status.isFetching || write.locked}
          onConfirm={(acknowledgement) => {
            if (write.isBusy() || isReplacedQuote(client, quoteId)) return;
            confirm.mutate({ offer, acknowledgement });
          }}
        />
      </div>
    </Card>
  );
}

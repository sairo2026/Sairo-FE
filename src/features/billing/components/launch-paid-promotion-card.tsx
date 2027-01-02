"use client";
import { useCanOfferWebPurchase } from "@/shared/lib/native-app";

import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { supportsFirstPurchaseMonths } from "../model/promotion-period";
import { useEffect, useState } from "react";
import { PaymentEmailNotice } from "./payment-email-notice";
import { useOfficePayment, useUnsettledPayment } from "./use-office-payment";
import { trackMemberSession, useRequestScope } from "../hooks/use-request-scope";
import { useIdempotencyKeyHolder } from "@/shared/api/idempotency-key";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { DetailList, MutedNote, TextLink } from "@/shared/components/feedback/page-parts";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Modal } from "@/shared/components/ui/modal";
import { SecondaryLink } from "@/shared/components/ui/secondary-link";
import { SelectableCard } from "@/shared/components/ui/selectable-card";
import { Checkbox } from "@/shared/components/ui/select-field";
import { formatKrw, formatSeoulDateTime } from "@/shared/lib/format";
import { authContextQueryKey } from "@/shared/session/auth-context-key";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { fetchSubscription, listInvoices, requestFirstPayment } from "../api/billing.api";
import type { FirstPaymentRequest } from "@/lib/api/contracts/billing.schema";
import { flatRatePaidConversionKey } from "../api/flat-rate-paid-conversion.api";
import {
  PROMOTION_PLAN_CODES,
  confirmLaunchPaidPromotionContract,
  consentBody,
  consentLaunchPaidPromotion,
  contractBody,
  launchPaidPromotionKeys,
  readLaunchPaidPromotion,
  withdrawLaunchPaidPromotion,
} from "../api/launch-paid-promotion.api";
import type {
  LaunchPaidPromotion,
  PromotionAcknowledgements,
  PromotionCheckItem,
  PromotionContract,
  PromotionOffer,
  PromotionPlanCode,
  PromotionSchedule,
  PromotionState,
} from "../api/launch-paid-promotion.api";
import type { SubscriptionCurrent } from "../api/wire";
import type { NextCharge } from "../hooks/billing-queries";
import {
  billingKeys,
  isPaymentInFlight,
  nextChargeOf,
  usePublicLaunchOffer,
  countSubscriptionChanges,
} from "../hooks/billing-queries";
import { NEXT_CHARGE_CHECKING, NEXT_CHARGE_DUE } from "../model/messages";
import {
  boundaryRefetchOptions,
  readPastBoundary,
  useUnverifiedDeadline,
} from "../hooks/promotion-boundary";
import { cardLabel } from "../model/card-issuer";
import { PLAN_LABEL } from "../model/labels";
import {
  PAYMENT_LOCKED_COPY,
  PAYMENT_RESULT_UNKNOWN_COPY,
  WITHDRAW_WHILE_PAID_COPY,
  WITHDRAW_WHILE_UNRESOLVED_COPY,
  applicationJustClosedCopy,
  isStalePromotionError,
  offerUnavailableCopy,
  promotionErrorCopy,
  promotionUnavailableCopy,
} from "../model/launch-paid-promotion-copy";
import { promotionBoundaryDelay } from "../model/promotion-boundary";
import { isNewConsentClosed, retryBlockedReasonOf } from "../model/retry-blocked";
import { amountWithSplitText, resolveAmountSplit, serverSplitOf } from "../model/amount-breakdown";
import {
  promotionDate,
  promotionEnd,
  promotionLastDay,
  promotionPeriod,
} from "./paid-promotion-summary";
import { CardRegistrationClosedNote } from "./card-registration-closed-note";
import { PurchasePolicyLinks } from "./purchase-policy-links";

const VERIFYING_POLL_MS = 10_000;
const OPENING_POLL_MS = 30_000;

/** 신청 기간과 기존 계약의 첫 결제·정상 요금 전환 시각을 구분한다. */
function promotionDeadlines(data: LaunchPaidPromotion | null | undefined) {
  return data?.contract
    ? [
        data.contract.firstPaymentDeadlineAt,
        data.schedule?.confirmed ? data.schedule.renewalConsentOpensAt : null,
        data.schedule?.confirmed ? data.schedule.renewalConsentExpiresAt : null,
      ]
    : [data?.policy?.applicationStartsAt, data?.policy?.applicationEndsAt];
}

const CHARGED_STATES: PromotionState[] = [
  "PAYMENT_VERIFYING",
  "PAID_PERIOD",
  "FREE_PERIOD",
  "NORMAL_BILLING",
];

/** 같은 조회를 여러 곳에서 봐도 한 함수를 쓴다. 나중에 등록한 쪽의 함수가 다음 재조회에 쓰이기 때문이다. */
function promotionStatusQuery(plan: PromotionPlanCode | null) {
  return {
    queryKey: launchPaidPromotionKeys.status(plan),
    queryFn: () => readPastBoundary(() => readLaunchPaidPromotion(plan), promotionDeadlines),
    retry: false,
  };
}

/**
 * 프로모션 상태 중 가장 나중에 읽은 것. 이미 계약한 사무소에는 요금제별 조회도 실제 단계를 알려 주므로,
 * 다른 탭에서 시작한 결제가 기본 조회보다 여기에 먼저 나타날 수 있다. 새로 요청하지는 않는다. 늦게 도착한 예전 응답이 알려진 결제를
 * 지우지 않도록, 요금제별 조회에서는 결제가 시작된 뒤의 단계만 쓴다.
 */
export function useLatestPromotionState(
  base: LaunchPaidPromotion | null | undefined,
  baseReadAt: number,
): PromotionState | null {
  const plans = useQueries({
    queries: PROMOTION_PLAN_CODES.map((plan) => ({
      ...promotionStatusQuery(plan),
      enabled: false,
    })),
  });
  let state = base?.state ?? null;
  let readAt = baseReadAt;
  for (const { data, dataUpdatedAt } of plans) {
    if (!data || !CHARGED_STATES.includes(data.state) || dataUpdatedAt <= readAt) continue;
    state = data.state;
    readAt = dataUpdatedAt;
  }
  return state;
}

export function useLaunchPaidPromotion(
  plan: PromotionPlanCode | null = null,
  enabled = true,
  awaitOpening = false,
) {
  return useQuery({
    ...promotionStatusQuery(plan),
    enabled,
    // 결제사 확인 중에는 결과가 바뀔 때까지 주기적으로 다시 읽는다. 결제 전 화면을 열어 둔 사이 사무소 결제가 개방되면
    // 새로고침 없이 신청 카드가 나오도록 아직 신청할 수 없는 동안에도 다시 읽는다.
    refetchInterval: ({ state: { data } }) => {
      if (data?.state === "PAYMENT_VERIFYING") return VERIFYING_POLL_MS;
      // 한 번 읽은 뒤의 일시적인 실패로 멈추지 않는다. 처음부터 읽지 못했으면 data가 없어 되풀이하지 않는다.
      const closed = data === null || (data?.state === "NOT_AVAILABLE" && !data.contract);
      // 이전 정책이 마감된 지 오래된 뒤에도 다음 정책이 시작될 수 있다.
      if (awaitOpening && closed) {
        const boundary = promotionBoundaryDelay(promotionDeadlines(data), new Date().getTime());
        return boundary === false ? OPENING_POLL_MS : Math.min(boundary, OPENING_POLL_MS);
      }
      // 신청 마감이나 첫 결제 기한을 넘겨 열어 둔 화면에 끝난 조건의 신청·결제 단추가 남지 않게 한다.
      return promotionBoundaryDelay(promotionDeadlines(data), new Date().getTime());
    },
    ...boundaryRefetchOptions<LaunchPaidPromotion | null>(
      promotionDeadlines,
      (data) =>
        awaitOpening &&
        data?.state === "NOT_AVAILABLE" &&
        !data.contract &&
        data.unavailableReason === "APPLICATION_CLOSED",
    ),
  });
}

/** 첫 결제 전 계약이 진행 중인 단계. 이때는 이 카드가 첫 결제 버튼과 금액 안내를 맡는다. */
const PRE_PAYMENT_STATES: PromotionState[] = [
  "CARD_REQUIRED",
  "READY_FOR_CONSENT",
  "READY_FOR_FIRST_PAYMENT",
  "PAYMENT_VERIFYING",
];

/** 계약이 없을 때 보여 줄 만한 이용 불가 이유. 지난 프로모션이나 이미 유료인 사무소에는 카드를 띄우지 않는다. */
const SHOWN_WITHOUT_CONTRACT = [
  "NOT_OPEN_YET",
  "CAPACITY_REACHED",
  "PAUSED",
  "REGISTRATION_NOT_VERIFIED",
  "ALREADY_CLAIMED",
  "SPECIAL_TARGET",
  "OTHER_BENEFIT",
];

/** 첫 결제 전 계약이 진행 중이면 그 계약을 돌려준다. 구독 현황의 금액과 결제 버튼이 이 값을 따른다. */
export function activePromotionContract(
  data: LaunchPaidPromotion | null | undefined,
): PromotionContract | null {
  if (!data?.contract || data.contract.withdrawnAt) return null;
  return PRE_PAYMENT_STATES.includes(data.state) ? data.contract : null;
}

/** 서버가 기능을 열지 않았거나(필드 없음·꺼짐) 해당 없는 사무소면 null을 돌려 카드를 숨긴다. */
export function visibleLaunchPaidPromotion(
  data: LaunchPaidPromotion | null | undefined,
): LaunchPaidPromotion | null {
  if (!data) return null;
  if (data.state !== "NOT_AVAILABLE") return data;
  if (data.contract) return data;
  if (!data.enabled) return null;
  return SHOWN_WITHOUT_CONTRACT.includes(data.unavailableReason ?? "") ? data : null;
}

/** 카드가 첫 결제 및 미확정 재조회를 직접 표시하는 조건. 나머지는 구독 화면이 재조회를 맡는다. */
export function hasPromotionPaymentStep(
  subscription: SubscriptionCurrent,
  data: LaunchPaidPromotion | null | undefined,
) {
  const visible = visibleLaunchPaidPromotion(data);
  return (
    subscription.status === "PRE_PAYMENT" &&
    visible?.state === "READY_FOR_FIRST_PAYMENT" &&
    visible.unavailableReason !== "CLOSED_BY_REFUND" &&
    !!visible.contract &&
    !visible.contract.withdrawnAt
  );
}

/**
 * 첫 결제 전에 신청·동의·첫 결제를 진행할 수 있는 단계인지. 첫 결제를 마친 이용 단계(유료·무료·정상 청구)와
 * 철회·환불 종료·이용 불가는 거짓이다. 카드 등록 화면이 일반 신규 구매 닫힘 안내를 거두는 조건이다.
 */
export function isPromotionPreFirstPayment(data: LaunchPaidPromotion | null | undefined): boolean {
  const visible = visibleLaunchPaidPromotion(data);
  return (
    visible !== null &&
    (visible.state === "ELIGIBLE" || PRE_PAYMENT_STATES.includes(visible.state)) &&
    visible.unavailableReason !== "CLOSED_BY_REFUND" &&
    !visible.contract?.withdrawnAt
  );
}

/**
 * 카드가 신청·진행 단계를 안내하는지(첫 결제 이후 이용 단계 포함). 이용 불가(다른 혜택 이용 중 등)나 철회·환불로 닫힌 신청은 거짓이다.
 * 구독 화면의 카드 상태 표시(이용 불가, 신청 철회)와 같은 기준이다.
 */
export function isPromotionCardActionable(data: LaunchPaidPromotion | null | undefined): boolean {
  const visible = visibleLaunchPaidPromotion(data);
  return (
    visible !== null &&
    visible.state !== "NOT_AVAILABLE" &&
    visible.unavailableReason !== "CLOSED_BY_REFUND" &&
    !visible.contract?.withdrawnAt
  );
}

const STATE_LABEL: Record<PromotionState, string> = {
  NOT_AVAILABLE: "이용 불가",
  ELIGIBLE: "신청 가능",
  CARD_REQUIRED: "카드 등록 필요",
  READY_FOR_CONSENT: "결제 조건 동의 필요",
  READY_FOR_FIRST_PAYMENT: "첫 결제 대기",
  PAYMENT_VERIFYING: "결제 확인 중",
  PAID_PERIOD: "할인 결제 기간",
  FREE_PERIOD: "무료 기간",
  NORMAL_BILLING: "정상 요금",
};

const STEPS = ["요금제 선택·신청 확정", "카드 등록", "결제 조건 동의", "첫 결제 승인"] as const;

function stepIndex(state: PromotionState): number {
  switch (state) {
    case "ELIGIBLE":
      return 0;
    case "CARD_REQUIRED":
      return 1;
    case "READY_FOR_CONSENT":
      return 2;
    case "READY_FOR_FIRST_PAYMENT":
    case "PAYMENT_VERIFYING":
      return 3;
    default:
      return -1;
  }
}

function Steps({ state }: { state: PromotionState }) {
  const current = stepIndex(state);
  if (current < 0) return null;
  return (
    <ol aria-label="출시 프로모션 진행 단계" className="grid gap-2 sm:grid-cols-4">
      {STEPS.map((label, index) => (
        <li
          key={label}
          aria-current={index === current ? "step" : undefined}
          className={
            index === current
              ? "rounded-control border border-primary bg-primary-soft px-3 py-2 text-caption font-semibold text-primary"
              : index < current
                ? "rounded-control border border-line bg-surface px-3 py-2 text-caption text-ink"
                : "rounded-control border border-line bg-white px-3 py-2 text-caption text-ink-2"
          }
        >
          {index + 1}. {label}
          {index < current ? " · 완료" : ""}
        </li>
      ))}
    </ol>
  );
}

/**
 * 프로모션 뒤 정상 요금을 한 번 이상 낸 구독인지. 이용 기간은 결제가 확인될 때만 늘어나므로 무료 기간 끝보다 뒤면 결제된 것이다.
 * 대표나 카드가 바뀌면 서버의 전환 동의 값은 다시 거짓이 되므로 그 값만으로 전환 전이라고 보지 않는다.
 */
export function hasPaidNormalPeriod(
  data: LaunchPaidPromotion | undefined,
  subscription: SubscriptionCurrent,
): boolean {
  const startsAt = data?.schedule?.confirmed ? data.schedule.normalBillingStartsAt : null;
  if (data?.state !== "NORMAL_BILLING" || !startsAt || !subscription.currentPeriodEnd) return false;
  if (!["ACTIVE", "PAST_DUE_GRACE", "PAST_DUE_RESTRICTED"].includes(subscription.status)) {
    return false;
  }
  return Date.parse(subscription.currentPeriodEnd) > Date.parse(startsAt);
}

/** 정상 요금을 아직 내지 않았고 전환 동의도 없는 계약인지. 이때는 재동의가 아니라 전환 동의 안내를 따른다. */
function isRenewalPending(data: LaunchPaidPromotion, subscription: SubscriptionCurrent): boolean {
  return Boolean(
    data.schedule?.confirmed &&
    data.schedule.renewalConsentRecorded === false &&
    !hasPaidNormalPeriod(data, subscription),
  );
}

/**
 * 이 카드에서 결제 조건에 다시 동의할 수 있는지. 해지를 예약했거나, 미납 뒤 서버가 새 동의를 받을 수 없다고 알렸으면
 * 동의해도 다음 결제로 이어지지 않는다.
 */
export function canReconsentOnPromotionCard(
  data: LaunchPaidPromotion | null | undefined,
  subscription: SubscriptionCurrent,
): boolean {
  return (
    data !== undefined &&
    data !== null &&
    data.unavailableReason !== "CLOSED_BY_REFUND" &&
    data.reconsentRequired &&
    !isRenewalPending(data, subscription) &&
    !subscription.cancellationEffectiveAt &&
    !isNewConsentClosed(retryBlockedReasonOf(subscription)) &&
    (data.state === "PAID_PERIOD" ||
      data.state === "FREE_PERIOD" ||
      data.state === "NORMAL_BILLING")
  );
}

/** 전환 동의 기간인데 서버가 동의를 받지 않는 상태. 자동 갱신이 멈춘 구독이라 정상 요금이 자동으로 결제되지 않는다. */
function isRenewalStopped({
  state,
  schedule,
  reconsentRequired,
  consent,
}: LaunchPaidPromotion): boolean {
  if (consent?.statement !== null) return false;
  if (!schedule?.confirmed || schedule.renewalConsentRecorded !== false || reconsentRequired) {
    return false;
  }
  if (state !== "PAID_PERIOD" && state !== "FREE_PERIOD") return false;
  const { renewalConsentOpensAt: opensAt, renewalConsentExpiresAt: expiresAt } = schedule;
  if (!opensAt || !expiresAt) return false;
  const now = new Date().getTime();
  return new Date(opensAt).getTime() <= now && now < new Date(expiresAt).getTime();
}

/** 중단되거나 끝난 구독인지. 서버는 계약 일정을 그대로 주지만 앞으로의 결제와 동의는 진행하지 않는다. */
function isStoppedSubscription({ status }: SubscriptionCurrent): boolean {
  return status === "SUSPENDED" || status === "ENDED";
}

/** 정상 요금 결제 시작을 어떻게 알릴지. 동의 전에는 예정된 결제처럼 보이지 않게 조건을 붙이고, 시작되지 않으면 보이지 않는다. */
type NormalBilling = "scheduled" | "needs-consent" | "none";
function normalBillingOf(
  data: LaunchPaidPromotion,
  subscription: SubscriptionCurrent,
): NormalBilling {
  if (isStoppedSubscription(subscription)) return "none";
  if (hasPaidNormalPeriod(data, subscription)) return "scheduled";
  if (isRenewalStopped(data) || subscription.cancellationEffectiveAt) return "none";
  if (data.schedule?.renewalConsentRecorded !== false) return "scheduled";
  return data.state === "NORMAL_BILLING" ? "none" : "needs-consent";
}

function ScheduleView({
  schedule,
  monthly,
  normalBilling = "scheduled",
}: {
  schedule: PromotionSchedule;
  monthly: number;
  normalBilling?: NormalBilling;
}) {
  return (
    <section
      aria-label={schedule.confirmed ? "확정 일정" : "일정 미리보기"}
      className="flex min-w-0 flex-col gap-3 rounded-control border border-line px-4 py-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-caption font-semibold text-ink">
          {schedule.confirmed ? "확정 일정" : "일정 미리보기"}
        </p>
        <Badge
          tone={schedule.confirmed ? "blue" : "amber"}
          statusGroup={schedule.confirmed ? "progress" : "warning"}
        >
          {schedule.confirmed ? "확정" : "예상"}
        </Badge>
      </div>
      <p className="text-caption leading-6 text-ink-2">
        {schedule.confirmed
          ? "첫 결제가 승인된 시각을 기준으로 확정된 일정입니다. 날짜와 시각은 서울 시간 기준입니다."
          : "지금 첫 결제를 승인한다고 가정한 일정입니다. 실제 날짜와 시각은 첫 결제가 승인된 시각을 기준으로 확정됩니다. 서울 시간 기준입니다."}
      </p>
      <DetailList
        layout="stacked"
        items={[
          {
            label: "할인 결제 기간",
            value: promotionPeriod(schedule.paidPeriodStartsAt, schedule.paidPeriodEndsAt),
          },
          {
            label: "무료 기간",
            value: promotionPeriod(schedule.paidPeriodEndsAt, schedule.freePeriodEndsAt),
            emphasis: true,
          },
          ...(normalBilling === "none"
            ? []
            : [
                {
                  label:
                    normalBilling === "needs-consent"
                      ? "전환 동의 시 정상 요금 결제 시작"
                      : "정상 요금 결제 시작",
                  value: `${promotionDate(schedule.normalBillingStartsAt)} · 월 ${formatKrw(monthly)}`,
                },
              ]),
        ]}
      />
      {!schedule.confirmed ? (
        <p className="text-caption font-semibold leading-6 text-ink">
          첫 결제는 대표가 직접 승인합니다. 정상 요금 자동결제를 시작하려면 별도로 전환에 동의해야
          합니다.
        </p>
      ) : null}
    </section>
  );
}

/**
 * 첫 결제 금액 문구. 서버의 첫 결제 분해가 믿을 수 있으면 그 값을, 아니면 같은 응답의 첫 결제 부가세를,
 * 그것도 없으면 승인된 금액 대비 값을 쓴다. 분해할 수 없으면 "부가세 포함"만 붙인다.
 */
function firstPaymentText(terms: PromotionOffer | PromotionContract) {
  const total = terms.firstPaymentAmountWon;
  return amountWithSplitText(
    total,
    resolveAmountSplit(total, terms.firstPaymentBreakdown, { vat: terms.firstPaymentVatAmountWon }),
  );
}

/** 정상 월 금액 문구. 첫 결제 금액과 같은 순서로 분해를 정한다. */
function monthlyText(terms: PromotionOffer | PromotionContract) {
  const total = terms.monthlyAmountWon;
  return amountWithSplitText(
    total,
    resolveAmountSplit(total, terms.amountBreakdown, { vat: terms.vatAmountWon }),
  );
}

/** 서버가 믿을 수 있는 분해를 줄 때만 분해를 붙이고, 아니면 호출한 쪽이 정한 기존 문구를 그대로 쓴다. */
function withServerSplit(
  total: number,
  breakdown: PromotionContract["amountBreakdown"],
  stored: { vat: number },
  plain: string,
) {
  const split = serverSplitOf(total, breakdown, stored);
  return split ? amountWithSplitText(total, split) : plain;
}

function amountItems(terms: PromotionOffer | PromotionContract) {
  return [
    { label: "요금제", value: `${terms.planName} · 전체 사용자 최대 ${terms.memberLimit}명` },
    {
      label: "첫 결제 금액",
      value: firstPaymentText(terms),
      emphasis: true,
    },
    {
      label: "할인",
      value: `정상 월 ${formatKrw(terms.monthlyAmountWon)}에서 ${terms.discountPercent}% · ${formatKrw(terms.discountAmountWon)} 할인`,
    },
    {
      label: "이어지는 무료 기간",
      value:
        terms.freeMonths > 0 ? `${terms.freeMonths}개월 · 이 기간에는 청구되지 않습니다` : "없음",
    },
    {
      label: "무료 기간 뒤 정상 요금",
      value: `월 ${monthlyText(terms)}`,
    },
  ];
}

function Statement({ label, text }: { label: string; text: string }) {
  // 서버 문구의 공백·개행까지 보존한다. 동의 및 신청에는 응답에 실린 원래 해시를 쓴다.
  const paragraphs = text.split(/(?<=[.!?]\s)(?=\S)|(?<=\n)(?=\S)/);
  return (
    <section aria-label={label} className="flex min-w-0 flex-col gap-2">
      <p className="text-caption font-semibold text-ink">{label}</p>
      <div className="flex flex-col gap-3 whitespace-pre-wrap rounded-control bg-surface p-4 text-body leading-7 text-ink [overflow-wrap:anywhere]">
        {paragraphs.map((paragraph, index) => (
          <p key={index}>{paragraph}</p>
        ))}
      </div>
    </section>
  );
}

function useRefreshPromotion() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: launchPaidPromotionKeys.all }),
      client.invalidateQueries({ queryKey: billingKeys.subscription }),
      client.invalidateQueries({ queryKey: billingKeys.seatCapacity }),
      client.invalidateQueries({ queryKey: flatRatePaidConversionKey }),
    ]);
}

/** 확인창에서 본 카드와 결제 직전의 카드가 같은지 비교하는 값. */
function cardIdentity(subscription: SubscriptionCurrent): string {
  const method = subscription.paymentMethod;
  return method && subscription.readiness.hasBillingKey
    ? JSON.stringify([method.registeredAt, method.cardIssuer, method.cardLast4])
    : "";
}

/** 요금제를 고르고 서버가 정한 계약 문구를 확인한 뒤 신청을 확정한다. 확정은 결제가 아니다. */
const REFUND_CHECK = "CHECK_REFUND_TERMS_V2";
const FIRST_PAYMENT_CHECK = "CHECK_FIRST_PAYMENT_V2";
const CONVERSION_CHECK = "CHECK_CONVERSION_V2";
const CARD_MISSING =
  "등록된 카드가 없어 이번 결제 요청은 보내지 않았습니다. 카드를 등록한 뒤 다시 진행해 주세요.";
const PAYMENT_NOT_SENT =
  "결제 상태가 바뀌어 이번 요청은 보내지 않았습니다. 구독 상태와 결제 내역을 확인한 뒤 다시 진행해 주세요.";
const CARD_CHECK_FAILED =
  "결제에 쓸 카드를 확인하지 못해 이번 결제 요청은 보내지 않았습니다. 잠시 뒤 다시 눌러 주세요.";

function PromotionChecks({
  checkItems,
  statementVersion,
  primaryCode,
  legacyLabel,
  submitLabel,
  pending,
  onSubmit,
}: {
  checkItems?: PromotionCheckItem[];
  statementVersion: string;
  primaryCode: string;
  legacyLabel: string;
  submitLabel: string;
  pending: boolean;
  onSubmit: (acknowledgements: PromotionAcknowledgements) => void;
}) {
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  if (
    (checkItems || statementVersion.endsWith("_V2")) &&
    (checkItems?.length !== 2 ||
      !checkItems.some((item) => item.code === primaryCode) ||
      !checkItems.some((item) => item.code === REFUND_CHECK))
  ) {
    return (
      <FormAlert variant="notice">
        동의 항목을 확인할 수 없습니다. 화면을 새로 고쳐 주세요.
      </FormAlert>
    );
  }
  const items = checkItems ?? [{ code: primaryCode, text: legacyLabel }];
  const confirmed = checked[primaryCode] === true;
  const refundTermsAcknowledged = checkItems ? checked[REFUND_CHECK] === true : undefined;
  const ready = confirmed && refundTermsAcknowledged !== false;
  return (
    <>
      {items.map((item) => (
        <Checkbox
          key={item.code}
          label={item.text}
          markerSize="small"
          checked={checked[item.code] === true}
          disabled={pending}
          onCheckedChange={(value) =>
            setChecked((previous) => ({ ...previous, [item.code]: value }))
          }
        />
      ))}
      <Button
        size="form"
        className="self-start"
        guardDoubleClick
        disabled={!ready || pending}
        isLoading={pending}
        onClick={() => {
          if (ready && !pending) onSubmit({ confirmed, refundTermsAcknowledged });
        }}
      >
        {submitLabel}
      </Button>
      {!ready ? <MutedNote>내용을 확인한 뒤 동의해 주세요.</MutedNote> : null}
    </>
  );
}

/** 서버가 전환 동의 문구의 첫머리에 적고, 기록을 전환 동의로 볼 때도 확인하는 말. */
const RENEWAL_STATEMENT_PREFIX = "최초 정상 월 구독료 전환 동의.";

/**
 * 서버가 준 문구의 종류를 따른다. V1 서버는 전환 동의에도 재동의와 같은 버전 이름을 쓰므로 본문 첫머리를 먼저 본다.
 * 둘 다로 알 수 없을 때만 이 기기의 시각으로 가른다.
 */
function consentKind(
  consent: LaunchPaidPromotion["consent"],
  opensAt: string,
): "renewal" | "reconsent" {
  const version = consent?.statementVersion;
  if (consent?.statement?.startsWith(RENEWAL_STATEMENT_PREFIX)) return "renewal";
  if (version?.includes("RENEWAL_CONSENT")) return "renewal";
  if (version?.includes("RECONSENT")) return "reconsent";
  return new Date().getTime() < Date.parse(opensAt) ? "reconsent" : "renewal";
}

function EligibleStep({
  data,
  current,
  selectable,
}: {
  data: LaunchPaidPromotion;
  /** 방금 읽은 상태인지. 신청 확정은 이때만 할 수 있다. */
  current: boolean;
  /** 요금제를 고를 수 있는지. 뒤에서 다시 읽는 동안에도 선택 칸을 잠그지 않아 키보드 위치가 풀리지 않는다. */
  selectable: boolean;
}) {
  const client = useQueryClient();
  const refresh = useRefreshPromotion();
  const keys = useIdempotencyKeyHolder();
  const publicOffer = usePublicLaunchOffer();
  const catalog = publicOffer.data?.launchPaidPromotion;
  const policy = data.policy;
  const publicPlans =
    catalog &&
    policy &&
    catalog.applicationOpen &&
    catalog.applicationEnabled &&
    catalog.programCode === policy.programCode &&
    catalog.firstPaymentDiscountPercent === policy.discountPercent &&
    catalog.freeMonthsAfterFirstPayment === policy.freeMonths &&
    Date.parse(catalog.applicationStartsAt) === Date.parse(policy.applicationStartsAt) &&
    Date.parse(catalog.applicationEndsAt) === Date.parse(policy.applicationEndsAt)
      ? catalog.plans
      : [];
  const [plan, setPlan] = useState<PromotionPlanCode | null>(null);
  const [checkRevision, setCheckRevision] = useState(0);
  const selected = useLaunchPaidPromotion(plan, plan !== null);
  const eligible = (data.policy?.eligiblePlanCodes ?? []).filter(
    (code): code is PromotionPlanCode => (PROMOTION_PLAN_CODES as readonly string[]).includes(code),
  );
  const confirm = useMutation({
    mutationFn: (body: ReturnType<typeof contractBody>) =>
      confirmLaunchPaidPromotionContract(body, keys.keyFor(body)),
    onMutate: trackMemberSession,
    onSuccess: async (next, _, isSameSession) => {
      keys.discard();
      if (!isSameSession()) return;
      client.setQueryData(launchPaidPromotionKeys.status(null), next);
      await refresh();
    },
    onError: async (error) => {
      if (isStalePromotionError(error)) {
        setCheckRevision((value) => value + 1);
        await refresh();
      }
    },
  });

  // 다른 탭이나 기기에서 이미 신청했으면 요금제별 응답이 먼저 다음 단계를 알려 준다. 기본 상태를 다시 읽어 그 단계로 넘어간다.
  const movedOn = selected.isSuccess && !!selected.data && selected.data.state !== "ELIGIBLE";
  const answeredAt = selected.dataUpdatedAt;
  useEffect(() => {
    if (!movedOn) return;
    // 그사이 카드도 바뀌었을 수 있으므로 결제수단을 담은 구독 정보도 함께 읽는다. 요금제별 응답까지 무효화하면 되풀이된다.
    void client.invalidateQueries({ queryKey: launchPaidPromotionKeys.status(null), exact: true });
    void client.invalidateQueries({ queryKey: billingKeys.subscription });
    void client.invalidateQueries({ queryKey: billingKeys.seatCapacity });
    void client.invalidateQueries({ queryKey: flatRatePaidConversionKey });
  }, [movedOn, answeredAt, client]);

  // 자정이나 정책 갱신 때 일반 상태와 요금제별 응답이 다른 개정에 속할 수 있다.
  const quote = selected.data?.offer;
  const validQuote =
    policy &&
    quote &&
    quote.policyRevisionId === policy.policyRevisionId &&
    quote.freeMonths === policy.freeMonths &&
    quote.discountPercent === policy.discountPercent &&
    (quote.statementVersion !== "LAUNCH_PAID_PROMOTION_CONTRACT_V2" ||
      supportsFirstPurchaseMonths(quote.freeMonths)) &&
    quote.statement.trim() &&
    quote.statementHash.trim() &&
    quote.termsContentHash.trim();
  const confirmable =
    plan &&
    eligible.includes(plan) &&
    selected.isSuccess &&
    selected.fetchStatus === "idle" &&
    selected.data?.enabled &&
    selected.data.state === "ELIGIBLE" &&
    !selected.data.offerUnavailableReason &&
    !selected.data.unavailableReason &&
    !selected.data.contract &&
    validQuote &&
    quote.planCode === plan
      ? quote
      : null;
  const offer = current ? confirmable : null;
  // 조건은 맞고 기본 상태만 다시 읽는 중이다. 신청할 수 없다고 말하지 않는다.
  const isRechecking = selectable && !current && confirmable !== null;
  const offerReason = selected.data?.offerUnavailableReason ?? null;
  const preview = offer ? (selected.data?.schedule ?? null) : null;

  return (
    <div className="flex flex-col gap-4">
      {policy ? (
        <p className="text-body font-semibold text-primary">
          첫 결제 {policy.discountPercent}% 할인
          {policy.freeMonths > 0 ? `, 이어서 ${policy.freeMonths}개월 무료` : ""}
        </p>
      ) : null}
      {policy ? (
        <DetailList
          layout="stacked"
          items={[
            {
              label: "신청 기간",
              value: `${promotionDate(policy.applicationStartsAt)} ~ ${promotionLastDay(policy.applicationEndsAt)}`,
            },
            ...(policy.firstPaymentDeadlineAt
              ? [{ label: "첫 결제 기한", value: promotionEnd(policy.firstPaymentDeadlineAt) }]
              : []),
            ...(typeof policy.remainingCapacity === "number"
              ? [{ label: "남은 정원", value: `${policy.remainingCapacity}곳` }]
              : []),
          ]}
        />
      ) : null}
      <div
        role="radiogroup"
        aria-label="출시 프로모션 요금제"
        className="grid gap-3 sm:grid-cols-3"
      >
        {eligible.map((code) => {
          const info = publicPlans.find(
            (item) =>
              item.planCode === code &&
              item.freeMonths === policy?.freeMonths &&
              (offer?.planCode !== code ||
                (item.firstPaymentAmountWon === offer.firstPaymentAmountWon &&
                  item.monthlyAmountWon === offer.monthlyAmountWon)),
          );
          return (
            <SelectableCard
              key={code}
              selectionRole="radio"
              isSelected={plan === code}
              disabled={confirm.isPending || !selectable}
              onClick={() => {
                if (confirm.isPending || !selectable) return;
                // 조건을 받지 못했거나 서버가 조건을 비워 답했으면 같은 요금제를 다시 골라도 새로 확인한다.
                if (
                  plan === code &&
                  !selected.isPending &&
                  (selected.isError || !selected.data?.offer)
                )
                  void selected.refetch({ cancelRefetch: false });
                setPlan(code);
                setCheckRevision((value) => value + 1);
                confirm.reset();
              }}
              className="flex min-h-20 flex-col items-start gap-1 rounded-control border px-4 py-3 text-left"
            >
              <span className="text-body font-semibold text-ink">
                {info?.displayName ?? PLAN_LABEL[code] ?? code}
              </span>
              {info ? (
                <span className="text-caption text-ink-2">
                  첫 달 {formatKrw(info.firstPaymentAmountWon)} · 이후 월{" "}
                  {formatKrw(info.monthlyAmountWon)}
                </span>
              ) : null}
            </SelectableCard>
          );
        })}
      </div>
      {plan === null ? (
        <MutedNote>사무소 전체 이용 인원에 맞는 요금제를 골라 주세요.</MutedNote>
      ) : null}
      {plan !== null && selected.isPending ? (
        <p role="status" className="text-caption text-ink-2">
          선택한 요금제의 신청 조건을 불러오는 중입니다.
        </p>
      ) : null}
      {plan !== null && (selected.isError || selected.data === null) ? (
        <FormAlert variant="notice">
          신청 조건을 불러오지 못했습니다. 잠시 뒤 다시 골라 주세요.
        </FormAlert>
      ) : null}
      {isRechecking ? (
        <p role="status" className="text-caption text-ink-2">
          신청할 수 있는지 다시 확인하는 중입니다.
        </p>
      ) : null}
      {plan !== null && selected.data && !offer && !isRechecking ? (
        <FormAlert variant="notice">
          {selected.data.state === "ELIGIBLE"
            ? quote && !validQuote && !offerReason
              ? "신청 조건이 변경되었거나 일부 누락됐습니다. 조건을 다시 확인해 주세요."
              : offerUnavailableCopy(offerReason)
            : promotionUnavailableCopy(selected.data.unavailableReason)}
        </FormAlert>
      ) : null}
      {plan !== null && !selected.isPending && !offer && !isRechecking ? (
        <div>
          <Button
            variant="outlined"
            size="sm"
            isLoading={selected.fetchStatus === "fetching"}
            onClick={() => {
              setCheckRevision((value) => value + 1);
              void refresh();
            }}
          >
            신청 조건 다시 확인
          </Button>
        </div>
      ) : null}
      {offer ? (
        <div className="flex flex-col gap-4">
          <DetailList layout="stacked" items={amountItems(offer)} />
          <p className="text-caption text-ink-2">
            현재 사무소 이용 인원 {offer.occupiedSeats}명 · 이 요금제 정원 {offer.memberLimit}명
          </p>
          {preview ? <ScheduleView schedule={preview} monthly={offer.monthlyAmountWon} /> : null}
          <Statement label="신청 확정 문구" text={offer.statement} />
          <PurchasePolicyLinks />
          {offer.termsUrl ? (
            <p className="text-caption text-ink-2">
              약관 버전 {offer.termsVersion} ·{" "}
              <Link
                href={offer.termsUrl}
                className="font-semibold text-primary underline clickable-link"
              >
                구독·결제 약관 보기
              </Link>
            </p>
          ) : null}
          {confirm.error ? (
            <FormAlert variant="notice">{promotionErrorCopy(confirm.error, "contract")}</FormAlert>
          ) : null}
          {/* 서버 체크 문구에 "첫 결제를 승인"이 들어 있어, 체크하면 바로 결제된다고 읽지 않도록 먼저 알린다. */}
          <p className="text-body font-semibold text-ink">
            아래 항목에 동의하고 신청을 확정해도 지금은 결제되지 않습니다. 카드 등록과 결제 조건
            동의를 마친 뒤, 마지막 단계에서 대표가 첫 결제 금액을 확인하고 결제 버튼을 눌러야
            결제됩니다.
          </p>
          <PromotionChecks
            key={JSON.stringify([offer, preview, checkRevision])}
            checkItems={offer.checkItems}
            statementVersion={offer.statementVersion}
            primaryCode={FIRST_PAYMENT_CHECK}
            legacyLabel="위 요금제, 첫 결제 금액, 무료 기간과 이후 정상 요금, 신청 확정 문구를 확인했습니다."
            submitLabel="이 요금제로 신청 확정"
            pending={confirm.isPending}
            onSubmit={(acknowledgements) => {
              if (!confirm.isPending) confirm.mutate(contractBody(offer, acknowledgements));
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

/** 계약한 결제 조건에 동의를 기록한다. 동의는 결제가 아니다. 재동의도 같은 요청을 쓴다. */
function ConsentStep({
  data,
  kind,
}: {
  data: LaunchPaidPromotion;
  kind: "first-payment" | "renewal" | "reconsent";
}) {
  const client = useQueryClient();
  const refresh = useRefreshPromotion();
  const keys = useIdempotencyKeyHolder();
  const [checkRevision, setCheckRevision] = useState(0);
  const consent = useMutation({
    mutationFn: (body: ReturnType<typeof consentBody>) =>
      consentLaunchPaidPromotion(body, keys.keyFor(body)),
    onMutate: trackMemberSession,
    onSuccess: async (next, _, isSameSession) => {
      keys.discard();
      if (!isSameSession()) return;
      setCheckRevision((value) => value + 1);
      client.setQueryData(launchPaidPromotionKeys.status(null), next);
      await refresh();
    },
    onError: async (error) => {
      // 조건이 바뀌었으면(CONSENT_TERMS_MISMATCH 등) 최신 동의 문구를 다시 읽어 처음부터 확인하게 한다.
      if (isStalePromotionError(error)) {
        setCheckRevision((value) => value + 1);
        await refresh();
      }
    },
  });
  const contract = data.contract;
  const terms = data.consent;
  if (!contract || !terms?.statement || !terms.statementHash) {
    return (
      <p role="status" className="text-caption text-ink-2">
        동의 문구를 불러오지 못했습니다. 잠시 뒤 다시 확인해 주세요.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="text-caption text-ink-2">
        {kind === "renewal"
          ? "아래 결제일, 전환 전후 금액, 등록된 결제수단과 해지 조건을 확인해 주세요. 동의는 정상 요금 전환에 적용되며 이 화면에서 즉시 청구되지 않습니다."
          : kind === "reconsent"
            ? "이전 결제 동의를 더 이상 쓸 수 없어 다음 정상 요금 결제 전에 다시 동의가 필요합니다. 동의만으로는 결제되지 않습니다." +
              (data.state === "NORMAL_BILLING"
                ? " 이미 정상 요금을 이용 중이면 전환 동의는 따로 하지 않아도 됩니다."
                : "")
            : "아래 결제 조건에 동의를 기록합니다. 동의만으로는 결제되지 않고, 다음 단계에서 첫 결제를 직접 승인해야 결제됩니다."}
      </p>
      <p className="text-caption text-ink-2">
        동의는 마지막으로 등록한 카드를 기준으로 인정됩니다. 동의한 뒤 카드를 바꾸면 다시 동의해
        주세요.
      </p>
      <Statement label="동의할 문구" text={terms.statement} />
      <PurchasePolicyLinks termsVersion={terms.termsVersion} />
      {consent.error ? (
        <FormAlert variant="notice">{promotionErrorCopy(consent.error, "consent")}</FormAlert>
      ) : null}
      <PromotionChecks
        key={JSON.stringify([contract, terms, data.schedule, kind, checkRevision])}
        checkItems={terms.checkItems}
        statementVersion={terms.statementVersion}
        primaryCode={kind === "renewal" ? CONVERSION_CHECK : FIRST_PAYMENT_CHECK}
        legacyLabel={
          kind === "renewal"
            ? "위 정상 요금 전환일, 전환 전후 금액, 결제수단과 해지·환불 기준을 확인했고 동의합니다."
            : "위 결제 금액, 무료 기간과 이후 정상 요금, 해지·환불 기준과 동의 문구를 확인했고 동의합니다."
        }
        submitLabel={kind === "renewal" ? "정상 요금 전환 동의 기록" : "결제 조건 동의 기록"}
        pending={consent.isPending}
        onSubmit={(acknowledgements) =>
          consent.mutate(consentBody(contract, terms, acknowledgements))
        }
      />
    </div>
  );
}

/** 대표가 직접 눌러야 첫 할인 결제가 시작된다. 확인 창을 한 번 더 거치고 처리 중에는 다시 누를 수 없다. */
function FirstPaymentStep({
  data,
  subscription,
  checkingDeadline,
}: {
  data: LaunchPaidPromotion;
  subscription: SubscriptionCurrent;
  /** 첫 결제 기한이 지난 뒤 서버에서 다시 확인하지 못했다. 새 결제는 막고 이미 보낸 결제의 확인은 계속한다. */
  checkingDeadline: boolean;
}) {
  const client = useQueryClient();
  const refresh = useRefreshPromotion();
  const [payment, setPayment] = useState<FirstPaymentRequest | null>(null);
  const charge = useOfficePayment("promotion");
  const pending = charge.checking;
  const paymentUncertain = pending?.source === "promotion";
  const check = useMutation({
    mutationFn: async () => {
      if (!pending || !paymentUncertain) return;
      const confirmRefusal = charge.beginDeclineCheck();
      const [, fresh] = await Promise.all([
        refresh(),
        client.fetchQuery({
          queryKey: billingKeys.subscription,
          queryFn: fetchSubscription,
          staleTime: 0,
        }),
        client.fetchQuery({
          queryKey: billingKeys.invoices({ page: 0, size: 25 }),
          queryFn: () => listInvoices({ page: 0, size: 25 }),
          staleTime: 0,
        }),
      ]);
      if (await confirmRefusal?.(fresh)) return;
      const latest = fresh.latestInvoice;
      if (
        latest?.status === "PAID" &&
        (latest.invoiceId !== pending.baseline?.invoiceId || pending.baseline?.status !== "PAID")
      ) {
        charge.confirm(fresh);
      }
    },
  });
  // 서버는 요청 시점에 등록된 카드로 결제한다. 다른 탭이나 기기에서 카드를 바꿨으면 확인창의 카드와 달라지므로
  // 확인창을 열 때와 결제를 보내기 직전에 구독 정보를 새로 읽고, 확인하지 못하면 결제를 보내지 않는다.
  const [reviewedCard, setReviewedCard] = useState("");
  const [cardProblem, setCardProblem] = useState<string>();
  // 이미 진행 중인 조회에 합류하면 카드가 바뀌기 전의 응답을 받을 수 있어, 캐시를 거치지 않고 따로 읽은 뒤 캐시에 반영한다.
  // 확인하는 사이 화면을 떠났거나 로그인이 바뀌었으면 결제도 캐시 반영도 하지 않는다. 이미 보낸 결제의 결과는 공유 잠금이 계속 추적한다.
  const beginRequest = useRequestScope();
  const readCurrent = async () => {
    const queryKey = billingKeys.subscription;
    const isCurrent = beginRequest();
    const cached = () => client.getQueryState<SubscriptionCurrent>(queryKey);
    const differs = (a: SubscriptionCurrent, b: SubscriptionCurrent) =>
      a.officeId !== b.officeId ||
      cardIdentity(a) !== cardIdentity(b) ||
      isPaymentInFlight(a) !== isPaymentInFlight(b);
    const updates = cached()?.dataUpdateCount;
    const changes = countSubscriptionChanges(client);
    // 읽는 사이 해지하거나 예약을 취소했으면 이 응답은 그전 값일 수 있다. 화면의 구독을 덮지 않는다.
    const assertUnchanged = () => {
      if (countSubscriptionChanges(client) === changes) return;
      void client.invalidateQueries({ queryKey, exact: true });
      throw new Error("subscription changed while checking");
    };
    const fresh = await fetchSubscription();
    if (!isCurrent()) throw new Error("payment screen left");
    assertUnchanged();
    // 다른 탭에서 사무소를 바꿨으면 그 사무소의 카드와 구독이 온다. 이 화면의 확인창에 쓰지 않는다.
    if (fresh.officeId !== subscription.officeId) {
      void client.invalidateQueries({ queryKey: authContextQueryKey });
      throw new Error("office changed while checking");
    }
    const latest = cached();
    // 기다리는 사이 이 화면이 받은 다른 응답과 카드나 청구 상태가 다르면 어느 쪽이 최신인지 알 수 없으므로 다시 읽게 한다.
    if (latest?.data && latest.dataUpdateCount !== updates && differs(latest.data, fresh)) {
      void client.invalidateQueries({ queryKey, exact: true });
      throw new Error("subscription changed while checking");
    }
    if (latest?.fetchStatus !== "fetching") {
      client.setQueryData(queryKey, fresh);
      return { fresh, isCurrent };
    }
    // 화면의 다른 조회가 아직 진행 중이면 어느 쪽이 최신인지 알 수 없다. 끝까지 다시 읽어 같은 카드인지 확인한 뒤에만 진행한다.
    await client.refetchQueries({ queryKey, exact: true });
    assertUnchanged();
    const settled = cached();
    if (
      !isCurrent() ||
      settled?.status !== "success" ||
      settled.isInvalidated ||
      !settled.data ||
      differs(settled.data, fresh)
    ) {
      throw new Error("subscription changed while checking");
    }
    return { fresh: settled.data, isCurrent };
  };
  const review = useMutation({
    mutationFn: async (next: FirstPaymentRequest) => ({ next, ...(await readCurrent()) }),
    onMutate: () => setCardProblem(undefined),
    onSuccess: ({ next, fresh }) => {
      // 결제할 카드를 보여 줄 수 없으면 확인창을 열지 않는다. 그사이 등록된 카드로 결제될 수 있다.
      if (cardIdentity(fresh) === "") {
        setCardProblem(CARD_MISSING);
        return;
      }
      // 이미 처리 중인 청구가 있으면 구독 화면이 그 상태를 안내한다.
      if (isPaymentInFlight(fresh)) return;
      setReviewedCard(cardIdentity(fresh));
      setPayment(next);
    },
    onError: () => setCardProblem(CARD_CHECK_FAILED),
  });
  const recheckCard = useMutation({
    mutationFn: async (next: FirstPaymentRequest) => ({ next, ...(await readCurrent()) }),
    onSuccess: ({ next, fresh, isCurrent }) => {
      if (!isCurrent()) return;
      setPayment(null);
      if (cardIdentity(fresh) !== reviewedCard) {
        setCardProblem(
          "등록된 카드가 바뀌어 결제를 보내지 않았습니다. 아래 결제 카드를 확인한 뒤 다시 진행해 주세요.",
        );
        return;
      }
      // 결제 직전에 상태가 바뀌어 보내지 못했으면 창만 닫지 않고 이유를 알린다.
      if (
        isPaymentInFlight(fresh) ||
        !charge.submit(fresh, null, () => requestFirstPayment(next), refresh)
      ) {
        setCardProblem(PAYMENT_NOT_SENT);
      }
    },
    onError: () => {
      setPayment(null);
      setCardProblem(CARD_CHECK_FAILED);
    },
  });
  const contract = data.contract;
  if (!contract) return null;
  const priceRevision = contract.priceRevision;
  const canReview =
    !checkingDeadline &&
    hasPromotionPaymentStep(subscription, data) &&
    typeof priceRevision === "number" &&
    contract.firstPaymentAmountWon > 0;
  const paymentCurrent =
    payment !== null &&
    payment.contractId === contract.contractId &&
    payment.expectedPriceRevision === priceRevision &&
    payment.expectedAmountWon === contract.firstPaymentAmountWon;
  const card = subscription.paymentMethod
    ? cardLabel(subscription.paymentMethod.cardIssuer, subscription.paymentMethod.cardLast4)
    : null;
  const submit = () => {
    if (
      recheckCard.isPending ||
      charge.locked ||
      !canReview ||
      !paymentCurrent ||
      !payment ||
      paymentUncertain ||
      isPaymentInFlight(subscription)
    )
      return;
    recheckCard.mutate(payment);
  };
  return (
    <div className="flex flex-col gap-4">
      {charge.feedback?.notice ? <FormNotice>{charge.feedback.notice}</FormNotice> : null}
      {charge.feedback?.error ? (
        <FormAlert variant="notice">{charge.feedback.error}</FormAlert>
      ) : null}
      {paymentUncertain && !charge.feedback?.notice ? (
        <FormAlert variant="notice">{PAYMENT_RESULT_UNKNOWN_COPY}</FormAlert>
      ) : null}
      {check.isError && paymentUncertain ? (
        <FormAlert>청구서 상태를 불러오지 못했습니다. 잠시 뒤에 다시 확인해 주세요.</FormAlert>
      ) : null}
      {cardProblem ? <FormAlert variant="notice">{cardProblem}</FormAlert> : null}
      <p className="text-caption text-ink-2">
        결제 조건 동의가 기록됐습니다. 첫 결제가 승인되기 전에는 이용이 시작되지 않습니다.
      </p>
      <div className="flex flex-col items-start gap-2">
        <Button
          size="form"
          disabled={charge.locked || !canReview || isPaymentInFlight(subscription)}
          isLoading={charge.sending || review.isPending}
          onClick={() => {
            if (!canReview || review.isPending) return;
            review.mutate({
              contractId: contract.contractId,
              expectedPriceRevision: priceRevision,
              expectedAmountWon: contract.firstPaymentAmountWon,
            });
          }}
        >
          첫 결제 {formatKrw(contract.firstPaymentAmountWon)} 결제하기
        </Button>
        {paymentUncertain ? (
          <Button
            variant="outlined"
            size="sm"
            isLoading={check.isPending}
            onClick={() => check.mutate()}
          >
            결제 결과 다시 확인
          </Button>
        ) : null}
        {paymentUncertain ? (
          <MutedNote>
            {pending?.isPaid ? null : PAYMENT_LOCKED_COPY}{" "}
            <TextLink href="/billing/invoices">결제 내역 보기</TextLink>{" "}
            <TextLink href="/support">결제 확인 문의하기</TextLink>
          </MutedNote>
        ) : null}
        {card ? <MutedNote>결제 카드 {card}</MutedNote> : null}
        {checkingDeadline ? (
          <>
            <p role="status" className="text-body text-ink">
              첫 결제 기한이 지나 결제할 수 있는지 다시 확인하고 있습니다.
            </p>
            <Button variant="outlined" size="sm" onClick={() => void refresh()}>
              결제 기한 다시 확인
            </Button>
          </>
        ) : !canReview ? (
          <MutedNote>결제 조건을 확인할 수 없어 첫 결제를 진행할 수 없습니다.</MutedNote>
        ) : null}
      </div>
      <Modal
        isOpen={paymentCurrent}
        title="첫 결제를 진행할까요?"
        size="form"
        compactTitleGap
        compactFooter
        onClose={() => (charge.sending || recheckCard.isPending ? undefined : setPayment(null))}
        footer={
          <>
            <Button
              variant="cancel"
              disabled={charge.sending || recheckCard.isPending}
              onClick={() => setPayment(null)}
            >
              취소
            </Button>
            <Button
              variant="submit"
              guardDoubleClick
              isLoading={charge.sending || recheckCard.isPending}
              onClick={submit}
            >
              결제하기
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2">
          <p className="text-caption text-ink-2">
            {contract.planName} · 전체 사용자 최대 {contract.memberLimit}명
          </p>
          <p>
            {card ? `${card}로 ` : ""}
            {firstPaymentText(contract)}을 지금 결제합니다.
          </p>
          <p className="text-caption text-ink-2">
            {contract.freeMonths > 0
              ? `결제가 승인되면 할인 결제 1개월이 시작되고, 이어서 ${contract.freeMonths}개월은 청구되지 않습니다. 혜택 기간은 총 ${1 + contract.freeMonths}개월입니다. `
              : "결제가 승인되면 할인 결제 1개월이 시작됩니다. "}
            무료 기간 뒤 정상 요금은 월{" "}
            {withServerSplit(
              contract.monthlyAmountWon,
              contract.amountBreakdown,
              { vat: contract.vatAmountWon },
              `${formatKrw(contract.monthlyAmountWon)}(부가세 포함)`,
            )}
            입니다. 정상 요금 자동결제 전 별도 전환 동의가 필요합니다.
          </p>
          <p className="text-caption text-ink-2">
            {data.schedule
              ? `첫 정상 요금 결제 예정일은 ${promotionDate(data.schedule.normalBillingStartsAt)}입니다. 실제 승인 시각을 기준으로 확정됩니다.`
              : "첫 정상 요금 결제일은 실제 승인 시각을 기준으로 확정됩니다."}
          </p>
          <PurchasePolicyLinks termsVersion={contract.termsVersion} />
        </div>
      </Modal>
    </div>
  );
}

function WithdrawAction({ contract }: { contract: PromotionContract }) {
  const client = useQueryClient();
  const refresh = useRefreshPromotion();
  const keys = useIdempotencyKeyHolder();
  const unsettled = useUnsettledPayment();
  const purchase = useCanOfferWebPurchase();
  const [open, setOpen] = useState(false);
  const withdraw = useMutation({
    mutationFn: () =>
      withdrawLaunchPaidPromotion(contract.contractId, keys.keyFor(contract.contractId)),
    onMutate: trackMemberSession,
    onSuccess: async (next, _, isSameSession) => {
      keys.discard();
      if (!isSameSession()) return;
      setOpen(false);
      client.setQueryData(launchPaidPromotionKeys.status(null), next);
      await refresh();
    },
    onError: async (error) => {
      if (isStalePromotionError(error)) await refresh();
    },
  });
  return (
    <div className="flex flex-col items-start gap-2 border-t border-line pt-4">
      {withdraw.error && !open ? (
        <FormAlert variant="notice">{promotionErrorCopy(withdraw.error, "withdraw")}</FormAlert>
      ) : null}
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        신청 철회
      </Button>
      <MutedNote>첫 결제를 승인하기 전에는 신청을 철회할 수 있습니다.</MutedNote>
      <Modal
        isOpen={open}
        title="출시 프로모션 신청을 철회할까요?"
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button variant="cancel" onClick={() => setOpen(false)}>
              취소
            </Button>
            <Button
              variant="submit"
              guardDoubleClick
              isLoading={withdraw.isPending}
              onClick={() => withdraw.mutate()}
            >
              철회하기
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2">
          <p>철회하면 신청과 결제 조건 동의가 함께 취소됩니다.</p>
          {unsettled ? (
            <FormAlert variant="notice">
              {unsettled === "paid" ? WITHDRAW_WHILE_PAID_COPY : WITHDRAW_WHILE_UNRESOLVED_COPY}
            </FormAlert>
          ) : null}
          <p className="text-caption text-ink-2">
            철회한 사무소는 이 출시 프로모션을 다시 신청할 수 없습니다.
            {purchase ? " 이용을 시작하려면 구독 현황의 기존 결제 안내를 따라 주세요." : null}
          </p>
          {withdraw.error ? (
            <FormAlert variant="notice">{promotionErrorCopy(withdraw.error, "withdraw")}</FormAlert>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}

function ContractSummary({ contract }: { contract: PromotionContract }) {
  return (
    <DetailList
      layout="stacked"
      items={[
        ...amountItems(contract),
        { label: "신청 확정 시각", value: formatSeoulDateTime(contract.confirmedAt) },
        ...(contract.firstPaymentDeadlineAt
          ? [{ label: "첫 결제 기한", value: promotionEnd(contract.firstPaymentDeadlineAt) }]
          : []),
      ]}
    />
  );
}

function BenefitPeriod({
  data,
  subscription,
}: {
  data: LaunchPaidPromotion;
  subscription: SubscriptionCurrent;
}) {
  const contract = data.contract;
  const schedule = data.schedule;
  if (!contract) return null;
  const normalBilling = normalBillingOf(data, subscription);
  const lead = isStoppedSubscription(subscription)
    ? `${subscription.status === "ENDED" ? "구독이 종료되어" : "구독 이용이 중단되어"} 앞으로의 프로모션 결제는 예정되어 있지 않습니다. 첫 결제 때 확정된 기간만 보여 드립니다.`
    : data.state === "PAID_PERIOD"
      ? `첫 할인 결제가 완료됐습니다. 할인 결제 기간이 끝나면 ${contract.freeMonths}개월 무료 기간이 이어지고 이 기간에는 청구되지 않습니다.`
      : data.state === "FREE_PERIOD"
        ? "출시 프로모션 무료 기간입니다. 무료 기간에는 청구되지 않습니다."
        : schedule?.renewalConsentRecorded === false && !hasPaidNormalPeriod(data, subscription)
          ? "출시 프로모션 무료 기간이 끝났습니다."
          : subscription.status !== "ACTIVE" ||
              subscription.cancellationEffectiveAt ||
              data.reconsentRequired
            ? "출시 프로모션 기간이 끝났습니다."
            : "출시 프로모션 기간이 끝나 정상 요금으로 매월 결제됩니다.";
  return (
    <div className="flex flex-col gap-4">
      <p className="text-body text-ink">{lead}</p>
      {schedule && data.state === "FREE_PERIOD" ? (
        <DetailList
          layout="stacked"
          items={[
            {
              label: "무료 종료일",
              value: promotionEnd(schedule.freePeriodEndsAt),
              emphasis: true,
            },
            ...(normalBilling === "none"
              ? []
              : [
                  {
                    label:
                      normalBilling === "needs-consent"
                        ? "전환 동의 시 정상 요금 결제일"
                        : "정상 요금 결제 재개 예정일",
                    value: `${promotionDate(schedule.normalBillingStartsAt)} · 월 ${formatKrw(contract.monthlyAmountWon)}`,
                  },
                ]),
          ]}
        />
      ) : null}
      {schedule ? (
        <ScheduleView
          schedule={schedule}
          monthly={contract.monthlyAmountWon}
          normalBilling={normalBilling}
        />
      ) : null}
      <DetailList
        layout="stacked"
        items={[
          {
            label: "요금제",
            value: `${contract.planName} · 전체 사용자 최대 ${contract.memberLimit}명`,
          },
          {
            label: "첫 결제 금액",
            value: withServerSplit(
              contract.firstPaymentAmountWon,
              contract.firstPaymentBreakdown,
              { vat: contract.firstPaymentVatAmountWon },
              formatKrw(contract.firstPaymentAmountWon),
            ),
          },
          {
            label: "정상 월 이용료",
            value: withServerSplit(
              contract.monthlyAmountWon,
              contract.amountBreakdown,
              { vat: contract.vatAmountWon },
              `${formatKrw(contract.monthlyAmountWon)} (부가세 포함)`,
            ),
          },
        ]}
      />
    </div>
  );
}

function RenewalConsentNotice({
  readOnly = false,
  isChecking,
  data,
  schedule,
  outstanding,
  nextCharge,
}: {
  /** 앱처럼 구매 동의를 받지 않는 곳에서는 상태와 기한만 알린다. */
  readOnly?: boolean;
  /** 동의 상태를 다시 확인하는 중이면 기한 안내만 남기고 동의는 받지 않는다. */
  isChecking: boolean;
  nextCharge: NextCharge;
  outstanding: boolean;
  data: LaunchPaidPromotion;
  schedule: PromotionSchedule;
}) {
  if (
    !schedule.confirmed ||
    !schedule.renewalConsentOpensAt ||
    !schedule.renewalConsentExpiresAt ||
    typeof schedule.renewalConsentRecorded !== "boolean"
  ) {
    return null;
  }
  if (schedule.renewalConsentRecorded) {
    return (
      <p role="status" className="text-caption text-ink-2">
        정상 요금 전환 동의가 기록되었습니다.
      </p>
    );
  }
  if (data.state === "NORMAL_BILLING") {
    return (
      <FormNotice>
        {outstanding
          ? "현재 정상 요금 전환 동의와 별개로 이미 발행된 미납 청구서가 있습니다. 구독·결제에서 청구 내역을 확인해 주세요."
          : nextCharge === "scheduled"
            ? "다음 결제가 예정되어 있습니다. 구독 현황에서 결제일과 금액을 확인해 주세요."
            : nextCharge === "due"
              ? `구독 현황에서 다음 결제일과 금액을 확인해 주세요. ${NEXT_CHARGE_DUE}`
              : nextCharge === "checking"
                ? NEXT_CHARGE_CHECKING
                : "현재 유효한 정상 요금 전환 동의가 없어 예정된 자동결제는 진행되지 않습니다."}
      </FormNotice>
    );
  }
  // 할 수 없는 동의를 요청하지 않는다.
  if (isRenewalStopped(data)) {
    return <FormNotice>예정된 정상 요금 자동결제가 없습니다.</FormNotice>;
  }
  if (readOnly) {
    return (
      <FormNotice>
        확인된 정상 요금 전환 동의 기록이 없습니다. 전환 동의 기간은{" "}
        {formatSeoulDateTime(schedule.renewalConsentOpensAt)}부터{" "}
        {formatSeoulDateTime(schedule.renewalConsentExpiresAt)} 전까지입니다. 동의가 없으면
        자동결제가 진행되지 않고 무료 기간이 끝날 때 구독이 종료됩니다.
      </FormNotice>
    );
  }
  // 전환 동의 기간 전에 서버가 동의를 요구하면 대표 변경 등으로 결제 동의를 다시 받는 것이다. 전환 동의로 기록되지 않는다.
  const renewalKind = consentKind(data.consent, schedule.renewalConsentOpensAt);
  return (
    <div className="flex flex-col gap-3">
      <FormNotice>
        정상 요금 자동결제를 시작하려면 {formatSeoulDateTime(schedule.renewalConsentOpensAt)}부터{" "}
        {formatSeoulDateTime(schedule.renewalConsentExpiresAt)} 전까지 전환 동의를 기록해 주세요.
        동의가 없으면 예정된 자동결제는 진행되지 않습니다.
      </FormNotice>
      {data.reconsentRequired && !isChecking ? (
        data.cardReady ? (
          <ConsentStep key={data.consent?.statementHash} data={data} kind={renewalKind} />
        ) : (
          <div>
            <SecondaryLink href="/billing/card" size="sm">
              결제 카드 등록
            </SecondaryLink>
          </div>
        )
      ) : null}
    </div>
  );
}

/**
 * 출시 유료 프로모션(첫 결제 할인 뒤 무료 개월). 대표만 읽을 수 있고, 서버가 기능을 열지 않았으면 아무것도 보이지 않는다.
 * 신청 확정과 결제 조건 동의는 결제가 아니며, 첫 결제는 대표가 이 카드의 결제 버튼을 직접 눌러야 시작된다.
 */
export function LaunchPaidPromotionCard({ subscription }: { subscription: SubscriptionCurrent }) {
  const query = useLaunchPaidPromotion(null);
  const refresh = useRefreshPromotion();
  const data = visibleLaunchPaidPromotion(query.data);
  const isUnverified = useUnverifiedDeadline(data?.policy?.applicationEndsAt, query.dataUpdatedAt);
  const isPaymentUnverified = useUnverifiedDeadline(
    data?.contract?.firstPaymentDeadlineAt,
    query.dataUpdatedAt,
  );
  const checkOpens = useUnverifiedDeadline(
    data?.schedule?.renewalConsentOpensAt,
    query.dataUpdatedAt,
  );
  const checkExpires = useUnverifiedDeadline(
    data?.schedule?.renewalConsentExpiresAt,
    query.dataUpdatedAt,
  );
  const officeId = useOfficeAccess().context.officeId ?? null;
  const purchase = useCanOfferWebPurchase();
  const [eligibleOfficeId, setEligibleOfficeId] = useState<number | null>(null);
  if (data?.state === "ELIGIBLE" && eligibleOfficeId !== officeId) setEligibleOfficeId(officeId);
  if (!data) {
    // 신청할 수 있던 화면을 열어 둔 사이 마감됐으면 카드가 말없이 사라지지 않게 이유를 남긴다. 처음부터 마감된 사무소에는 보이지 않는다.
    const justClosed =
      eligibleOfficeId !== null &&
      eligibleOfficeId === officeId &&
      query.data?.unavailableReason === "APPLICATION_CLOSED";
    return purchase && justClosed ? (
      <FormAlert variant="notice">
        {applicationJustClosedCopy(
          subscription.status === "PRE_PAYMENT" && !subscription.latestInvoice,
        )}
      </FormAlert>
    ) : null;
  }
  const { contract, schedule } = data;
  const state = data.unavailableReason === "CLOSED_BY_REFUND" ? "NOT_AVAILABLE" : data.state;
  const withdrawn = Boolean(contract?.withdrawnAt);
  const nextCharge = nextChargeOf(subscription);
  const outstanding =
    subscription.outstandingAmount > 0 &&
    (subscription.latestInvoice?.status === "FAILED" ||
      subscription.latestInvoice?.status === "UNBILLED");
  // 정상 요금을 이미 낸 뒤에는 전환 동의 대신 서버가 알려 주는 재동의 여부만 따른다.
  const paidNormal = hasPaidNormalPeriod(data, subscription);
  const renewalPending = isRenewalPending(data, subscription);
  // 무료 기간이 지나 끝났으면 전환 동의가 없어 청구되지 않았다는 이유를 남긴다. 그 전에 끝났으면 할 수 없는 동의를 안내하지 않는다.
  const showsRenewalNotice =
    !paidNormal && (state === "NORMAL_BILLING" || !isStoppedSubscription(subscription));
  const checkingRenewal =
    schedule?.confirmed && (checkOpens || checkExpires) && state !== "NOT_AVAILABLE";
  const checkingDeadline = state === "ELIGIBLE" && isUnverified;
  const badgeLabel = withdrawn
    ? "신청 철회"
    : checkingDeadline
      ? "신청 마감 확인 중"
      : state === "NORMAL_BILLING" && renewalPending
        ? outstanding
          ? "미납 청구 확인 필요"
          : nextCharge === "scheduled"
            ? "다음 결제 예정"
            : nextCharge === "checking" || nextCharge === "due"
              ? "결제 상태 확인 필요"
              : "정상 요금 전환 동의 미완료"
        : STATE_LABEL[state];
  const canWithdraw =
    subscription.status === "PRE_PAYMENT" &&
    contract !== null &&
    contract !== undefined &&
    !withdrawn &&
    (state === "CARD_REQUIRED" ||
      state === "READY_FOR_CONSENT" ||
      state === "READY_FOR_FIRST_PAYMENT");
  const reconsent = canReconsentOnPromotionCard(data, subscription);

  if (!purchase) {
    if (!contract) return null;
    return (
      <Card title="프로모션 이용내역" tone="panel">
        <div className="flex flex-col gap-4">
          <ContractSummary contract={contract} />
          {withdrawn && <p>신청을 철회했습니다.</p>}
          {!withdrawn && state !== "NOT_AVAILABLE" && schedule && (
            <ScheduleView
              schedule={schedule}
              monthly={contract.monthlyAmountWon}
              normalBilling={normalBillingOf(data, subscription)}
            />
          )}
          {!withdrawn &&
            state !== "NOT_AVAILABLE" &&
            schedule &&
            showsRenewalNotice &&
            !subscription.cancellationEffectiveAt && (
              <RenewalConsentNotice
                readOnly
                isChecking={Boolean(checkingRenewal)}
                data={data}
                schedule={schedule}
                outstanding={outstanding}
                nextCharge={nextCharge}
              />
            )}
          {paidNormal && reconsent && (
            <FormNotice>
              현재 유효한 결제 동의가 없어 다음 자동결제가 진행되지 않을 수 있습니다.
            </FormNotice>
          )}
          {canWithdraw && <WithdrawAction contract={contract} />}
        </div>
      </Card>
    );
  }
  return (
    <Card title="출시 프로모션" tone="panel">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={state === "NOT_AVAILABLE" ? "gray" : "blue"} statusGroup={null}>
            {badgeLabel}
          </Badge>
          {data.policy?.publicTitle ? (
            <span className="text-body font-semibold text-ink">{data.policy.publicTitle}</span>
          ) : null}
        </div>
        <Steps state={state} />
        {state === "NOT_AVAILABLE" ? (
          <div className="flex flex-col gap-3">
            <p role="status" className="text-body text-ink">
              {promotionUnavailableCopy(data.unavailableReason, Boolean(contract))}
            </p>
            {contract ? (
              <DetailList
                layout="stacked"
                items={[
                  { label: "신청한 요금제", value: contract.planName },
                  ...(contract.withdrawnAt
                    ? [{ label: "철회 시각", value: formatSeoulDateTime(contract.withdrawnAt) }]
                    : []),
                ]}
              />
            ) : null}
          </div>
        ) : null}
        {state === "ELIGIBLE" || state === "CARD_REQUIRED" || state === "READY_FOR_CONSENT" ? (
          <PaymentEmailNotice />
        ) : null}
        {checkingDeadline ? (
          <div className="flex flex-col items-start gap-3">
            <p role="status" className="text-body text-ink">
              신청 마감 시각이 지나 신청할 수 있는지 다시 확인하고 있습니다.
            </p>
            <Button variant="outlined" size="sm" onClick={() => void refresh()}>
              신청 상태 다시 확인
            </Button>
          </div>
        ) : null}
        {state === "ELIGIBLE" ? (
          <EligibleStep
            data={data}
            current={
              query.isSuccess && query.fetchStatus === "idle" && data.enabled && !checkingDeadline
            }
            selectable={query.isSuccess && data.enabled && !checkingDeadline}
          />
        ) : null}
        {state !== "ELIGIBLE" &&
        state !== "NOT_AVAILABLE" &&
        contract &&
        PRE_PAYMENT_STATES.includes(state) ? (
          <ContractSummary contract={contract} />
        ) : null}
        {state === "CARD_REQUIRED" && subscription.readiness.cardRegistrationAvailable === false ? (
          <CardRegistrationClosedNote readiness={subscription.readiness} />
        ) : null}
        {state === "CARD_REQUIRED" && subscription.readiness.cardRegistrationAvailable !== false ? (
          <div className="flex flex-col gap-3">
            <p role="status" className="text-caption text-ink-2">
              첫 결제에 쓸 카드를 등록해 주세요. 카드를 등록해도 결제되지 않습니다. 등록을 마치면 이
              화면으로 돌아와 결제 조건 동의를 이어서 진행합니다.
            </p>
            <div>
              <SecondaryLink href="/billing/card" size="sm">
                카드 등록
              </SecondaryLink>
            </div>
          </div>
        ) : null}
        {state === "READY_FOR_CONSENT" ? (
          <ConsentStep key={data.consent?.statementHash} data={data} kind="first-payment" />
        ) : null}
        {hasPromotionPaymentStep(subscription, query.isSuccess ? data : null) ? (
          <FirstPaymentStep
            data={data}
            subscription={subscription}
            checkingDeadline={isPaymentUnverified}
          />
        ) : null}
        {state === "PAYMENT_VERIFYING" ? (
          <div className="flex flex-col items-start gap-3">
            <p role="status" className="text-body text-ink">
              결제사에 첫 결제 결과를 확인하고 있습니다. 같은 결제를 다시 요청하지 않으셔도 되며,
              확인이 끝나면 이 화면의 상태가 바뀝니다. 오래 걸리면 고객지원으로 문의해 주세요.
            </p>
            <TextLink href="/support">결제 확인 문의하기</TextLink>
            <Button variant="outlined" size="sm" onClick={() => void refresh()}>
              결제 결과 다시 확인
            </Button>
          </div>
        ) : null}
        {checkingRenewal ? (
          <div className="flex flex-col items-start gap-3">
            <p role="status" className="text-body text-ink">
              정상 요금 전환 동의 상태를 다시 확인하고 있습니다. 아래 내용은 마지막으로 확인한
              것입니다.
            </p>
            <Button
              variant="outlined"
              size="sm"
              isLoading={query.isFetching}
              onClick={() => void refresh()}
            >
              전환 동의 상태 다시 확인
            </Button>
          </div>
        ) : null}
        {state === "PAID_PERIOD" || state === "FREE_PERIOD" || state === "NORMAL_BILLING" ? (
          <BenefitPeriod data={data} subscription={subscription} />
        ) : null}
        {schedule && state !== "NOT_AVAILABLE" && showsRenewalNotice ? (
          <RenewalConsentNotice
            isChecking={Boolean(checkingRenewal)}
            data={data}
            schedule={schedule}
            outstanding={outstanding}
            nextCharge={nextCharge}
          />
        ) : null}
        {!checkingRenewal && reconsent ? (
          data.cardReady ? (
            <ConsentStep key={data.consent?.statementHash} data={data} kind="reconsent" />
          ) : (
            <div className="flex flex-col items-start gap-3">
              <p role="status" className="text-caption text-ink-2">
                다음 정상 요금 결제 전에 카드 등록과 결제 동의가 필요합니다. 카드를 먼저 등록해
                주세요.
              </p>
              <SecondaryLink href="/billing/card" size="sm">
                결제 카드 등록
              </SecondaryLink>
            </div>
          )
        ) : null}
        {data.schedule && PRE_PAYMENT_STATES.includes(state) && contract ? (
          <ScheduleView schedule={data.schedule} monthly={contract.monthlyAmountWon} />
        ) : null}
        {canWithdraw && contract ? <WithdrawAction contract={contract} /> : null}
      </div>
    </Card>
  );
}

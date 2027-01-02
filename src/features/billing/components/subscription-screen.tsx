"use client";
import { useCanOfferWebPurchase } from "@/shared/lib/native-app";

import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { UserSeatCapacity } from "./user-seat-capacity";
import { LaunchPromotionStatus } from "./launch-promotion-status";
import {
  FlatRatePaidConversionCard,
  useFlatRatePaidConversion,
  visiblePaidConversion,
} from "./flat-rate-paid-conversion-card";
import { FlatRateContractCard } from "./flat-rate-contract-card";
import { flatRateContractKey } from "../api/flat-rate-contract.api";
import { launchPaidPromotionKeys } from "../api/launch-paid-promotion.api";
import {
  LaunchPaidPromotionCard,
  activePromotionContract,
  canReconsentOnPromotionCard,
  hasPaidNormalPeriod,
  hasPromotionPaymentStep,
  isPromotionCardActionable,
  useLatestPromotionState,
  useLaunchPaidPromotion,
} from "./launch-paid-promotion-card";
import { RetryBlockedNote, type ConsentPath } from "./retry-blocked-note";
import { PurchasePolicyLinks } from "./purchase-policy-links";
import { CardRegistrationClosedNote } from "./card-registration-closed-note";
import { GeneralFirstPaidGuide } from "./general-first-paid-guide";
import { ResubscribeCard, useResubscription } from "./resubscribe-card";
import { promotionDate, promotionEnd } from "./paid-promotion-summary";
import { useEffect, useState, useSyncExternalStore } from "react";
import { OtherOfficeNotice, useIsOtherOffice } from "./subscription-office";
import { useOfficePayment, useUnsettledPayment } from "./use-office-payment";
import type { ReactNode } from "react";
import type { CurrentPromotion, SubscriptionCurrent } from "../api/wire";
import type { FirstPaymentRequest } from "@/lib/api/contracts/billing.schema";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import {
  DetailList,
  MutedNote,
  StatusBadge,
  TextLink,
} from "@/shared/components/feedback/page-parts";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { authContextQueryKey } from "@/shared/session/auth-context-key";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { ConfirmDialog, Modal } from "@/shared/components/ui/modal";
import { SecondaryLink } from "@/shared/components/ui/secondary-link";
import { PageHeader } from "@/shared/components/ui/page-header";
import { formatKrw, formatSeoulDate, formatSeoulDateTime } from "@/shared/lib/format";
import {
  cancelSubscription,
  fetchInvoice,
  fetchSubscription,
  listInvoices,
  requestFirstPayment,
  requestConfirmedRetryPayment,
  requestMissingInvoicePayment,
  withdrawCancellation,
} from "../api/billing.api";
import {
  flatRatePaidConversionKey,
  type FlatRatePaidConversion,
} from "../api/flat-rate-paid-conversion.api";
import {
  autoRetryOf,
  changeSubscription,
  IN_FLIGHT_POLL_MS,
  billingKeys,
  isFreeUseActive,
  isPaymentInFlight,
  isUpcoming,
  nextChargeOf,
  useConsentPreview,
  useCurrentPromotion,
  useLaunchPromotion,
  usePublicLaunchOffer,
  useSubscription,
} from "../hooks/billing-queries";
import { useAcceptedQuoteId } from "../hooks/use-accepted-quote";
import { useFlatRateContract } from "../hooks/use-flat-rate-contract";
import { describeGeneralFirstPaid, needsPaidConversion } from "../model/general-first-paid";
import { amountWithSplitText, serverSplitOf, type AmountSplit } from "../model/amount-breakdown";
import { isGeneralPurchaseOpen } from "../model/launch-offer-state";
import { SUBSCRIPTION_STATUS, labelOf, MEMBER_BAND_LABEL, PLAN_LABEL } from "../model/labels";
import { cardLabel } from "../model/card-issuer";
import { isNewConsentClosed, retryBlockedReasonOf } from "../model/retry-blocked";
import {
  AUTO_RETRY_DUE,
  COPY,
  FREE_RENEWAL_DUE,
  NEXT_CHARGE_CHECKING,
  NEXT_CHARGE_DUE,
  describeBillingError,
  describeWrongSubscription,
} from "../model/messages";
import {
  PAYMENT_LOCKED_COPY,
  PAYMENT_RESULT_UNKNOWN_COPY,
  isPaymentResultUnknown,
} from "../model/launch-paid-promotion-copy";

const DAY_MS = 86_400_000;
const REMINDER_DAYS = [30, 14, 7, 1];

export function daysUntil(iso: string | null | undefined, now: number): number | null {
  if (!iso) return null;
  const diff = new Date(iso).getTime() - now;
  return Number.isFinite(diff) ? Math.ceil(diff / DAY_MS) : null;
}

export function trialReminder(trialEndsAt: string | null | undefined, now = Date.now()) {
  const days = daysUntil(trialEndsAt, now);
  if (days === null || days < 0) return null;
  const threshold = REMINDER_DAYS.find((limit) => days <= limit);
  return threshold === undefined ? null : days;
}

const IMMEDIATE_END_STATUSES = ["PRE_PAYMENT", "PAST_DUE_GRACE", "PAST_DUE_RESTRICTED"];

const CANCEL_SUBMIT_LABEL = { immediate: "지금 해지", reserve: "해지 예약", either: "해지" };

/** 결제 전 출시 프로모션 조회 상태. null이면 조회가 끝나 실제 청구액을 알 수 있다. */
type PromotionCheck = "pending" | "error" | null;

const CANCELLABLE_STATUSES = ["TRIAL", "ACTIVE", ...IMMEDIATE_END_STATUSES];

/** PC 시각으로 이용 기간이 이미 지났는지. */
function isPeriodPassed(subscription: SubscriptionCurrent): boolean {
  const end = subscription.currentPeriodEnd;
  return end !== null && new Date(end).getTime() <= new Date().getTime();
}

/** 지금 해지하면 바로 종료되는지(immediate), 이용 종료일에 끝나도록 예약되는지(reserve), 화면만으로는 정할 수 없는지(either). */
type CancelMode = "immediate" | "reserve" | "either";

/** 종료 방식은 서버가 서버 시각으로 정한다. PC 시각으로 이용 기간이 지난 것처럼 보여도 바로 종료된다고 단정하지 않는다. */
function cancelModeOf(subscription: SubscriptionCurrent): CancelMode {
  if (IMMEDIATE_END_STATUSES.includes(subscription.status)) return "immediate";
  return isPeriodPassed(subscription) ? "either" : "reserve";
}

/**
 * 결제 전 사무소에 청구가 있었는지. 결제 전이어도 보낸 결제를 확인하는 중이거나 앞선 청구 기록이 남아 있을 수 있어, 청구 기록이 없을
 * 때만 청구되지 않았다고 안내한다. paid는 다른 조회가 결제 완료를 알렸지만 구독에는 아직 청구서가 없는 상태다.
 */
type PrePaymentCharge = "none" | "checking" | "recorded" | "paid";
function prePaymentChargeOf(
  subscription: SubscriptionCurrent,
  isUnresolved: boolean,
  /** 프로모션이나 정상 요금 계약 조회가 알린 결제 상태. 구독 조회보다 먼저 바뀔 수 있다. */
  elsewhere: PrePaymentCharge,
): PrePaymentCharge {
  if (isUnresolved || elsewhere === "checking" || isPaymentInFlight(subscription)) {
    return "checking";
  }
  const invoice = subscription.latestInvoice;
  if (!invoice) return elsewhere;
  return invoice.status === "UNBILLED" && elsewhere === "none" ? "none" : "recorded";
}

const PAID_PROMOTION_STATES = ["PAID_PERIOD", "FREE_PERIOD", "NORMAL_BILLING"];

function cardText(subscription: SubscriptionCurrent): string | null {
  const card = subscription.paymentMethod;
  return card ? cardLabel(card.cardIssuer, card.cardLast4) : null;
}

function ReadinessList({
  subscription,
  consentPath,
}: {
  subscription: SubscriptionCurrent;
  /**
   * 유료 이어가기 계약이 있으면 이전 구매 동의 경로를 서버가 막는다. 카드가 보이면 동의는 카드에서 받고,
   * 카드가 숨은 상태(결제 확인 중, 종료 등)에서도 막힌 경로로 안내하지 않는다.
   */
  consentPath: ConsentPath;
}) {
  const cardClosed =
    !subscription.readiness.hasBillingKey &&
    subscription.readiness.cardRegistrationAvailable === false;
  const items = [
    {
      ok: subscription.readiness.hasBillingKey,
      label: "카드 등록",
      // 서버가 등록을 막았으면 눌러도 등록할 수 없는 화면으로 보내지 않는다.
      href: cardClosed ? null : "/billing/card",
    },
    ...(consentPath !== "legacy"
      ? []
      : [
          {
            ok: subscription.readiness.hasValidConsent,
            label: "구독 구매 동의",
            href: "/billing/consent",
          },
        ]),
  ];
  return (
    <>
      <ul className="flex flex-col gap-2" aria-label="결제 준비 상태">
        {items.map((item) => (
          <li key={item.label} className="flex flex-wrap items-center gap-x-4 gap-y-2 text-body">
            <span>
              {item.label}{" "}
              <span
                className={item.ok ? "font-semibold text-primary" : "font-semibold text-danger"}
              >
                {item.ok ? "완료" : "필요"}
              </span>
            </span>
            {item.ok || !item.href ? null : (
              <SecondaryLink href={item.href} size="sm">
                {item.label}하기
              </SecondaryLink>
            )}
          </li>
        ))}
      </ul>
      {cardClosed ? <CardRegistrationClosedNote readiness={subscription.readiness} /> : null}
      {consentPath === "conversion-card" ? (
        <p className="text-caption text-ink-2">
          구독 구매 동의는 아래 유료로 이어가기에서 직접 확인하고 기록합니다.
        </p>
      ) : null}
    </>
  );
}

function RowLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="group flex items-center justify-between gap-3 border-b border-line py-3 text-body font-medium text-ink clickable-row"
    >
      {children}
      <span aria-hidden="true" className="clickable-arrow">
        ›
      </span>
    </Link>
  );
}

function ReturnPeriodNotice({ subscription }: { subscription: SubscriptionCurrent }) {
  return (
    <>
      {" "}
      {subscription.isInReturnPeriod && subscription.returnPeriodEndsAt ? (
        <p className="text-body text-ink-2">
          {formatSeoulDate(subscription.returnPeriodEndsAt)}까지 자료를 내보낼 수 있습니다.
        </p>
      ) : null}
      {subscription.isInReturnPeriod ? (
        <TextLink href="/billing/return-guide">자료 내보내기 안내 보기</TextLink>
      ) : null}
    </>
  );
}

function StatusBody({
  subscription,
  chargeAmount,
  chargeSplit = null,
  promotion,
  freeUseActive,
  freeChecking,
  consentPath,
  promotionFirstPayment = false,
  promotionEligible = false,
  renewalConsentMissed = false,
  normalPaymentNotice = null,
  prePaymentCharge,
  readOnly = false,
  isResubscribing = false,
}: {
  /** 서버가 새 계약으로 다시 시작하는 길을 열었다. 예전 결제 준비 목록 대신 아래 카드로 안내한다. */
  isResubscribing?: boolean;
  /** 앱처럼 구매를 받지 않는 곳. 결제일·금액·미납은 그대로 알리고 결제나 동의로 가는 단추와 링크만 뺀다. */
  readOnly?: boolean;
  prePaymentCharge: PrePaymentCharge;
  subscription: SubscriptionCurrent;
  chargeAmount: number | null;
  /** chargeAmount의 공급가액·부가세 분해. 서버가 믿을 수 있는 분해를 준 경우에만 있다. */
  chargeSplit?: AmountSplit | null;
  promotion: CurrentPromotion;
  /** 다음 결제일이 없는 무료 기간에 서버 날짜로 만든 정상 요금 전환 동의 안내. */
  normalPaymentNotice?: string | null;
  /** 출시 유료 프로모션을 신청할 수 있으면 정상가 결제 전에 프로모션 안내를 먼저 보게 한다. */
  promotionEligible?: boolean;
  freeUseActive: boolean;
  freeChecking: boolean;
  consentPath: ConsentPath;
  /** 출시 유료 프로모션 계약이 첫 결제를 기다리면 금액은 할인된 첫 결제액이고 결제 버튼은 프로모션 안내가 맡는다. */
  promotionFirstPayment?: boolean;
  renewalConsentMissed?: boolean;
}) {
  const { status } = subscription;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (status !== "TRIAL") return;
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, [status]);

  const reminder = trialReminder(subscription.trialEndsAt, now);
  const isReady = subscription.readiness.hasBillingKey && subscription.readiness.hasValidConsent;
  const unusableCard = subscription.latestInvoice?.lastFailureCategory === "CARD_UNUSABLE";

  if (status === "TRIAL") {
    if (promotion) {
      const remainingDays = daysUntil(promotion.freeEndsAt, now);
      return (
        <div className="flex flex-col gap-4 text-body">
          <p className="font-semibold text-primary">무료 프로모션 이용 중</p>
          <DetailList
            layout="stacked"
            items={[
              { label: "적용된 프로모션", value: promotion.campaignName },
              { label: "무료 이용 시작", value: formatSeoulDateTime(promotion.startsAt) },
              {
                label: "무료 이용 종료",
                value: formatSeoulDateTime(promotion.freeEndsAt),
                emphasis: true,
              },
              {
                label: "남은 무료 기간",
                value:
                  remainingDays !== null && remainingDays > 0 ? `${remainingDays}일` : "미확인",
              },
              { label: "무료 이용 중 청구금액", value: formatKrw(0), emphasis: true },
              {
                label: "무료 기간 이후 예상 요금",
                value:
                  promotion.potentialPaidAmount === null
                    ? "미확인"
                    : formatKrw(promotion.potentialPaidAmount),
              },
              {
                label: "다음 0원 갱신",
                value: promotion.nextFreeRenewalAt
                  ? formatSeoulDateTime(promotion.nextFreeRenewalAt)
                  : "미확인",
              },
            ]}
          />
          {promotion.nextFreeRenewalAt && !isUpcoming(promotion.nextFreeRenewalAt) ? (
            <MutedNote>{FREE_RENEWAL_DUE}</MutedNote>
          ) : null}
          <p className="text-caption text-ink-2">
            무료 이용 중에는 카드가 청구되지 않습니다. 유료 구독을 원하면 종료 후 결제 조건을 새로
            확인해 주세요.
          </p>
          <TextLink href="/billing/promotion-periods">월별 무료 이용내역 보기</TextLink>
        </div>
      );
    }
    return (
      <div className="flex flex-col gap-3">
        {subscription.trialEndsAt ? (
          <p className="text-body text-ink">
            {COPY.trialLine(formatSeoulDateTime(subscription.trialEndsAt))}
          </p>
        ) : null}
        {reminder !== null ? (
          <p role="status" className="text-body font-semibold text-primary">
            무료 종료까지 {reminder}일 남았습니다.
          </p>
        ) : null}
        {/* 해지를 예약했으면 첫 결제도 진행되지 않는다. */}
        {subscription.firstBillingScheduledAt && !subscription.cancellationEffectiveAt ? (
          <p className="text-body text-ink-2">
            첫 결제 예정 {formatSeoulDateTime(subscription.firstBillingScheduledAt)}. 결제 준비와
            실제 청구 시작은 다릅니다.
          </p>
        ) : null}
        {freeUseActive ? (
          <MutedNote>
            무료 이용 중에는 카드가 청구되지 않으며 카드 등록이나 구독 구매 동의가 필요하지
            않습니다.
          </MutedNote>
        ) : freeChecking ? (
          <p role="status" className="text-caption text-ink-2">
            무료 이용 여부를 확인하는 중입니다.
          </p>
        ) : (
          <>
            <ReadinessList subscription={subscription} consentPath={consentPath} />
            {isReady ? null : (
              <MutedNote>
                카드 등록과 구독 구매 동의를 마치지 않으면 무료 종료 뒤 구독을 종료하지 않고 결제 전
                상태로 두며, 30일 뒤 종료됩니다.
              </MutedNote>
            )}
          </>
        )}
      </div>
    );
  }
  if (status === "PRE_PAYMENT") {
    if (promotion?.conversionStatus === "RECONCILIATION_REQUIRED") {
      return (
        <div className="flex flex-col gap-3 text-body">
          <p className="font-semibold text-primary">무료 이용기간 기록을 확인하고 있습니다.</p>
          <p>
            기존 무료 이용내역을 확인한 뒤 다음 단계를 안내해 드립니다.{" "}
            {prePaymentCharge === "checking"
              ? "보낸 결제의 결과를 확인하고 있습니다. 승인됐을 수 있으니 확인이 끝날 때까지 다시 결제하지 마세요."
              : prePaymentCharge === "paid"
                ? COPY.paidNotReflected
                : "자동 카드 청구는 진행되지 않습니다."}
          </p>
          <TextLink href="/billing/promotion-periods">무료 이용내역 확인</TextLink>
        </div>
      );
    }
    if (promotion?.conversionStatus === "CONVERSION_PENDING") {
      return (
        <div className="flex flex-col gap-3 text-body">
          <p className="font-semibold text-primary">무료 프로모션이 종료되었습니다.</p>
          <p>
            {prePaymentCharge === "checking"
              ? "보낸 결제의 결과를 확인하고 있습니다. 승인됐을 수 있으니 확인이 끝날 때까지 다시 결제하지 마세요."
              : prePaymentCharge === "recorded"
                ? "앞선 청구 기록이 있으니 결제 내역을 먼저 확인해 주세요. 유료 구독을 원하면 현재 요금과 결제 조건을 확인하고 새로 동의해 주세요."
                : prePaymentCharge === "paid"
                  ? COPY.paidNotReflected
                  : "카드 자동 청구는 시작되지 않았습니다. 유료 구독을 원하면 현재 요금과 결제 조건을 확인하고 새로 동의해 주세요."}
          </p>
          {chargeAmount === null ? null : (
            <p>
              현재 요금 기준 예상 금액:{" "}
              {chargeSplit
                ? amountWithSplitText(chargeAmount, chargeSplit)
                : formatKrw(chargeAmount)}
            </p>
          )}
          <ReadinessList subscription={subscription} consentPath={consentPath} />
          <TextLink href="/billing/promotion-periods">무료 이용내역 확인</TextLink>
        </div>
      );
    }
    return (
      <div className="flex flex-col gap-3">
        <p className="text-body text-ink">
          {prePaymentCharge === "checking"
            ? "보낸 결제의 결과를 확인하고 있습니다. 승인됐을 수 있으니 확인이 끝날 때까지 다시 결제하지 마세요."
            : prePaymentCharge === "recorded"
              ? "구독이 아직 시작되지 않았습니다. 앞선 청구 기록이 있으니 결제 내역을 먼저 확인해 주세요."
              : prePaymentCharge === "paid"
                ? COPY.paidNotReflected
                : "결제 준비 중입니다. 실제 청구가 시작된 것이 아닙니다."}{" "}
          구독이 시작되기 전에는 업무 화면을 사용할 수 없습니다. 대표는 요금과 결제 조건을 확인하고
          직원을 초대하거나 참여 요청을 검토할 수 있습니다.
        </p>
        <div>
          <SecondaryLink href="/members/requests" size="sm">
            직원 초대·참여 승인
          </SecondaryLink>
        </div>
        <DetailList
          items={[
            {
              label: promotionFirstPayment ? "출시 프로모션 첫 결제 금액" : "결제 예정 금액",
              value:
                chargeAmount === null
                  ? "요금제와 결제 조건을 확인하면 금액이 표시됩니다."
                  : amountWithSplitText(chargeAmount, chargeSplit),
            },
            { label: "결제 카드", value: cardText(subscription) ?? "등록 전" },
            ...(subscription.currentPeriodEnd && prePaymentCharge !== "paid"
              ? [
                  {
                    label: "결제 기한",
                    value: formatSeoulDateTime(subscription.currentPeriodEnd),
                  },
                ]
              : []),
          ]}
        />
        {subscription.currentPeriodEnd &&
        (prePaymentCharge === "none" || prePaymentCharge === "recorded") ? (
          <MutedNote>기한까지 결제하지 않으면 구독이 종료됩니다.</MutedNote>
        ) : null}
        {promotionEligible ? (
          <p className="text-body font-semibold text-primary">
            지금 출시 프로모션을 신청할 수 있습니다. 아래 출시 프로모션에서 할인 금액과 조건을
            확인해 주세요.
          </p>
        ) : null}
        {promotionFirstPayment ? (
          <MutedNote>
            첫 결제는 아래 출시 프로모션 안내에서 대표가 직접 승인해야 진행됩니다. 카드 등록이나
            동의만으로는 결제되지 않습니다.
          </MutedNote>
        ) : null}
        {subscription.prePaymentSince && prePaymentCharge !== "paid" ? (
          <p className="text-body text-ink-2">
            {formatSeoulDateTime(subscription.prePaymentSince)}부터 결제를 기다리고 있습니다.
          </p>
        ) : null}
        {isUpcoming(subscription.firstBillingScheduledAt) ? (
          <p className="text-body text-ink-2">
            첫 청구 예정 {formatSeoulDateTime(subscription.firstBillingScheduledAt)}
          </p>
        ) : null}
        <ReadinessList subscription={subscription} consentPath={consentPath} />
      </div>
    );
  }
  if (status === "PAST_DUE_GRACE" || status === "PAST_DUE_RESTRICTED") {
    if (
      subscription.outstandingAmount === 0 &&
      (retryBlockedReasonOf(subscription) ||
        (subscription.canRetryPayment && subscription.retryPeriod))
    ) {
      // 청구서가 만들어지지 않은 미납이다. 밀린 금액이 0원이어도 결제가 끝난 것은 아니다.
      return (
        <p role="status" className="text-body text-ink">
          정기 결제가 완료되지 않은 상태입니다.{" "}
          {readOnly ? (
            <TextLink href="/support">고객지원에 문의해 주세요.</TextLink>
          ) : retryBlockedReasonOf(subscription) ? (
            "아래 안내를 확인해 주세요."
          ) : missingInvoiceOf(subscription) ? (
            "아래에서 금액과 기간을 확인하고 다시 결제해 주세요."
          ) : (
            <TextLink href="/support">다시 결제하는 방법 문의하기</TextLink>
          )}
        </p>
      );
    }
    const autoRetry = autoRetryOf(subscription.latestInvoice);
    if (subscription.outstandingAmount === 0) {
      return (
        <p role="status" className="text-body text-ink">
          현재 미납 금액은 0원입니다. 다시 결제하지 마세요. 이용 제한이 계속되면{" "}
          <TextLink href="/support">고객지원에 문의해 주세요.</TextLink>
        </p>
      );
    }
    return (
      <div className="flex flex-col gap-3">
        <DetailList
          items={[
            { label: "밀린 금액", value: formatKrw(subscription.outstandingAmount) },
            {
              label: "미납 시작",
              value: subscription.pastDueSince
                ? formatSeoulDateTime(subscription.pastDueSince)
                : "-",
            },
            {
              label: "제한 시작",
              value: subscription.restrictedAt
                ? formatSeoulDateTime(subscription.restrictedAt)
                : "-",
            },
            {
              label: "구독 종료",
              value: subscription.terminationAt
                ? formatSeoulDateTime(subscription.terminationAt)
                : "-",
            },
          ]}
        />
        <p className="text-body text-ink">
          {status === "PAST_DUE_GRACE"
            ? "이용료가 미납 상태입니다. 유예 기간에는 지금처럼 이용하실 수 있습니다. 결제수단과 최근 결제 내역을 확인해 주세요."
            : readOnly
              ? "이용료가 납부되지 않아 새 업무 입력이 제한됐습니다. 자료 조회와 내보내기, 해지는 계속 가능합니다."
              : "이용료가 납부되지 않아 새 업무 입력이 제한됐습니다. 자료 조회와 내보내기, 결제, 해지는 계속 가능합니다."}
        </p>
        {unusableCard ? (
          <div className="flex flex-col gap-1">
            <p role="alert" className="text-body font-semibold text-danger">
              등록한 카드를 사용할 수 없습니다.{readOnly ? null : " 다른 카드로 교체해 주세요."}
            </p>
            {readOnly ? null : (
              <div>
                <TextLink href="/billing/card">카드 교체</TextLink>
              </div>
            )}
          </div>
        ) : null}
        {autoRetry ? (
          <MutedNote>
            {autoRetry.isDue
              ? `자동 재시도 예정 시각은 ${formatSeoulDateTime(autoRetry.at)}입니다. ${AUTO_RETRY_DUE}`
              : `다음 자동 재시도 ${formatSeoulDateTime(autoRetry.at)}`}
            {/* 서버는 자동 재시도에도 재결제와 같은 조건을 확인한다. */}
            {!autoRetry.isDue && retryBlockedReasonOf(subscription)
              ? readOnly
                ? ". 다시 결제할 수 없는 사유가 남아 있으면 재시도되지 않습니다."
                : ". 아래에 안내한 사유가 남아 있으면 재시도되지 않습니다."
              : null}
          </MutedNote>
        ) : null}
      </div>
    );
  }
  if (status === "SUSPENDED") {
    return (
      <p className="text-body text-ink">
        사무소 인증이 중단되어 자동결제가 멈췄습니다.{" "}
        <TextLink href="/billing/auth-suspension">인증 중단 안내 보기</TextLink>
      </p>
    );
  }
  if (status === "ENDED") {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-body text-ink">구독이 종료됐습니다.</p>
        {subscription.outstandingAmount === 0 ? (
          <MutedNote>현재 미납 금액은 0원입니다. 별도로 납부할 금액이 없습니다.</MutedNote>
        ) : null}
        <ReturnPeriodNotice subscription={subscription} />
        {isResubscribing ? (
          <MutedNote>아래 다시 구독하기에서 다시 시작할 수 있는지 확인해 주세요.</MutedNote>
        ) : renewalConsentMissed ? (
          <TextLink href="/support">다시 이용하는 방법 문의하기</TextLink>
        ) : subscription.isInReturnPeriod ? (
          <>
            <MutedNote>다시 이용하기 전에 결제 준비 상태와 이용 조건을 확인해 주세요.</MutedNote>
            <ReadinessList subscription={subscription} consentPath={consentPath} />
          </>
        ) : null}
      </div>
    );
  }
  if (renewalConsentMissed && !subscription.nextChargeAt && !subscription.cancellationEffectiveAt)
    return null;
  // 다음 결제 금액의 분해는 서버가 믿을 수 있는 값을 줄 때만 붙이고, 아니면 기존 문구를 그대로 쓴다.
  const nextSplit =
    typeof subscription.nextChargeAmount === "number"
      ? serverSplitOf(subscription.nextChargeAmount, subscription.nextChargeBreakdown)
      : null;
  const nextChargeText =
    subscription.nextChargeAmount === null || subscription.nextChargeAmount === undefined
      ? "금액 확인 필요"
      : nextSplit && typeof subscription.nextChargeAmount === "number"
        ? amountWithSplitText(subscription.nextChargeAmount, nextSplit)
        : `${formatKrw(subscription.nextChargeAmount)}(부가세 포함)`;
  // 이용 기간이 지난 것으로 보이는데 다음 결제일이 없다. 이유는 이 응답만으로 알 수 없다.
  const noChargeNote =
    status === "ACTIVE" && !subscription.nextChargeAt && isPeriodPassed(subscription)
      ? COPY.noScheduledCharge
      : null;
  const nextCharge = nextChargeOf(subscription);
  const isChargeChecking = status === "ACTIVE" && nextCharge === "checking";
  return (
    <div className="flex flex-col gap-2">
      {subscription.cancellationEffectiveAt ? (
        <p className="text-body text-ink">
          {COPY.cancelledNote(formatSeoulDateTime(subscription.cancellationEffectiveAt))}
        </p>
      ) : (
        <p className="text-body text-ink">
          {isChargeChecking ? (
            <>
              {NEXT_CHARGE_CHECKING} <TextLink href="/billing/invoices">결제 내역 보기</TextLink>
            </>
          ) : subscription.nextChargeAt ? (
            `다음 결제일 ${formatSeoulDate(subscription.nextChargeAt)} · 예정 금액 ${nextChargeText}`
          ) : (
            (normalPaymentNotice ?? noChargeNote ?? "다음 결제 정보가 없습니다.")
          )}
        </p>
      )}
      {nextCharge === "due" ? (
        <MutedNote>
          {NEXT_CHARGE_DUE} <TextLink href="/billing/invoices">결제 내역 보기</TextLink>
        </MutedNote>
      ) : null}
      {!isChargeChecking &&
      (subscription.nextChargeAt || !(normalPaymentNotice ?? noChargeNote)) ? (
        <MutedNote>
          결제일이 없는 달에는 그 달 마지막 날에 결제되고, 다음 달에는 원래 결제일로 돌아갑니다.
        </MutedNote>
      ) : null}
      {isReady ||
      subscription.cancellationEffectiveAt ||
      (readOnly && !subscription.nextChargeAt) ? null : (
        <>
          {readOnly ? null : (
            <ReadinessList subscription={subscription} consentPath={consentPath} />
          )}
          <p className="text-body font-semibold text-danger">
            자동결제 준비가 끝나지 않아 다음 결제일에 결제되지 않을 수 있습니다.
          </p>
          {subscription.readiness.hasBillingKey && !subscription.readiness.hasValidConsent ? (
            <MutedNote>
              구독 구매 동의가 없거나, 인원·요금·약관이 바뀌어 다시 동의가 필요한 상태입니다.
            </MutedNote>
          ) : null}
        </>
      )}
    </div>
  );
}

/** 결제 전 사무소가 정액 요금으로 아직 결제할 수 없는 이유. 조회 실패와 계약 없음을 같은 말로 안내하지 않는다. */
type PaymentBlock = "loading" | "error" | "no-contract" | "unverified";

/**
 * 확정한 요금제가 없을 때의 안내. 사무소별 상태를 주지 않는 이전 서버에서는 전체 접수가 닫혀 있으면 견적도 수락할 수 없다.
 * 이때 요금제 안내로 보내면 시작할 요금제를 찾다가 되돌아오게 되므로, 지금 신청할 수 없다고 바로 알린다.
 * 어느 조회든 실패했거나 끝나지 않았으면 닫혔다고 단정하지 않는다.
 */
function NoContractNote({ lacksOfficeStatus }: { lacksOfficeStatus: boolean }) {
  const offer = usePublicLaunchOffer();
  if (lacksOfficeStatus && offer.isSuccess && offer.data && !isGeneralPurchaseOpen(offer.data)) {
    return (
      <FormAlert variant="notice">
        지금은 새 요금제를 신청하거나 결제할 수 없습니다. 신청할 수 있게 되면 이 화면에서
        안내합니다.
      </FormAlert>
    );
  }
  return (
    <MutedNote>
      아직 확정한 요금제가 없어 결제할 금액이 없습니다.{" "}
      <TextLink href="/billing/plans">요금제 안내</TextLink>에서 시작할 수 있는 요금제를 먼저 확인해
      주세요.
    </MutedNote>
  );
}

function PaymentBlockNote({
  block,
  lacksOfficeStatus,
}: {
  block: PaymentBlock;
  lacksOfficeStatus: boolean;
}) {
  if (block === "loading") {
    return <MutedNote>요금제와 결제 조건을 확인하고 있습니다.</MutedNote>;
  }
  if (block === "error") {
    return (
      <MutedNote>
        요금제와 결제 조건을 불러오지 못해 지금은 결제할 수 없습니다. 다시 확인해 주세요.
      </MutedNote>
    );
  }
  if (block === "no-contract") {
    return <NoContractNote lacksOfficeStatus={lacksOfficeStatus} />;
  }
  return (
    <MutedNote>정액제 계약과 결제 금액을 확인할 수 없어 첫 결제를 진행할 수 없습니다.</MutedNote>
  );
}

/**
 * 청구서가 만들어지지 않은 미납을 지금 결제할 수 있는 조건. 서버가 번호를 null로, 금액을 함께 준 때만 결제할 수 있다.
 * 금액이 없으면 서버가 아직 이 결제를 열지 않은 것이라 문의 안내를 그대로 둔다.
 */
function missingInvoiceOf(subscription: SubscriptionCurrent) {
  const { retryPeriod, status } = subscription;
  const isUnpaid =
    status === "PAST_DUE_GRACE" ||
    status === "PAST_DUE_RESTRICTED" ||
    (status === "ENDED" && subscription.isInReturnPeriod);
  return isUnpaid &&
    subscription.canRetryPayment &&
    subscription.readiness.hasBillingKey &&
    retryBlockedReasonOf(subscription) === null &&
    retryPeriod?.invoiceId === null &&
    Number.isSafeInteger(retryPeriod.amount) &&
    (retryPeriod.amount ?? 0) > 0
    ? { amount: retryPeriod.amount ?? 0, startsOn: formatSeoulDate(retryPeriod.startsAt) }
    : null;
}

function SubscriptionActions({
  subscription,
  chargeAmount,
  promotion,
  flatRatePayment,
  flatRate,
  promotionFirstPayment = false,
  renewalConsentMissed = false,
  promotionCheck = null,
  onRecheckPromotion,
  allowEndedRetry,
  allowPastDueRetry,
  promotionHasPaymentStep,
  promotionApplicable,
  paymentBlock,
  consentPath,
  lacksOfficeStatus,
  chargeElsewhere,
  isResubscribing = false,
}: {
  subscription: SubscriptionCurrent;
  /** 아래 다시 구독하기 카드가 결제를 맡는다. 예전 청구서를 다시 결제하는 길은 보이지 않는다. */
  isResubscribing?: boolean;
  consentPath: ConsentPath;
  chargeAmount: number | null;
  promotion: CurrentPromotion;
  /** 정액 계약의 조건을 확인하지 못하면 null이다. undefined는 기존 계약이다. */
  flatRatePayment?: FirstPaymentRequest | null;
  flatRate?: FlatRatePaidConversion;
  promotionFirstPayment?: boolean;
  renewalConsentMissed?: boolean;
  /** 결제 전 출시 프로모션 조회가 끝나지 않았거나 실패했으면 일반 결제를 막는다. */
  promotionCheck?: PromotionCheck;
  onRecheckPromotion?: () => void;
  allowEndedRetry: boolean;
  allowPastDueRetry: boolean;
  promotionHasPaymentStep: boolean;
  /** 출시 프로모션을 신청할 수 있다. 할인 없이 정상 요금으로 결제하지 않도록 아래 신청 카드 하나로 안내한다. */
  promotionApplicable: boolean;
  /** 정상 요금 첫 결제 안내 카드가 이유와 다음 할 일을 이미 보이면 null이다. */
  paymentBlock: PaymentBlock | null;
  /** 서버가 사무소별 정상 요금 상태를 주지 않는 것을 확인했는지. 이전 서버만 참이다. 조회 실패와 확인 중은 거짓이다. */
  lacksOfficeStatus: boolean;
  /** 구독 조회보다 먼저 프로모션이나 정상 요금 계약 조회가 알린 첫 결제 상태. */
  chargeElsewhere: PrePaymentCharge;
}) {
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<"pay" | "cancel" | "withdraw" | null>(null);
  const [paymentReview, setPaymentReview] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  // 처리된 해지나 예약 취소. 안내 문구는 저장하지 않고 마지막으로 읽은 구독에서 계산해, 다른 곳에서 상태가 바뀌어도 어긋나지 않게 한다.
  // reads는 처리되기 전까지 구독을 읽은 횟수다. 이보다 늘었으면 어느 단추로 다시 읽었든 처리 뒤에 읽은 구독이다.
  const [sent, setSent] = useState<
    | {
        action: "cancel";
        mode: CancelMode;
        reads: number;
        isReading: boolean;
        /** 구독이 종료된 것을 이미 읽었는지. */
        hasEnded: boolean;
      }
    | { action: "withdraw"; reads: number }
    | null
  >(null);
  const payment = useOfficePayment("subscription");
  const pendingPayment = payment.checking;

  const refreshRelated = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: billingKeys.seatCapacity }),
      // 결제 결과가 바뀌면 유료 이어가기 안내도 같은 기준으로 다시 읽는다.
      queryClient.invalidateQueries({ queryKey: flatRatePaidConversionKey }),
      queryClient.invalidateQueries({ queryKey: flatRateContractKey }),
      // 운영자가 방금 개방한 프로모션도 '결제 조건 다시 확인'으로 나타나야 한다.
      queryClient.invalidateQueries({ queryKey: launchPaidPromotionKeys.all }),
      queryClient.invalidateQueries({ queryKey: billingKeys.publicLaunchOffer }),
    ]);
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: billingKeys.subscription }),
      refreshRelated(),
    ]);
  const onError = async (caught: unknown) => {
    setDialog(null);
    setSent(null);
    setError(describeBillingError(caught, "처리하지 못했습니다. 잠시 뒤에 다시 시도해 주세요."));
    await refresh();
  };
  const onCancelError = async (caught: unknown, outcomeUnknown: string) => {
    const wrong = describeWrongSubscription(caught);
    if (wrong) {
      setDialog(null);
      setSent(null);
      setError(wrong);
      await refresh();
      return;
    }
    if (!isPaymentResultUnknown(caught)) return onError(caught);
    // 응답을 받지 못했으면 처리됐을 수 있다. 저장에 쓰는 공통 문구 대신 무엇을 확인할지 알린다.
    setDialog(null);
    setSent(null);
    setError(outcomeUnknown);
    await refresh();
  };
  const paymentOutcomeUncertain =
    pendingPayment !== null && !(pendingPayment.source === "promotion" && promotionHasPaymentStep);
  const checkPayment = useMutation({
    mutationFn: async () => {
      if (!pendingPayment) return;
      const invoiceId = pendingPayment.invoiceId;
      const confirmDecline = payment.beginDeclineCheck();
      if (invoiceId === null) {
        // 조회에 실패하면(오류가 던져져) 확인하지 못한 것으로 두고 확인 중 상태를 풀지 않는다. 캐시에 남은 예전 값으로 판정하지 않는다.
        const [, fresh] = await Promise.all([
          refresh(),
          queryClient.fetchQuery({
            queryKey: billingKeys.subscription,
            queryFn: fetchSubscription,
            staleTime: 0,
          }),
          queryClient.fetchQuery({
            queryKey: billingKeys.invoices({ page: 0, size: 25 }),
            queryFn: () => listInvoices({ page: 0, size: 25 }),
            staleTime: 0,
          }),
        ]);
        // 요청 전 최신 청구서와 다른 청구서가 결제 완료가 됐거나, 같은 청구서가 미결제에서 결제 완료로 바뀐 경우에만 이번 결제가 승인된 것으로 본다.
        // 요청 전에도 이미 결제 완료였던 청구서는 이번 결제의 증거가 아니므로 확인 중 상태를 풀지 않는다.
        if (await confirmDecline?.(fresh)) return;
        const latest = fresh.latestInvoice;
        const baseline = pendingPayment?.baseline ?? null;
        const changedSinceRequest =
          baseline === null ||
          latest?.invoiceId !== baseline.invoiceId ||
          baseline.status !== "PAID";
        if (latest?.status === "PAID" && changedSinceRequest) {
          payment.confirm(fresh);
        }
        return;
      }

      const [, invoice] = await Promise.all([
        refresh(),
        queryClient.fetchQuery({
          queryKey: billingKeys.invoice(invoiceId),
          queryFn: () => fetchInvoice(invoiceId),
          staleTime: 0,
        }),
      ]);
      const current = queryClient.getQueryState<SubscriptionCurrent>(billingKeys.subscription);
      if (
        current?.status === "success" &&
        current.data?.latestInvoice?.invoiceId === invoiceId &&
        current.data.latestInvoice.status === "PAID" &&
        invoice.invoiceId === invoiceId &&
        invoice.status === "PAID"
      ) {
        payment.confirm(current.data);
      } else if (current?.status === "success" && !current.isInvalidated && current.data) {
        await confirmDecline?.(current.data);
      }
    },
  });
  const { status } = subscription;
  const cancelMode = cancelModeOf(subscription);
  // 해지 창을 연 때의 방식. 창을 열어 둔 사이 이용 기간이 끝나도 읽고 있는 문구를 몰래 바꾸지 않는다.
  const [shownMode, setShownMode] = useState<CancelMode>("reserve");
  const countReads = () =>
    queryClient.getQueryState(billingKeys.subscription)?.dataUpdateCount ?? 0;
  const reads = useSyncExternalStore(
    (onChange) => queryClient.getQueryCache().subscribe(onChange),
    countReads,
    () => 0,
  );
  const reservedAt = subscription.cancellationEffectiveAt;
  // 조회 횟수가 화면의 구독보다 먼저 바뀌는 순간에는 아직 읽지 않은 것으로 본다.
  const isLatestShown = useSubscription(false).data === subscription;
  const hasRead = sent !== null && reads > sent.reads && isLatestShown;
  // 해지 창은 종료됐거나 예약된 구독에서 열리지 않으므로, 둘 중 하나면 해지 뒤에 읽은 값이다.
  const cancelCheck =
    sent?.action === "cancel" && !hasRead && !reservedAt && status !== "ENDED"
      ? sent.isReading
        ? "checking"
        : "unknown"
      : null;
  if (sent?.action === "cancel" && sent.hasEnded !== (status === "ENDED")) {
    // 종료된 것을 읽은 뒤 다시 종료가 아니면 다른 곳에서 새로 구독한 것이다. 앞선 해지의 안내로 새 구독을 해지하라고 권하지 않는다.
    setSent(sent.hasEnded ? null : { ...sent, hasEnded: true });
  }
  const isNotReserved =
    sent?.action === "cancel" &&
    hasRead &&
    !reservedAt &&
    !sent.hasEnded &&
    CANCELLABLE_STATUSES.includes(status);
  const notice = sent === null || cancelCheck !== null ? undefined : sentNotice();
  function sentNotice() {
    if (sent?.action === "withdraw") {
      // 다시 읽은 구독이 예약됐거나 종료됐으면 예약이 취소됐다는 안내가 지금 상태와 맞지 않는다.
      if (!reservedAt && status !== "ENDED") return COPY.cancelWithdrawDone;
      return hasRead ? undefined : COPY.cancelWithdrawUnconfirmed;
    }
    if (status === "ENDED") return COPY.cancelImmediateDone;
    if (!reservedAt) return isNotReserved ? COPY.cancelNotReserved : undefined;
    return sent?.mode === "immediate"
      ? COPY.cancelReservedInstead(formatSeoulDateTime(reservedAt))
      : COPY.cancelDone(formatSeoulDateTime(reservedAt));
  }
  const confirmCancel = async () => {
    const setReading = (isReading: boolean) =>
      setSent((current) => (current?.action === "cancel" ? { ...current, isReading } : current));
    setReading(true);
    await queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
    setReading(false);
  };
  const cancel = useMutation({
    mutationFn: () =>
      changeSubscription(queryClient, () => cancelSubscription(subscription.subscriptionId)),
    onSuccess: async () => {
      // 해지 방식은 서버가 정한다. 열어 둔 사이 이용 기간이 갱신됐을 수 있으므로 화면의 예상이 아니라 처리 뒤 새로 읽은 구독을 따른다.
      setDialog(null);
      setError(undefined);
      setSent({
        action: "cancel",
        mode: shownMode,
        reads: countReads(),
        isReading: true,
        hasEnded: false,
      });
      await confirmCancel();
      void refreshRelated();
    },
    onError: (caught) => onCancelError(caught, COPY.cancelOutcomeUnknown),
  });
  function openCancel() {
    setShownMode(cancelModeOf(subscription));
    setDialog("cancel");
  }
  function submitCancel() {
    // 동의한 방식과 지금 처리될 방식이 다르면 보내지 않는다. 연달아 누른 단추로 바로 종료되지 않도록 창을 닫고 다시 열게 한다.
    if (cancelModeOf(subscription) !== shownMode) {
      setDialog(null);
      setSent(null);
      setError(COPY.cancelTermsChanged);
      void refresh();
      return;
    }
    cancel.mutate();
  }
  const withdraw = useMutation({
    mutationFn: () =>
      changeSubscription(queryClient, () => withdrawCancellation(subscription.subscriptionId)),
    onSuccess: async () => {
      setDialog(null);
      setError(undefined);
      setSent({ action: "withdraw", reads: countReads() });
      await refresh();
    },
    onError: (caught) => onCancelError(caught, COPY.withdrawOutcomeUnknown),
  });

  const isReady = subscription.readiness.hasBillingKey && subscription.readiness.hasValidConsent;
  // 결제 확인 문구의 분해는 서버가 믿을 수 있는 값을 줄 때만 붙인다.
  const flatRateSplit =
    flatRate?.vatIncluded === true
      ? serverSplitOf(flatRate.monthlyAmountWon, flatRate.amountBreakdown, {
          vat: flatRate.vatAmountWon,
        })
      : null;
  const purchase = useCanOfferWebPurchase();
  const isPaying = payment.sending;
  const verifying = isPaymentInFlight(subscription);
  const prePaymentCharge = prePaymentChargeOf(subscription, payment.locked, chargeElsewhere);
  const hasNoCharge = status === "PRE_PAYMENT" && prePaymentCharge === "none";
  // 정액 계약 확인값을 보내지 않는 첫 결제는 서버가 이전에 실패한 청구서를 그 금액 그대로 다시 청구한다.
  // 화면에 안내한 금액과 다르면 확인한 금액보다 많이 결제될 수 있으므로 결제를 막는다.
  const unpaidAmountMismatch =
    status === "PRE_PAYMENT" &&
    flatRatePayment === undefined &&
    subscription.outstandingAmount !== 0 &&
    subscription.outstandingAmount !== chargeAmount;
  const canStartPayment =
    purchase &&
    status === "PRE_PAYMENT" &&
    !unpaidAmountMismatch &&
    isReady &&
    !isPaying &&
    !verifying &&
    chargeElsewhere !== "checking" &&
    prePaymentCharge !== "paid" &&
    cancelCheck === null &&
    !payment.locked &&
    !promotionFirstPayment &&
    promotionCheck === null &&
    promotion?.conversionStatus !== "RECONCILIATION_REQUIRED" &&
    chargeAmount !== null &&
    flatRatePayment !== null;
  const paymentReviewKey = JSON.stringify([
    chargeAmount,
    flatRatePayment,
    flatRate?.memberLimit,
    flatRate?.vatAmountWon,
    flatRate?.vatIncluded,
    flatRate?.termsVersion,
    subscription.paymentMethod?.registeredAt,
  ]);
  const retryBlocked = retryBlockedReasonOf(subscription);
  const missingInvoice =
    purchase && !isResubscribing && (status !== "ENDED" || !renewalConsentMissed)
      ? missingInvoiceOf(subscription)
      : null;
  const canPayMissing =
    missingInvoice !== null && !isPaying && !verifying && cancelCheck === null && !payment.locked;
  const canRetry =
    purchase &&
    !isResubscribing &&
    missingInvoice === null &&
    retryBlocked === null &&
    (status !== "ENDED" || !renewalConsentMissed) &&
    Number.isSafeInteger(subscription.outstandingAmount) &&
    subscription.outstandingAmount > 0 &&
    (status === "PAST_DUE_GRACE" || status === "PAST_DUE_RESTRICTED" || status === "ENDED") &&
    (subscription.isInReturnPeriod || status !== "ENDED");
  const canSubmitRetry =
    canRetry &&
    (status === "ENDED" ? allowEndedRetry : allowPastDueRetry) &&
    subscription.canRetryPayment &&
    !isPaying &&
    !verifying &&
    cancelCheck === null &&
    !payment.locked;
  const canCancel =
    CANCELLABLE_STATUSES.includes(status) &&
    !subscription.cancellationEffectiveAt &&
    cancelCheck === null;
  const endDate = subscription.cancellationEffectiveAt ?? subscription.currentPeriodEnd;

  return (
    <div className="flex flex-col gap-3">
      {notice ? <FormNotice>{notice}</FormNotice> : null}
      {cancelCheck !== null ? (
        <FormNotice>
          {cancelCheck === "checking" ? COPY.cancelChecking : COPY.cancelUnconfirmed}
        </FormNotice>
      ) : null}
      {payment.feedback?.notice && !notice && !error ? (
        <FormNotice>{payment.feedback.notice}</FormNotice>
      ) : null}
      {payment.feedback?.error && !notice && !error ? (
        <FormAlert>{payment.feedback.error}</FormAlert>
      ) : null}
      {paymentOutcomeUncertain && !payment.feedback?.notice ? (
        <FormNotice>{PAYMENT_RESULT_UNKNOWN_COPY}</FormNotice>
      ) : null}
      {checkPayment.isError && paymentOutcomeUncertain ? (
        <FormAlert>청구서 상태를 불러오지 못했습니다. 잠시 뒤에 다시 확인해 주세요.</FormAlert>
      ) : null}
      {error ? <FormAlert>{error}</FormAlert> : null}
      {isPaying ? <MutedNote>{COPY.payProcessing}</MutedNote> : null}
      {verifying && !isPaying ? (
        <MutedNote>
          {COPY.payBlockedVerifying} <TextLink href="/support">결제 확인 문의하기</TextLink>
        </MutedNote>
      ) : null}
      {purchase &&
      status === "PRE_PAYMENT" &&
      !promotionFirstPayment &&
      promotionCheck === "pending" ? (
        <MutedNote>
          출시 프로모션 적용 여부를 확인하고 있습니다. 확인이 끝나면 결제할 수 있습니다.
        </MutedNote>
      ) : null}
      {/* 받아 둔 계약이 있어도 재조회가 실패하면 신청 카드가 결제를 닫으므로, 다시 확인할 길은 항상 남긴다. */}
      {purchase && status === "PRE_PAYMENT" && promotionCheck === "error" ? (
        <FormAlert variant="notice">
          출시 프로모션 적용 여부를 확인하지 못해 실제 결제 금액을 정할 수 없습니다. 다시 확인한 뒤
          결제해 주세요.
        </FormAlert>
      ) : null}
      {purchase &&
      status === "PRE_PAYMENT" &&
      !promotionFirstPayment &&
      !promotionApplicable &&
      flatRatePayment === null &&
      paymentBlock ? (
        <PaymentBlockNote block={paymentBlock} lacksOfficeStatus={lacksOfficeStatus} />
      ) : null}
      {unpaidAmountMismatch && chargeAmount !== null && !isPaying && !verifying ? (
        <FormAlert variant="notice">
          이전에 결제하지 못한 청구서 금액({formatKrw(subscription.outstandingAmount)})이 지금
          안내한 금액({formatKrw(chargeAmount)})과 달라 결제를 진행할 수 없습니다.{" "}
          <TextLink href="/support">결제 금액 문의하기</TextLink>
        </FormAlert>
      ) : null}
      {purchase &&
      !isResubscribing &&
      retryBlocked &&
      cancelCheck === null &&
      !verifying &&
      !paymentOutcomeUncertain ? (
        <RetryBlockedNote reason={retryBlocked} consentPath={consentPath} />
      ) : null}
      {(canRetry || missingInvoice) &&
      cancelCheck === null &&
      subscription.canRetryPayment &&
      subscription.retryPeriod &&
      !verifying &&
      !paymentOutcomeUncertain ? (
        <MutedNote>
          {missingInvoice ? `결제할 금액은 ${formatKrw(missingInvoice.amount)}입니다. ` : null}
          지금 결제하면 {formatSeoulDate(subscription.retryPeriod.startsAt)}부터{" "}
          {formatSeoulDate(subscription.retryPeriod.endsAt)}까지 이용하며, 다음 결제일은{" "}
          {formatSeoulDate(subscription.retryPeriod.nextChargeAt)}입니다.
        </MutedNote>
      ) : null}
      {paymentOutcomeUncertain && !verifying ? (
        <MutedNote>
          {pendingPayment?.isPaid ? null : PAYMENT_LOCKED_COPY}{" "}
          <TextLink href="/billing/invoices">결제 내역 보기</TextLink>{" "}
          <TextLink href="/support">결제 확인 문의하기</TextLink>
        </MutedNote>
      ) : null}
      <div className="flex flex-wrap gap-3">
        {/* 출시 프로모션 계약이 첫 결제를 기다리면 할인 금액을 안내하는 프로모션 카드의 버튼 하나로만 결제한다. */}
        {purchase &&
        status === "PRE_PAYMENT" &&
        !promotionFirstPayment &&
        !promotionApplicable &&
        promotion?.conversionStatus !== "RECONCILIATION_REQUIRED" ? (
          <Button
            isLoading={isPaying}
            disabled={!canStartPayment}
            onClick={() => {
              setPaymentReview(paymentReviewKey);
              setDialog("pay");
            }}
          >
            지금 결제
          </Button>
        ) : null}
        {purchase && status === "PRE_PAYMENT" && promotionCheck === "error" ? (
          <Button variant="outlined" onClick={onRecheckPromotion}>
            프로모션 다시 확인
          </Button>
        ) : null}
        {purchase &&
        status === "PRE_PAYMENT" &&
        !promotionFirstPayment &&
        !promotionApplicable &&
        flatRatePayment === null &&
        paymentBlock ? (
          <Button variant="outlined" onClick={() => void refresh()}>
            {paymentBlock === "no-contract" ? "신청 가능 여부 다시 확인" : "결제 조건 다시 확인"}
          </Button>
        ) : null}
        {paymentOutcomeUncertain && !verifying ? (
          <Button
            variant="outlined"
            isLoading={checkPayment.isPending}
            onClick={() => checkPayment.mutate()}
          >
            결제 결과 다시 확인
          </Button>
        ) : null}
        {missingInvoice ? (
          <Button
            guardDoubleClick
            isLoading={isPaying}
            disabled={!canPayMissing}
            onClick={() => {
              const current = queryClient.getQueryState<SubscriptionCurrent>(
                billingKeys.subscription,
              );
              // 누르기 직전까지 화면에 보인 금액과 기간이 마지막으로 읽은 구독의 것이어야 한다.
              if (
                !canPayMissing ||
                current?.status !== "success" ||
                current.isInvalidated ||
                current.fetchStatus !== "idle" ||
                current.data !== subscription
              )
                return;
              setSent(null);
              setError(undefined);
              payment.submit(
                subscription,
                null,
                () => requestMissingInvoicePayment(missingInvoice.amount, missingInvoice.startsOn),
                refresh,
              );
            }}
          >
            {status === "ENDED" ? "다시 구독하기" : "지금 재결제"}
          </Button>
        ) : null}
        {canRetry && status !== "ENDED" && !allowPastDueRetry && !payment.locked ? (
          <MutedNote>
            미납 청구서와 금액, 결제수단과 동의 상태가 모두 확인되어야 재결제할 수 있습니다.{" "}
            <TextLink href="/billing/invoices">청구 내역 보기</TextLink>{" "}
            <TextLink href="/support/new">결제 문의하기</TextLink>
          </MutedNote>
        ) : null}
        {canRetry && status === "ENDED" && !allowEndedRetry ? (
          <MutedNote>
            재구독 금액과 동의 내역이 확인되기 전에는 결제할 수 없습니다.{" "}
            <TextLink href="/support">재구독 조건 문의하기</TextLink>
          </MutedNote>
        ) : null}
        {canRetry && (status !== "ENDED" || allowEndedRetry) ? (
          <Button
            guardDoubleClick
            isLoading={isPaying}
            disabled={!canSubmitRetry}
            onClick={() => {
              if (!canSubmitRetry) return;
              const invoiceId = subscription.latestInvoice?.invoiceId;
              if (!invoiceId) return;
              // 갱신 동의와 이미 발행된 청구서는 별개다. 클릭 직전까지 같은 구독과 청구서가 유효해야 한다.
              const current = queryClient.getQueryState<SubscriptionCurrent>(
                billingKeys.subscription,
              );
              const detail = queryClient.getQueryState<Awaited<ReturnType<typeof fetchInvoice>>>(
                billingKeys.invoice(invoiceId),
              );
              if (
                current?.status !== "success" ||
                current.isInvalidated ||
                current.fetchStatus !== "idle" ||
                current.data !== subscription ||
                detail?.status !== "success" ||
                detail.isInvalidated ||
                detail.fetchStatus !== "idle" ||
                !matchesOutstanding(subscription, detail.data)
              )
                return;
              setSent(null);
              setError(undefined);
              payment.submit(
                subscription,
                invoiceId,
                () => requestConfirmedRetryPayment(invoiceId, subscription.outstandingAmount),
                refresh,
              );
            }}
          >
            {status === "ENDED" ? "다시 구독하기" : "지금 재결제"}
          </Button>
        ) : null}
        {cancelCheck === "unknown" || isNotReserved ? (
          <Button
            variant="outlined"
            isLoading={sent?.action === "cancel" && sent.isReading}
            onClick={() => void confirmCancel()}
          >
            구독 현황 다시 확인
          </Button>
        ) : null}
        {canCancel ? (
          <Button variant="ghost" onClick={openCancel}>
            {/* 아직 결제한 적이 없는 사무소에 '구독 해지'만 보이면 이미 유료 구독 중이라고 오해한다. */}
            {hasNoCharge
              ? "결제하지 않고 해지"
              : cancelMode === "reserve"
                ? "해지 예약"
                : "구독 해지"}
          </Button>
        ) : null}
        {subscription.cancellationEffectiveAt && status !== "ENDED" ? (
          <Button variant="outlined" onClick={() => setDialog("withdraw")}>
            해지 예약 취소
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        isOpen={purchase && dialog === "pay"}
        title="지금 결제"
        size={flatRate ? "form" : undefined}
        buttonSize={flatRate ? "form" : undefined}
        message={
          flatRate ? (
            <div className="flex flex-col gap-2">
              <p className="text-caption text-ink-2">
                {flatRate.planName ?? PLAN_LABEL[subscription.plan] ?? subscription.plan} · 전체
                사용자 최대 {flatRate.memberLimit}명
              </p>
              <p>
                {cardText(subscription) ? `${cardText(subscription)}로 ` : ""}
                {flatRateSplit
                  ? amountWithSplitText(flatRate.monthlyAmountWon, flatRateSplit)
                  : `${formatKrw(flatRate.monthlyAmountWon)}${
                      flatRate.vatIncluded
                        ? `(부가세 ${formatKrw(flatRate.vatAmountWon)} 포함)`
                        : ""
                    }`}
                을 지금 결제합니다.
              </p>
              <p className="text-caption text-ink-2">
                결제가 승인되면 유료 이용이 시작되고 이후 매월 같은 금액이 자동결제됩니다. 다음
                결제일은 첫 결제 승인 후 구독 현황에서 확인할 수 있습니다.
              </p>
              <PurchasePolicyLinks termsVersion={flatRate.termsVersion} />
            </div>
          ) : (
            COPY.payConfirm(
              chargeAmount === null ? null : formatKrw(chargeAmount),
              cardText(subscription),
            )
          )
        }
        confirmLabel="결제하기"
        isPending={isPaying}
        guardConfirm
        onConfirm={() => {
          if (payment.locked) return;
          if (!canStartPayment || paymentReview !== paymentReviewKey) {
            setDialog(null);
            setError("결제 조건이 바뀌었습니다. 최신 금액과 조건을 확인해 주세요.");
            return;
          }
          setSent(null);
          setError(undefined);
          if (
            payment.submit(
              subscription,
              null,
              () => requestFirstPayment(flatRatePayment ?? undefined),
              refresh,
            )
          ) {
            setDialog(null);
          }
        }}
        onCancel={() => setDialog(null)}
      />
      <Modal
        isOpen={dialog === "cancel"}
        title={
          hasNoCharge
            ? "결제하지 않고 해지하시겠습니까?"
            : shownMode === "reserve"
              ? "구독 해지를 예약하시겠습니까?"
              : "구독을 해지하시겠습니까?"
        }
        onClose={() => setDialog(null)}
        footer={
          <>
            <Button variant="cancel" onClick={() => setDialog(null)}>
              취소
            </Button>
            <Button variant="submit" isLoading={cancel.isPending} onClick={submitCancel}>
              {CANCEL_SUBMIT_LABEL[shownMode]}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <p>
            {shownMode === "immediate"
              ? COPY.cancelImmediateConfirm
              : (shownMode === "either" ? COPY.cancelEitherConfirm : COPY.cancelConfirm)(
                  endDate ? formatSeoulDateTime(endDate) : "현재 이용 기간이 끝나는 시점",
                )}
          </p>
          {verifying || chargeElsewhere === "checking" || payment.locked ? (
            <FormAlert variant="notice">
              {pendingPayment?.isPaid ? COPY.cancelWhilePaid : COPY.cancelWhileVerifying}
            </FormAlert>
          ) : prePaymentCharge === "paid" ? (
            <FormAlert variant="notice">{COPY.paidNotReflected}</FormAlert>
          ) : null}
          {shownMode === "immediate" ? null : (
            <p className="text-caption text-ink-2">
              기간이 끝나기를 기다리지 않고 사무소를 바로 종료하려면{" "}
              <TextLink href="/office/close">지금 바로 종료</TextLink>를 이용해 주세요.
            </p>
          )}
          <p className="text-caption text-ink-2">
            자료를 미리 받아 두려면 <TextLink href="/exports">자료 내보내기</TextLink>를 이용해
            주세요. 지금 받지 않아도 해지할 수 있습니다.
          </p>
        </div>
      </Modal>
      <ConfirmDialog
        isOpen={dialog === "withdraw"}
        title="해지 예약을 취소하시겠습니까?"
        message={COPY.cancelWithdrawConfirm(
          subscription.nextChargeAt ? formatSeoulDate(subscription.nextChargeAt) : null,
          subscription.nextChargeAmount ? formatKrw(subscription.nextChargeAmount) : null,
        )}
        confirmLabel="예약 취소"
        isPending={withdraw.isPending}
        onConfirm={() => withdraw.mutate()}
        onCancel={() => setDialog(null)}
      />
    </div>
  );
}

function matchesOutstanding(
  subscription: SubscriptionCurrent,
  detail: Awaited<ReturnType<typeof fetchInvoice>> | undefined,
) {
  const latest = subscription.latestInvoice;
  return Boolean(
    detail &&
    latest &&
    detail.invoiceId === latest.invoiceId &&
    (detail.status === "FAILED" || detail.status === "UNBILLED") &&
    detail.status === latest.status &&
    detail.periodStart !== null &&
    detail.refundedAmount === 0 &&
    Number.isSafeInteger(detail.amount) &&
    detail.amount > 0 &&
    detail.amount === subscription.outstandingAmount &&
    Number.isSafeInteger(detail.consentAmountLimit) &&
    detail.amount <= detail.consentAmountLimit,
  );
}

function SubscriptionView({
  subscription,
  subscriptionReadConfirmed,
  promotion,
}: {
  subscription: SubscriptionCurrent;
  subscriptionReadConfirmed: boolean;
  promotion: CurrentPromotion;
}) {
  const status = labelOf(SUBSCRIPTION_STATUS, subscription.status);
  const unsettledPayment = useUnsettledPayment();
  const ended = subscription.status === "ENDED" && subscription.isInReturnPeriod;
  const preview = useConsentPreview(
    undefined,
    undefined,
    subscription.status === "PRE_PAYMENT" ||
      (ended &&
        subscription.outstandingAmount > 0 &&
        subscription.canRetryPayment &&
        subscription.readiness.hasValidConsent),
  );
  // 출시 유료 프로모션 계약이 첫 결제를 기다리면 서버의 다음 청구액(정상가) 대신 계약의 할인된 첫 결제액을 보인다.
  const paidPromotion = useLaunchPaidPromotion(null, true, subscription.status === "PRE_PAYMENT");
  const promotionContract =
    subscription.status === "PRE_PAYMENT" ? activePromotionContract(paidPromotion.data) : null;
  const promotionFirstPayment = promotionContract !== null;
  // 결제 전에는 프로모션 조회가 끝나야 실제 청구액(정상가인지 할인 첫 결제액인지)을 안다. 조회 중이거나 실패하면 일반 결제를 잠시 막는다.
  // 404·403은 조회 함수가 '프로모션 없음'(null)으로 바꿔 성공 처리하므로 기존 동작을 그대로 따른다.
  const promotionCheck: PromotionCheck =
    subscription.status !== "PRE_PAYMENT"
      ? null
      : paidPromotion.isPending
        ? "pending"
        : paidPromotion.isError
          ? "error"
          : null;
  // 무료 이용 중인 사무소는 카드 없이 이용하므로 등록을 권하지 않는다. 안내와 결제 준비 목록, 결제수단 카드가 같은 판정을 따르고, 이미 등록한 카드는 계속 관리할 수 있다.
  const launch = useLaunchPromotion();
  // 발급 이용권 조회가 끝나기 전에는 카드 안내를 정하지 않아 안내가 떴다가 사라지지 않게 한다. 조회가 실패하면 기존 안내를 보인다.
  const freeChecking = launch.isPending;
  const freeUseActive = isFreeUseActive(
    promotion,
    launch.data?.application?.issuedTrial,
    new Date().getTime(),
  );
  // 유료 이어가기 계약이 있는 사무소는 이전 구매 동의 경로를 서버가 막는다. 안내와 링크를 이어가기 카드 하나로 모은다.
  const conversion = useFlatRatePaidConversion();
  const resubscription = useResubscription(subscription);
  const isResubscribing = resubscription.kind !== null;
  const statusClient = useQueryClient();
  const acceptedQuoteId = useAcceptedQuoteId();
  const purchase = useCanOfferWebPurchase();
  const rate = conversion.data;
  // 이전 구매 동의 경로가 열려 있는지는 서버가 구독 조회로 알려 준다. 값이 없는 이전 서버에서는 이어가기 응답으로 가늠한다.
  const refundClosed = paidPromotion.data?.unavailableReason === "CLOSED_BY_REFUND";
  const legacyClosed =
    (ended &&
      (refundClosed ||
        isPromotionCardActionable(paidPromotion.data) ||
        !paidPromotion.isSuccess ||
        paidPromotion.fetchStatus !== "idle")) ||
    subscription.readiness.legacyPurchaseConsentAvailable === false ||
    (rate?.enabled === true && rate.state !== "NOT_AVAILABLE");
  // 사무소 미납 총액에는 다른 구독과 처리 중인 청구도 포함된다. 현재 구독의 단일 미납 청구를 확인한다.
  const latest = subscription.latestInvoice;
  const pastDue =
    subscription.status === "PAST_DUE_GRACE" || subscription.status === "PAST_DUE_RESTRICTED";
  // 구독의 동의 상태는 지금 인원의 월 금액으로 계산한다. 옛 인원제의 미납은 이미 발행된 청구서의 금액과 동의 한도로 확인하므로, 그 뒤 인원이
  // 늘었다는 이유로 막지 않는다. 정액 계약과 출시 프로모션은 서버가 이 경로를 닫으므로 구독의 동의 상태를 그대로 따른다.
  const retryConsented =
    subscription.readiness.hasValidConsent ||
    (pastDue && subscription.readiness.legacyPurchaseConsentAvailable === true);
  const retryId =
    subscriptionReadConfirmed &&
    (ended || pastDue) &&
    subscription.outstandingAmount > 0 &&
    subscription.canRetryPayment &&
    (!ended || !legacyClosed) &&
    subscription.readiness.hasBillingKey &&
    retryConsented &&
    (!ended || (conversion.isSuccess && conversion.fetchStatus === "idle")) &&
    latest &&
    (latest.status === "FAILED" || latest.status === "UNBILLED") &&
    Number.isSafeInteger(latest.invoiceId) &&
    latest.invoiceId > 0
      ? latest.invoiceId
      : null;
  const retryDetail = useQuery({
    queryKey: retryId === null ? ["billing", "ended-retry", null] : billingKeys.invoice(retryId),
    queryFn: retryId === null ? skipToken : () => fetchInvoice(retryId),
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
  });
  // 이미 발행된 미납은 향후 정상가 갱신 여부와 분리해 이번 청구의 근거만 확인한다.
  // 신규 카드 등록용 키가 없어도 기존 결제수단 경로는 열려 있을 수 있다.
  // 사무소가 미개방이거나 응답으로 판정할 수 없으면 요청하지 않는다.
  const existingCardAvailable =
    (subscription.readiness.cardRegistrationAvailable === true &&
      !subscription.readiness.cardRegistrationBlockedReason) ||
    (subscription.readiness.cardRegistrationAvailable === false &&
      subscription.readiness.cardRegistrationBlockedReason === "PAYMENT_SYSTEM_UNAVAILABLE");
  const allowPastDueRetry =
    pastDue &&
    retryId !== null &&
    existingCardAvailable &&
    retryDetail.isSuccess &&
    retryDetail.fetchStatus === "idle" &&
    matchesOutstanding(subscription, retryDetail.data);
  // 이전 동의의 미납 청구만 재시도한다. 환불 종료 후에는 기존 동의의 금액으로 새 구독을 시작하지 않는다.
  // 청구서와 금액을 지정하는 재구독 경로는 카드 등록 가능 여부를 함께 알려 주는 서버부터 있다.
  // 그 전 서버에서는 눌러도 실패하는 단추 대신 문의 안내를 보인다.
  const allowEndedRetry =
    ended &&
    existingCardAvailable &&
    !legacyClosed &&
    subscription.readiness.hasBillingKey &&
    subscription.readiness.hasValidConsent &&
    conversion.isSuccess &&
    conversion.fetchStatus === "idle" &&
    preview.isSuccess &&
    preview.fetchStatus === "idle" &&
    retryId !== null &&
    retryDetail.isSuccess &&
    retryDetail.fetchStatus === "idle" &&
    matchesOutstanding(subscription, retryDetail.data) &&
    subscription.outstandingAmount === preview.data.totalAmountInclVat &&
    (typeof subscription.nextChargeAmount !== "number" ||
      subscription.nextChargeAmount === subscription.outstandingAmount);
  const amountMatchesContract =
    rate &&
    (typeof subscription.nextChargeAmount !== "number" ||
      subscription.nextChargeAmount === rate.monthlyAmountWon);
  const promotionEligible =
    subscription.status === "PRE_PAYMENT" &&
    paidPromotion.data?.state === "ELIGIBLE" &&
    paidPromotion.data.enabled &&
    !refundClosed;
  // 출시 프로모션을 신청할 수 있는 동안에는 묻지 않고, 마감되어 신청할 수 없게 되면 그때 서버에서 새로 읽는다.
  const asksFirstPaid =
    subscription.status === "PRE_PAYMENT" && paidPromotion.data !== undefined && !promotionEligible;
  const firstPaid = useFlatRateContract(acceptedQuoteId, asksFirstPaid);
  const renewalConsentMissed =
    paidPromotion.data?.state === "NORMAL_BILLING" &&
    paidPromotion.data.schedule?.confirmed === true &&
    paidPromotion.data.schedule.renewalConsentRecorded === false &&
    !hasPaidNormalPeriod(paidPromotion.data, subscription);
  const firstPaidStatus = firstPaid.data?.generalFirstPaid;
  // 다른 탭이나 기기에서 시작한 첫 결제는 구독보다 프로모션이나 정상 요금 계약 조회에 먼저 나타날 수 있다.
  // 하나라도 확인 중이거나 결제 완료면 청구가 없다고 안내하지 않고, 구독과 계약을 다시 읽어 맞춘다.
  const promotionState = useLatestPromotionState(paidPromotion.data, paidPromotion.dataUpdatedAt);
  const chargeElsewhere: PrePaymentCharge =
    subscription.status !== "PRE_PAYMENT"
      ? "none"
      : promotionState === "PAYMENT_VERIFYING" || firstPaidStatus?.reason === "PAYMENT_VERIFYING"
        ? "checking"
        : firstPaidStatus?.reason === "ALREADY_PAID" ||
            conversion.data?.state === "PAID" ||
            PAID_PROMOTION_STATES.includes(promotionState ?? "")
          ? "paid"
          : "none";
  const invoiceInFlight = isPaymentInFlight(subscription);
  useEffect(() => {
    if (chargeElsewhere === "none" || invoiceInFlight) return;
    // 되풀이할 때는 느린 조회를 버리고 새로 시작하지 않는다. 상태가 막 바뀌었을 때는 그전에 보낸 조회가 예전 값일 수 있어 새로 읽는다.
    const reread = (cancelRefetch: boolean) => {
      const options = { cancelRefetch };
      void statusClient.invalidateQueries({ queryKey: billingKeys.subscription }, options);
      void statusClient.invalidateQueries({ queryKey: flatRateContractKey }, options);
      void statusClient.invalidateQueries({ queryKey: flatRatePaidConversionKey }, options);
      const promotionKey = launchPaidPromotionKeys.status(null);
      void statusClient.invalidateQueries({ queryKey: promotionKey, exact: true }, options);
    };
    reread(true);
    // 확인 중인 결제는 구독에 나타날 때까지 되풀이해 읽는다. 승인이 취소됐다 다시 승인된 사무소에는 결제 기록이 계속 남으므로 한 번만 읽는다.
    if (chargeElsewhere !== "checking") return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") reread(false);
    }, IN_FLIGHT_POLL_MS);
    return () => window.clearInterval(timer);
  }, [statusClient, chargeElsewhere, invoiceInFlight]);
  // 구매 동의가 있어도 사무소 개방과 결제 결과 확인이 우선이다. 구판의 정상 응답은 이 항목을 생략한다.
  const generalContract =
    rate?.contractKind === "GENERAL_FIRST_PAID" && subscription.status === "PRE_PAYMENT";
  const checkingGeneral =
    generalContract &&
    (!asksFirstPaid ||
      !firstPaid.isSuccess ||
      firstPaid.fetchStatus !== "idle" ||
      !subscriptionReadConfirmed ||
      !conversion.isSuccess ||
      conversion.fetchStatus !== "idle" ||
      !paidPromotion.isSuccess ||
      paidPromotion.fetchStatus !== "idle");
  const blockedGeneral =
    generalContract &&
    firstPaidStatus !== undefined &&
    firstPaidStatus !== null &&
    (!firstPaidStatus.available ||
      !firstPaidStatus.firstPaymentReady ||
      (firstPaidStatus.reason !== undefined && firstPaidStatus.reason !== null) ||
      firstPaidStatus.nextAction !== "PAY");
  let flatRatePayment: FirstPaymentRequest | null | undefined;
  if (
    conversion.isPending ||
    conversion.isError ||
    refundClosed ||
    checkingGeneral ||
    blockedGeneral ||
    promotionEligible
  ) {
    flatRatePayment = null;
  } else if (legacyClosed || rate?.contractId) {
    flatRatePayment =
      rate?.state === "CONSENTED" &&
      rate.firstPaymentAvailable &&
      rate.contractId &&
      typeof rate.priceRevision === "number" &&
      rate.monthlyAmountWon > 0 &&
      amountMatchesContract
        ? {
            contractId: rate.contractId,
            expectedPriceRevision: rate.priceRevision,
            expectedAmountWon: rate.monthlyAmountWon,
          }
        : null;
  }
  const chargeAmount =
    promotionContract?.firstPaymentAmountWon ??
    (promotionCheck !== null
      ? null
      : subscription.status === "PRE_PAYMENT" && flatRatePayment !== undefined
        ? rate?.contractId && rate.monthlyAmountWon > 0
          ? rate.monthlyAmountWon
          : null
        : (subscription.nextChargeAmount ?? preview.data?.totalAmountInclVat ?? null));
  // chargeAmount와 같은 출처의 공급가액·부가세 분해. 서버가 믿을 수 있는 값을 줄 때만 있고, FE가 계산하지 않는다.
  const previewData = preview.data;
  let chargeSplit: AmountSplit | null = null;
  if (promotionContract) {
    chargeSplit = serverSplitOf(
      promotionContract.firstPaymentAmountWon,
      promotionContract.firstPaymentBreakdown,
      { vat: promotionContract.firstPaymentVatAmountWon },
    );
  } else if (promotionCheck === null) {
    if (subscription.status === "PRE_PAYMENT" && flatRatePayment !== undefined) {
      if (rate?.contractId && rate.monthlyAmountWon > 0 && rate.vatIncluded) {
        chargeSplit = serverSplitOf(rate.monthlyAmountWon, rate.amountBreakdown, {
          vat: rate.vatAmountWon,
        });
      }
    } else if (typeof subscription.nextChargeAmount === "number") {
      chargeSplit = serverSplitOf(subscription.nextChargeAmount, subscription.nextChargeBreakdown);
    } else if (previewData) {
      chargeSplit = serverSplitOf(previewData.totalAmountInclVat, previewData.amountBreakdown, {
        vat: previewData.vatAmount,
      });
    }
  }
  // 자격 확인 중 안내(NOT_AVAILABLE)는 동의를 기록할 수 있는 단계가 아니므로 동의 안내 경로에 포함하지 않고 기존처럼 계산한다.
  const visibleConversion = visiblePaidConversion(conversion.data, subscription, isResubscribing);
  // 정액 계약(요금제·정원)이 확정된 사무소만 새 표현을 쓴다. 정원이 없으면 구 표현으로 돌아간다.
  // 철회된 계약은 정원·요금제 표시에 쓰지 않는다.
  const promotionPlan =
    paidPromotion.data?.contract && !paidPromotion.data.contract.withdrawnAt
      ? paidPromotion.data.contract
      : null;
  const seatPlanName =
    rate?.contractId && rate.memberLimit > 0
      ? (rate.planName ?? (rate.planCode ? PLAN_LABEL[rate.planCode] : undefined) ?? null)
      : (promotionPlan?.planName ?? null);
  const seatPlanLimit =
    rate?.contractId && rate.memberLimit > 0
      ? rate.memberLimit
      : (promotionPlan?.memberLimit ?? null);
  // 월 이용료 없이 무료 기간을 지나는 중에는 다음 결제일이 없다. 서버가 준 날짜만으로 정상 요금 전환 동의 시점을 알린다.
  const schedule = paidPromotion.data?.schedule ?? null;
  const normalPaymentNotice =
    promotionPlan &&
    (paidPromotion.data?.state === "PAID_PERIOD" || paidPromotion.data?.state === "FREE_PERIOD") &&
    schedule?.confirmed &&
    schedule.renewalConsentRecorded !== true &&
    schedule.renewalConsentOpensAt &&
    new Date(schedule.renewalConsentOpensAt).getTime() > new Date().getTime()
      ? `무료 기간은 ${promotionEnd(schedule.freePeriodEndsAt)}까지이며, 정상 요금은 ${promotionDate(schedule.renewalConsentOpensAt)}부터 전환 동의가 필요합니다.`
      : null;
  // 정상 요금 첫 결제는 서버가 이 사무소의 단계를 알려 준다. 동의·결제 단계는 유료로 이어가기 카드가 이미 안내한다.
  // 동의나 결제 단계인데 그 카드를 보일 수 없으면 없는 단추를 안내하지 않고, 조건을 다시 확인하게 한다.
  const awaitsConversion = asksFirstPaid && needsPaidConversion(firstPaidStatus);
  const noContract =
    conversion.isSuccess && !refundClosed && !rate?.contractId && !awaitsConversion;
  const blockedConsent =
    (blockedGeneral ||
      (subscription.status === "PRE_PAYMENT" && isPaymentInFlight(subscription))) &&
    rate?.state === "CONSENTED";
  const firstPaidGuide =
    blockedConsent && !checkingGeneral && !refundClosed && promotionCheck === null
      ? isPaymentInFlight(subscription) || firstPaidStatus?.reason === "PAYMENT_VERIFYING"
        ? {
            title: "첫 결제 결과를 확인하고 있습니다",
            body: "결제 결과가 확인될 때까지 다시 결제하지 마세요. 확인이 오래 걸리면 고객지원에 문의해 주세요.",
            canRecheck: true,
          }
        : (describeGeneralFirstPaid(firstPaidStatus) ?? {
            title: "첫 결제 상태를 확인해 주세요",
            body: "현재 사무소의 결제 상태를 확인한 뒤 다시 진행해 주세요.",
            canRecheck: true,
          })
      : asksFirstPaid &&
          !awaitsConversion &&
          promotionCheck === null &&
          !refundClosed &&
          (legacyClosed || firstPaidStatus?.available === true) &&
          (visibleConversion === null || visibleConversion.state === "NOT_AVAILABLE")
        ? describeGeneralFirstPaid(firstPaidStatus)
        : null;
  const paymentBlock: PaymentBlock | null = firstPaidGuide
    ? null
    : conversion.isPending || firstPaid.isLoading
      ? "loading"
      : conversion.isError || (generalContract && firstPaid.isError)
        ? "error"
        : noContract
          ? "no-contract"
          : "unverified";
  // 서버의 plan은 이용 인원으로 계산한 구간이지 사무소가 고른 요금제가 아니다.
  // 결제할 금액이 정해지지 않은 결제 전 사무소에는 고른 요금제처럼 보이지 않게 한다.
  const planUndecided = subscription.status === "PRE_PAYMENT" && chargeAmount === null;
  const consentClosed = isNewConsentClosed(retryBlockedReasonOf(subscription));
  const consentPath: ConsentPath = consentClosed
    ? "none"
    : visibleConversion !== null && visibleConversion.state !== "NOT_AVAILABLE"
      ? "conversion-card"
      : canReconsentOnPromotionCard(paidPromotion.data, subscription)
        ? "promotion-card"
        : legacyClosed
          ? "none"
          : "legacy";
  // 출시 프로모션 카드가 신청·진행 단계를 안내할 때만 옛 일반 혜택 안내와의 중복·모순을 막는다. 다른 혜택을 이용 중이라 카드가 이용 불가 이유만 보이는 사무소는 옛 안내를 계속 본다.
  const hidesGeneralBenefit =
    paidPromotion.isPending || isPromotionCardActionable(paidPromotion.data);
  const prePaymentCharge = prePaymentChargeOf(
    subscription,
    unsettledPayment === "unknown",
    unsettledPayment === "paid" ? "paid" : chargeElsewhere,
  );
  // 앱에서는 구매 화면을 열지 않지만, 이미 맺은 계약의 다음 결제와 미납은 웹과 똑같이 알려야 한다.
  const showsChargeInApp =
    subscription.status === "ACTIVE" ||
    subscription.status === "PAST_DUE_GRACE" ||
    subscription.status === "PAST_DUE_RESTRICTED";
  return (
    <div className="flex flex-col gap-6">
      <Card title="구독 현황">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          {subscription.outstandingAmount === 0 &&
          (subscription.status === "PAST_DUE_GRACE" ||
            subscription.status === "PAST_DUE_RESTRICTED") ? (
            <StatusBadge tone="gray" label="구독 상태 확인 필요" />
          ) : (
            <StatusBadge
              tone={status?.tone ?? "gray"}
              label={status?.label ?? subscription.status}
            />
          )}
          <span className="text-body text-ink-2">
            {seatPlanName ? (
              // 정액 계약이 있으면 사용자가 신청한 요금제와 정원으로 표시한다. 구 가격 버전·과금 인원 표현은 쓰지 않는다.
              <>
                {seatPlanName} · 전체 사용자 최대 {seatPlanLimit}명
              </>
            ) : (
              <>
                {planUndecided
                  ? noContract && promotionCheck === null
                    ? "요금제 선택 전 · "
                    : null
                  : Object.hasOwn(MEMBER_BAND_LABEL, subscription.plan)
                    ? // 서버가 현재 이용 인원으로 계산한 구간이라 고른 요금제 이름으로 적지 않는다.
                      null
                    : `${PLAN_LABEL[subscription.plan] ?? subscription.plan} · `}
                현재 이용 인원 {subscription.memberCount}명
                {subscription.priceVersion ? ` · 가격 버전 ${subscription.priceVersion}` : null}
              </>
            )}
          </span>
        </div>
        {purchase || showsChargeInApp ? (
          <StatusBody
            readOnly={!purchase}
            isResubscribing={isResubscribing}
            consentPath={consentPath}
            subscription={subscription}
            chargeAmount={chargeAmount}
            chargeSplit={chargeSplit}
            promotion={promotion}
            freeUseActive={freeUseActive}
            freeChecking={freeChecking}
            promotionFirstPayment={promotionFirstPayment}
            promotionEligible={promotionEligible}
            renewalConsentMissed={renewalConsentMissed}
            normalPaymentNotice={normalPaymentNotice}
            // 방금 보낸 결제가 완료됐으면 앞선 실패 청구서가 남아 있어도 결제 완료를 먼저 알린다.
            prePaymentCharge={
              unsettledPayment === "paid" && prePaymentCharge === "recorded"
                ? "paid"
                : prePaymentCharge
            }
          />
        ) : null}
        {purchase ? null : (
          <div className="mt-3 flex flex-col gap-2 text-body text-ink-2">
            {subscription.status === "SUSPENDED" && (
              <p>사무소 인증이 중단되어 자동결제가 멈췄습니다.</p>
            )}
            {/* 서버의 기간 종료 시각은 결제 전이면 결제 기한, 인증 중단이면 중단 뒤 30일이라 이용 중일 때만 이용 기간으로 적는다. */}
            {subscription.currentPeriodEnd &&
              (subscription.status === "ACTIVE" || subscription.status === "TRIAL") && (
                <p>현재 이용 기간 종료일 {formatSeoulDate(subscription.currentPeriodEnd)}</p>
              )}
            {/* 출시 프로모션을 신청했거나 신청할 수 있는 사무소는 이 기한에 끝나지 않는다. 확인하지 못했을 때도 단정하지 않는다. */}
            {subscription.currentPeriodEnd &&
              subscription.status === "PRE_PAYMENT" &&
              promotionCheck === null &&
              !promotionFirstPayment &&
              !promotionEligible &&
              prePaymentCharge !== "paid" && (
                <p>
                  결제 기한 {formatSeoulDateTime(subscription.currentPeriodEnd)}
                  {prePaymentCharge === "checking"
                    ? null
                    : ". 기한까지 결제되지 않으면 구독이 종료됩니다."}
                </p>
              )}
            {promotionCheck === "error" && prePaymentCharge !== "paid" ? (
              <div role="status" className="flex flex-wrap items-center gap-3">
                <p>결제 기한을 확인하지 못했습니다.</p>
                <Button
                  size="sm"
                  variant="outlined"
                  isLoading={paidPromotion.isFetching}
                  onClick={() => void paidPromotion.refetch()}
                >
                  기한 다시 확인
                </Button>
              </div>
            ) : null}
            {subscription.status === "TRIAL" &&
              !promotion &&
              !subscription.cancellationEffectiveAt &&
              subscription.firstBillingScheduledAt && (
                <p>
                  첫 결제 예정 {formatSeoulDateTime(subscription.firstBillingScheduledAt)}. 결제
                  준비와 실제 청구 시작은 다릅니다.
                </p>
              )}
            {/* 이용 중인 구독은 위의 구독 안내가 종료 시각과 다음 결제 여부를 함께 알린다. */}
            {subscription.cancellationEffectiveAt && subscription.status !== "ACTIVE" && (
              <p>해지 예정일 {formatSeoulDate(subscription.cancellationEffectiveAt)}</p>
            )}
            {subscription.status === "ENDED" && <ReturnPeriodNotice subscription={subscription} />}
            <p>
              앱에서는 구독 상태와 이용 내역을 확인할 수 있습니다. 결제 결과가 확인 중이면 다시
              결제하지 마세요.
            </p>
            <TextLink href="/support">고객지원</TextLink>
          </div>
        )}
        <div className="mt-5">
          <SubscriptionActions
            isResubscribing={isResubscribing}
            consentPath={consentPath}
            allowEndedRetry={allowEndedRetry}
            allowPastDueRetry={allowPastDueRetry}
            promotionHasPaymentStep={hasPromotionPaymentStep(
              subscription,
              paidPromotion.isSuccess ? paidPromotion.data : null,
            )}
            subscription={subscription}
            chargeAmount={chargeAmount}
            promotion={promotion}
            flatRatePayment={flatRatePayment}
            flatRate={flatRatePayment ? rate : undefined}
            promotionFirstPayment={promotionFirstPayment}
            promotionApplicable={promotionEligible}
            paymentBlock={paymentBlock}
            lacksOfficeStatus={promotionCheck === null && firstPaid.isSuccess && !firstPaidStatus}
            chargeElsewhere={chargeElsewhere}
            renewalConsentMissed={renewalConsentMissed}
            promotionCheck={promotionCheck}
            onRecheckPromotion={() => void paidPromotion.refetch()}
          />
        </div>
      </Card>
      <ResubscribeCard subscription={subscription} resubscription={resubscription} />
      <LaunchPaidPromotionCard subscription={subscription} />
      {purchase && firstPaidGuide ? (
        <GeneralFirstPaidGuide
          guide={firstPaidGuide}
          currentPath="/billing"
          isRefreshing={firstPaid.isFetching}
          onRecheck={() => {
            void statusClient.invalidateQueries({ queryKey: billingKeys.subscription });
            void firstPaid.refetch();
            void conversion.refetch();
            void paidPromotion.refetch();
          }}
        />
      ) : null}
      {purchase && (promotionEligible || (firstPaidGuide && !blockedConsent)) ? null : (
        <FlatRatePaidConversionCard
          subscription={subscription}
          isResubscribing={resubscription.kind === "open"}
          receiptOnly={
            !purchase ||
            // 예전 계약의 동의가 닫힌 것은 새 계약으로 다시 시작하는 것과 상관없다.
            (consentClosed && !isResubscribing) ||
            blockedConsent ||
            (checkingGeneral && rate?.state === "CONSENTED")
          }
        />
      )}
      {/* 앱에서는 요금제 화면을 열지 않으므로 이미 확정한 계약의 기록을 여기서 보인다. */}
      {purchase ? null : <FlatRateContractCard recordOnly />}
      {purchase && <LaunchPromotionStatus hideGeneralBenefit={hidesGeneralBenefit} />}
      <UserSeatCapacity />
      <Card title="결제수단">
        {subscription.paymentMethod ? (
          <p className="text-body text-ink">
            {cardLabel(subscription.paymentMethod.cardIssuer, subscription.paymentMethod.cardLast4)}
          </p>
        ) : !purchase ? (
          <p className="text-body text-ink-2">등록된 카드가 없습니다.</p>
        ) : freeUseActive ? (
          <p className="text-body text-ink-2">
            무료 이용 중에는 카드를 등록하지 않아도 되고 카드가 청구되지 않습니다.
          </p>
        ) : freeChecking ? (
          <p role="status" className="text-body text-ink-2">
            무료 이용 여부를 확인하는 중입니다.
          </p>
        ) : subscription.readiness.cardRegistrationAvailable === false ? (
          <div className="flex flex-col gap-1">
            <p className="text-body text-ink-2">등록된 카드가 없습니다.</p>
            <CardRegistrationClosedNote readiness={subscription.readiness} />
          </div>
        ) : (
          <p className="text-body text-ink-2">
            등록된 카드가 없습니다. 카드를 등록해도 지금 결제되지 않습니다.
          </p>
        )}
        {!subscription.paymentMethod &&
        (!purchase ||
          freeUseActive ||
          freeChecking ||
          subscription.readiness.cardRegistrationAvailable === false) ? null : (
          <div className="mt-3">
            <SecondaryLink href="/billing/card" size="sm">
              {subscription.paymentMethod ? "카드 관리" : "카드 등록"}
            </SecondaryLink>
          </div>
        )}
      </Card>
      <Card title="요금과 내역">
        <ul className="flex flex-col">
          {purchase && (
            <li>
              <RowLink href="/billing/plans">요금제 안내와 예상 금액</RowLink>
            </li>
          )}
          {!purchase || legacyClosed ? null : (
            <li>
              <RowLink href="/billing/consent">구독 구매 동의</RowLink>
            </li>
          )}
          <li>
            <RowLink href="/billing/invoices">결제 내역</RowLink>
          </li>
          <li>
            <RowLink href="/billing/promotion-periods">무료 프로모션 이용내역</RowLink>
          </li>
          <li>
            <RowLink href="/billing/refunds">환불 신청 내역</RowLink>
          </li>
          <li>
            <RowLink href="/billing/tax-recipient">세금계산서 수신 정보</RowLink>
          </li>
          <li>
            <RowLink href="/billing/return-guide">자료 반환과 보관 안내</RowLink>
          </li>
        </ul>
      </Card>
      {subscription.startCustomer ? (
        <Card title="시작 고객 합의">
          <p className="text-body text-ink">
            적용 가격 버전 {subscription.startCustomer.priceVersion}
            {subscription.startCustomer.priceEndsAt
              ? ` · 가격 보장 종료 ${formatSeoulDate(subscription.startCustomer.priceEndsAt)}`
              : ""}
          </p>
          <div className="mt-3">
            <SecondaryLink href="/billing/start-agreement" size="sm">
              합의 내용 확인
            </SecondaryLink>
          </div>
        </Card>
      ) : null}
      <Card title="가격 변경 안내">
        <p className="text-body text-ink">
          {subscription.pendingPriceChangeNoticeCount > 0
            ? `처리할 가격 변경 안내가 ${subscription.pendingPriceChangeNoticeCount}건 있습니다.`
            : "처리할 가격 변경 안내가 없습니다."}
        </p>
        <div className="mt-3">
          <SecondaryLink href="/billing/price-changes" size="sm">
            {subscription.pendingPriceChangeNoticeCount > 0
              ? "안내 확인하고 응답"
              : "지난 안내 내역 보기"}
          </SecondaryLink>
        </div>
      </Card>
    </div>
  );
}

export function SubscriptionScreen() {
  const query = useSubscription();
  const promotion = useCurrentPromotion();
  const subscriptionReadConfirmed = query.isSuccess && query.fetchStatus === "idle";
  const client = useQueryClient();
  const { context } = useOfficeAccess();
  const active = subscriptionReadConfirmed && query.data?.status === "ACTIVE";
  useEffect(() => {
    if (
      active &&
      (context.accessCondition === "VERIFIED_UNPAID" ||
        context.accessCondition === "PAYMENT_OVERDUE")
    ) {
      // 구독이 활성화돼도 서버가 업무 권한을 다시 판정하기 전에는 화면을 열지 않는다.
      void client.invalidateQueries({ queryKey: authContextQueryKey });
    }
  }, [active, client, context.accessCondition]);
  const isOtherOffice = useIsOtherOffice(query.data);
  if (isOtherOffice) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="구독·결제" description="구독 상태와 결제수단, 결제 내역을 확인합니다." />
        <OtherOfficeNotice />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="구독·결제" description="구독 상태와 결제수단, 결제 내역을 확인합니다." />
      <QueryGate query={query} loadingLabel="구독 현황을 불러오는 중입니다.">
        {(subscription) =>
          promotion.isError ? (
            <SubscriptionView
              subscriptionReadConfirmed={subscriptionReadConfirmed}
              subscription={subscription}
              promotion={null}
            />
          ) : (
            <QueryGate query={promotion} loadingLabel="프로모션 상태를 불러오는 중입니다.">
              {(current) => (
                <SubscriptionView
                  subscriptionReadConfirmed={subscriptionReadConfirmed}
                  subscription={subscription}
                  promotion={current}
                />
              )}
            </QueryGate>
          )
        }
      </QueryGate>
    </div>
  );
}

"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import {
  fetchAuthStatus,
  fetchBillingPlans,
  fetchCardNotice,
  fetchConsentPreview,
  fetchInvoice,
  fetchOfficeName,
  fetchPublicCompanyInfo,
  fetchPublicPricing,
  fetchRefundRequest,
  fetchRefundRequestReasons,
  fetchStartCustomerAgreement,
  fetchSubscription,
  fetchPromotionPeriods,
  fetchCurrentPromotion,
  fetchTaxRecipient,
  listInvoices,
  listPriceChangeNotices,
  listRefundRequests,
} from "../api/billing.api";
import { fetchSeatCapacity, fetchSeatPlanPreview } from "../api/seat-plan.api";
import { launchPaidPromotionKeys } from "../api/launch-paid-promotion.api";
import { flatRatePaidConversionKey } from "../api/flat-rate-paid-conversion.api";
import type { QueryClient, UseQueryResult } from "@tanstack/react-query";
import {
  fetchLaunchPromotion,
  fetchPublicLaunchOffer,
  fetchPublicPromotionPolicy,
} from "../api/launch-promotion.api";
import type {
  PublicLaunchOffer,
  PublicLaunchPaidPromotion,
  PublicPromotionPolicy,
} from "@/lib/api/contracts/billing.schema";
import { crossedBoundary, promotionBoundaryDelay } from "../model/promotion-boundary";
import {
  boundaryRefetchOptions,
  readPastBoundary,
  useUnverifiedDeadline,
} from "./promotion-boundary";
import type { PageParams } from "../api/billing.api";
import type { PublicCompanyInfoResponse } from "@/lib/api/contracts/public-site.schema";
import type { PublicPricing, SubscriptionCurrent } from "../api/wire";

export const billingKeys = {
  all: ["billing"] as const,
  publicPricing: ["billing", "public-pricing"] as const,
  publicLaunchOffer: ["billing", "public-launch-offer"] as const,
  publicPromotionPolicy: ["billing", "public-promotion-policy"] as const,
  companyInfo: ["billing", "company-info"] as const,
  plans: ["billing", "plans"] as const,
  seatCapacity: ["billing", "seat-capacity"] as const,
  seatPlanPreview: ["billing", "seat-plan-preview"] as const,
  subscription: ["billing", "subscription"] as const,
  pendingPaymentCheck: (officeId?: number | null) =>
    ["billing", "pending-payment-check", officeId ?? null] as const,
  promotionPeriods: ["billing", "promotion-periods"] as const,
  currentPromotion: ["billing", "current-promotion"] as const,
  launchPromotion: ["billing", "launch-promotion"] as const,
  cardNotice: ["billing", "card-notice"] as const,
  consentPreview: (plan?: string, noticeId?: number) =>
    ["billing", "consent-preview", plan ?? "", noticeId ?? 0] as const,
  invoices: (params: PageParams) => ["billing", "invoices", params] as const,
  invoice: (invoiceId: number) => ["billing", "invoice", invoiceId] as const,
  refunds: (params: object) => ["billing", "refunds", params] as const,
  refund: (refundId: number) => ["billing", "refund", refundId] as const,
  refundReasons: ["billing", "refund-reasons"] as const,
  agreement: ["billing", "agreement"] as const,
  notices: (params: PageParams) => ["billing", "notices", params] as const,
  taxRecipient: ["billing", "tax-recipient"] as const,
  authStatus: ["billing", "auth-status"] as const,
  noticesAll: ["billing", "notices"] as const,
  officeName: ["billing", "office-name"] as const,
  returnGrant: ["billing", "return-grant"] as const,
  archiveGrant: ["billing", "archive-grant"] as const,
  returnExport: (grantId: number, exportId: number | null) =>
    ["billing", "return-export", grantId, exportId] as const,
  archiveExport: (grantId: number, exportId: number | null) =>
    ["billing", "archive-export", grantId, exportId] as const,
};

export function usePublicPricing(initialData?: PublicPricing) {
  return useQuery({
    queryKey: billingKeys.publicPricing,
    queryFn: fetchPublicPricing,
    initialData,
  });
}

type WithPaidPromotion = { launchPaidPromotion?: PublicLaunchPaidPromotion | null };

function applicationPeriod(data: WithPaidPromotion | null | undefined) {
  const promotion = data?.launchPaidPromotion;
  return [promotion?.applicationStartsAt, promotion?.applicationEndsAt];
}

const paidPromotionRefetch = {
  refetchInterval: ({ state }: { state: { data: WithPaidPromotion | null | undefined } }) =>
    promotionBoundaryDelay(applicationPeriod(state.data), new Date().getTime()),
  ...boundaryRefetchOptions<WithPaidPromotion | null>(applicationPeriod),
};

/** 신청 마감이 지난 뒤 서버에서 다시 확인할 때까지는 마감 전에 받은 프로모션을 보이지 않는다. */
function useOpenPaidPromotion<T extends WithPaidPromotion>(
  data: T | null | undefined,
  dataUpdatedAt: number,
): T | null | undefined {
  const unverified = useUnverifiedDeadline(
    data?.launchPaidPromotion?.applicationEndsAt,
    dataUpdatedAt,
  );
  return useMemo(
    () => (data && unverified ? { ...data, launchPaidPromotion: undefined } : data),
    [data, unverified],
  );
}

export function usePublicLaunchOffer(
  initialData?: PublicLaunchOffer,
): UseQueryResult<PublicLaunchOffer | null> {
  const query = useQuery<PublicLaunchOffer | null>({
    queryKey: billingKeys.publicLaunchOffer,
    queryFn: () => readPastBoundary(fetchPublicLaunchOffer, applicationPeriod),
    initialData,
    // 서버가 마감 전에 그린 화면을 마감 뒤에 열었으면 방금 읽은 값으로 보지 않고 곧바로 다시 읽는다.
    initialDataUpdatedAt: () => {
      const now = new Date().getTime();
      const endsAt = initialData?.launchPaidPromotion?.applicationEndsAt;
      return crossedBoundary([endsAt], 0, now) ? 0 : now;
    },
    retry: false,
    ...paidPromotionRefetch,
  });
  const data = useOpenPaidPromotion<PublicLaunchOffer>(query.data, query.dataUpdatedAt);
  return { ...query, data } as UseQueryResult<PublicLaunchOffer | null>;
}

/** 안내 문구 보강용이다. 실패해도 요금 화면의 다른 내용은 그대로 보여야 하므로 재시도하지 않는다. */
export function usePublicPromotionPolicy() {
  const query = useQuery<PublicPromotionPolicy | null>({
    queryKey: billingKeys.publicPromotionPolicy,
    queryFn: () => readPastBoundary(fetchPublicPromotionPolicy, applicationPeriod),
    retry: false,
    staleTime: 60_000,
    // 공개 요금 응답이 비면 이 응답의 프로모션이 대신 보이므로 같은 시각에 함께 다시 읽는다.
    ...paidPromotionRefetch,
  });
  return { data: useOpenPaidPromotion<PublicPromotionPolicy>(query.data, query.dataUpdatedAt) };
}

export function useCompanyInfo(initialData?: PublicCompanyInfoResponse) {
  return useQuery({
    initialData,
    queryKey: billingKeys.companyInfo,
    queryFn: fetchPublicCompanyInfo,
    retry: false,
    staleTime: 5 * 60_000,
  });
}

/** 승인 인원이 바뀌면 이전에 선택한 요금제 조건과 구독 금액도 다시 조회한다. */
export function invalidateSeatPricing(client: QueryClient) {
  return Promise.all(
    [
      billingKeys.seatCapacity,
      billingKeys.subscription,
      billingKeys.plans,
      billingKeys.seatPlanPreview,
      ["billing", "consent-preview"] as const,
      launchPaidPromotionKeys.all,
      flatRatePaidConversionKey,
    ].map((queryKey) => client.invalidateQueries({ queryKey })),
  );
}

export function useSeatCapacity(enabled = true) {
  return useQuery({
    queryKey: billingKeys.seatCapacity,
    queryFn: fetchSeatCapacity,
    enabled,
    retry: false,
  });
}

export function useSeatPlanPreview(enabled: boolean) {
  return useQuery({
    queryKey: billingKeys.seatPlanPreview,
    queryFn: fetchSeatPlanPreview,
    enabled,
    retry: false,
  });
}

export function useBillingPlans() {
  return useQuery({ queryKey: billingKeys.plans, queryFn: fetchBillingPlans });
}

const PAYMENT_IN_FLIGHT = ["PROCESSING", "VERIFYING"];
export const IN_FLIGHT_POLL_MS = 10_000;

export function isPaymentInFlight(subscription: SubscriptionCurrent | undefined): boolean {
  const status = subscription?.latestInvoice?.status;
  return status !== undefined && PAYMENT_IN_FLIGHT.includes(status);
}

/** 서버가 준 예정 시각이 PC 시각으로 아직 오지 않았는지. PC 시각은 틀릴 수 있어, 이것만으로 서버가 남긴 결제 예정을 숨기지 않는다. */
export function isUpcoming(at: string | null | undefined): at is string {
  return Boolean(at) && new Date(at as string).getTime() > new Date().getTime();
}

/**
 * 첫 결제 예정 시각. 서버는 첫 결제가 끝난 뒤에도 이 시각을 그대로 주므로 지난 시각은 예정으로 보이지 않는다. 무료 체험 중에는 아직
 * 첫 결제 전이므로 PC 시각과 관계없이 보이고, 첫 결제를 마친 구독에서는 보이지 않는다.
 */
export function firstBillingOf(
  at: string | null | undefined,
  status: string | undefined,
): string | null {
  if (!at || hasStartedPaying(status)) return null;
  return status === "TRIAL" || isUpcoming(at) ? at : null;
}

/** 첫 결제를 마친 구독인지. 인증 중단(SUSPENDED)은 첫 결제 전에도 될 수 있어 넣지 않는다. */
export function hasStartedPaying(status: string | undefined): boolean {
  return status === "ACTIVE" || status === "PAST_DUE_GRACE" || status === "PAST_DUE_RESTRICTED";
}

/**
 * 자동 재시도 시각. 실패한 청구서에 남은 지난 시각은 서버 작업을 기다리는 중이거나, 카드나 동의가 없어 재시도를 건너뛴 것이다. 둘을
 * 구분할 수 없어 두 경우를 함께 안내한다. 다른 상태에 남은 지난 시각은 보이지 않는다.
 */
export function autoRetryOf(
  invoice: { status: string; nextRetryAt?: string | null } | null | undefined,
): { at: string; isDue: boolean } | null {
  const at = invoice?.nextRetryAt;
  if (!at) return null;
  if (isUpcoming(at)) return { at, isDue: false };
  return invoice.status === "FAILED" ? { at, isDue: true } : null;
}

/**
 * 다음 자동결제 안내. 서버는 미납 중에도 지난 이용 기간의 종료일을 다음 결제일로 주므로 이용 중일 때만 예정으로 본다. 이용 중인데
 * PC 시각으로 결제일이 됐으면(due) 서버가 아직 처리하지 않았거나 PC 시각이 빠른 것일 수 있어, 결제일과 금액을 그대로 보이고 처리 중일
 * 수 있다고 알린다.
 */
export type NextCharge = "scheduled" | "due" | "checking" | "none";
export function nextChargeOf(subscription: SubscriptionCurrent): NextCharge {
  if (isPaymentInFlight(subscription)) return "checking";
  const { nextChargeAt, cancellationEffectiveAt, status } = subscription;
  if (!nextChargeAt || cancellationEffectiveAt) return "none";
  if (status !== "ACTIVE") return "checking";
  return isUpcoming(nextChargeAt) ? "scheduled" : "due";
}

export function subscriptionRefetchInterval(subscription: SubscriptionCurrent | undefined) {
  return isPaymentInFlight(subscription) ? IN_FLIGHT_POLL_MS : false;
}

/** 이 화면에서 해지나 예약 취소를 보낸 횟수. 그 전에 시작한 조회의 늦은 응답을 가려낸다. */
const subscriptionChanges = new WeakMap<QueryClient, number>();

export function countSubscriptionChanges(client: QueryClient): number {
  return subscriptionChanges.get(client) ?? 0;
}

/** 구독을 바꾸는 요청을 보낸다. 응답을 받지 못했어도 처리됐을 수 있으므로 결과와 관계없이 센다. */
export async function changeSubscription<T>(
  client: QueryClient,
  send: () => Promise<T>,
): Promise<T> {
  try {
    return await send();
  } finally {
    subscriptionChanges.set(client, countSubscriptionChanges(client) + 1);
  }
}

export function useSubscription(enabled = true) {
  return useQuery({
    queryKey: billingKeys.subscription,
    queryFn: fetchSubscription,
    enabled,
    refetchInterval: (query) => subscriptionRefetchInterval(query.state.data),
  });
}

export function usePromotionPeriods() {
  return useQuery({ queryKey: billingKeys.promotionPeriods, queryFn: fetchPromotionPeriods });
}

export function useCurrentPromotion() {
  return useQuery({ queryKey: billingKeys.currentPromotion, queryFn: fetchCurrentPromotion });
}

// 전환 대기만 무료가 끝난 상태다. 확인 필요(RECONCILIATION_REQUIRED)는 서버의 월 기록이 밀려 운영 대사를 기다리는 것이고 무료 기간은 계속된다.
const ENDED_GRANT_CONVERSIONS = ["CONVERSION_PENDING"];
const RUNNING_ISSUED_STATUSES = ["ACTIVE", "SUSPENDED", "RECONCILIATION_REQUIRED"];

/** 지금 무료로 이용 중인지만 본다. 종료·취소·전환 대기 상태나 종료 시각이 지난 이용권은 무료로 보지 않는다. */
export function isFreeUseActive(
  grant: { conversionStatus: string; freeEndsAt: string } | null | undefined,
  issued: { status: string; endsAt: string } | null | undefined,
  nowMs: number,
): boolean {
  const grantActive =
    grant !== null &&
    grant !== undefined &&
    !ENDED_GRANT_CONVERSIONS.includes(grant.conversionStatus) &&
    new Date(grant.freeEndsAt).getTime() > nowMs;
  const issuedActive =
    issued !== null &&
    issued !== undefined &&
    RUNNING_ISSUED_STATUSES.includes(issued.status) &&
    new Date(issued.endsAt).getTime() > nowMs;
  return grantActive || issuedActive;
}

/**
 * 대표에게 카드 등록을 안내해야 하는지 정한다. 무료 이용 중인 사무소는 카드 없이 이용하므로 안내하지 않는다.
 * 무료 이용 여부를 확인하기 전에는 안내하지 않아 안내가 떴다가 사라지지 않게 하고, 확인에 실패하면 이전처럼 카드 안내를 보인다.
 */
export function useNeedsCardNotice(isOwner: boolean): boolean {
  const subscription = useSubscription(isOwner);
  const grant = useQuery({
    queryKey: billingKeys.currentPromotion,
    queryFn: fetchCurrentPromotion,
    enabled: isOwner,
    retry: false,
  });
  const issued = useQuery({
    queryKey: billingKeys.launchPromotion,
    queryFn: () => fetchLaunchPromotion(),
    enabled: isOwner,
    retry: false,
  });
  if (!isOwner || subscription.data?.readiness.hasBillingKey !== false) return false;
  const settled = (query: { isPending: boolean }) => !query.isPending;
  if (!settled(grant) || !settled(issued)) return false;
  return !isFreeUseActive(grant.data, issued.data?.application?.issuedTrial, new Date().getTime());
}

export function useLaunchPromotion(quoteId?: string) {
  return useQuery({
    queryKey: quoteId ? [...billingKeys.launchPromotion, quoteId] : billingKeys.launchPromotion,
    queryFn: () => fetchLaunchPromotion(quoteId),
    retry: false,
  });
}

export function useCardNotice() {
  return useQuery({ queryKey: billingKeys.cardNotice, queryFn: fetchCardNotice });
}

export function useConsentPreview(plan?: string, noticeId?: number, enabled = true) {
  return useQuery({
    enabled,
    queryKey: billingKeys.consentPreview(plan, noticeId),
    queryFn: () => fetchConsentPreview({ plan, priceChangeNoticeId: noticeId }),
    gcTime: 0,
  });
}

export function useInvoices(params: PageParams) {
  return useQuery({ queryKey: billingKeys.invoices(params), queryFn: () => listInvoices(params) });
}

export function useInvoice(invoiceId: number) {
  return useQuery({
    queryKey: billingKeys.invoice(invoiceId),
    queryFn: () => fetchInvoice(invoiceId),
  });
}

export function useRefunds(params: PageParams & { invoiceId?: number }) {
  return useQuery({
    queryKey: billingKeys.refunds(params),
    queryFn: () => listRefundRequests(params),
  });
}

/** 서버가 허용한 환불 신청 사유다. 목록을 받지 못하면 화면이 기본 사유(중복·잘못된 청구)로 대신한다. */
export function useRefundRequestReasons() {
  return useQuery({
    queryKey: billingKeys.refundReasons,
    queryFn: fetchRefundRequestReasons,
    retry: false,
    staleTime: 5 * 60_000,
  });
}

export function useRefund(refundId: number) {
  return useQuery({
    queryKey: billingKeys.refund(refundId),
    queryFn: () => fetchRefundRequest(refundId),
  });
}

export function useStartAgreement() {
  return useQuery({ queryKey: billingKeys.agreement, queryFn: fetchStartCustomerAgreement });
}

export function usePriceNotices(params: PageParams) {
  return useQuery({
    queryKey: billingKeys.notices(params),
    queryFn: () => listPriceChangeNotices(params),
  });
}

export function useTaxRecipient() {
  return useQuery({ queryKey: billingKeys.taxRecipient, queryFn: fetchTaxRecipient });
}

export function useAuthStatus() {
  return useQuery({ queryKey: billingKeys.authStatus, queryFn: fetchAuthStatus });
}

export function useOfficeName() {
  return useQuery({
    queryKey: billingKeys.officeName,
    queryFn: fetchOfficeName,
    retry: false,
    staleTime: 5 * 60_000,
    select: (office) => office.name,
  });
}

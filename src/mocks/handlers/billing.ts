import { http, HttpResponse } from "msw";
import type {
  BillingPlanListResponse,
  PriceChangeNoticeListResponse,
  PublicLaunchOffer,
  PurchaseConsentPreviewResponse,
  RefundRequestListResponse,
  StartCustomerAgreementResponse,
} from "@/lib/api/contracts/billing.schema";
import type { PublicCompanyInfoResponse } from "@/lib/api/contracts/public-site.schema";
import { CONSENT_COPY } from "@/features/billing/model/legal-copy";
import { formatKrw } from "@/shared/lib/format";
import type {
  InvoiceDetail,
  InvoiceList,
  PublicPricing,
  RefundStatus,
  TaxRecipient,
  SubscriptionCurrent,
} from "@/features/billing/api/wire";
import { errorResponse, mockErrors } from "../error-responses";
import { getMockAuthContext, setMockAuthContext } from "./auth";
import { getMockOfficeState } from "./office";
import {
  acknowledgeMockAgreement,
  decideMockNotice,
  getMockApprovedAgreementForOffice,
  listMockNoticesForOffice,
} from "./ops-billing";
import { listMockPriceSchedules } from "./ops-content";
import {
  createPaidPromotionHandlers,
  createPaidPromotionMock,
  openPaidPromotion,
  publicPaidPromotion,
} from "./launch-paid-promotion";
import type { PaidPromotionMock } from "./launch-paid-promotion";

const NOW = "2026-11-10T09:00:00+09:00";
/** 화면을 쓰는 사무소 번호. 운영 콘솔의 가격 변경 안내와 시작 고객 합의가 이 사무소 화면에 이어진다. */
function ownOfficeId(): number {
  return getMockAuthContext()?.officeId ?? 12;
}

let launchOfferPublished = false;
/** 시연 빌드에서만 새 정액 요금표를 공개 상태로 보여 주기 위한 스위치다. 기본 시험은 미공개 상태를 쓴다. */
export function setMockLaunchOfferPublished(value: boolean) {
  launchOfferPublished = value;
}

/** 새 정액 요금표(사무소 전체 인원 기준). 시연 빌드의 구독 금액·동의 미리보기가 같은 값을 쓴다. */
export function flatMonthlyAmount(memberCount: number): number {
  return memberCount <= 1 ? 39000 : memberCount <= 3 ? 59000 : 79000;
}

function flatPlanCode(memberCount: number): "PERSONAL" | "PRO" | "BUSINESS" {
  return memberCount <= 1 ? "PERSONAL" : memberCount <= 3 ? "PRO" : "BUSINESS";
}

export const MOCK_LAUNCH_OFFER: PublicLaunchOffer = {
  published: true,
  plans: [
    {
      planCode: "PERSONAL",
      displayName: "개인",
      priceRevision: 1,
      memberLimit: 1,
      monthlyAmountWon: 39000,
      vatIncluded: true,
    },
    {
      planCode: "PRO",
      displayName: "프로",
      priceRevision: 1,
      memberLimit: 3,
      monthlyAmountWon: 59000,
      vatIncluded: true,
    },
    {
      planCode: "BUSINESS",
      displayName: "비즈니스",
      priceRevision: 1,
      memberLimit: 5,
      monthlyAmountWon: 79000,
      vatIncluded: true,
    },
  ],
  businessMaxAvailableForInquiry: true,
  quoteAcceptanceEnabled: false,
  purchaseEnabled: false,
  plannedGeneralPromotion: {
    joinedFrom: "2026-12-07",
    joinedThrough: "2027-03-31",
    timeZone: "Asia/Seoul",
    freeCalendarMonths: 3,
  },
};

export const MOCK_PUBLIC_PRICING: PublicPricing = {
  priceVersion: "2026-STANDARD",
  effectiveAt: "2026-11-01T00:00:00+09:00",
  currency: "KRW",
  vatIncluded: true,
  billingCycle: "MONTHLY",
  autoRenew: true,
  plans: [
    {
      planCode: "SOLO",
      minMembers: 1,
      maxMembers: 1,
      baseAmount: 39900,
      includedMembers: 1,
      perSeatAmount: null,
    },
    {
      planCode: "TEAM",
      minMembers: 2,
      maxMembers: 4,
      baseAmount: 39900,
      includedMembers: 1,
      perSeatAmount: 10000,
    },
    {
      planCode: "TEAM",
      minMembers: 5,
      maxMembers: null,
      baseAmount: 69900,
      includedMembers: 4,
      perSeatAmount: 8000,
    },
  ],
  examples: [39900, 49900, 59900, 69900, 77900, 85900, 93900, 101900, 109900, 117900].map(
    (monthlyAmount, index) => ({ members: index + 1, monthlyAmount }),
  ),
  enterprise: { quotedByInquiry: true, autoChargeBeforeApproval: false },
  refundPolicyVersion: "1.0",
  generalTrial: {
    freeEndMode: "DURATION",
    durationDays: 60,
    fixedFreeEndsAt: null,
    applicantWindowEndsAt: null,
  },
  links: {
    termsUrl: "/legal/terms",
    refundUrl: "/legal/refund-policy",
    privacyUrl: "/legal/privacy",
  },
  provisionalPrice: true,
};

export const MOCK_COMPANY_INFO: PublicCompanyInfoResponse = {
  versionNo: 1,
  publishedAt: NOW,
  businessName: "사이로(SAIRO)",
  representativeName: "김태환",
  businessNumber: "000-00-00000",
  address: "서울특별시 예시구 예시로 1",
  contactPhone: "02-000-0000",
  ecommerceNotice: null,
  supportEmail: "support@example.com",
  privacyContact: "privacy@example.com",
  privacyRequestPath: "/privacy-requests",
  links: [
    { kind: "TERMS", title: "이용약관", url: "/legal/policies/TERMS/1.0" },
    { kind: "PRIVACY", title: "개인정보처리방침", url: "/legal/policies/PRIVACY/1.0" },
    { kind: "REFUND", title: "환불정책", url: "/legal/policies/REFUND/1.0" },
  ],
};

export const EMPTY_COMPANY_INFO: PublicCompanyInfoResponse = {
  versionNo: null,
  publishedAt: null,
  businessName: null,
  representativeName: null,
  businessNumber: null,
  address: null,
  contactPhone: null,
  ecommerceNotice: null,
  supportEmail: null,
  privacyContact: null,
  privacyRequestPath: null,
  links: [],
};

export function buildSubscription(partial: Partial<SubscriptionCurrent> = {}): SubscriptionCurrent {
  return {
    subscriptionId: 501,
    status: "TRIAL",
    plan: "TEAM",
    memberCount: 3,
    priceVersion: "2026-11",
    startCustomer: null,
    pendingPriceChangeNoticeCount: 0,
    trialEndsAt: "2027-01-08T23:59:00+09:00",
    currentPeriodEnd: "2027-01-08T23:59:00+09:00",
    nextChargeAt: null,
    nextChargeAmount: null,
    firstBillingScheduledAt: "2027-01-09T00:00:00+09:00",
    prePaymentSince: null,
    pastDueSince: null,
    restrictedAt: null,
    terminationAt: null,
    cancellationEffectiveAt: null,
    outstandingAmount: 0,
    canRetryPayment: false,
    latestInvoice: null,
    paymentMethod: null,
    readiness: {
      hasValidConsent: false,
      hasBillingKey: false,
      legacyPurchaseConsentAvailable: true,
      cardRegistrationAvailable: true,
    },
    isInReturnPeriod: false,
    returnPeriodEndsAt: null,
    ...partial,
  };
}

export function buildInvoiceItem(
  partial: Partial<InvoiceList["items"][number]> = {},
): InvoiceList["items"][number] {
  return {
    invoiceId: 501,
    periodStart: "2026-09-26T09:00:00+09:00",
    periodEnd: "2026-10-26T09:00:00+09:00",
    amount: 59900,
    memberCount: 3,
    consentAmountLimit: 59900,
    status: "PAID",
    refundedAmount: 0,
    refundableAmount: 59900,
    ...partial,
  };
}

export type BillingMockState = {
  subscription: SubscriptionCurrent;
  invoices: InvoiceList["items"];
  refunds: RefundRequestListResponse["items"];
  notices: PriceChangeNoticeListResponse["items"];
  agreement: StartCustomerAgreementResponse | null;
  taxRecipient: TaxRecipient;
  nextRefundId: number;
  sessionIssued: boolean;
  authSuspension: {
    authSuspended: boolean;
    suspendedAt: string | null;
    reauthDeadlineAt: string | null;
    trialRemainingSeconds: number | null;
  };
  grant: { signedIn: boolean; revoked: boolean; exportPolls: number };
  /** 승인되지 않는 카드(authKey가 declined-card인 등록)로 결제 중이면 true. */
  cardDeclines: boolean;
  nextInvoiceId: number;
  /** 출시 유료 프로모션. 기본은 서버 기본값처럼 꺼져 있다. */
  paidPromotion: PaidPromotionMock;
};

export function createBillingState(): BillingMockState {
  return {
    subscription: buildSubscription(),
    invoices: [buildInvoiceItem()],
    refunds: [],
    notices: [],
    agreement: null,
    taxRecipient: {
      registered: false,
      recipientId: null,
      businessNumber: "",
      companyName: "",
      representativeName: "",
      receiverEmail: null,
      taxType: "GENERAL",
      issueRequested: false,
      registeredAt: null,
    },
    nextRefundId: 900,
    sessionIssued: false,
    authSuspension: {
      authSuspended: false,
      suspendedAt: null,
      reauthDeadlineAt: null,
      trialRemainingSeconds: null,
    },
    grant: { signedIn: false, revoked: false, exportPolls: 0 },
    cardDeclines: false,
    nextInvoiceId: 600,
    paidPromotion: createPaidPromotionMock(),
  };
}

export const billingState: BillingMockState = createBillingState();

export function resetBillingState() {
  Object.assign(billingState, createBillingState());
}

/** 시험·시연에서 출시 유료 프로모션 모의 상태 일부를 바꾼다. */
export function setMockPaidPromotion(partial: Partial<PaidPromotionMock>) {
  billingState.paidPromotion = { ...billingState.paidPromotion, ...partial };
}

/** 신청 기간이 열린 상태로 켠다. 날짜는 nowMs에서 계산한다. */
export function openMockPaidPromotion(
  nowMs = Date.now(),
  partial: Partial<PaidPromotionMock> = {},
) {
  setMockPaidPromotion({ ...openPaidPromotion(nowMs), ...partial });
}

function promotionPlans() {
  return MOCK_LAUNCH_OFFER.plans.map((plan) => ({
    planCode: plan.planCode,
    displayName: plan.displayName,
    memberLimit: plan.memberLimit,
    monthlyAmountWon: plan.monthlyAmountWon,
  }));
}

const paidPromotionHandlers = createPaidPromotionHandlers({
  get: () => billingState.paidPromotion,
  set: (next) => {
    billingState.paidPromotion = next;
  },
  subscription: () => billingState.subscription,
  setSubscription: (next) => {
    billingState.subscription = next;
  },
  plans: promotionPlans,
  occupiedSeats: () => billingState.subscription.memberCount,
  allocateInvoiceId: () => billingState.nextInvoiceId++,
  recordPaidInvoice: (amount) => {
    const invoiceId = billingState.nextInvoiceId++;
    const startMs = Date.now();
    billingState.invoices = [
      buildInvoiceItem({
        invoiceId,
        periodStart: new Date(startMs).toISOString(),
        periodEnd: new Date(startMs + 30 * 86_400_000).toISOString(),
        amount,
        consentAmountLimit: amount,
        memberCount: billingState.subscription.memberCount,
        status: "PAID",
        refundableAmount: amount,
      }),
      ...billingState.invoices,
    ];
    return invoiceId;
  },
  onActivated: () => {
    const context = getMockAuthContext();
    if (context?.accessCondition === "VERIFIED_UNPAID") {
      setMockAuthContext({ ...context, accessCondition: "ACTIVE" });
    }
  },
});

export function buildAgreement(
  partial: Partial<StartCustomerAgreementResponse> = {},
): StartCustomerAgreementResponse {
  return {
    agreementId: 7,
    status: "APPROVED",
    freeEndsAt: "2027-06-30T23:59:59+09:00",
    priceVersion: "2026-11",
    priceStartsAt: "2027-07-01T00:00:00+09:00",
    priceEndsAt: "2028-06-30T23:59:59+09:00",
    monthlyAmountPreview: { memberCount: 3, amountInclVat: 59900 },
    conditions: {
      weeklyUseConfirmed: true,
      monthlyInterviewConfirmed: true,
      casePublicationConsent: false,
    },
    agreementTextVersion: "v1",
    contractedOn: "2026-12-01",
    ownerAcknowledgedAt: null,
    version: 1,
    ...partial,
  };
}

export function buildNotice(
  partial: Partial<PriceChangeNoticeListResponse["items"][number]> = {},
): PriceChangeNoticeListResponse["items"][number] {
  return {
    noticeId: 31,
    changeKind: "INCREASE",
    fromPriceVersion: "2026-11",
    toPriceVersion: "2027-03",
    memberCount: 3,
    currentAmountInclVat: 59900,
    newAmountInclVat: 64900,
    notifiedAt: "2027-02-01T09:00:00+09:00",
    effectiveAt: "2027-03-03T00:00:00+09:00",
    appliesFromPeriodStart: "2027-03-09T00:00:00+09:00",
    responseDueAt: "2027-03-02T23:59:00+09:00",
    decision: "PENDING",
    decidedAt: null,
    consentRequired: true,
    ...partial,
  };
}

/** 시연 빌드에서 보여 주는 새 정액 요금표(개인 1명 39,000원, 프로 3명 59,000원, 비즈니스 5명 79,000원, 부가세 포함). */
function flatPlans(): BillingPlanListResponse {
  const tier = (minMembers: number, maxMembers: number, basePrice: number) => ({
    minMembers,
    maxMembers,
    basePrice,
    includedMembers: maxMembers,
    perSeatPrice: null,
  });
  const memberCount = billingState.subscription.memberCount;
  const amountFor = flatMonthlyAmount;
  return {
    priceVersion: "2026-12",
    priceKind: "STANDARD",
    vatIncluded: true,
    memberCount,
    plans: [
      {
        planCode: "PERSONAL",
        basePrice: 39000,
        perSeatPrice: null,
        estimatedAmount: amountFor(memberCount),
        tiers: [tier(1, 1, 39000)],
      },
      {
        planCode: "PRO",
        basePrice: 59000,
        perSeatPrice: null,
        estimatedAmount: null,
        tiers: [tier(2, 3, 59000)],
      },
      {
        planCode: "BUSINESS",
        basePrice: 79000,
        perSeatPrice: null,
        estimatedAmount: null,
        tiers: [tier(4, 5, 79000)],
      },
    ],
  };
}

function plans(): BillingPlanListResponse {
  if (launchOfferPublished) return flatPlans();
  return {
    priceVersion: "2026-11",
    priceKind: "STANDARD",
    vatIncluded: true,
    memberCount: billingState.subscription.memberCount,
    plans: [
      {
        planCode: "SOLO",
        basePrice: 39900,
        perSeatPrice: null,
        estimatedAmount: null,
        tiers: [
          {
            minMembers: 1,
            maxMembers: 1,
            basePrice: 39900,
            includedMembers: 1,
            perSeatPrice: null,
          },
        ],
      },
      {
        planCode: "TEAM",
        basePrice: 39900,
        perSeatPrice: 10000,
        estimatedAmount: 59900,
        tiers: [
          {
            minMembers: 2,
            maxMembers: 4,
            basePrice: 39900,
            includedMembers: 1,
            perSeatPrice: 10000,
          },
          {
            minMembers: 5,
            maxMembers: null,
            basePrice: 69900,
            includedMembers: 4,
            perSeatPrice: 8000,
          },
        ],
      },
      {
        planCode: "ENTERPRISE",
        basePrice: null,
        perSeatPrice: null,
        estimatedAmount: null,
        tiers: [],
      },
    ],
  };
}

const RETURN_PERIOD_MS = 30 * 86_400_000;

function recordPaidInvoice(): number {
  const invoiceId = billingState.nextInvoiceId++;
  const paid = launchOfferPublished
    ? flatMonthlyAmount(billingState.subscription.memberCount)
    : 59900;
  billingState.invoices = [
    buildInvoiceItem({
      invoiceId,
      amount: paid,
      consentAmountLimit: paid,
      status: "PAID",
      refundableAmount: paid,
    }),
    ...billingState.invoices.filter((item) => item.status !== "FAILED"),
  ];
  return invoiceId;
}

function resumeAccess(): void {
  const context = getMockAuthContext();
  if (context?.accessCondition === "PAYMENT_OVERDUE") {
    setMockAuthContext({ ...context, accessCondition: "ACTIVE", returnPeriodEndsAt: null });
  }
}

/**
 * 무료 이용이 끝난 구독의 첫 결제를 처리한다. 결제수단이나 동의가 없으면 결제 대기가 되고,
 * 카드가 승인되지 않으면 곧바로 종료되어 반환기간에 들어가며, 승인되면 구독이 시작된다.
 * 실제 서버에서는 체험 종료 시각의 결제 배치가 하는 일을 조회 때 따라잡는다.
 */
function settleTrialEnd(): void {
  const subscription = billingState.subscription;
  if (subscription.status !== "TRIAL" || !subscription.trialEndsAt) return;
  const endedAt = Date.parse(subscription.trialEndsAt);
  if (Date.now() < endedAt) return;
  const { hasBillingKey, hasValidConsent } = subscription.readiness;
  if (!hasBillingKey || !hasValidConsent) {
    billingState.subscription = {
      ...subscription,
      status: "PRE_PAYMENT",
      prePaymentSince: subscription.trialEndsAt,
      trialEndsAt: null,
    };
    return;
  }
  if (billingState.cardDeclines) {
    const returnEnds = new Date(endedAt + RETURN_PERIOD_MS).toISOString();
    const invoiceId = billingState.nextInvoiceId++;
    billingState.invoices = [
      buildInvoiceItem({
        invoiceId,
        status: "FAILED",
        periodStart: subscription.trialEndsAt,
        refundableAmount: 0,
      }),
      ...billingState.invoices,
    ];
    billingState.subscription = {
      ...subscription,
      status: "ENDED",
      trialEndsAt: null,
      canRetryPayment: true,
      isInReturnPeriod: true,
      returnPeriodEndsAt: returnEnds,
      outstandingAmount: 59900,
      latestInvoice: { invoiceId, status: "FAILED" },
    };
    const context = getMockAuthContext();
    if (context?.accessCondition === "ACTIVE") {
      setMockAuthContext({
        ...context,
        accessCondition: "PAYMENT_OVERDUE",
        returnPeriodEndsAt: returnEnds,
      });
    }
    return;
  }
  const invoiceId = recordPaidInvoice();
  void invoiceId;
  const nextCharge = new Date(endedAt + 30 * 86_400_000).toISOString();
  billingState.subscription = {
    ...subscription,
    status: "ACTIVE",
    trialEndsAt: null,
    currentPeriodEnd: nextCharge,
    nextChargeAt: nextCharge,
    nextChargeAmount: launchOfferPublished ? flatMonthlyAmount(subscription.memberCount) : 59900,
  };
}

export function buildConsentPreview(noticeId: number | null): PurchaseConsentPreviewResponse {
  const flat = launchOfferPublished;
  const memberCount = flat ? billingState.subscription.memberCount : 3;
  const amount = flat ? flatMonthlyAmount(memberCount) : noticeId ? 64900 : 59900;
  const day = 86_400_000;
  // 구독 현황의 다음 결제일과 같은 날짜를 쓰고, 없으면 일주일 뒤로 둔다.
  const nextChargeMs = flat ? Date.parse(billingState.subscription.nextChargeAt ?? "") : NaN;
  const startMs = Number.isNaN(nextChargeMs) ? Date.now() + 7 * day : nextChargeMs;
  const iso = (offsetDays: number) => new Date(startMs + offsetDays * day).toISOString();
  return {
    termsVersion: "1.0",
    plan: flat ? flatPlanCode(memberCount) : "TEAM",
    memberCount,
    priceVersion: flat ? "2026-12" : noticeId ? "2027-03" : "2026-11",
    priceChangeNoticeId: noticeId,
    totalAmountInclVat: amount,
    vatAmount: Math.floor((amount * 10) / 110),
    amountLimit: amount,
    periodStart: flat ? iso(0) : "2027-01-09T00:00:00+09:00",
    periodEnd: flat ? iso(30) : "2027-02-09T00:00:00+09:00",
    nextChargeAt: flat ? iso(30) : "2027-02-09T00:00:00+09:00",
    firstBillingScheduledAt: flat ? iso(0) : "2027-01-09T00:00:00+09:00",
    autoRenewal: true,
    cancellationTerms:
      "해지는 구독 설정에서 언제든 예약할 수 있고 현재 이용 기간이 끝나면 다음 결제가 되지 않습니다.",
    refundTerms: "환불 기준은 환불정책을 따릅니다.",
    checkItems: [
      `[필수] ${CONSENT_COPY.autoCharge(formatKrw(amount))}`,
      `[필수] ${CONSENT_COPY.cancelRefund}`,
    ],
    errorMessages: {
      TERMS_VERSION_CHANGED: CONSENT_COPY.errors.termsChanged,
      CONSENT_TERMS_MISMATCH: CONSENT_COPY.errors.amountIncreased,
      PRICE_CHANGE_NOTICE_CLOSED: CONSENT_COPY.errors.noticeClosed,
    },
  };
}

export function invoiceDetail(invoiceId: number): InvoiceDetail | null {
  const item = billingState.invoices.find((invoice) => invoice.invoiceId === invoiceId);
  if (!item) return null;
  return {
    ...item,
    nextRetryAt: null,
    supplyAmount: Math.round(item.amount / 1.1),
    vatAmount: item.amount - Math.round(item.amount / 1.1),
    vatRateBp: 1000,
    attempts: [
      {
        pgOrderId: `order-${invoiceId}-1`,
        pgTransactionId: "txn-1",
        result: item.status === "FAILED" ? "FAILED" : "SUCCESS",
        receiptUrl:
          item.status === "FAILED"
            ? null
            : "https://dashboard.tosspayments.com/sales-slip?transactionId=mock-only",
        failureCategory: item.status === "FAILED" ? "CARD_UNUSABLE" : null,
        attemptedAt: item.periodStart ?? item.periodEnd,
      },
    ],
    supplier: {
      businessName: "사이로(SAIRO)",
      representativeName: "김태환",
      businessNumber: "000-00-00000",
      address: "서울특별시 예시구 예시로 1",
      infoVersion: 1,
    },
    taxDocuments: [],
  };
}

function refundStatus(refundId: number): RefundStatus | null {
  const item = billingState.refunds.find((refund) => refund.refundId === refundId);
  if (!item) return null;
  return {
    ...item,
    entitlementAmount: item.refundAmount ?? null,
    previousRefundAmount: 0,
    reservedAmount: 0,
    rejectionReason: item.status === "REJECTED" ? "환불 대상 기간이 아닙니다." : null,
    failureReason: item.status === "FAILED" ? "결제사 취소 요청이 실패했습니다." : null,
    calculation: {
      originalApprovedAmount: 59900,
      totalPeriodSeconds: 2592000,
      remainingPeriodSeconds: 1296000,
      couponExcludedAmount: 0,
      priorCompensationAmount: 0,
      effectiveEndAt: "2026-10-11T09:00:00+09:00",
    },
  };
}

function pageOf<T>(items: T[], url: URL) {
  const size = Number(url.searchParams.get("size") ?? 20);
  const page = Number(url.searchParams.get("page") ?? 0);
  return {
    items: items.slice(page * size, page * size + size),
    page,
    size,
    totalElements: items.length,
  };
}

/** 카드 등록 세션 목. 기본 응답은 clientKey가 없다. 서버 키가 있는/null인 변형은 테스트에서 server.use로 덮어쓴다. */
export function billingKeySessionHandler(clientKey?: string | null) {
  return http.post("/api/subscriptions/billing-key/session", () => {
    billingState.sessionIssued = true;
    return HttpResponse.json({
      customerKey: "customer-key-0001",
      expiresAt: "2026-11-10T09:30:00+09:00",
      ...(clientKey === undefined ? {} : { clientKey }),
    });
  });
}

export const billingHandlers = [
  // 출시 유료 프로모션 회원 API와, 프로모션 계약이 있을 때의 첫 결제. 계약이 없으면 아래 기존 첫 결제 응답으로 넘어간다.
  ...paidPromotionHandlers,
  // 서버 반영 뒤의 기본 응답(예정 없음)이다. 반영 전 404는 각 테스트가 직접 지정한다.
  http.get("/api/public/launch-promotion-policy", () => {
    const paid = publicPaidPromotion(billingState.paidPromotion, promotionPlans());
    return HttpResponse.json({
      status: "NOT_SCHEDULED",
      joinedFrom: null,
      joinedThrough: null,
      timeZone: "Asia/Seoul",
      freeCalendarMonths: null,
      effectiveAt: null,
      title: null,
      description: null,
      remainingCapacity: null,
      // 서버처럼 노출할 때만 키를 싣는다.
      ...(paid ? { launchPaidPromotion: paid } : {}),
    });
  }),
  http.get("/api/public/launch-offer", () => {
    const paid = publicPaidPromotion(billingState.paidPromotion, promotionPlans());
    return HttpResponse.json(
      launchOfferPublished
        ? {
            ...MOCK_LAUNCH_OFFER,
            // 유료 프로모션 정책이 시행되면 서버는 옛 일반 무료 필드를 비워 보낸다.
            ...(paid ? { plannedGeneralPromotion: null, launchPaidPromotion: paid } : {}),
          }
        : {
            published: false,
            plans: [],
            businessMaxAvailableForInquiry: false,
            quoteAcceptanceEnabled: false,
            purchaseEnabled: false,
            plannedGeneralPromotion: null,
          },
    );
  }),
  http.get("/api/public/pricing", () => {
    // 지금 시행 중인 표준 가격 버전이 없으면 공개 요금표를 보여줄 수 없다.
    const inForce = listMockPriceSchedules().some(
      (row) =>
        row.audience === "STANDARD" &&
        (row.status === "ACTIVE" || row.status === "ENDED") &&
        Date.parse(row.effectiveAt) <= Date.now(),
    );
    return inForce
      ? HttpResponse.json(MOCK_PUBLIC_PRICING)
      : errorResponse(404, "PRICE_SCHEDULE_NOT_PUBLISHED", "시행 중인 요금표가 없습니다.");
  }),
  http.get("/api/public/company-info", () => HttpResponse.json(EMPTY_COMPANY_INFO)),
  http.get("/api/billing/plans", () => HttpResponse.json(plans())),
  http.get("/api/subscriptions/seat-capacity", () => {
    return HttpResponse.json({
      contractStatus: "LEGACY",
      planCode: null,
      occupiedSeats: getMockOfficeState().members.filter((member) => member.status === "APPROVED")
        .length,
      memberLimit: null,
      remainingSeats: null,
      monthlyAmountWon: null,
      activatedAt: null,
      expiresAt: null,
    });
  }),
  http.get("/api/subscriptions/current", () => {
    settleTrialEnd();
    return HttpResponse.json(billingState.subscription);
  }),
  http.get("/api/billing/promotion-periods/current", () => HttpResponse.json(null)),
  // 서버 기본값과 같이 유료 정액 계약 확정 기능은 꺼져 있다.
  http.get("/api/subscriptions/flat-rate-contract", () =>
    HttpResponse.json({ enabled: false, contract: null, offer: null, chargeEnabled: false }),
  ),
  // 서버 기본값과 같이 유료 이어가기 기능은 꺼져 있다.
  http.get("/api/subscriptions/flat-rate-paid-conversion", () =>
    HttpResponse.json({
      enabled: false,
      state: "NOT_AVAILABLE",
      contractId: null,
      planCode: null,
      planName: null,
      memberLimit: 0,
      monthlyAmountWon: 0,
      vatAmountWon: 0,
      vatIncluded: true,
      termsVersion: null,
      chargeNotBefore: null,
      cardReady: false,
      statement: null,
      statementHash: null,
      statementVersion: "FLAT_RATE_PAID_CONVERSION_V1",
      consentedAt: null,
      firstPaymentAvailable: false,
      firstPaymentRequiresExplicitAction: true,
    }),
  ),
  http.get("/api/subscriptions/launch-promotion", () =>
    HttpResponse.json({ eligibility: null, currentTrialEndsAt: null }),
  ),
  http.get("/api/billing/promotion-periods", () => {
    // 시연에는 지난 프로모션 이력이 없다(옛 금액·고정 날짜를 보이지 않는다).
    if (launchOfferPublished) return HttpResponse.json([]);
    return HttpResponse.json([
      {
        id: 17,
        periodStart: "2027-01-31T14:30:00+09:00",
        periodEnd: "2027-02-28T14:30:00+09:00",
        listAmount: 49900,
        discountAmount: 49900,
        chargedAmount: 0,
        priceVersion: "2027-01",
        createdAt: "2027-01-31T14:30:01+09:00",
        campaignName: "출시 프로모션",
        campaignCode: "LAUNCH",
        officeName: "테스트 공인중개사사무소",
        plan: "SOLO",
        freeEndsAt: "2027-02-28T14:30:00+09:00",
      },
    ]);
  }),
  http.get("/api/terms", ({ request }) => {
    const context = new URL(request.url).searchParams.get("context");
    if (context !== "CARD_REGISTRATION") return undefined;
    return HttpResponse.json({
      items: [
        {
          termsCode: "CARD_REGISTRATION",
          version: "1.0",
          required: true,
          title: "카드 등록 안내",
          documentUrl: "/billing/card",
          category: "SEPARATE_CONSENT",
          reconsentRequired: false,
          changeSummary: null,
        },
      ],
    });
  }),
  billingKeySessionHandler(),
  http.post("/api/subscriptions/billing-key", async ({ request }) => {
    const body = (await request.json()) as { authKey?: string; customerKey?: string };
    if (body.authKey === "bad-auth") {
      return errorResponse(402, "BILLING_KEY_ISSUE_FAILED", "카드 등록에 실패했습니다.");
    }
    if (body.customerKey !== "customer-key-0001")
      return mockErrors.validation([{ field: "customerKey", message: "일치하지 않습니다." }]);
    billingState.cardDeclines = body.authKey === "declined-card";
    billingState.subscription = {
      ...billingState.subscription,
      paymentMethod: {
        cardIssuer: "신한카드",
        cardLast4: billingState.cardDeclines ? "0000" : "1234",
        registeredAt: NOW,
      },
      readiness: { ...billingState.subscription.readiness, hasBillingKey: true },
    };
    return HttpResponse.json({
      registered: true,
      registeredAt: NOW,
      firstBillingScheduledAt: billingState.subscription.firstBillingScheduledAt ?? null,
    });
  }),
  http.delete("/api/subscriptions/billing-key", () => {
    billingState.subscription = {
      ...billingState.subscription,
      paymentMethod: null,
      readiness: { ...billingState.subscription.readiness, hasBillingKey: false },
    };
    return new HttpResponse(null, { status: 204 });
  }),
  http.get("/api/subscriptions/purchase-consent/preview", ({ request }) => {
    const noticeId = new URL(request.url).searchParams.get("priceChangeNoticeId");
    return HttpResponse.json(buildConsentPreview(noticeId ? Number(noticeId) : null));
  }),
  http.post("/api/subscriptions/purchase-consent", async ({ request }) => {
    const body = (await request.json()) as {
      totalAmountInclVat: number;
      amountLimit: number;
      termsVersion: string;
      priceChangeNoticeId?: number | null;
    };
    // 가격 인상 안내에 대한 동의라면 그 안내가 동의로 결정된다.
    const noticeId = body.priceChangeNoticeId;
    if (noticeId !== undefined && noticeId !== null && !decideMockNotice(noticeId, "AGREED")) {
      const local = billingState.notices.find((item) => item.noticeId === noticeId);
      if (!local) {
        return errorResponse(409, "PRICE_CHANGE_NOTICE_CLOSED", "이미 처리된 안내입니다.");
      }
      billingState.notices = billingState.notices.map((item) =>
        item === local ? { ...item, decision: "AGREED", decidedAt: NOW } : item,
      );
    }
    billingState.subscription = {
      ...billingState.subscription,
      readiness: { ...billingState.subscription.readiness, hasValidConsent: true },
    };
    return HttpResponse.json({
      termsVersion: body.termsVersion,
      totalAmountInclVat: body.totalAmountInclVat,
      vatAmount: Math.floor((body.totalAmountInclVat * 10) / 110),
      amountLimit: body.amountLimit,
      agreedAt: NOW,
    });
  }),
  http.post("/api/subscriptions/first-payment", () => {
    settleTrialEnd();
    const subscription = billingState.subscription;
    if (subscription.status !== "PRE_PAYMENT") {
      return errorResponse(409, "INVALID_TRANSITION", "지금은 첫 결제를 할 수 없습니다.");
    }
    if (billingState.cardDeclines) {
      return errorResponse(402, "PAYMENT_FAILED", "결제가 승인되지 않았습니다.");
    }
    const invoiceId = recordPaidInvoice();
    billingState.subscription = {
      ...billingState.subscription,
      status: "ACTIVE",
      prePaymentSince: null,
    };
    return HttpResponse.json({ status: "ACTIVE", invoiceId, paymentStatus: "PAID" });
  }),
  http.post("/api/subscriptions/retry-payment/confirmed", async ({ request }) => {
    settleTrialEnd();
    const { invoiceId, amount } = (await request.json()) as { invoiceId: number; amount: number };
    const current = billingState.subscription;
    const invoice = billingState.invoices.find((row) => row.invoiceId === invoiceId);
    if (
      !(
        (current.status === "ENDED" && current.isInReturnPeriod) ||
        current.status === "PAST_DUE_GRACE" ||
        current.status === "PAST_DUE_RESTRICTED"
      ) ||
      !current.canRetryPayment ||
      !current.readiness.hasValidConsent ||
      !current.readiness.hasBillingKey ||
      !invoice ||
      current.latestInvoice?.invoiceId !== invoiceId ||
      current.latestInvoice.status !== invoice.status ||
      !["UNBILLED", "FAILED"].includes(invoice.status) ||
      invoice.amount !== amount ||
      invoice.amount > invoice.consentAmountLimit ||
      amount <= 0 ||
      invoice.refundedAmount !== 0 ||
      amount !== current.outstandingAmount
    ) {
      return errorResponse(409, "INVALID_TRANSITION", "선택한 미납 청구서가 변경됐습니다.");
    }
    if (billingState.cardDeclines)
      return errorResponse(402, "PAYMENT_FAILED", "결제가 승인되지 않았습니다.");
    invoice.status = "PAID";
    invoice.refundableAmount = amount;
    billingState.subscription = {
      ...current,
      status: "ACTIVE",
      canRetryPayment: false,
      outstandingAmount: 0,
      isInReturnPeriod: false,
      returnPeriodEndsAt: null,
      pastDueSince: null,
      latestInvoice: { invoiceId, status: "PAID" },
    };
    resumeAccess();
    return HttpResponse.json({ status: "ACTIVE", invoiceId, paymentStatus: "PAID" });
  }),
  http.post("/api/subscriptions/retry-payment", () => {
    settleTrialEnd();
    const subscription = billingState.subscription;
    const pastDue =
      subscription.status === "PAST_DUE_GRACE" || subscription.status === "PAST_DUE_RESTRICTED";
    const inReturn = subscription.status === "ENDED" && subscription.isInReturnPeriod;
    if (!pastDue && !inReturn) {
      return errorResponse(409, "INVALID_TRANSITION", "지금은 재결제를 할 수 없습니다.");
    }
    if (billingState.cardDeclines) {
      return errorResponse(402, "PAYMENT_FAILED", "결제가 승인되지 않았습니다.");
    }
    const invoiceId = recordPaidInvoice();
    billingState.subscription = {
      ...billingState.subscription,
      status: "ACTIVE",
      canRetryPayment: false,
      outstandingAmount: 0,
      isInReturnPeriod: false,
      returnPeriodEndsAt: null,
      pastDueSince: null,
      latestInvoice: { invoiceId, status: "PAID" },
    };
    resumeAccess();
    return HttpResponse.json({ status: "ACTIVE", invoiceId, paymentStatus: "PAID" });
  }),
  http.post("/api/subscriptions/cancel", () => {
    // 서버처럼 결제 전·미납이거나 이용 기간이 지났으면 예약하지 않고 바로 종료한다.
    const { status, currentPeriodEnd, trialEndsAt } = billingState.subscription;
    const reservedAt =
      status === "ACTIVE" ? currentPeriodEnd : status === "TRIAL" ? trialEndsAt : null;
    const isReserved = Boolean(reservedAt) && new Date(reservedAt ?? 0).getTime() > Date.now();
    const effectiveAt = reservedAt ?? new Date().toISOString();
    billingState.subscription = isReserved
      ? { ...billingState.subscription, cancellationEffectiveAt: effectiveAt }
      : {
          ...billingState.subscription,
          status: "ENDED",
          outstandingAmount: 0,
          canRetryPayment: false,
          nextChargeAt: null,
          isInReturnPeriod: true,
        };
    return HttpResponse.json({ effectiveAt, revokedAt: null });
  }),
  http.post("/api/subscriptions/cancel/withdraw", () => {
    billingState.subscription = { ...billingState.subscription, cancellationEffectiveAt: null };
    return HttpResponse.json({ withdrawn: true, revokedAt: NOW });
  }),
  http.get("/api/billing/invoices", ({ request }) =>
    HttpResponse.json(pageOf(billingState.invoices, new URL(request.url))),
  ),
  http.get("/api/billing/invoices/:invoiceId", ({ params }) => {
    const detail = invoiceDetail(Number(params.invoiceId));
    return detail ? HttpResponse.json(detail) : mockErrors.notFound();
  }),
  http.get("/api/refund-request-reasons", () =>
    HttpResponse.json({
      reasons: [
        { code: "WITHDRAWAL_REQUEST", label: "이용 취소·청약철회 요청" },
        { code: "LEGAL_WITHDRAWAL", label: "법령에 따른 청약철회·환불" },
        { code: "FIRST_PAYMENT_FULL_REFUND", label: "첫 결제 전액 환불" },
        { code: "DUPLICATE_CHARGE", label: "중복 청구" },
        { code: "INCORRECT_CHARGE", label: "잘못된 청구" },
        { code: "SERVICE_FAILURE", label: "서비스 장애" },
        { code: "OTHER", label: "기타" },
      ],
    }),
  ),
  http.post("/api/refund-requests", async ({ request }) => {
    const body = (await request.json()) as { invoiceId: number; reasonCode: string };
    const invoice = billingState.invoices.find((item) => item.invoiceId === body.invoiceId);
    if (!invoice) return mockErrors.notFound();
    if (invoice.refundableAmount <= 0) {
      return errorResponse(409, "INVALID_TRANSITION", "환불할 수 없는 청구서입니다.");
    }
    const existing = billingState.refunds.find(
      (item) => item.invoiceId === body.invoiceId && item.reasonCode === body.reasonCode,
    );
    if (existing)
      return HttpResponse.json({ refundId: existing.refundId, status: existing.status });
    billingState.nextRefundId += 1;
    const created = {
      refundId: billingState.nextRefundId,
      invoiceId: body.invoiceId,
      status: "RECEIVED",
      reasonCode: body.reasonCode,
      refundAmount: null,
      createdAt: NOW,
    };
    billingState.refunds = [created, ...billingState.refunds];
    return HttpResponse.json(
      { refundId: created.refundId, status: created.status },
      { status: 201 },
    );
  }),
  http.get("/api/refund-requests", ({ request }) =>
    HttpResponse.json(pageOf(billingState.refunds, new URL(request.url))),
  ),
  http.get("/api/refund-requests/:refundId", ({ params }) => {
    const detail = refundStatus(Number(params.refundId));
    return detail ? HttpResponse.json(detail) : mockErrors.notFound();
  }),
  http.get("/api/subscriptions/start-customer-agreement", () => {
    if (billingState.agreement) return HttpResponse.json(billingState.agreement);
    const approved = getMockApprovedAgreementForOffice(
      ownOfficeId(),
      billingState.subscription.memberCount,
    );
    return approved ? HttpResponse.json(approved) : mockErrors.notFound();
  }),
  http.post("/api/subscriptions/start-customer-agreement/acknowledge", () => {
    if (!billingState.agreement) {
      if (!acknowledgeMockAgreement(ownOfficeId())) return mockErrors.notFound();
      const approved = getMockApprovedAgreementForOffice(
        ownOfficeId(),
        billingState.subscription.memberCount,
      );
      return approved ? HttpResponse.json(approved) : mockErrors.notFound();
    }
    billingState.agreement = {
      ...billingState.agreement,
      ownerAcknowledgedAt: billingState.agreement.ownerAcknowledgedAt ?? NOW,
    };
    return HttpResponse.json(billingState.agreement);
  }),
  http.get("/api/subscriptions/price-change-notices", ({ request }) =>
    HttpResponse.json(
      pageOf(
        [
          ...billingState.notices,
          ...listMockNoticesForOffice(ownOfficeId(), billingState.subscription.memberCount),
        ],
        new URL(request.url),
      ),
    ),
  ),
  http.post("/api/subscriptions/price-change-notices/:noticeId/decline", ({ params }) => {
    const opsNotice = listMockNoticesForOffice(
      ownOfficeId(),
      billingState.subscription.memberCount,
    ).find((item) => item.noticeId === Number(params.noticeId));
    if (opsNotice) {
      if (!decideMockNotice(opsNotice.noticeId, "DECLINED")) {
        return errorResponse(409, "PRICE_CHANGE_NOTICE_CLOSED", "이미 처리된 안내입니다.");
      }
      return HttpResponse.json({
        noticeId: opsNotice.noticeId,
        decision: "DECLINED",
        decidedAt: NOW,
        subscriptionEndsAt: opsNotice.appliesFromPeriodStart,
      });
    }
    const notice = billingState.notices.find((item) => item.noticeId === Number(params.noticeId));
    if (!notice) return mockErrors.notFound();
    if (notice.decision !== "PENDING" || !notice.consentRequired) {
      return errorResponse(409, "PRICE_CHANGE_NOTICE_CLOSED", "이미 처리된 안내입니다.");
    }
    billingState.notices = billingState.notices.map((item) =>
      item.noticeId === notice.noticeId ? { ...item, decision: "DECLINED", decidedAt: NOW } : item,
    );
    return HttpResponse.json({
      noticeId: notice.noticeId,
      decision: "DECLINED",
      decidedAt: NOW,
      subscriptionEndsAt: notice.appliesFromPeriodStart,
    });
  }),
  http.get("/api/billing/tax-recipient", () => HttpResponse.json(billingState.taxRecipient)),
  http.put("/api/billing/tax-recipient", async ({ request }) => {
    const body = (await request.json()) as Partial<TaxRecipient>;
    if (!/^\d{3}-?\d{2}-?\d{5}$/.test(body.businessNumber ?? "")) {
      return errorResponse(
        422,
        "TAX_RECIPIENT_INVALID",
        "사업자등록번호 형식이 올바르지 않습니다.",
        {
          fieldErrors: [{ field: "businessNumber", code: "INVALID_FORMAT", message: "형식 오류" }],
        },
      );
    }
    billingState.taxRecipient = {
      ...billingState.taxRecipient,
      ...body,
      registered: true,
      recipientId: 5,
      registeredAt: NOW,
    } as TaxRecipient;
    return HttpResponse.json(billingState.taxRecipient);
  }),
  http.get("/api/offices/current/auth-status", () =>
    HttpResponse.json(billingState.authSuspension),
  ),
  http.post("/api/grant-auth/:kind", async ({ request, params }) => {
    const body = (await request.json()) as {
      grantId: number;
      authMethod: string;
      credential: string;
    };
    if (body.grantId === 404) {
      const code = params.kind === "return" ? "RETURN_GRANT_INVALID" : "ARCHIVE_GRANT_INVALID";
      return errorResponse(403, code, "권한이 유효하지 않습니다.");
    }
    if (body.authMethod === "KAKAO" && body.credential === "other-account") {
      return errorResponse(403, "STEP_UP_ACCOUNT_MISMATCH", "다른 계정입니다.");
    }
    if (body.authMethod === "EMAIL" && body.credential !== "correct-pw")
      return mockErrors.invalidCredentials();
    billingState.grant.signedIn = true;
    return HttpResponse.json({
      grantId: body.grantId,
      grantType: String(params.kind).toUpperCase(),
      expiresAt: "2027-12-31T00:00:00+09:00",
    });
  }),
  http.get("/api/return-grants/current", () => {
    if (!billingState.grant.signedIn) return mockErrors.unauthenticated();
    return HttpResponse.json({
      grantId: 12,
      officeId: 12,
      expiresAt: "2027-12-31T00:00:00+09:00",
      revoked: billingState.grant.revoked,
    });
  }),
  http.post("/api/return-grants/:grantId/export", () => {
    billingState.grant.exportPolls = 0;
    return HttpResponse.json({
      exportId: 77,
      status: "PROCESSING",
      downloadUrl: null,
      expiresAt: null,
      fileExpiresAt: null,
    });
  }),
  http.get("/api/return-grants/:grantId/exports/:exportId", () => {
    billingState.grant.exportPolls += 1;
    if (billingState.grant.exportPolls < 2) {
      return HttpResponse.json({
        exportId: 77,
        status: "PROCESSING",
        downloadUrl: null,
        expiresAt: null,
        fileExpiresAt: null,
      });
    }
    return HttpResponse.json({
      exportId: 77,
      status: "COMPLETED",
      downloadUrl: "https://files.example.com/export-77.zip",
      expiresAt: "2026-11-10T09:10:00+09:00",
      fileExpiresAt: "2026-11-11T09:00:00+09:00",
    });
  }),
  http.post("/api/archive-grants/:grantId/documents/export", () => {
    if (!billingState.grant.signedIn) return mockErrors.unauthenticated();
    billingState.grant.exportPolls = 0;
    return HttpResponse.json(
      {
        exportId: 901,
        status: "PENDING",
        downloadUrl: null,
        expiresAt: null,
        fileExpiresAt: "2026-11-11T09:00:00+09:00",
      },
      { status: 201 },
    );
  }),
  http.get("/api/archive-grants/:grantId/documents/exports/:exportId", () => {
    if (!billingState.grant.signedIn) return mockErrors.unauthenticated();
    billingState.grant.exportPolls += 1;
    if (billingState.grant.exportPolls < 2) {
      return HttpResponse.json({
        exportId: 901,
        status: "PENDING",
        downloadUrl: null,
        expiresAt: null,
        fileExpiresAt: "2026-11-11T09:00:00+09:00",
      });
    }
    return HttpResponse.json({
      exportId: 901,
      status: "COMPLETED",
      downloadUrl: "https://files.example.com/archive-901.zip",
      expiresAt: "2026-11-10T09:10:00+09:00",
      fileExpiresAt: "2026-11-11T09:00:00+09:00",
    });
  }),
  http.get("/api/archive-grants/current", () => {
    if (!billingState.grant.signedIn) return mockErrors.unauthenticated();
    return HttpResponse.json({
      grantId: 13,
      officeId: 12,
      expiresAt: null,
      revoked: billingState.grant.revoked,
    });
  }),
];

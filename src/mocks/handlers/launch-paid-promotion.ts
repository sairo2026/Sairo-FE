import { http, HttpResponse } from "msw";
import type { PublicLaunchPaidPromotion } from "@/lib/api/contracts/billing.schema";
import type { SubscriptionCurrent } from "@/features/billing/api/wire";
import type {
  LaunchPaidPromotion,
  PromotionContract,
  PromotionOffer,
  PromotionPlanCode,
  PromotionSchedule,
} from "@/features/billing/api/launch-paid-promotion.api";
import { formatKrw } from "@/shared/lib/format";
import { errorResponse } from "../error-responses";

/**
 * 출시 유료 프로모션(첫 결제 할인 뒤 무료 개월)의 모의 상태. 기본은 서버 기본값처럼 꺼져 있고(공개 응답에 키 없음),
 * 시연 시드나 시험이 openMockPaidPromotion으로 켠다. 날짜는 모두 켜는 시점의 시각에서 계산한다(절대 날짜 없음).
 */
export type PaidPromotionMock = {
  /** 배포 스위치(launch-paid-promotion-enabled). */
  enabled: boolean;
  /** 공개 응답에 블록을 싣는지(정책 publicVisible && 예정·진행·마감). */
  publicVisible: boolean;
  policyStatus: "NOT_SCHEDULED" | "SCHEDULED" | "OPEN" | "FULL" | "PAUSED" | "CLOSED" | "ENDED";
  applicationStartsAtMs: number;
  applicationEndsAtMs: number;
  firstPaymentDeadlineAtMs: number | null;
  discountPercent: number;
  freeMonths: number;
  remainingCapacity: number | null;
  /** 시험에서 자격 불가 이유(SPECIAL_TARGET 등)를 직접 줄 때 쓴다. */
  ineligibleReason: string | null;
  contract: PromotionContract | null;
  consentedAt: string | null;
  paidAtMs: number | null;
  /** 첫 결제가 결제사 확인 중이면 true. */
  verifying: boolean;
  /** 첫 결제 결과를 시험에서 정할 때 쓴다. */
  nextPaymentResult: "PAID" | "VERIFYING";
  reconsentRequired: boolean;
  renewalConsentedAt: string | null;
  /** 첫 결제 전액 환불로 서버가 프로모션 구독을 종료한 상태(CLOSED_BY_REFUND)를 시험에서 줄 때 쓴다. */
  closedByRefund: boolean;
};

export function createPaidPromotionMock(): PaidPromotionMock {
  return {
    enabled: false,
    publicVisible: false,
    policyStatus: "NOT_SCHEDULED",
    applicationStartsAtMs: 0,
    applicationEndsAtMs: 0,
    firstPaymentDeadlineAtMs: null,
    discountPercent: 50,
    freeMonths: 3,
    remainingCapacity: null,
    ineligibleReason: null,
    contract: null,
    consentedAt: null,
    paidAtMs: null,
    verifying: false,
    nextPaymentResult: "PAID",
    reconsentRequired: false,
    renewalConsentedAt: null,
    closedByRefund: false,
  };
}

const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * 3_600_000;

/** 임의의 시각을 +09:00 오프셋 문자열로 바꾼다. */
function kst(ms: number): string {
  return `${new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 19)}+09:00`;
}

/** 한국 날짜 기준 자정(00:00 KST) 시각. */
function kstMidnight(ms: number, offsetDays = 0): number {
  const shifted = ms + KST_OFFSET_MS;
  return shifted - (shifted % DAY_MS) - KST_OFFSET_MS + offsetDays * DAY_MS;
}

/** 한국 달력으로 n개월 뒤. 같은 날짜가 없는 달은 말일로 맞춘다. */
function addMonthsKst(ms: number, months: number): number {
  const shifted = new Date(ms + KST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(shifted.getUTCDate(), lastDay);
  const target = Date.UTC(
    year,
    month,
    day,
    shifted.getUTCHours(),
    shifted.getUTCMinutes(),
    shifted.getUTCSeconds(),
  );
  return target - KST_OFFSET_MS;
}

/** 시연·시험에서 신청 기간이 열린 상태로 켠다. 신청 기간은 어제부터 약 3주 뒤까지다. */
export function openPaidPromotion(nowMs: number): Partial<PaidPromotionMock> {
  return {
    enabled: true,
    publicVisible: true,
    policyStatus: "OPEN",
    applicationStartsAtMs: kstMidnight(nowMs, -1),
    applicationEndsAtMs: kstMidnight(nowMs, 24),
  };
}

type Plan = {
  planCode: PromotionPlanCode;
  displayName: string;
  memberLimit: number;
  monthlyAmountWon: number;
};

function firstAmount(mock: PaidPromotionMock, monthly: number): number {
  return Math.floor((monthly * (100 - mock.discountPercent)) / 100);
}

function vatOf(amount: number): number {
  return Math.round(amount / 11);
}

export function publicPaidPromotion(
  mock: PaidPromotionMock,
  plans: Plan[],
): PublicLaunchPaidPromotion | undefined {
  if (!mock.publicVisible) return undefined;
  if (!["SCHEDULED", "OPEN", "FULL"].includes(mock.policyStatus)) return undefined;
  return {
    status: mock.policyStatus as "SCHEDULED" | "OPEN" | "FULL",
    applicationOpen: mock.enabled && mock.policyStatus === "OPEN",
    applicationEnabled: mock.enabled,
    programCode: "LAUNCH_PAID_MOCK",
    applicationStartsAt: kst(mock.applicationStartsAtMs),
    applicationEndsAt: kst(mock.applicationEndsAtMs),
    firstPaymentDeadlineAt:
      mock.firstPaymentDeadlineAtMs === null ? null : kst(mock.firstPaymentDeadlineAtMs),
    firstPaymentDiscountPercent: mock.discountPercent,
    freeMonthsAfterFirstPayment: mock.freeMonths,
    remainingCapacity: mock.remainingCapacity,
    title: null,
    description: null,
    plans: plans.map((plan) => {
      const first = firstAmount(mock, plan.monthlyAmountWon);
      return {
        planCode: plan.planCode,
        displayName: plan.displayName,
        monthlyAmountWon: plan.monthlyAmountWon,
        firstPaymentAmountWon: first,
        discountAmountWon: plan.monthlyAmountWon - first,
        freeMonths: mock.freeMonths,
        freeBenefitAmountWon: plan.monthlyAmountWon * mock.freeMonths,
      };
    }),
  };
}

function schedule(startMs: number, freeMonths: number, confirmed: boolean): PromotionSchedule {
  const paidEnd = addMonthsKst(startMs, 1);
  const freeEnd = addMonthsKst(startMs, 1 + freeMonths);
  return {
    confirmed,
    paidPeriodStartsAt: kst(startMs),
    paidPeriodEndsAt: kst(paidEnd),
    freePeriodEndsAt: kst(freeEnd),
    normalBillingStartsAt: kst(freeEnd),
  };
}

function statement(plan: Plan, mock: PaidPromotionMock): string {
  const first = firstAmount(mock, plan.monthlyAmountWon);
  return [
    `[시연 데이터] 출시 프로모션 ${plan.displayName} 요금제(전체 사용자 최대 ${plan.memberLimit}명)로 신청합니다.`,
    `첫 결제 금액은 ${formatKrw(first)}(정상 월 ${formatKrw(plan.monthlyAmountWon)}에서 ${mock.discountPercent}% 할인, 부가세 포함)입니다.`,
    `첫 결제 뒤 ${mock.freeMonths}개월은 청구되지 않습니다. 이후 정상 요금은 월 ${formatKrw(plan.monthlyAmountWon)}이며 자동결제 전 별도 전환 동의가 필요합니다.`,
    "신청 확정만으로는 결제되지 않으며 첫 결제는 대표가 직접 승인해야 진행됩니다.",
  ].join("\n");
}

function hashOf(text: string): string {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash.toString(16).padStart(8, "0").repeat(8);
}

function offerFor(mock: PaidPromotionMock, plan: Plan, occupiedSeats: number): PromotionOffer {
  const first = firstAmount(mock, plan.monthlyAmountWon);
  const text = statement(plan, mock);
  return {
    policyRevisionId: 7,
    planCode: plan.planCode,
    planName: plan.displayName,
    priceRevision: 1,
    memberLimit: plan.memberLimit,
    occupiedSeats,
    monthlyAmountWon: plan.monthlyAmountWon,
    vatAmountWon: vatOf(plan.monthlyAmountWon),
    vatIncluded: true,
    discountPercent: mock.discountPercent,
    firstPaymentAmountWon: first,
    firstPaymentVatAmountWon: vatOf(first),
    discountAmountWon: plan.monthlyAmountWon - first,
    freeMonths: mock.freeMonths,
    freeBenefitAmountWon: plan.monthlyAmountWon * mock.freeMonths,
    termsVersion: "1.1",
    termsContentHash: hashOf("terms"),
    termsUrl: "/legal/subscription-terms",
    statementVersion: "LAUNCH_PAID_PROMOTION_CONTRACT_V1",
    statement: text,
    statementHash: hashOf(text),
  };
}

function consentStatement(contract: PromotionContract): string {
  return [
    `[시연 데이터] ${contract.planName} 요금제 출시 프로모션 결제 조건에 동의합니다.`,
    `첫 결제 ${formatKrw(contract.firstPaymentAmountWon)}은 대표가 결제 버튼을 직접 눌러 승인할 때만 결제됩니다.`,
    `무료 ${contract.freeMonths}개월 후 정상 요금은 월 ${formatKrw(contract.monthlyAmountWon)}(부가세 포함)입니다. 자동결제 전 별도 전환 동의가 필요하며 해지·환불은 환불정책을 따릅니다.`,
  ].join("\n");
}

const CLOSED_REASON: Record<string, string> = {
  SCHEDULED: "NOT_OPEN_YET",
  FULL: "CAPACITY_REACHED",
  PAUSED: "PAUSED",
  CLOSED: "APPLICATION_CLOSED",
  ENDED: "ENDED",
};

export type PaidPromotionStore = {
  get: () => PaidPromotionMock;
  set: (next: PaidPromotionMock) => void;
  subscription: () => SubscriptionCurrent;
  setSubscription: (next: SubscriptionCurrent) => void;
  plans: () => Plan[];
  occupiedSeats: () => number;
  recordPaidInvoice: (amount: number) => number;
  allocateInvoiceId: () => number;
  /** 첫 결제가 끝나 결제 전 접근 상태를 풀 때 부른다. */
  onActivated: () => void;
};

export function paidPromotionStatus(
  store: PaidPromotionStore,
  planCode: string | null,
  nowMs = Date.now(),
): LaunchPaidPromotion {
  const mock = store.get();
  const subscription = store.subscription();
  const card = subscription.readiness.hasBillingKey;
  const policy = {
    programCode: "LAUNCH_PAID_MOCK",
    policyRevisionId: 7,
    status: mock.policyStatus,
    applicationStartsAt: kst(mock.applicationStartsAtMs),
    applicationEndsAt: kst(mock.applicationEndsAtMs),
    firstPaymentDeadlineAt:
      mock.firstPaymentDeadlineAtMs === null ? null : kst(mock.firstPaymentDeadlineAtMs),
    discountPercent: mock.discountPercent,
    freeMonths: mock.freeMonths,
    eligiblePlanCodes: store.plans().map((plan) => plan.planCode),
    remainingCapacity: mock.remainingCapacity,
    publicTitle: null,
    publicDescription: null,
  };
  const base: LaunchPaidPromotion = {
    enabled: mock.enabled,
    state: "NOT_AVAILABLE",
    unavailableReason: null,
    policy: mock.policyStatus === "NOT_SCHEDULED" ? null : policy,
    offer: null,
    offerUnavailableReason: null,
    contract: mock.contract,
    consent: null,
    schedule: null,
    cardReady: card,
    reconsentRequired: false,
    firstPaymentRequiresExplicitAction: true,
  };
  const contract = mock.contract;
  if (contract) {
    const text = consentStatement(contract);
    const consent = {
      termsVersion: contract.termsVersion,
      statementVersion: "LAUNCH_PAID_PROMOTION_CONSENT_V1",
      statement: text,
      statementHash: hashOf(text),
      consented: mock.consentedAt !== null,
      consentedAt: mock.consentedAt,
    };
    if (mock.paidAtMs !== null) {
      const confirmed = schedule(mock.paidAtMs, contract.freeMonths, true);
      const renewalAt = Date.parse(confirmed.normalBillingStartsAt);
      const opensAt = renewalAt - 30 * DAY_MS;
      if (mock.closedByRefund) {
        return {
          ...base,
          enabled: mock.enabled,
          state: "NOT_AVAILABLE",
          unavailableReason: "CLOSED_BY_REFUND",
          consent: null,
          schedule: {
            ...confirmed,
            renewalConsentOpensAt: kst(renewalAt - 30 * DAY_MS),
            renewalConsentExpiresAt: confirmed.normalBillingStartsAt,
            renewalConsentRecorded: false,
          },
          reconsentRequired: false,
        };
      }
      const renewalPending = mock.renewalConsentedAt === null;
      const renewalConsentOpen = renewalPending && nowMs >= opensAt && nowMs < renewalAt;
      // 실제 V1 서버처럼 버전 이름은 재동의와 같고 본문 첫머리로만 전환 동의인지 알 수 있다.
      const renewalStatement = [
        "최초 정상 월 구독료 전환 동의.",
        `[시연 데이터] 정상 요금 전환 예정 시각은 ${confirmed.normalBillingStartsAt}입니다.`,
        `무료 이용료 0원에서 월 ${formatKrw(contract.monthlyAmountWon)}(부가세 포함)으로 바뀝니다.`,
        "등록한 카드로 결제됩니다. 전환 전 구독 화면에서 해지를 예약하면 예정 결제를 막을 수 있습니다. 환불은 환불 기준을 따릅니다.",
      ].join("\n");
      const state =
        nowMs < Date.parse(confirmed.paidPeriodEndsAt)
          ? "PAID_PERIOD"
          : nowMs < Date.parse(confirmed.freePeriodEndsAt)
            ? "FREE_PERIOD"
            : "NORMAL_BILLING";
      return {
        ...base,
        enabled: mock.enabled,
        state,
        consent: renewalConsentOpen
          ? {
              ...consent,
              statementVersion: "FLAT_RATE_PAID_RECONSENT_V1",
              statement: renewalStatement,
              statementHash: hashOf(renewalStatement),
              consented: false,
              consentedAt: null,
            }
          : mock.reconsentRequired
            ? { ...consent, consented: false }
            : consent,
        schedule: {
          ...confirmed,
          renewalConsentOpensAt: kst(opensAt),
          renewalConsentExpiresAt: confirmed.normalBillingStartsAt,
          renewalConsentRecorded: !renewalPending,
        },
        reconsentRequired: renewalConsentOpen || (!renewalPending && mock.reconsentRequired),
      };
    }
    const preview = schedule(nowMs, contract.freeMonths, false);
    const notAvailable = (reason: string): LaunchPaidPromotion => ({
      ...base,
      unavailableReason: reason,
      consent,
      schedule: preview,
    });
    if (contract.withdrawnAt) return notAvailable("WITHDRAWN");
    if (!mock.enabled) return notAvailable("FEATURE_OFF");
    if (subscription.status !== "PRE_PAYMENT") return notAvailable("SUBSCRIPTION_NOT_ELIGIBLE");
    if (mock.firstPaymentDeadlineAtMs !== null && nowMs >= mock.firstPaymentDeadlineAtMs) {
      return notAvailable("FIRST_PAYMENT_CLOSED");
    }
    const state = mock.verifying
      ? "PAYMENT_VERIFYING"
      : !card
        ? "CARD_REQUIRED"
        : mock.consentedAt
          ? "READY_FOR_FIRST_PAYMENT"
          : "READY_FOR_CONSENT";
    return { ...base, state, consent, schedule: preview };
  }
  if (!mock.enabled) return { ...base, unavailableReason: "FEATURE_OFF" };
  if (mock.policyStatus === "NOT_SCHEDULED") return { ...base, unavailableReason: "NOT_SCHEDULED" };
  const closed = CLOSED_REASON[mock.policyStatus];
  if (closed) return { ...base, unavailableReason: closed };
  if (mock.ineligibleReason) return { ...base, unavailableReason: mock.ineligibleReason };
  if (subscription.status !== "PRE_PAYMENT" && subscription.status !== "TRIAL") {
    return { ...base, unavailableReason: "SUBSCRIPTION_NOT_ELIGIBLE" };
  }
  const eligible: LaunchPaidPromotion = { ...base, state: "ELIGIBLE" };
  if (!planCode) return eligible;
  const plan = store.plans().find((item) => item.planCode === planCode);
  if (!plan) return { ...eligible, offerUnavailableReason: "PLAN_NOT_ELIGIBLE" };
  if (store.occupiedSeats() > plan.memberLimit) {
    return { ...eligible, offerUnavailableReason: "OFFICE_SEAT_LIMIT_EXCEEDED" };
  }
  return {
    ...eligible,
    offer: offerFor(mock, plan, store.occupiedSeats()),
    schedule: schedule(nowMs, mock.freeMonths, false),
  };
}

const OFFER_FIELDS = [
  "planCode",
  "policyRevisionId",
  "monthlyAmountWon",
  "firstPaymentAmountWon",
  "discountPercent",
  "freeMonths",
  "memberLimit",
  "termsVersion",
  "termsContentHash",
  "statementHash",
] as const;

async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const path = "/api/subscriptions/launch-paid-promotion";

export function createPaidPromotionHandlers(store: PaidPromotionStore) {
  return [
    http.get(path, ({ request }) => {
      const planCode = new URL(request.url).searchParams.get("planCode");
      return HttpResponse.json(paidPromotionStatus(store, planCode), {
        headers: { "Cache-Control": "no-store" },
      });
    }),
    http.post(`${path}/contract`, async ({ request }) => {
      const body = await readJson(request);
      const mock = store.get();
      if (body.confirmed !== true || typeof body.planCode !== "string") {
        return errorResponse(400, "INVALID_REQUEST", "요청 값을 확인해 주세요.");
      }
      if (!mock.enabled)
        return errorResponse(403, "FEATURE_NOT_OPEN", "신청이 열려 있지 않습니다.");
      const current = paidPromotionStatus(store, body.planCode);
      if (mock.contract && !mock.contract.withdrawnAt && mock.contract.planCode === body.planCode) {
        return HttpResponse.json(paidPromotionStatus(store, null));
      }
      if (current.state !== "ELIGIBLE") {
        return errorResponse(409, "INVALID_TRANSITION", "지금은 신청할 수 없습니다.");
      }
      if (current.offerUnavailableReason === "OFFICE_SEAT_LIMIT_EXCEEDED") {
        return errorResponse(409, "OFFICE_SEAT_LIMIT_EXCEEDED", "요금제 정원을 넘었습니다.");
      }
      const offer = current.offer;
      if (!offer) return errorResponse(409, "INVALID_TRANSITION", "신청할 수 없는 요금제입니다.");
      if (OFFER_FIELDS.some((field) => body[field] !== offer[field])) {
        return errorResponse(409, "CONSENT_TERMS_MISMATCH", "조건이 최신과 다릅니다.");
      }
      const contract: PromotionContract = {
        contractId: crypto.randomUUID(),
        policyRevisionId: offer.policyRevisionId,
        priceRevision: offer.priceRevision,
        planCode: offer.planCode,
        planName: offer.planName,
        memberLimit: offer.memberLimit,
        monthlyAmountWon: offer.monthlyAmountWon,
        vatAmountWon: offer.vatAmountWon,
        vatIncluded: true,
        discountPercent: offer.discountPercent,
        firstPaymentAmountWon: offer.firstPaymentAmountWon,
        firstPaymentVatAmountWon: offer.firstPaymentVatAmountWon,
        discountAmountWon: offer.discountAmountWon,
        freeMonths: offer.freeMonths,
        freeBenefitAmountWon: offer.freeBenefitAmountWon,
        termsVersion: offer.termsVersion,
        statementVersion: offer.statementVersion,
        statement: offer.statement,
        statementHash: offer.statementHash,
        confirmedAt: kst(Date.now()),
        firstPaymentDeadlineAt: current.policy?.firstPaymentDeadlineAt ?? null,
        withdrawnAt: null,
      };
      store.set({ ...mock, contract, consentedAt: null });
      const subscription = store.subscription();
      // 정액 계약이 생기면 서버는 이전 구매 동의 경로를 닫고 다음 청구액을 계약 월액(정상가)으로 보인다.
      store.setSubscription({
        ...subscription,
        nextChargeAmount: offer.monthlyAmountWon,
        readiness: { ...subscription.readiness, legacyPurchaseConsentAvailable: false },
      });
      return HttpResponse.json(paidPromotionStatus(store, null));
    }),
    http.post(`${path}/consent`, async ({ request }) => {
      const body = await readJson(request);
      const mock = store.get();
      const contract = mock.contract;
      if (body.confirmed !== true || typeof body.contractId !== "string") {
        return errorResponse(400, "INVALID_REQUEST", "요청 값을 확인해 주세요.");
      }
      if (!contract || contract.withdrawnAt) {
        return errorResponse(409, "INVALID_TRANSITION", "동의할 신청이 없습니다.");
      }
      if (contract.contractId !== body.contractId) {
        return errorResponse(404, "RESOURCE_NOT_FOUND", "신청을 찾을 수 없습니다.");
      }
      const current = paidPromotionStatus(store, null);
      if (!mock.enabled && !current.reconsentRequired) {
        return errorResponse(403, "FEATURE_NOT_OPEN", "신청이 열려 있지 않습니다.");
      }
      if (!store.subscription().readiness.hasBillingKey) {
        return errorResponse(402, "PAYMENT_METHOD_REQUIRED", "결제수단이 필요합니다.");
      }
      const renewal = current.schedule?.renewalConsentRecorded === false;
      if (renewal && !current.reconsentRequired) {
        return errorResponse(409, "INVALID_TRANSITION", "전환 동의 기간을 확인해 주세요.");
      }
      if (
        body.statementHash !== current.consent?.statementHash ||
        body.monthlyAmountWon !== contract.monthlyAmountWon ||
        body.firstPaymentAmountWon !== contract.firstPaymentAmountWon
      ) {
        return errorResponse(409, "CONSENT_TERMS_MISMATCH", "조건이 최신과 다릅니다.");
      }
      if (body.termsVersion !== current.consent?.termsVersion) {
        return errorResponse(409, "INVALID_TRANSITION", "약관 버전이 바뀌었습니다.");
      }
      const recorded = kst(Date.now());
      store.set({
        ...mock,
        consentedAt: renewal ? mock.consentedAt : recorded,
        renewalConsentedAt: renewal ? recorded : mock.renewalConsentedAt,
        reconsentRequired: false,
      });
      const subscription = store.subscription();
      store.setSubscription({
        ...subscription,
        readiness: { ...subscription.readiness, hasValidConsent: true },
      });
      return HttpResponse.json(paidPromotionStatus(store, null));
    }),
    http.post(`${path}/withdraw`, async ({ request }) => {
      const body = await readJson(request);
      const mock = store.get();
      const contract = mock.contract;
      if (body.confirmed !== true || typeof body.contractId !== "string") {
        return errorResponse(400, "INVALID_REQUEST", "요청 값을 확인해 주세요.");
      }
      if (!contract || mock.paidAtMs !== null) {
        return errorResponse(409, "INVALID_TRANSITION", "철회할 수 없습니다.");
      }
      if (contract.contractId !== body.contractId) {
        return errorResponse(404, "RESOURCE_NOT_FOUND", "신청을 찾을 수 없습니다.");
      }
      if (mock.verifying) {
        return errorResponse(409, "PAYMENT_VERIFYING", "결제를 확인하고 있습니다.");
      }
      if (!contract.withdrawnAt) {
        store.set({
          ...mock,
          contract: { ...contract, withdrawnAt: kst(Date.now()) },
          consentedAt: null,
        });
        const subscription = store.subscription();
        const { legacyPurchaseConsentAvailable: _closed, ...readiness } = subscription.readiness;
        void _closed;
        // 철회하면 동의도 함께 철회되고 사무소는 기존 결제 경로로 돌아간다.
        store.setSubscription({
          ...subscription,
          readiness: { ...readiness, hasValidConsent: false },
        });
      }
      return HttpResponse.json(paidPromotionStatus(store, null));
    }),
    // 프로모션 계약이 진행 중일 때만 첫 결제를 여기서 처리하고, 아니면 기존 첫 결제 모의 응답으로 넘긴다.
    http.post("/api/subscriptions/first-payment", () => {
      const mock = store.get();
      const contract = mock.contract;
      if (!contract || contract.withdrawnAt || mock.paidAtMs !== null) return undefined;
      const subscription = store.subscription();
      if (subscription.status !== "PRE_PAYMENT") {
        return errorResponse(409, "INVALID_TRANSITION", "지금은 첫 결제를 할 수 없습니다.");
      }
      if (!mock.enabled)
        return errorResponse(403, "FEATURE_NOT_OPEN", "결제가 열려 있지 않습니다.");
      if (mock.verifying) {
        return errorResponse(409, "PAYMENT_VERIFYING", "결제를 확인하고 있습니다.");
      }
      if (!subscription.readiness.hasBillingKey || !mock.consentedAt) {
        return errorResponse(402, "PAYMENT_METHOD_REQUIRED", "카드와 동의가 필요합니다.");
      }
      if (mock.nextPaymentResult === "VERIFYING") {
        const invoiceId = store.allocateInvoiceId();
        store.set({ ...mock, verifying: true });
        store.setSubscription({
          ...subscription,
          latestInvoice: {
            invoiceId,
            status: "VERIFYING",
            nextRetryAt: null,
            lastFailureCategory: null,
          },
        });
        return HttpResponse.json({ status: "PRE_PAYMENT", invoiceId, paymentStatus: "VERIFYING" });
      }
      const invoiceId = store.recordPaidInvoice(contract.firstPaymentAmountWon);
      const nowMs = Date.now();
      const confirmed = schedule(nowMs, contract.freeMonths, true);
      store.set({ ...mock, paidAtMs: nowMs, verifying: false });
      store.setSubscription({
        ...subscription,
        status: "ACTIVE",
        prePaymentSince: null,
        currentPeriodEnd: confirmed.freePeriodEndsAt,
        nextChargeAt: confirmed.normalBillingStartsAt,
        nextChargeAmount: contract.monthlyAmountWon,
        latestInvoice: { invoiceId, status: "PAID", nextRetryAt: null, lastFailureCategory: null },
      });
      store.onActivated();
      return HttpResponse.json({ status: "ACTIVE", invoiceId, paymentStatus: "PAID" });
    }),
  ];
}

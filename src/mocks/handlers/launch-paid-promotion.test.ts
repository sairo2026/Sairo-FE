// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  LaunchPaidPromotionSchema,
  consentBody,
  contractBody,
} from "@/features/billing/api/launch-paid-promotion.api";
import { PublicLaunchOfferResponseSchema } from "@/lib/api/contracts/billing.schema";
import { startMockServer } from "../server";
import {
  MOCK_ACTIVE_CONTEXT,
  getMockAuthContext,
  resetMockAuthState,
  setMockAuthContext,
} from "./auth";
import {
  billingState,
  buildSubscription,
  openMockPaidPromotion,
  resetBillingState,
  setMockLaunchOfferPublished,
} from "./billing";

/** 시험에서 값이 있어야 하는 자리를 확인하고 꺼낸다. */
function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("값이 필요하다");
  return value;
}

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  resetBillingState();
  resetMockAuthState();
  setMockLaunchOfferPublished(false);
});
afterAll(() => stopServer());

const path = "/api/subscriptions/launch-paid-promotion";

async function status(planCode?: string) {
  const response = await fetch(planCode ? `${path}?planCode=${planCode}` : path);
  return LaunchPaidPromotionSchema.parse(await response.json());
}

function post(url: string, body: unknown) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function prePayment(card: boolean) {
  billingState.subscription = buildSubscription({
    status: "PRE_PAYMENT",
    memberCount: 3,
    trialEndsAt: null,
    readiness: { hasValidConsent: false, hasBillingKey: card },
  });
}

describe("출시 유료 프로모션 모의 서버", () => {
  it("기본은 서버 기본값처럼 꺼져 있고 공개 응답에도 키가 없다", async () => {
    const current = await status();
    expect(current).toMatchObject({
      enabled: false,
      state: "NOT_AVAILABLE",
      unavailableReason: "FEATURE_OFF",
    });
    setMockLaunchOfferPublished(true);
    const offer = await (await fetch("/api/public/launch-offer")).json();
    expect("launchPaidPromotion" in offer).toBe(false);
    const contract = await post(`${path}/contract`, { planCode: "PRO", confirmed: true });
    expect(contract.status).toBe(403);
    expect((await contract.json()).code).toBe("FEATURE_NOT_OPEN");
  });

  it("켜면 공개 응답에 서버 계산 금액을 싣고 옛 일반 무료 필드는 비운다", async () => {
    setMockLaunchOfferPublished(true);
    openMockPaidPromotion();
    const offer = PublicLaunchOfferResponseSchema.parse(
      await (await fetch("/api/public/launch-offer")).json(),
    );
    expect(offer.plannedGeneralPromotion).toBeNull();
    expect(offer.launchPaidPromotion).toMatchObject({ status: "OPEN", applicationOpen: true });
    expect(
      offer.launchPaidPromotion?.plans.map((plan) => [plan.planCode, plan.firstPaymentAmountWon]),
    ).toEqual([
      ["PERSONAL", 19500],
      ["PRO", 29500],
      ["BUSINESS", 39500],
    ]);
  });

  it("계약→카드→동의→첫 결제가 서버 순서대로 이어지고 결제 뒤 할인 결제 기간이 된다", async () => {
    prePayment(false);
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, accessCondition: "VERIFIED_UNPAID" });
    openMockPaidPromotion();
    const eligible = await status("PRO");
    expect(eligible.state).toBe("ELIGIBLE");
    expect(eligible.schedule?.confirmed).toBe(false);
    const offer = must(eligible.offer);

    const mismatch = await post(`${path}/contract`, {
      ...contractBody(offer, { confirmed: true }),
      firstPaymentAmountWon: 1,
    });
    expect((await mismatch.json()).code).toBe("CONSENT_TERMS_MISMATCH");

    const contracted = LaunchPaidPromotionSchema.parse(
      await (await post(`${path}/contract`, contractBody(offer, { confirmed: true }))).json(),
    );
    expect(contracted.state).toBe("CARD_REQUIRED");
    expect(billingState.subscription.readiness.legacyPurchaseConsentAvailable).toBe(false);

    const noCard = await post(
      `${path}/consent`,
      consentBody(must(contracted.contract), must(contracted.consent), { confirmed: true }),
    );
    expect(noCard.status).toBe(402);

    billingState.subscription = {
      ...billingState.subscription,
      readiness: { ...billingState.subscription.readiness, hasBillingKey: true },
    };
    expect((await status()).state).toBe("READY_FOR_CONSENT");
    const consented = LaunchPaidPromotionSchema.parse(
      await (
        await post(
          `${path}/consent`,
          consentBody(must(contracted.contract), must(contracted.consent), { confirmed: true }),
        )
      ).json(),
    );
    expect(consented.state).toBe("READY_FOR_FIRST_PAYMENT");

    const paid = await (await post("/api/subscriptions/first-payment", {})).json();
    expect(paid).toMatchObject({ status: "ACTIVE", paymentStatus: "PAID" });
    const after = await status();
    expect(after.state).toBe("PAID_PERIOD");
    expect(after.schedule?.confirmed).toBe(true);
    expect(billingState.subscription.nextChargeAt).toBe(after.schedule?.normalBillingStartsAt);
    expect(billingState.subscription.nextChargeAmount).toBe(offer.monthlyAmountWon);
    expect(getMockAuthContext()?.accessCondition).toBe("ACTIVE");

    const late = await post(`${path}/withdraw`, {
      contractId: must(contracted.contract).contractId,
      confirmed: true,
    });
    expect((await late.json()).code).toBe("INVALID_TRANSITION");
  });

  it("첫 결제 전에는 철회할 수 있고 철회 뒤에는 WITHDRAWN으로 답한다", async () => {
    prePayment(true);
    openMockPaidPromotion();
    const offer = must((await status("PRO")).offer);
    const contracted = LaunchPaidPromotionSchema.parse(
      await (await post(`${path}/contract`, contractBody(offer, { confirmed: true }))).json(),
    );
    const withdrawn = LaunchPaidPromotionSchema.parse(
      await (
        await post(`${path}/withdraw`, {
          contractId: must(contracted.contract).contractId,
          confirmed: true,
        })
      ).json(),
    );
    expect(withdrawn).toMatchObject({ state: "NOT_AVAILABLE", unavailableReason: "WITHDRAWN" });
    expect(withdrawn.contract?.withdrawnAt).toBeTruthy();
  });

  it("프로모션 계약이 없으면 첫 결제는 기존 모의 응답을 그대로 쓴다", async () => {
    billingState.subscription = buildSubscription({ status: "TRIAL" });
    const response = await post("/api/subscriptions/first-payment", {});
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("INVALID_TRANSITION");
  });
});

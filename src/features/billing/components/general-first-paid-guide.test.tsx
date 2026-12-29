// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import {
  MOCK_LAUNCH_OFFER,
  billingState,
  buildSubscription,
  resetBillingState,
} from "@/mocks/handlers/billing";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { launchPaidPromotionKeys } from "../api/launch-paid-promotion.api";
import { describeGeneralFirstPaid } from "../model/general-first-paid";
import { BillingPlansScreen } from "./billing-plans-screen";
import { CardRegistrationNotice } from "./card-registration-notice";
import { SubscriptionScreen } from "./subscription-screen";

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetBillingState();
  window.sessionStorage.clear();
});
afterAll(() => stop());

const blocked = (reason: string, nextAction: string) => ({
  available: false,
  firstPaymentReady: false,
  reason,
  nextAction,
});
const step = (reason: string, nextAction: string) => ({
  ...blocked(reason, nextAction),
  available: true,
});

/** 서버가 답하는 정상 요금 첫 결제 단계. 값을 바꾸면 다음 조회부터 바뀐다. */
function serveStatus(initial: unknown) {
  const state = { current: initial, reads: 0 };
  server.use(
    http.get("/api/subscriptions/flat-rate-contract", () => {
      state.reads += 1;
      return HttpResponse.json({
        enabled: true,
        contract: null,
        offer: null,
        chargeEnabled: false,
        ...(state.current ? { generalFirstPaid: state.current } : {}),
      });
    }),
  );
  return state;
}

function promotion(state: "ELIGIBLE" | "NOT_AVAILABLE", unavailableReason: string | null = null) {
  return {
    enabled: true,
    state,
    unavailableReason,
    cardReady: false,
    reconsentRequired: false,
    firstPaymentRequiresExplicitAction: true,
  };
}

function prePayment() {
  billingState.subscription = buildSubscription({
    status: "PRE_PAYMENT",
    readiness: {
      hasBillingKey: false,
      hasValidConsent: false,
      legacyPurchaseConsentAvailable: false,
    },
  });
}

describe("정상 요금 첫 결제 안내", () => {
  it("서버가 알려 준 모든 이유를 안내하거나 다른 카드에 맡기고, 모르는 이유는 문의로 안내한다", () => {
    const handled = [
      "PAYMENT_VERIFYING",
      "PROMOTION_CONTRACT_ACTIVE",
      "OTHER_BENEFIT",
      "ALREADY_PAID",
    ];
    for (const reason of handled) {
      expect(describeGeneralFirstPaid(blocked(reason, "NONE"))).toBeNull();
    }
    const unknown = describeGeneralFirstPaid(blocked("SOMETHING_NEW", "SOMETHING"));
    expect(unknown?.link?.href).toBe("/support");
    for (const reason of [
      "QUOTE_REQUIRED",
      "CONTRACT_REQUIRED",
      "CARD_REQUIRED",
      "CONSENT_REQUIRED",
      "PROMOTION_AVAILABLE",
      "OFFICE_NOT_OPENED",
      "BASIS_NOT_PUBLISHED",
      "REGISTRATION_NOT_VERIFIED",
      "ELIGIBILITY_UNDER_REVIEW",
      "PREVIOUS_PURCHASE_RECORD",
      "SUBSCRIPTION_NOT_ELIGIBLE",
    ]) {
      const guide = describeGeneralFirstPaid(blocked(reason, "NONE"));
      expect(guide, reason).not.toBeNull();
      expect(guide?.title, reason).not.toBe(unknown?.title);
      expect(guide?.link, reason).toBeDefined();
    }
    expect(
      describeGeneralFirstPaid({
        available: true,
        firstPaymentReady: true,
        reason: null,
        nextAction: "PAY",
      })?.title,
    ).toBe("첫 결제를 할 수 있습니다");
    expect(describeGeneralFirstPaid(undefined)).toBeNull();
  });

  it("아직 열리지 않은 사무소는 이유를 보고, 열리면 같은 화면에서 이어서 진행한다", async () => {
    prePayment();
    const status = serveStatus(blocked("OFFICE_NOT_OPENED", "WAIT_FOR_OPENING"));
    const user = userEvent.setup();
    renderOffice(<SubscriptionScreen />, { role: "OWNER" });
    expect(await screen.findByText("아직 결제를 시작할 수 없습니다")).not.toBeNull();
    expect(screen.getByText(/지금까지 결제된 금액은 없습니다/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "결제 시작 시점 문의하기" }).getAttribute("href")).toBe(
      "/support",
    );
    expect(screen.queryByText(/아직 확정한 요금제가 없어/)).toBeNull();
    const pay = screen.queryByRole("button", { name: "지금 결제" });
    expect(pay === null || (pay as HTMLButtonElement).disabled).toBe(true);

    status.current = step("QUOTE_REQUIRED", "CREATE_QUOTE");
    await user.click(screen.getByRole("button", { name: "다시 확인" }));
    expect(await screen.findByText("요금제를 골라 주세요")).not.toBeNull();
    expect(screen.getByRole("link", { name: "요금제 고르기" }).getAttribute("href")).toBe(
      "/billing/plans",
    );
  });

  it("출시 프로모션을 신청할 수 있는 동안에는 묻지 않고, 마감되면 서버에서 새로 읽어 정상 요금으로 잇는다", async () => {
    prePayment();
    const status = serveStatus(step("QUOTE_REQUIRED", "CREATE_QUOTE"));
    let current = promotion("ELIGIBLE");
    server.use(
      http.get("/api/subscriptions/launch-paid-promotion", () => HttpResponse.json(current)),
    );
    const { queryClient } = renderOffice(<SubscriptionScreen />, { role: "OWNER" });
    expect(await screen.findByRole("heading", { name: "출시 프로모션" })).not.toBeNull();
    expect(status.reads).toBe(0);
    expect(screen.queryByText("요금제를 골라 주세요")).toBeNull();

    current = promotion("NOT_AVAILABLE", "APPLICATION_CLOSED");
    await queryClient.invalidateQueries({ queryKey: launchPaidPromotionKeys.all });
    expect(await screen.findByText("요금제를 골라 주세요")).not.toBeNull();
    expect(status.reads).toBe(1);
  });

  it("값을 주지 않는 이전 서버에서는 기존 결제 안내를 그대로 보인다", async () => {
    prePayment();
    serveStatus(null);
    renderOffice(<SubscriptionScreen />, { role: "OWNER" });
    expect(await screen.findByText(/아직 확정한 요금제가 없어/)).not.toBeNull();
    expect(screen.queryByText("요금제를 골라 주세요")).toBeNull();
  });

  it("카드 등록 화면은 이 사무소에 결제가 열렸으면 구매가 닫혔다고 말하지 않는다", async () => {
    const status = serveStatus(step("CARD_REQUIRED", "REGISTER_CARD"));
    const { unmount } = renderOffice(<CardRegistrationNotice />, { role: "OWNER" });
    await waitFor(() => expect(status.reads).toBe(1));
    await waitFor(() => expect(screen.queryByText(/일반 신규/)).toBeNull());
    unmount();
    serveStatus(blocked("OFFICE_NOT_OPENED", "WAIT_FOR_OPENING"));
    renderOffice(<CardRegistrationNotice />, { role: "OWNER" });
    expect(await screen.findByText(/일반 신규 유료 구매는 아직 열리지 않았습니다/)).not.toBeNull();
  });
});

describe("사무소별로 열린 견적", () => {
  const quote = {
    quoteId: "018d7680-8fa2-7af1-8b91-d96dca04eff1",
    planCode: "PRO",
    priceRevision: 1,
    memberLimit: 3,
    occupiedSeats: 2,
    displayedMonthlyAmountWon: 59000,
    vatIncluded: true,
    totalAmountWon: 59000,
    vatAmountWon: 5364,
    termsVersion: "TEST-V1",
    termsContentHash: "a".repeat(64),
    termsUrl: "/legal/subscription-terms",
    expiresAt: "2099-01-07T14:30:00+09:00",
    acceptedAt: null,
    acceptanceEnabled: true,
    chargeEnabled: false,
  };
  function serveQuote(acceptanceEnabled: boolean) {
    server.use(
      // 전체 공개 스위치는 꺼져 있다. 수락 여부는 견적에 실린 사무소별 값만 따른다.
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({ ...MOCK_LAUNCH_OFFER, quoteAcceptanceEnabled: false }),
      ),
      http.get("/api/subscriptions/launch-paid-promotion", () =>
        HttpResponse.json(promotion("NOT_AVAILABLE", "APPLICATION_CLOSED")),
      ),
      http.post("/api/subscriptions/flat-rate-quotes", () =>
        HttpResponse.json({ ...quote, acceptanceEnabled }, { status: 201 }),
      ),
    );
  }

  it("전체 공개가 꺼져 있어도 이 사무소에 열린 견적은 수락하고, 거절되면 서버가 준 이유를 보인다", async () => {
    serveStatus(step("QUOTE_REQUIRED", "CREATE_QUOTE"));
    serveQuote(true);
    server.use(
      http.post(`/api/subscriptions/flat-rate-quotes/${quote.quoteId}/accept`, () =>
        HttpResponse.json(
          {
            code: "FEATURE_NOT_OPEN",
            message: "x",
            traceId: "t",
            reason: "OFFICE_NOT_OPENED",
            nextAction: "WAIT_FOR_OPENING",
          },
          { status: 409 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<BillingPlansScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "프로 견적 보기" }));
    await user.click(await screen.findByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "견적 수락 기록" }));
    expect(await screen.findByText(/정상 요금 결제가 아직 열리지 않았습니다/)).not.toBeNull();
  });

  it("열리지 않은 사무소의 견적은 금액만 보이고 수락할 수 없다고 알린다", async () => {
    serveStatus(blocked("OFFICE_NOT_OPENED", "WAIT_FOR_OPENING"));
    serveQuote(false);
    const user = userEvent.setup();
    renderOffice(<BillingPlansScreen />, { role: "OWNER" });
    expect(await screen.findByText("아직 결제를 시작할 수 없습니다")).not.toBeNull();
    await user.click(await screen.findByRole("button", { name: "프로 견적 보기" }));
    expect(await screen.findByText(/지금은 수락할 수 없습니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "견적 수락 기록" })).toBeNull();
  });

  it("계약 진행 상태를 읽지 못하면 다시 확인할 수 있다", async () => {
    serveQuote(true);
    server.use(
      http.get("/api/subscriptions/flat-rate-contract", () =>
        errorResponse(500, "INTERNAL_ERROR", "x"),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<BillingPlansScreen />, { role: "OWNER" });
    expect(await screen.findByText(/계약 진행 상태를 불러오지 못했습니다/)).not.toBeNull();
    serveStatus(step("QUOTE_REQUIRED", "CREATE_QUOTE"));
    await user.click(screen.getByRole("button", { name: "다시 확인" }));
    expect(await screen.findByText("요금제를 골라 주세요")).not.toBeNull();
  });
});

// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import {
  MOCK_LAUNCH_OFFER,
  billingState,
  buildSubscription,
  openMockPaidPromotion,
  resetBillingState,
  setMockPaidPromotion,
} from "@/mocks/handlers/billing";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { flatRatePaidConversionKey } from "../api/flat-rate-paid-conversion.api";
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

const closedCopy = /지금은 새 요금제를 신청하거나 결제할 수 없습니다/;

/** 전체 공개 응답의 견적 접수 여부. 이전 서버에서는 이 값이 닫혀 있으면 견적을 수락할 수 없다. */
function serveOffer(quoteAcceptanceEnabled: boolean) {
  server.use(
    http.get("/api/public/launch-offer", () =>
      HttpResponse.json({ ...MOCK_LAUNCH_OFFER, quoteAcceptanceEnabled }),
    ),
  );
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
    ]) {
      const guide = describeGeneralFirstPaid(step(reason, "NEXT"));
      expect(guide?.link, reason).toBeDefined();
      expect(guide?.title, reason).not.toBe(unknown?.title);
    }
    for (const reason of [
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
    expect(screen.getByText(/이 단계에서 새로 결제되는 금액은 없습니다/)).not.toBeNull();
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

  it("신청 마감 시각이 지나면 새로고침하지 않아도 정상 요금 단계로 바뀐다", async () => {
    prePayment();
    serveStatus(step("QUOTE_REQUIRED", "CREATE_QUOTE"));
    // 서버가 주는 마감 시각은 초 단위다.
    const endsAt = Math.ceil(Date.now() / 1000) * 1000 + 1_000;
    openMockPaidPromotion(Date.now(), { applicationEndsAtMs: endsAt });
    server.use(
      http.get("/api/subscriptions/launch-paid-promotion", () => {
        if (Date.now() >= endsAt) setMockPaidPromotion({ policyStatus: "CLOSED" });
        return undefined;
      }),
    );
    renderOffice(<SubscriptionScreen />, { role: "OWNER" });
    expect(await screen.findByRole("heading", { name: "출시 프로모션" })).not.toBeNull();
    expect(screen.queryByText("요금제를 골라 주세요")).toBeNull();
    expect(
      await screen.findByText("요금제를 골라 주세요", undefined, { timeout: 4_500 }),
    ).not.toBeNull();
    expect(screen.queryByRole("heading", { name: "출시 프로모션" })).toBeNull();
  });

  it("동의 단계에서는 동의 카드를 보이고, 그 카드를 읽지 못하면 없는 단추 대신 다시 확인하게 한다", async () => {
    prePayment();
    serveStatus(step("CONSENT_REQUIRED", "GIVE_CONSENT"));
    let conversion: "ready" | "failed" | "unavailable" = "ready";
    server.use(
      http.get("/api/subscriptions/flat-rate-paid-conversion", () =>
        conversion === "failed"
          ? errorResponse(500, "INTERNAL_ERROR", "x")
          : HttpResponse.json({
              enabled: true,
              state: conversion === "ready" ? "READY_FOR_CONSENT" : "NOT_AVAILABLE",
              contractId: conversion === "ready" ? "018d7680-8fa2-7af1-8b91-d96dca04ef02" : null,
              contractKind: "GENERAL_FIRST_PAID",
              priceRevision: 1,
              planCode: "PRO",
              planName: "프로",
              memberLimit: 3,
              monthlyAmountWon: 59000,
              vatAmountWon: 5364,
              vatIncluded: true,
              termsVersion: "TEST-V1",
              termsContentHash: "a".repeat(64),
              cardReady: true,
              cardRegisteredAt: "2027-01-01T09:00:00+09:00",
              statement: "서버 동의 문구",
              statementHash: "b".repeat(64),
              statementVersion: "FLAT_RATE_PAID_CONVERSION_V2",
              checkItems: [{ code: "PAY_V2", text: "결제 조건 확인", sha256: "1".repeat(64) }],
              firstPaymentAvailable: false,
              firstPaymentRequiresExplicitAction: true,
            }),
      ),
    );
    const { queryClient } = renderOffice(<SubscriptionScreen />, { role: "OWNER" });
    expect(await screen.findByText("서버 동의 문구")).not.toBeNull();
    expect(screen.queryByText("결제 동의가 필요합니다")).toBeNull();
    for (const next of ["failed", "unavailable"] as const) {
      conversion = next;
      queryClient.removeQueries({ queryKey: flatRatePaidConversionKey });
      cleanup();
      renderOffice(<SubscriptionScreen />, { role: "OWNER", queryClient });
      expect(
        await screen.findByText(
          next === "failed" ? /결제 조건을 불러오지 못해/ : /결제 금액을 확인할 수 없어/,
        ),
      ).not.toBeNull();
      expect(screen.getByRole("button", { name: "결제 조건 다시 확인" })).not.toBeNull();
      expect(screen.queryByText("결제 동의가 필요합니다")).toBeNull();
      expect(screen.queryByText(/아직 확정한 요금제가 없어/)).toBeNull();
    }
  });

  it("값을 주지 않는 이전 서버에서는 접수가 열려 있으면 기존 결제 안내를 그대로 보인다", async () => {
    prePayment();
    serveStatus(null);
    serveOffer(true);
    renderOffice(<SubscriptionScreen />, { role: "OWNER" });
    expect(await screen.findByText(/아직 확정한 요금제가 없어/)).not.toBeNull();
    expect(screen.queryByText("요금제를 골라 주세요")).toBeNull();
  });

  it("이전 서버에서 신청이 모두 끝났으면 바로 알리고, 정책이 다시 열리면 신청 화면으로 바뀐다", async () => {
    prePayment();
    serveStatus(null);
    serveOffer(false);
    let current = promotion("NOT_AVAILABLE", "APPLICATION_CLOSED");
    server.use(
      http.get("/api/subscriptions/launch-paid-promotion", () => HttpResponse.json(current)),
    );
    const user = userEvent.setup();
    renderOffice(<SubscriptionScreen />, { role: "OWNER" });
    expect(await screen.findByText(closedCopy)).not.toBeNull();
    expect(screen.queryByText(/아직 확정한 요금제가 없어/)).toBeNull();
    expect(screen.getByRole("button", { name: "지금 결제" })).toHaveProperty("disabled", true);
    // 대표가 새 정책을 승인하면 화면 배포 없이 서버 응답만으로 열린다.
    current = promotion("ELIGIBLE");
    await user.click(screen.getByRole("button", { name: "신청 가능 여부 다시 확인" }));
    expect(await screen.findByText(/지금 출시 프로모션을 신청할 수 있습니다/)).not.toBeNull();
    expect(screen.queryByText(closedCopy)).toBeNull();
  });

  it("신청이 끝났어도 새 서버가 사무소 상태를 주면 그 안내만 보인다", async () => {
    prePayment();
    serveStatus(step("QUOTE_REQUIRED", "CREATE_QUOTE"));
    serveOffer(false);
    renderOffice(<SubscriptionScreen />, { role: "OWNER" });
    expect(await screen.findByText("요금제를 골라 주세요")).not.toBeNull();
    expect(screen.queryByText(closedCopy)).toBeNull();
  });

  it.each([
    ["사무소 상태", "/api/subscriptions/flat-rate-contract"],
    ["프로모션", "/api/subscriptions/launch-paid-promotion"],
    ["공개 요금", "/api/public/launch-offer"],
  ])("%s 조회가 실패하거나 끝나지 않으면 신청이 끝났다고 단정하지 않는다", async (_, path) => {
    for (const answer of ["failed", "pending"] as const) {
      prePayment();
      serveStatus(null);
      serveOffer(false);
      let reads = 0;
      server.use(
        http.get(path, async () => {
          reads += 1;
          if (answer === "pending") await delay("infinite");
          return errorResponse(503, "SERVICE_UNAVAILABLE", "응답 실패");
        }),
      );
      const { queryClient, unmount } = renderOffice(<SubscriptionScreen />, { role: "OWNER" });
      await screen.findByText("구독 현황");
      await waitFor(() => expect(reads).toBeGreaterThan(0));
      await waitFor(() => expect(queryClient.isFetching()).toBe(answer === "pending" ? 1 : 0));
      expect(screen.queryByText(closedCopy), answer).toBeNull();
      unmount();
      queryClient.clear();
      server.resetHandlers();
    }
  });

  it.each(["ACTIVE", "PAST_DUE_GRACE", "PAST_DUE_RESTRICTED"] as const)(
    "이미 결제한 사무소(%s)의 갱신·재결제 화면에는 신청이 끝났다는 안내를 보이지 않는다",
    async (status) => {
      billingState.subscription = buildSubscription({
        status,
        ...(status === "ACTIVE" ? {} : { outstandingAmount: 59000, canRetryPayment: true }),
      });
      serveStatus(null);
      serveOffer(false);
      const { queryClient } = renderOffice(<SubscriptionScreen />, { role: "OWNER" });
      await screen.findByText("구독 현황");
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      expect(screen.queryByText(closedCopy)).toBeNull();
    },
  );

  it("카드 등록 화면은 이 사무소에 결제가 열렸으면 구매가 닫혔다고 말하지 않는다", async () => {
    const status = serveStatus(step("CARD_REQUIRED", "REGISTER_CARD"));
    const { unmount, queryClient } = renderOffice(<CardRegistrationNotice />, { role: "OWNER" });
    await waitFor(() => {
      expect(status.reads).toBe(1);
      expect(queryClient.isFetching()).toBe(0);
    });
    expect(screen.queryByText(/일반 신규/)).toBeNull();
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
    expect(await screen.findByText(/아직 확인 중이라 결제를 시작하기 전입니다/)).not.toBeNull();
  });

  it("사무소별 상태를 주지 않는 이전 서버에서는 전체 공개가 꺼져 있으면 수락을 받지 않는다", async () => {
    serveStatus(null);
    serveQuote(true);
    const user = userEvent.setup();
    renderOffice(<BillingPlansScreen />, { role: "OWNER" });
    // 견적을 받아 보기 전에 지금 신청할 수 없다는 것을 먼저 알린다.
    expect(await screen.findByText(/지금은 새 요금제를 신청할 수 없습니다/)).not.toBeNull();
    await user.click(await screen.findByRole("button", { name: "프로 견적 보기" }));
    expect(await screen.findByText(/지금은 수락할 수 없습니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "견적 수락 기록" })).toBeNull();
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

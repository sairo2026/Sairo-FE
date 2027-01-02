// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import { billingState, buildSubscription, resetBillingState } from "@/mocks/handlers/billing";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import type { GeneralFirstPaid } from "../api/flat-rate-contract.api";
import { SubscriptionScreen } from "./subscription-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/billing",
}));

let stopServer: () => void;
let step: GeneralFirstPaid;
let rate: Record<string, unknown>;
let sent: unknown[];
const PAY = { available: true, firstPaymentReady: true, reason: null, nextAction: "PAY" };
const CONTRACT_ID = "11111111-1111-4111-8111-111111111111";
const READY = { hasBillingKey: true, hasValidConsent: true, cardRegistrationAvailable: true };
const card = {
  cardIssuer: null,
  cardLast4: "1234",
  registeredAt: "2099-01-01T00:00:00+09:00",
};

beforeAll(() => {
  stopServer = startMockServer();
});
beforeEach(() => {
  step = PAY;
  rate = { enabled: false, state: "NOT_AVAILABLE", contractId: null, monthlyAmountWon: 0 };
  sent = [];
  server.use(
    http.get("/api/subscriptions/flat-rate-contract", () =>
      HttpResponse.json({
        enabled: true,
        contract: null,
        offer: null,
        chargeEnabled: false,
        generalFirstPaid: step,
      }),
    ),
    http.get("/api/subscriptions/flat-rate-paid-conversion", () =>
      HttpResponse.json({
        planCode: "PRO",
        planName: "프로",
        memberLimit: 5,
        vatAmountWon: 5364,
        vatIncluded: true,
        termsVersion: null,
        cardReady: true,
        firstPaymentAvailable: false,
        firstPaymentRequiresExplicitAction: true,
        contractKind: "GENERAL_FIRST_PAID",
        ...rate,
      }),
    ),
  );
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetBillingState();
});
afterAll(() => stopServer());

function end(partial: Parameters<typeof buildSubscription>[0] = {}) {
  billingState.subscription = buildSubscription({
    status: "ENDED",
    isInReturnPeriod: true,
    returnPeriodEndsAt: "2099-03-31T00:00:00+09:00",
    readiness: READY,
    // 끝나기 전에 낸 마지막 청구서가 남아 있다.
    latestInvoice: { invoiceId: 40, status: "PAID" },
    ...partial,
  });
}
const consented = () => {
  rate = {
    enabled: true,
    state: "CONSENTED",
    contractId: CONTRACT_ID,
    priceRevision: 7,
    monthlyAmountWon: 59000,
    firstPaymentAvailable: true,
    statement: "합성 동의 문구",
  };
};
const show = () => renderOffice(<SubscriptionScreen />, { role: "OWNER" });
const title = () => screen.findByRole("heading", { name: "다시 구독하기" });

describe("끝난 구독을 새 계약으로 다시 시작하기", () => {
  it.each([
    ["QUOTE_REQUIRED", "요금제 고르기", "/billing/plans"],
    ["CONTRACT_REQUIRED", "계약 내용 확인하기", "/billing/plans"],
    ["CARD_REQUIRED", "카드 등록하기", "/billing/card"],
  ])("%s 단계에서 할 일을 잇고 예전 결제 길은 보이지 않는다", async (reason, link, href) => {
    step = { available: true, firstPaymentReady: false, reason, nextAction: null };
    end({ canRetryPayment: false, outstandingAmount: 59000 });
    show();
    await title();
    expect(screen.getByRole("link", { name: link }).getAttribute("href")).toBe(href);
    expect(screen.getByText(/전에 받은 할인이나 무료 기간은 이어지지 않습니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "다시 구독하기" })).toBeNull();
    expect(screen.queryByRole("link", { name: "재구독 조건 문의하기" })).toBeNull();
    expect(screen.queryByRole("button", { name: "지금 결제" })).toBeNull();
  });

  it("동의할 차례면 아래 동의 카드를 보이고, 예전 계약의 동의가 닫혔어도 막지 않는다", async () => {
    step = { available: true, firstPaymentReady: false, reason: "CONSENT_REQUIRED" };
    rate = {
      enabled: true,
      state: "READY_FOR_CONSENT",
      contractId: CONTRACT_ID,
      priceRevision: 7,
      monthlyAmountWon: 59000,
      statement: "합성 동의 문구",
      statementHash: "a".repeat(64),
      termsVersion: "2026-12",
      termsContentHash: "b".repeat(64),
      cardRegisteredAt: card.registeredAt,
    };
    end({ readiness: { ...READY, retryBlockedReason: "CONSENT_NOT_RENEWABLE" } });
    show();
    await title();
    expect(await screen.findByText("합성 동의 문구")).not.toBeNull();
    expect(screen.queryByText(/이 화면에서 다시 결제할 수 없습니다/)).toBeNull();
  });

  it("금액을 확인한 뒤 새 계약의 값으로 한 번 결제하고 이용 중으로 바뀐다", async () => {
    consented();
    end({ paymentMethod: card });
    server.use(
      http.post("/api/subscriptions/first-payment", async ({ request }) => {
        sent.push(await request.json());
        billingState.subscription = buildSubscription({
          status: "ACTIVE",
          currentPeriodEnd: "2099-04-01T00:00:00+09:00",
          latestInvoice: { invoiceId: 41, status: "PAID" },
        });
        return HttpResponse.json({ status: "ACTIVE", invoiceId: 41, paymentStatus: "PAID" });
      }),
    );
    const user = userEvent.setup();
    show();
    const pay = await screen.findByRole("button", { name: "지금 결제" });
    await waitFor(() => expect(pay).toHaveProperty("disabled", false));
    await user.click(pay);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("59,000원");
    expect(sent).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "결제하기" }));
    await waitFor(() =>
      expect(sent).toEqual([
        { contractId: CONTRACT_ID, expectedPriceRevision: 7, expectedAmountWon: 59000 },
      ]),
    );
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "다시 구독하기" })).toBeNull(),
    );
  });

  it("결과를 모르면 예전 결제 완료 청구서를 이번 결제로 여기지 않고 다시 결제하지 못하게 한다", async () => {
    consented();
    end({ paymentMethod: card });
    server.use(
      http.post("/api/subscriptions/first-payment", () => {
        sent.push(1);
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    show();
    const pay = await screen.findByRole("button", { name: "지금 결제" });
    await waitFor(() => expect(pay).toHaveProperty("disabled", false));
    await user.click(pay);
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
    );
    expect(await screen.findByText(/앞선 결제 결과를 확인하고 있습니다/)).not.toBeNull();
    await user.click(await screen.findByRole("button", { name: "결제 결과 다시 확인" }));
    expect(screen.queryByRole("button", { name: "지금 결제" })).toBeNull();
    expect(screen.queryByText(/결제 완료를 확인했습니다|청구서는 결제 완료이지만/)).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it("카드가 거절되면 이유를 알리고 다시 결제할 수 있다", async () => {
    consented();
    end({ paymentMethod: card });
    server.use(
      http.post("/api/subscriptions/first-payment", () => {
        billingState.subscription = {
          ...billingState.subscription,
          latestInvoice: { invoiceId: 41, status: "FAILED" },
          outstandingAmount: 59000,
        };
        return errorResponse(402, "PAYMENT_FAILED", "결제가 승인되지 않았습니다.");
      }),
    );
    const user = userEvent.setup();
    show();
    const pay = await screen.findByRole("button", { name: "지금 결제" });
    await waitFor(() => expect(pay).toHaveProperty("disabled", false));
    await user.click(pay);
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
    );
    expect(await screen.findByRole("alert")).not.toBeNull();
    const again = await screen.findByRole("button", { name: "지금 결제" });
    await waitFor(() => expect(again).toHaveProperty("disabled", false));
  });

  it.each([
    ["PAYMENT_VERIFYING", /앞선 결제 결과를 확인하고 있습니다/],
    ["ELIGIBILITY_UNDER_REVIEW", /재구독 전에 확인할 내용이 있습니다/],
  ])("%s이면 결제 단추 없이 까닭을 알린다", async (reason, text) => {
    step = { available: false, firstPaymentReady: false, reason, nextAction: null };
    consented();
    end();
    show();
    await title();
    expect(screen.getByText(text)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "지금 결제" })).toBeNull();
  });

  it.each(["SUBSCRIPTION_NOT_ELIGIBLE", "PROMOTION_CONTRACT_ACTIVE"])(
    "서버가 열지 않은 사무소(%s)에는 보이지 않고 지금 안내를 그대로 둔다",
    async (reason) => {
      step = { available: false, firstPaymentReady: false, reason, nextAction: null };
      end();
      const { queryClient } = show();
      await screen.findByText(/다시 이용하기 전에 결제 준비 상태와 이용 조건을 확인해 주세요/);
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      expect(screen.queryByRole("heading", { name: "다시 구독하기" })).toBeNull();
    },
  );
});

describe("청구서가 만들어지지 않은 미납 결제", () => {
  const overdue = (retry: Record<string, unknown>) => {
    billingState.subscription = buildSubscription({
      status: "PAST_DUE_GRACE",
      currentPeriodEnd: "2099-02-26T15:00:00Z",
      canRetryPayment: true,
      readiness: READY,
      latestInvoice: { invoiceId: 40, status: "PAID" },
      retryPeriod: {
        startsAt: "2099-02-26T15:00:00Z",
        endsAt: "2099-03-26T15:00:00Z",
        nextChargeAt: "2099-03-26T15:00:00Z",
        ...retry,
      },
    });
  };

  it("보인 금액과 한국 날짜의 시작일을 보내고 청구서 번호는 보내지 않는다", async () => {
    overdue({ invoiceId: null, amount: 39900 });
    server.use(
      http.post("/api/subscriptions/retry-payment/confirmed", async ({ request }) => {
        sent.push(await request.json());
        return errorResponse(409, "QUOTE_SUPERSEDED", "조건 변경");
      }),
    );
    const user = userEvent.setup();
    show();
    expect(await screen.findByText(/결제할 금액은 39,900원입니다/)).not.toBeNull();
    const pay = screen.getByRole("button", { name: "지금 재결제" });
    await waitFor(() => expect(pay).toHaveProperty("disabled", false));
    await user.click(pay);
    await waitFor(() => expect(sent).toEqual([{ amount: 39900, startsOn: "2099-02-27" }]));
    // 아무것도 바뀌지 않은 거절이라 최신 조건을 보고 다시 결제할 수 있다.
    expect(await screen.findByText(/결제 조건이 바뀌어 결제가 진행되지 않았습니다/)).not.toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "지금 재결제" })).toHaveProperty("disabled", false),
    );
  });

  it.each([{}, { invoiceId: null, amount: null }])(
    "서버가 결제를 열지 않았으면(%o) 누르면 거절될 단추 대신 문의 안내를 둔다",
    async (retry) => {
      overdue(retry);
      show();
      expect(
        await screen.findByRole("link", { name: "다시 결제하는 방법 문의하기" }),
      ).not.toBeNull();
      expect(screen.queryByRole("button", { name: "지금 재결제" })).toBeNull();
    },
  );
});

// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import {
  billingState,
  buildInvoiceItem,
  invoiceDetail,
  buildSubscription,
  resetBillingState,
  MOCK_LAUNCH_OFFER,
  openMockPaidPromotion,
} from "@/mocks/handlers/billing";
import { server, startMockServer } from "@/mocks/server";
import { formatSeoulDate } from "@/shared/lib/format";
import { renderOffice } from "@/shared/testing/office-render";
import { launchPaidPromotionKeys } from "../api/launch-paid-promotion.api";
import { authContextQueryKey } from "@/shared/session/auth-context-key";
import {
  PAYMENT_REQUEST_TIMEOUT_MS,
  registerBillingKey,
  requestFirstPayment,
  requestConfirmedRetryPayment,
} from "../api/billing.api";
import { flatRatePaidConversionKey } from "../api/flat-rate-paid-conversion.api";
import { billingKeys, subscriptionRefetchInterval } from "../hooks/billing-queries";
import { BillingPlansScreen } from "./billing-plans-screen";
import { SubscriptionScreen, trialReminder } from "./subscription-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/billing",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  server.resetHandlers();
  resetBillingState();
});

afterAll(() => stopServer());

function show(queryClient?: QueryClient) {
  return renderOffice(<SubscriptionScreen />, { role: "OWNER", queryClient });
}

/** 변경 요청의 자동 재시도가 켜진 클라이언트. 결제 mutation이 스스로 재시도를 끄는지 확인하는 데 쓴다. */
function retryingClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, networkMode: "always", refetchOnWindowFocus: false },
      mutations: { retry: 3, retryDelay: 1, networkMode: "always" },
    },
  });
}

function readyRetry() {
  billingState.invoices = [buildInvoiceItem({ invoiceId: 47, status: "FAILED" })];
  return {
    latestInvoice: { invoiceId: 47, status: "FAILED" },
    readiness: { hasBillingKey: true, hasValidConsent: true, cardRegistrationAvailable: true },
  };
}

async function readyRetryButton() {
  const button = await screen.findByRole("button", { name: "지금 재결제" });
  await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
  return button;
}

/** 결과를 모르는 결제는 다시 확인해도 잠겨 있어야 한다. 서버가 실패로 닫은 청구서도 뒤늦게 승인될 수 있다. */
async function expectStillLocked(client: ReturnType<typeof show>["queryClient"], name: string) {
  const verifying = screen.queryByText(/결제사에 확인하고 있어 지금은 다시 결제할 수 없습니다/);
  // 진행 중에는 저절로 다시 조회한다. 그 밖에는 직접 확인할 단추가 있어야 한다.
  if (!verifying)
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: "결제 결과 다시 확인" }));
  await waitFor(() => expect(client.isMutating()).toBe(0));
  await waitFor(() => expect(client.isFetching()).toBe(0));
  const pay = screen.getByRole("button", { name });
  expect(pay.getAttribute("aria-disabled")).toBe("true");
  await userEvent.setup().click(pay);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText(/거절됐습니다|앞선 재결제는 이뤄지지 않았습니다/)).toBeNull();
  // 진행 중이면 확인 중 안내를, 진행이 끝났으면 잠금 이유를 보인다.
  expect(
    screen.getByText(
      /뒤늦게 승인될 수 있습니다|결제사에 확인하고 있어 지금은 다시 결제할 수 없습니다/,
    ),
  ).not.toBeNull();
  expect(screen.getByRole("link", { name: "결제 확인 문의하기" }).getAttribute("href")).toBe(
    "/support",
  );
}

describe("구독 현황", () => {
  it.each(["PRE_PAYMENT", "ACTIVE", "PAST_DUE_GRACE", "ENDED"] as const)(
    "앱 내 %s에서 구매와 재결제는 닫고 조회 및 해지 권리를 보존한다",
    async (status) => {
      window.__SAIRO_APP__ = { platform: "ios" };
      billingState.subscription = buildSubscription({
        status,
        currentPeriodEnd: "2099-03-01T00:00:00+09:00",
        isInReturnPeriod: status === "ENDED",
        returnPeriodEndsAt: status === "ENDED" ? "2099-03-31T00:00:00+09:00" : null,
        canRetryPayment: true,
        outstandingAmount: status === "PAST_DUE_GRACE" ? 59000 : 0,
        ...(status === "ACTIVE"
          ? { nextChargeAt: "2099-03-01T00:00:00+09:00", nextChargeAmount: 59000 }
          : {}),
        ...(status === "PAST_DUE_GRACE"
          ? {
              pastDueSince: "2099-02-01T09:00:00+09:00",
              latestInvoice: {
                invoiceId: 47,
                status: "FAILED" as const,
                lastFailureCategory: "CARD_UNUSABLE" as const,
              },
            }
          : {}),
        readiness: { hasBillingKey: true, hasValidConsent: true },
      });
      try {
        show();
        await screen.findByRole("link", { name: "결제 내역" });
        expect(screen.getByRole("link", { name: "환불 신청 내역" })).toBeTruthy();
        expect(screen.getByRole("link", { name: "자료 반환과 보관 안내" })).toBeTruthy();
        expect(
          screen.queryByRole("button", { name: /지금 결제|지금 재결제|다시 구독하기|첫 결제하기/ }),
        ).toBeNull();
        expect(
          screen.queryByRole("link", { name: /요금제 안내|구독 구매 동의|카드 등록/ }),
        ).toBeNull();
        if (status === "ACTIVE") {
          expect(screen.getByRole("button", { name: "해지 예약" })).toBeTruthy();
          expect(
            screen.getByText("다음 결제일 2099-03-01 · 예정 금액 59,000원(부가세 포함)"),
          ).toBeTruthy();
        }
        if (status === "PAST_DUE_GRACE") {
          expect(screen.getByText("밀린 금액").parentElement?.textContent).toContain("59,000원");
          expect(screen.getByText("2099-02-01 09:00")).toBeTruthy();
          expect(screen.getByText(/유예 기간에는 지금처럼 이용하실 수 있습니다/)).toBeTruthy();
          expect(screen.queryByText(/카드 교체|다른 카드로 교체/)).toBeNull();
        }
        if (status === "ENDED") {
          expect(screen.getByText("2099-03-31까지 자료를 내보낼 수 있습니다.")).toBeTruthy();
          expect(
            screen.getByRole("link", { name: "자료 내보내기 안내 보기" }).getAttribute("href"),
          ).toBe("/billing/return-guide");
        }
      } finally {
        delete window.__SAIRO_APP__;
      }
    },
  );
  it.each([
    "동일 청구서",
    "함께 바뀐 금액",
    "새 청구서",
    "새 청구서와 앞선 청구 취소",
    "다른 청구서",
    "다른 금액",
    "응답 유실",
    "대사 실패",
  ])("미납 재결제 중 사무소를 왕복한 뒤 확정 거절을 다시 대사한다 (%s)", async (reason) => {
    const user = userEvent.setup();
    const release = Promise.withResolvers<void>();
    const post = vi.fn();
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      canRetryPayment: true,
      outstandingAmount: 59900,
    });
    server.use(
      http.post("/api/subscriptions/retry-payment/confirmed", async ({ request }) => {
        post(await request.json());
        await release.promise;
        return reason === "응답 유실"
          ? HttpResponse.error()
          : errorResponse(402, "PAYMENT_FAILED", "거절");
      }),
    );
    const first = show();
    const client = first.queryClient;
    try {
      await user.click(await readyRetryButton());
      await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
      const original = client
        .getMutationCache()
        .getAll()
        .find((item) => item.state.status === "pending");
      first.unmount();
      client.clear();
      const other = renderOffice(<SubscriptionScreen />, {
        role: "OWNER",
        context: { officeId: 13 },
        queryClient: client,
      });
      await readyRetryButton();
      expect(screen.queryByRole("button", { name: "결제 결과 다시 확인" })).toBeNull();
      release.resolve();
      await waitFor(() => expect(original?.state.status).toBe("error"));
      expect(screen.queryByText(/재결제가 거절됐습니다/)).toBeNull();
      other.unmount();
      client.clear();
      if (reason === "다른 청구서") {
        billingState.subscription.latestInvoice = { invoiceId: 48, status: "FAILED" };
        billingState.invoices = [buildInvoiceItem({ invoiceId: 48, status: "FAILED" })];
      }
      if (reason === "새 청구서" || reason === "새 청구서와 앞선 청구 취소") {
        billingState.subscription.latestInvoice = { invoiceId: 48, status: "FAILED" };
        billingState.invoices = [
          buildInvoiceItem({ invoiceId: 48, status: "FAILED" }),
          buildInvoiceItem({
            invoiceId: 47,
            status: reason === "새 청구서" ? "FAILED" : "CANCELLED",
          }),
        ];
      }
      if (reason === "함께 바뀐 금액") billingState.subscription.outstandingAmount = 19900;
      if (reason === "다른 금액" || reason === "함께 바뀐 금액")
        billingState.invoices = [
          buildInvoiceItem({ invoiceId: 47, status: "FAILED", amount: 19900 }),
        ];
      if (reason === "대사 실패")
        server.use(http.get("/api/billing/invoices/47", () => mockErrors.server()));
      show(client);
      const check = await screen.findByRole("button", { name: "결제 결과 다시 확인" });
      await user.click(check);
      if (reason === "동일 청구서") {
        await screen.findByText(/재결제가 거절됐습니다/);
        await readyRetryButton();
      } else if (reason === "새 청구서" || reason === "새 청구서와 앞선 청구 취소") {
        await screen.findByText(/앞선 재결제는 이뤄지지 않았습니다/);
        await user.click(await readyRetryButton());
        await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
        expect(post.mock.calls[1]).toEqual([{ invoiceId: 48, amount: 59900 }]);
        return;
      } else if (reason === "함께 바뀐 금액") {
        // 구독과 청구서가 같은 새 금액이면 풀되, 다음 요청은 화면에 보인 새 금액으로만 보낸다.
        await screen.findByText(/재결제가 거절됐습니다/);
        await user.click(await readyRetryButton());
        await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
        expect(post.mock.calls.map(([body]) => body)).toEqual([
          { invoiceId: 47, amount: 59900 },
          { invoiceId: 47, amount: 19900 },
        ]);
        return;
      } else {
        await waitFor(() => expect(check.getAttribute("aria-disabled")).not.toBe("true"));
        const retry = screen.getByRole("button", { name: "지금 재결제" });
        expect(retry.getAttribute("aria-disabled")).toBe("true");
        await user.click(retry);
      }
      expect(post).toHaveBeenCalledTimes(1);
    } finally {
      release.resolve();
    }
  });

  it.each([
    ["미납 재결제", "복귀 전"],
    ["미납 재결제", "복귀 후"],
    ["첫 결제", "복귀 전"],
    ["첫 결제", "복귀 후"],
  ])(
    "%s 중 사무소를 옮기고 청구 전 거절이 %s에 오면 결과를 다시 확인한 뒤에만 결제한다",
    async (kind, arrival) => {
      const retrying = kind === "미납 재결제";
      const label = retrying ? "지금 재결제" : "지금 결제";
      const user = userEvent.setup();
      const release = Promise.withResolvers<void>();
      const post = vi.fn();
      billingState.subscription = buildSubscription(
        retrying
          ? {
              ...readyRetry(),
              status: "PAST_DUE_GRACE",
              canRetryPayment: true,
              outstandingAmount: 59900,
            }
          : {
              status: "PRE_PAYMENT",
              readiness: { hasBillingKey: true, hasValidConsent: true },
            },
      );
      server.use(
        http.post(
          retrying
            ? "/api/subscriptions/retry-payment/confirmed"
            : "/api/subscriptions/first-payment",
          async () => {
            post();
            await release.promise;
            return errorResponse(402, "PAYMENT_METHOD_REQUIRED", "청구 전 거절");
          },
        ),
      );
      async function pressPay() {
        const button = await screen.findByRole("button", { name: label });
        await waitFor(() => expect(button.getAttribute("aria-disabled")).not.toBe("true"));
        await waitFor(() => expect(button).toHaveProperty("disabled", false));
        await user.click(button);
        if (!retrying)
          await user.click(
            within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
          );
      }
      const first = show();
      const client = first.queryClient;
      try {
        await pressPay();
        await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
        const original = client
          .getMutationCache()
          .getAll()
          .find((item) => item.state.status === "pending");
        first.unmount();
        client.clear();
        if (arrival === "복귀 전") {
          release.resolve();
          await waitFor(() => expect(original?.state.status).toBe("error"));
        }
        show(client);
        const check = await screen.findByRole("button", { name: "결제 결과 다시 확인" });
        if (arrival === "복귀 후") {
          release.resolve();
          await waitFor(() => expect(original?.state.status).toBe("error"));
        }
        // 거절 응답만으로는 풀지 않는다. 진행 중인 청구서가 보이면 확인을 눌러도 잠겨 있어야 한다.
        const settled = billingState.subscription.latestInvoice;
        billingState.subscription.latestInvoice = { invoiceId: 47, status: "VERIFYING" };
        await user.click(check);
        await waitFor(() => expect(client.isFetching()).toBe(0));
        const blocked = screen.queryByRole("button", { name: label });
        if (blocked) await user.click(blocked);
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(post).toHaveBeenCalledTimes(1);
        billingState.subscription.latestInvoice = settled;
        await client.invalidateQueries({ queryKey: billingKeys.subscription });
        await user.click(await screen.findByRole("button", { name: "결제 결과 다시 확인" }));
        expect(await screen.findByText(/결제를 시작하지 못했습니다/)).not.toBeNull();
        await pressPay();
        await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
      } finally {
        release.resolve();
      }
    },
  );

  it.each(["PAYMENT_SYSTEM_UNAVAILABLE", "FEATURE_NOT_OPEN", "UNKNOWN"])(
    "기존 결제수단 재시도와 신규 등록 차단을 구분한다 (%s)",
    async (blocked) => {
      billingState.subscription = buildSubscription({
        ...readyRetry(),
        status: "PAST_DUE_GRACE",
        canRetryPayment: true,
        outstandingAmount: 59900,
        readiness: {
          hasBillingKey: true,
          hasValidConsent: true,
          cardRegistrationAvailable: false,
          cardRegistrationBlockedReason: blocked,
        },
      });
      const post = vi.fn(() => HttpResponse.error());
      server.use(http.post("/api/subscriptions/retry-payment/confirmed", post));
      const { queryClient } = show();
      const retry = await screen.findByRole("button", { name: "지금 재결제" });
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      const existing = blocked === "PAYMENT_SYSTEM_UNAVAILABLE";
      await waitFor(() =>
        expect(retry.getAttribute("aria-disabled")).toBe(existing ? null : "true"),
      );
      await userEvent.setup().click(retry);
      if (existing) await screen.findByRole("button", { name: "결제 결과 다시 확인" });
      expect(post).toHaveBeenCalledTimes(existing ? 1 : 0);
    },
  );
  it.each([
    ["NEW_CONSENT_REQUIRED", /새로 동의해야 합니다/, "구독 구매 동의하기"],
    ["BILLING_DAY_CHANGED", /동의하신 결제일이 지나/, "고객지원에 문의해 주세요."],
    ["CONSENT_NOT_RENEWABLE", /결제 동의를 새로 받을 수 없어/, "고객지원에 문의해 주세요."],
    ["SEAT_LIMIT_EXCEEDED", /정원보다 많아/, "구성원 보기"],
  ])("재결제가 막힌 까닭(%s)과 할 일을 알리고 단추를 숨긴다", async (reason, copy, link) => {
    for (const outstandingAmount of [0, 59000]) {
      billingState.subscription = buildSubscription({
        ...readyRetry(),
        status: "PAST_DUE_GRACE",
        canRetryPayment: false,
        outstandingAmount,
        retryPeriod: null,
        readiness: {
          hasBillingKey: true,
          hasValidConsent: true,
          cardRegistrationAvailable: true,
          retryBlockedReason: reason,
        },
      });
      const { unmount } = show();
      expect(await screen.findByText(copy)).not.toBeNull();
      expect(screen.getByRole("link", { name: link })).not.toBeNull();
      expect(screen.queryByRole("button", { name: "지금 재결제" })).toBeNull();
      expect(screen.queryByText(/다시 결제하지 마세요/)).toBeNull();
      if (reason !== "NEW_CONSENT_REQUIRED")
        expect(screen.queryByRole("link", { name: /구매 동의하기/ })).toBeNull();
      unmount();
    }
  });

  it("재결제 단추 옆에 이용할 기간과 다음 결제일을 알리고 지난 결제일은 쓰지 않는다", async () => {
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      canRetryPayment: true,
      outstandingAmount: 59900,
      nextChargeAt: "2027-03-20T10:00:00+09:00",
      retryPeriod: {
        startsAt: "2027-03-20T10:00:00+09:00",
        endsAt: "2027-04-20T10:00:00+09:00",
        nextChargeAt: "2027-04-20T10:00:00+09:00",
      },
    });
    show();
    const note = await screen.findByText(/지금 결제하면 .*부터/);
    expect(note.textContent).toContain("2027-03-20부터 2027-04-20까지");
    expect(note.textContent).toContain("다음 결제일은 2027-04-20");
    expect(screen.getByRole("button", { name: "지금 재결제" })).not.toBeNull();
  });

  it.each([
    ["NEW_CONSENT_REQUIRED", true],
    [null, false],
  ])("재결제가 막혔으면(%s) 남은 자동 재시도도 되지 않는다고 알린다", async (reason, blocked) => {
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      canRetryPayment: !blocked,
      outstandingAmount: 59900,
      latestInvoice: {
        invoiceId: 9,
        status: "FAILED",
        nextRetryAt: "2099-02-09T00:00:00+09:00",
      },
      readiness: {
        hasBillingKey: true,
        hasValidConsent: true,
        cardRegistrationAvailable: true,
        retryBlockedReason: reason,
      },
    });
    show();
    const note = await screen.findByText(/다음 자동 재시도 2099-02-09 00:00/);
    expect(note.textContent?.includes("사유가 남아 있으면 재시도되지 않습니다")).toBe(blocked);
  });

  it("해지한 뒤 구독을 다시 읽지 못하면 지금 결제하면 이용할 기간을 보이지 않는다", async () => {
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      canRetryPayment: true,
      outstandingAmount: 59900,
      retryPeriod: {
        startsAt: "2027-03-20T10:00:00+09:00",
        endsAt: "2027-04-20T10:00:00+09:00",
        nextChargeAt: "2027-04-20T10:00:00+09:00",
      },
    });
    const user = userEvent.setup();
    show();
    await screen.findByText(/지금 결제하면 .*부터/);
    await user.click(await screen.findByRole("button", { name: "구독 해지" }));
    const dialog = await screen.findByRole("dialog");
    server.use(http.get("/api/subscriptions/current", () => HttpResponse.error()));
    await user.click(within(dialog).getByRole("button", { name: "지금 해지" }));
    await screen.findByText(/언제 종료되는지는 아직 확인하지 못했습니다/, {}, { timeout: 15_000 });
    expect(screen.queryByText(/지금 결제하면 .*부터/)).toBeNull();
  }, 30_000);

  it("첫 결제 완료 응답을 받았는데 구독이 아직 결제 전이면 본문도 결제 완료 기록을 알린다", async () => {
    const before = buildSubscription({ status: "PRE_PAYMENT", ...READY });
    server.use(
      http.get("/api/subscriptions/current", () => HttpResponse.json(before)),
      http.post("/api/subscriptions/first-payment", () =>
        HttpResponse.json({ status: "ACTIVE", invoiceId: 601, paymentStatus: "PAID" }),
      ),
    );
    const user = userEvent.setup();
    show();
    const pay = await screen.findByRole("button", { name: "지금 결제" });
    await waitFor(() => expect(pay.getAttribute("aria-disabled")).toBeNull());
    await user.click(pay);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "결제하기" }));
    expect(await screen.findByText(/결제 완료 기록이 확인됐습니다/)).not.toBeNull();
    expect(screen.queryByText(/승인됐을 수 있으니/)).toBeNull();
  });

  it("앞선 실패 청구서가 남은 결제 전 사무소도 결제 완료 응답을 받으면 본문이 결제 완료를 알린다", async () => {
    const before = buildSubscription({
      status: "PRE_PAYMENT",
      ...READY,
      latestInvoice: { invoiceId: 600, status: "FAILED" },
    });
    server.use(
      http.get("/api/subscriptions/current", () => HttpResponse.json(before)),
      http.post("/api/subscriptions/first-payment", () =>
        HttpResponse.json({ status: "ACTIVE", invoiceId: 601, paymentStatus: "PAID" }),
      ),
    );
    const user = userEvent.setup();
    show();
    expect(await screen.findByText(/앞선 청구 기록이 있으니/)).not.toBeNull();
    const pay = await screen.findByRole("button", { name: "지금 결제" });
    await waitFor(() => expect(pay.getAttribute("aria-disabled")).toBeNull());
    await user.click(pay);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "결제하기" }));
    expect(await screen.findByText(/결제 완료 기록이 확인됐습니다/)).not.toBeNull();
    expect(screen.queryByText(/구독이 아직 시작되지 않았습니다/)).toBeNull();
  });

  it("앞선 실패 청구서가 남은 채 결제 결과를 확인하는 중이면 완료가 아니라 확인 중으로 안내한다", async () => {
    const before = buildSubscription({
      status: "PRE_PAYMENT",
      ...READY,
      latestInvoice: { invoiceId: 600, status: "FAILED" },
    });
    server.use(
      http.get("/api/subscriptions/current", () => HttpResponse.json(before)),
      http.post("/api/subscriptions/first-payment", () =>
        HttpResponse.json({ status: "PRE_PAYMENT", invoiceId: 601, paymentStatus: "VERIFYING" }),
      ),
    );
    const user = userEvent.setup();
    show();
    const pay = await screen.findByRole("button", { name: "지금 결제" });
    await waitFor(() => expect(pay.getAttribute("aria-disabled")).toBeNull());
    await user.click(pay);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "결제하기" }));
    expect(await screen.findByText(/보낸 결제의 결과를 확인하고 있습니다/)).not.toBeNull();
    expect(screen.queryByText(/결제 완료 기록이 확인됐습니다/)).toBeNull();
  });

  it.each([
    {
      name: "무료 이용 중이면 자동 첫 결제 예정 시각",
      subscription: {
        status: "TRIAL",
        currentPeriodEnd: "2099-03-01T00:00:00+09:00",
        firstBillingScheduledAt: "2099-03-01T00:00:00+09:00",
      },
      shown: /^첫 결제 예정 2099-03-01 00:00/,
      hidden: /카드 등록|구독 구매 동의/,
    },
    {
      name: "결제 전이면 이용 기간이 아니라 결제 기한",
      subscription: { status: "PRE_PAYMENT", currentPeriodEnd: "2099-03-01T00:00:00+09:00" },
      shown: /^결제 기한 2099-03-01 00:00\. 기한까지 결제되지 않으면 구독이 종료됩니다\.$/,
      hidden: /현재 이용 기간 종료일/,
    },
    {
      name: "무료 이용 중에 해지를 예약했으면 첫 결제가 아니라 해지 예정일",
      subscription: {
        status: "TRIAL",
        firstBillingScheduledAt: "2099-03-01T00:00:00+09:00",
        cancellationEffectiveAt: "2099-03-01T00:00:00+09:00",
      },
      shown: /^해지 예정일 2099-03-01$/,
      hidden: /^첫 결제 예정/,
    },
    {
      name: "인증 중단이면 자동결제가 멈춘 것",
      subscription: { status: "SUSPENDED", currentPeriodEnd: "2099-03-01T00:00:00+09:00" },
      shown: /^사무소 인증이 중단되어 자동결제가 멈췄습니다\.$/,
      hidden: /현재 이용 기간 종료일/,
    },
    {
      name: "해지를 예약했으면 다음 결제가 없는 것",
      subscription: {
        status: "ACTIVE",
        cancellationEffectiveAt: "2099-03-01T00:00:00+09:00",
        nextChargeAt: null,
      },
      shown: /구독이 끝납니다\. 다음 결제는 진행되지 않습니다/,
      hidden: /자동결제 준비가 끝나지 않아|해지 예정일/,
    },
    {
      name: "새 업무가 제한된 미납이면 금액과 계속 할 수 있는 일",
      subscription: {
        status: "PAST_DUE_RESTRICTED",
        outstandingAmount: 59000,
        pastDueSince: "2099-02-01T09:00:00+09:00",
        latestInvoice: { invoiceId: 47, status: "FAILED" },
      },
      shown: /자료 조회와 내보내기, 해지는 계속 가능합니다/,
      hidden: /내보내기, 결제, 해지/,
    },
  ] as const)("앱에서도 $name을 알린다", async ({ subscription, shown, hidden }) => {
    window.__SAIRO_APP__ = { platform: "ios" };
    billingState.subscription = buildSubscription(subscription);
    try {
      show();
      expect(await screen.findByText(shown)).not.toBeNull();
      expect(screen.queryByText(hidden)).toBeNull();
      expect(
        screen.queryByRole("link", { name: /요금제 안내|구독 구매 동의|카드 등록|카드 교체/ }),
      ).toBeNull();
      // 확정한 계약이 없으면 계약 기록 자리는 비어 있다.
      expect(screen.queryByText(/유료 정액 계약/)).toBeNull();
    } finally {
      delete window.__SAIRO_APP__;
    }
  });

  it.each([
    [null, true],
    ["2099-03-01T00:00:00+09:00", false],
  ])(
    "무료 체험의 첫 결제 예정일은 해지를 예약하면 거둔다 (%s)",
    async (cancellationEffectiveAt, shown) => {
      billingState.subscription = buildSubscription({
        status: "TRIAL",
        trialEndsAt: "2099-03-01T00:00:00+09:00",
        firstBillingScheduledAt: "2099-03-01T00:00:00+09:00",
        cancellationEffectiveAt,
      });
      show();
      expect(await screen.findByRole("heading", { name: "구독 현황" })).not.toBeNull();
      expect((await screen.findAllByText(/2099-03-01/)).length).toBeGreaterThan(0);
      expect(screen.queryByText(/첫 결제 예정/) !== null).toBe(shown);
    },
  );

  it("앱에서도 이미 확정한 정액 계약의 기록을 보고, 조회에 실패하면 다시 확인할 수 있다", async () => {
    window.__SAIRO_APP__ = { platform: "android" };
    billingState.subscription = buildSubscription({ status: "ACTIVE" });
    const contract = {
      contractId: "018d7680-8fa2-7af1-8b91-d96dca04eff1",
      kind: "GENERAL_FIRST_PAID",
      quoteId: "018d7680-8fa2-7af1-8b91-d96dca04eff2",
      planCode: "PRO",
      priceRevision: 1,
      memberLimit: 3,
      occupiedSeats: 2,
      monthlyAmountWon: 59000,
      vatAmountWon: 5364,
      vatIncluded: true,
      termsVersion: "TEST-V1",
      termsContentHash: "a".repeat(64),
      firstChargeEligibleAt: null,
      confirmedAt: "2026-12-20T10:00:00+09:00",
      statementVersion: "FLAT_RATE_CONTRACT_V2",
      statement: "합성 계약 확정 문구",
      statementHash: "b".repeat(64),
      status: "AWAITING_CHARGE_APPROVAL",
      chargeEnabled: false,
    };
    let fails = true;
    server.use(
      http.get("/api/subscriptions/flat-rate-contract", () =>
        fails
          ? HttpResponse.error()
          : HttpResponse.json({ enabled: false, chargeEnabled: false, contract, offer: null }),
      ),
    );
    try {
      show();
      const retry = await screen.findByRole("button", { name: "계약 기록 다시 확인" });
      fails = false;
      await userEvent.setup().click(retry);
      expect(await screen.findByText("합성 계약 확정 문구")).not.toBeNull();
      expect(screen.getByText("2026-12-20 10:00")).not.toBeNull();
      expect(screen.queryByRole("button", { name: /확정 기록|견적/ })).toBeNull();
      expect(screen.queryByRole("link", { name: /요금제 안내|구독 구매 동의/ })).toBeNull();
    } finally {
      delete window.__SAIRO_APP__;
    }
  });

  it("모르는 막힘 까닭과 읽을 수 없는 기간은 기존 안내를 그대로 보인다", async () => {
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      canRetryPayment: true,
      outstandingAmount: 59900,
      readiness: {
        hasBillingKey: true,
        hasValidConsent: true,
        cardRegistrationAvailable: true,
        retryBlockedReason: "SOMETHING_NEW",
      },
    });
    Object.assign(billingState.subscription, { retryPeriod: { startsAt: "언젠가" } });
    show();
    expect(await screen.findByRole("button", { name: "지금 재결제" })).not.toBeNull();
    expect(screen.queryByText(/지금 결제하면/)).toBeNull();
  });

  it("청구서 없는 미납은 다시 결제하지 말라고 하지 않고, 단추 대신 문의를 안내한다", async () => {
    billingState.subscription = buildSubscription({
      status: "PAST_DUE_GRACE",
      canRetryPayment: true,
      outstandingAmount: 0,
      latestInvoice: null,
      retryPeriod: {
        startsAt: "2027-03-25T14:30:00+09:00",
        endsAt: "2027-04-25T14:30:00+09:00",
        nextChargeAt: "2027-04-25T14:30:00+09:00",
      },
    });
    show();
    expect(await screen.findByRole("link", { name: "다시 결제하는 방법 문의하기" })).not.toBeNull();
    expect(screen.queryByText(/다시 결제하지 마세요/)).toBeNull();
    expect(screen.queryByRole("button", { name: "지금 재결제" })).toBeNull();
  });

  it.each([
    "기존 결제 완료",
    "현재 청구 없음",
    "미납 2건 합계",
    "회수된 동의",
    "결제 미개방",
    "카드 없음",
    "상세 상태 변경",
    "동의 범위 초과",
    "환불 기록",
    "상세 조회 실패",
    "청구 구간 없음",
  ])("%s 상태면 미납 재결제를 보내지 않는다", async (reason) => {
    const current = { invoiceId: 47, status: reason === "기존 결제 완료" ? "PAID" : "FAILED" };
    billingState.subscription = buildSubscription({
      status: "PAST_DUE_RESTRICTED",
      canRetryPayment: true,
      outstandingAmount: reason === "미납 2건 합계" ? 118000 : 59000,
      latestInvoice: reason === "현재 청구 없음" ? null : current,
      readiness: {
        hasBillingKey: reason !== "카드 없음",
        hasValidConsent: reason !== "회수된 동의",
        cardRegistrationAvailable: reason !== "결제 미개방",
      },
    });
    billingState.invoices = [
      buildInvoiceItem({
        invoiceId: 47,
        status: reason === "상세 상태 변경" ? "PAID" : current.status,
        amount: 59000,
        refundedAmount: reason === "환불 기록" ? 100 : 0,
        consentAmountLimit: reason === "동의 범위 초과" ? 29500 : 59000,
        ...(reason === "청구 구간 없음" ? { periodStart: null } : {}),
      }),
    ];
    if (reason === "상세 조회 실패")
      server.use(http.get("/api/billing/invoices/47", () => mockErrors.server()));
    const post = vi.fn(() => HttpResponse.error());
    server.use(http.post(/\/api\/subscriptions\/retry-payment(?:\/confirmed)?$/, post));
    const { queryClient } = show();
    const button = await screen.findByRole("button", { name: "지금 재결제" });
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(button.getAttribute("aria-disabled")).toBe("true");
    await userEvent.setup().click(button);
    expect(post).not.toHaveBeenCalled();
  });
  it.each(["PAST_DUE_GRACE", "PAST_DUE_RESTRICTED"] as const)(
    "미납 청구서 지정 후에만 재결제하고 409 뒤에는 대사로 미결제를 확인해야 다시 보낸다 (%s)",
    async (status) => {
      billingState.subscription = buildSubscription({
        status,
        outstandingAmount: 59000,
        canRetryPayment: true,
        latestInvoice: { invoiceId: 47, status: "FAILED" },
        readiness: { hasBillingKey: true, hasValidConsent: true, cardRegistrationAvailable: true },
      });
      billingState.invoices = [
        buildInvoiceItem({
          invoiceId: 47,
          status: "FAILED",
          amount: 59000,
          consentAmountLimit: 59000,
        }),
      ];
      const confirmed = vi.fn();
      const legacy = vi.fn(() => HttpResponse.error());
      server.use(
        http.post("/api/subscriptions/retry-payment", legacy),
        http.post("/api/subscriptions/retry-payment/confirmed", async ({ request }) => {
          confirmed(await request.json());
          return errorResponse(409, "INVALID_TRANSITION", "확인 필요");
        }),
      );
      const user = userEvent.setup();
      show();
      const retry = await screen.findByRole("button", { name: "지금 재결제" });
      await waitFor(() => expect(retry.getAttribute("aria-disabled")).toBeNull());
      await user.click(retry);
      await waitFor(() => expect(legacy.mock.calls.length + confirmed.mock.calls.length).toBe(1));
      expect(legacy).not.toHaveBeenCalled();
      expect(confirmed).toHaveBeenCalledWith({ invoiceId: 47, amount: 59000 });
      const check = await screen.findByRole("button", { name: "결제 결과 다시 확인" });
      // 거절만으로는 풀지 않는다.
      expect(retry.getAttribute("aria-disabled")).toBe("true");
      await user.click(retry);
      expect(confirmed).toHaveBeenCalledTimes(1);
      await user.click(check);
      await screen.findByText(/결제를 시작하지 못했습니다/);
      await waitFor(() => expect(retry.getAttribute("aria-disabled")).toBeNull());
      expect(confirmed).toHaveBeenCalledTimes(1);
      await delay(400);
      await user.click(retry);
      await waitFor(() => expect(confirmed).toHaveBeenCalledTimes(2));
      expect(confirmed).toHaveBeenLastCalledWith({ invoiceId: 47, amount: 59000 });
    },
  );

  // 마지막은 청구서가 그대로 미결제여도 서버가 결제사를 부르기 전에 거절했다고 볼 수 없는 답이다.
  it.each([
    "처리 중",
    "확인 중",
    "결제 완료",
    "미납 합계 변경",
    "청구서 금액 변경",
    "환불 기록",
    "그대로인데 모르는 409",
  ])("재결제가 409로 거절된 뒤 새로 읽은 청구서가 %s이면 잠금을 풀지 않는다", async (reason) => {
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_RESTRICTED",
      canRetryPayment: true,
      outstandingAmount: 59900,
    });
    const post = vi.fn();
    server.use(
      http.post("/api/subscriptions/retry-payment/confirmed", () => {
        post();
        const status = { "처리 중": "PROCESSING", "확인 중": "VERIFYING", "결제 완료": "PAID" }[
          reason
        ];
        if (status) {
          billingState.subscription.latestInvoice = { invoiceId: 47, status };
          billingState.invoices = [buildInvoiceItem({ invoiceId: 47, status })];
        } else if (reason === "미납 합계 변경") {
          billingState.subscription.outstandingAmount = 119800;
        } else if (reason === "그대로인데 모르는 409") {
          return errorResponse(409, "VERSION_CONFLICT", "확인 필요");
        } else {
          billingState.invoices = [
            buildInvoiceItem({
              invoiceId: 47,
              status: "FAILED",
              ...(reason === "환불 기록" ? { refundedAmount: 100 } : { amount: 79000 }),
            }),
          ];
        }
        return errorResponse(409, "INVALID_TRANSITION", "확인 필요");
      }),
    );
    const user = userEvent.setup();
    const { queryClient } = show();
    await user.click(await readyRetryButton());
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const settled = () =>
      waitFor(() => expect(queryClient.isFetching() + queryClient.isMutating()).toBe(0));
    await settled();
    const check = screen.queryByRole("button", { name: "결제 결과 다시 확인" });
    if (check) await user.click(check);
    await settled();
    await delay(400);
    const retry = screen.queryByRole("button", { name: "지금 재결제" });
    if (retry) {
      expect(retry.getAttribute("aria-disabled")).toBe("true");
      await user.click(retry);
    }
    expect(post).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/결제를 시작하지 못했습니다/)).toBeNull();
  });

  it.each([
    ["단일 미납", "PAST_DUE_GRACE", true, 39900, 39900, true],
    ["제한된 단일 미납", "PAST_DUE_RESTRICTED", true, 39900, 39900, true],
    ["동의 한도를 넘은 청구서", "PAST_DUE_GRACE", true, 39900, 29900, false],
    ["여러 건의 미납", "PAST_DUE_GRACE", true, 79800, 39900, false],
    ["정액 계약", "PAST_DUE_GRACE", false, 39900, 39900, false],
    ["종료된 구독", "ENDED", true, 39900, 39900, false],
  ] as const)(
    "청구서 발행 뒤 인원이 늘어 지금 금액에 동의하지 않았어도 옛 인원제의 발행된 미납은 청구서 기준으로 재결제한다 (%s)",
    async (_, status, legacyPurchaseConsentAvailable, outstandingAmount, limit, allowed) => {
      const post = vi.fn();
      billingState.subscription = buildSubscription({
        ...readyRetry(),
        status,
        isInReturnPeriod: status === "ENDED",
        memberCount: 2,
        canRetryPayment: true,
        outstandingAmount,
        readiness: {
          hasBillingKey: true,
          hasValidConsent: false,
          cardRegistrationAvailable: true,
          legacyPurchaseConsentAvailable,
        },
      });
      billingState.invoices = [
        buildInvoiceItem({
          invoiceId: 47,
          status: "FAILED",
          amount: 39900,
          consentAmountLimit: limit,
        }),
      ];
      server.use(
        http.post("/api/subscriptions/retry-payment/confirmed", async ({ request }) => {
          post(await request.json());
          return HttpResponse.error();
        }),
      );
      const user = userEvent.setup();
      const { queryClient } = show();
      if (allowed) {
        await user.click(await readyRetryButton());
        await waitFor(() => expect(post).toHaveBeenCalledWith({ invoiceId: 47, amount: 39900 }));
        expect(post).toHaveBeenCalledTimes(1);
        return;
      }
      await screen.findByText(
        status === "ENDED"
          ? /재구독 금액과 동의 내역이 확인되기 전에는/
          : /동의 상태가 모두 확인되어야 재결제할 수 있습니다/,
      );
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      const retry = screen.queryByRole("button", { name: /지금 재결제|다시 구독하기/ });
      if (retry) {
        expect(retry.getAttribute("aria-disabled")).toBe("true");
        await user.click(retry);
      }
      expect(post).not.toHaveBeenCalled();
    },
  );

  it("구독이 활성으로 바뀌면 대표의 이전 접근 상태도 서버에서 다시 확인하도록 한다", async () => {
    const client = retryingClient();
    client.setQueryData(authContextQueryKey, { accessCondition: "VERIFIED_UNPAID" });
    billingState.subscription = buildSubscription({ status: "PRE_PAYMENT" });
    renderOffice(<SubscriptionScreen />, {
      role: "OWNER",
      context: { accessCondition: "VERIFIED_UNPAID" },
      queryClient: client,
    });
    await screen.findByRole("link", { name: "직원 초대·참여 승인" });
    expect(client.getQueryState(authContextQueryKey)?.isInvalidated).toBe(false);
    billingState.subscription = buildSubscription({ status: "ACTIVE" });
    await act(() => client.invalidateQueries({ queryKey: billingKeys.subscription }));
    await waitFor(() =>
      expect(client.getQueryState(authContextQueryKey)?.isInvalidated).toBe(true),
    );
    expect(client.getQueryData(authContextQueryKey)).toMatchObject({
      accessCondition: "VERIFIED_UNPAID",
    });
  });

  it.each(["PAST_DUE_GRACE", "PAST_DUE_RESTRICTED", "ENDED"])(
    "미납 0원과 %s 상태가 함께 오면 기존 금액이나 재결제를 안내하지 않는다",
    async (status) => {
      billingState.subscription = buildSubscription({
        status,
        outstandingAmount: 0,
        nextChargeAmount: 39_900,
        canRetryPayment: true,
        isInReturnPeriod: true,
        readiness: { hasBillingKey: true, hasValidConsent: true },
        latestInvoice: { invoiceId: 501, status: "FAILED" },
      });
      const { queryClient } = renderOffice(<SubscriptionScreen />, {
        role: "OWNER",
        context: { accessCondition: "PAYMENT_OVERDUE" },
      });
      await screen.findByText(/현재 미납 금액은 0원입니다/);
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      expect(screen.queryByText(/39,900원|이용료가 미납|이용료가 납부되지 않아/)).toBeNull();
      expect(screen.queryByRole("button", { name: /지금 재결제|다시 구독하기/ })).toBeNull();
    },
  );

  it("혜택 기간과 실제 적용된 무료 구독 종료일을 서버 응답에 맞춰 각각 표시한다", async () => {
    server.use(
      http.get("/api/subscriptions/launch-promotion", () =>
        HttpResponse.json({
          eligibility: {
            status: "PERIOD_CALCULATED",
            offer: "GENERAL",
            freeMonths: 3,
            joinedAt: "2027-03-30T14:30:00+09:00",
            eligibleStartsAt: "2027-03-30T14:30:00+09:00",
            eligibleEndsAt: "2027-06-30T14:30:00+09:00",
          },
          currentTrialEndsAt: "2027-07-15T14:30:00+09:00",
        }),
      ),
    );
    show();
    expect(await screen.findByText("일반 출시 혜택 · 3개월 무료")).not.toBeNull();
    expect(screen.getByText("확인된 혜택 기간").nextElementSibling?.textContent).toContain(
      "2027-06-30",
    );
    expect(screen.getByText("현재 구독의 무료 종료일").nextElementSibling?.textContent).toContain(
      "2027-07-15",
    );
  });

  it("이용 개방 대기 중인 별도 약정의 종료일을 추정하지 않는다", async () => {
    server.use(
      http.get("/api/subscriptions/launch-promotion", () =>
        HttpResponse.json({
          eligibility: {
            status: "AWAITING_AVAILABILITY",
            offer: "INTERVIEW",
            freeMonths: 6,
            joinedAt: "2026-12-07T09:30:00+09:00",
            eligibleStartsAt: null,
            eligibleEndsAt: null,
          },
          currentTrialEndsAt: null,
        }),
      ),
    );
    show();
    expect(await screen.findByText("별도 약정 혜택 · 6개월 무료")).not.toBeNull();
    expect(screen.getByText("이용 가능일 확인 후 안내")).not.toBeNull();
    expect(screen.getByText("확인된 무료 구독 없음")).not.toBeNull();
  });

  it("기존 BE에 출시 혜택 API가 없으면 기존 구독으로 계속 표시한다", async () => {
    server.use(
      http.get("/api/subscriptions/launch-promotion", () =>
        HttpResponse.json({ code: "RESOURCE_NOT_FOUND" }, { status: 404 }),
      ),
    );
    show();
    expect(await screen.findByText("무료 이용 중")).not.toBeNull();
    expect(screen.queryByRole("heading", { name: "출시 기념 혜택" })).toBeNull();
  });

  it.each([
    ["지난", "2026-02-09T14:30:00+09:00", "2026-02-09 14:30", true],
    ["남은", "2099-02-09T14:30:00+09:00", "2099-02-09 14:30", false],
  ])("%s 0원 갱신 시각을 서버가 준 대로 보인다", async (_, nextFreeRenewalAt, text, isDue) => {
    server.use(
      http.get("/api/billing/promotion-periods/current", () =>
        HttpResponse.json({
          campaignName: "출시 프로모션",
          campaignCode: "LAUNCH",
          startsAt: "2026-01-09T14:30:00+09:00",
          freeEndsAt: "2099-06-09T14:30:00+09:00",
          nextFreeRenewalAt,
          conversionStatus: "CONFIRMATION_REQUIRED",
          potentialPaidAmount: 59000,
        }),
      ),
    );
    show();
    const label = await screen.findByText("다음 0원 갱신");
    expect(label.nextElementSibling?.textContent).toBe(text);
    expect(screen.queryByText(/갱신을 처리하는 중일 수 있습니다/) !== null).toBe(isDue);
  });

  it("무료 프로모션은 카드 청구 예정으로 표시하지 않는다", async () => {
    server.use(
      http.get("/api/billing/promotion-periods/current", () =>
        HttpResponse.json({
          campaignName: "출시 프로모션",
          campaignCode: "LAUNCH",
          startsAt: "2027-03-30T14:30:00+09:00",
          freeEndsAt: "2027-06-30T14:30:00+09:00",
          nextFreeRenewalAt: "2027-04-30T14:30:00+09:00",
          conversionStatus: "CONFIRMATION_REQUIRED",
          potentialPaidAmount: 59000,
        }),
      ),
    );
    show();
    expect(await screen.findByText("무료 프로모션 이용 중")).not.toBeNull();
    expect(screen.getByText("출시 프로모션")).not.toBeNull();
    expect(screen.getByText("무료 이용 종료").nextElementSibling?.textContent).toContain(
      "2027-06-30",
    );
    expect(screen.getByText("무료 이용 중 청구금액").nextElementSibling?.textContent).toBe("0원");
    expect(screen.getByText("무료 기간 이후 예상 요금").nextElementSibling?.textContent).toBe(
      "59,000원",
    );
    expect(screen.getByText(/무료 이용 중에는 카드가 청구되지 않습니다/)).not.toBeNull();
    expect(screen.queryByText(/첫 결제 예정/)).toBeNull();
  });
  describe("결제수단 안내", () => {
    // 무료 종료 시각은 실제 현재 시각과 비교하므로 날짜를 고정하지 않는다.
    const inDays = (days: number) =>
      new Date(new Date().getTime() + days * 86_400_000).toISOString();
    const launchWith = (issuedTrial: Record<string, unknown>) =>
      http.get("/api/subscriptions/launch-promotion", () =>
        HttpResponse.json({
          eligibility: null,
          currentTrialEndsAt: null,
          application: { enabled: true, canApply: false, issuedTrial },
        }),
      );
    const trial = (status: string, endsAt: string) => ({
      planCode: "PRO",
      memberLimit: 3,
      monthlyAmountWon: 59000,
      startsAt: "2026-12-14T10:00:00+09:00",
      endsAt,
      status,
    });

    it("발급 이용권 조회가 끝나기 전에는 카드 안내를 정하지 않고 끝나면 기존 안내로 돌아간다", async () => {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      server.use(
        http.get("/api/subscriptions/launch-promotion", async () => {
          await gate;
          return HttpResponse.json({ eligibility: null, currentTrialEndsAt: null });
        }),
      );
      show();
      expect(
        (await screen.findAllByText(/무료 이용 여부를 확인하는 중입니다/)).length,
      ).toBeGreaterThan(0);
      expect(screen.queryByRole("link", { name: /카드 등록/ })).toBeNull();
      expect(screen.queryByRole("list", { name: "결제 준비 상태" })).toBeNull();
      release();
      expect(await screen.findByRole("link", { name: "카드 등록" })).not.toBeNull();
      expect(screen.getByRole("list", { name: "결제 준비 상태" })).not.toBeNull();
    });

    it("무료 이용 중이고 카드가 없으면 등록을 요구하지 않고 링크도 숨긴다", async () => {
      server.use(launchWith(trial("ACTIVE", inDays(90))));
      show();
      expect(await screen.findByText(/카드를 등록하지 않아도 되고/)).not.toBeNull();
      // 같은 화면의 다른 곳에서도 카드 등록을 요구하거나 링크로 이끌지 않는다.
      expect(screen.queryByRole("link", { name: /카드 등록/ })).toBeNull();
      expect(screen.queryByRole("list", { name: "결제 준비 상태" })).toBeNull();
      expect(screen.queryByText(/30일 뒤 종료됩니다/)).toBeNull();
      expect(screen.queryByText(/등록된 카드가 없습니다/)).toBeNull();
      expect(screen.getByText(/카드 등록이나 구독 구매 동의가 필요하지 않습니다/)).not.toBeNull();
    });

    it("무료 프로모션 조회가 실패해도 발급된 무료 이용권이 있으면 같은 판정을 따른다", async () => {
      server.use(
        launchWith(trial("ACTIVE", inDays(90))),
        http.get("/api/billing/promotion-periods/current", () => mockErrors.server()),
      );
      show();
      expect(await screen.findByText(/카드를 등록하지 않아도 되고/)).not.toBeNull();
      expect(screen.queryByRole("link", { name: /카드 등록/ })).toBeNull();
      expect(screen.queryByRole("list", { name: "결제 준비 상태" })).toBeNull();
    });

    it.each([
      ["전환 대기로 끝난 이용권", trial("CONVERSION_PENDING", inDays(90))],
      ["종료 시각이 지난 이용권", trial("ACTIVE", "2026-12-01T10:00:00+09:00")],
    ])("%s이면 기존처럼 카드 등록 링크를 보인다", async (_name, ended) => {
      server.use(launchWith(ended));
      const { queryClient } = show();
      // 발급 이용권 응답을 처리한 뒤의 화면을 확인한다. 응답 전에도 같은 문구가 먼저 그려지지는 않는다.
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      expect(await screen.findByText(/등록된 카드가 없습니다/)).not.toBeNull();
      expect(screen.getByRole("link", { name: "카드 등록" }).getAttribute("href")).toBe(
        "/billing/card",
      );
      expect(screen.getByRole("list", { name: "결제 준비 상태" })).not.toBeNull();
    });

    it("무료 이용 중이어도 이미 등록된 카드는 관리할 수 있다", async () => {
      billingState.subscription = buildSubscription({
        status: "ACTIVE",
        paymentMethod: READY.paymentMethod,
      });
      server.use(launchWith(trial("ACTIVE", inDays(90))));
      const { queryClient } = show();
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      expect(await screen.findByRole("link", { name: "카드 관리" })).not.toBeNull();
      expect(screen.queryByText(/무료 이용 여부를 확인하는 중/)).toBeNull();
    });
  });

  it("기록 대사가 필요하면 자동 청구를 안내하지 않는다", async () => {
    server.use(
      http.get("/api/subscriptions/current", () =>
        HttpResponse.json({ ...buildSubscription(), status: "PRE_PAYMENT" }),
      ),
      http.get("/api/billing/promotion-periods/current", () =>
        HttpResponse.json({
          campaignName: "출시 프로모션",
          campaignCode: "LAUNCH",
          startsAt: "2027-01-31T14:30:00+09:00",
          freeEndsAt: "2027-03-31T14:30:00+09:00",
          nextFreeRenewalAt: null,
          conversionStatus: "RECONCILIATION_REQUIRED",
          potentialPaidAmount: 49900,
        }),
      ),
    );
    show();
    expect(await screen.findByText("무료 이용기간 기록을 확인하고 있습니다.")).not.toBeNull();
    expect(screen.getByText(/자동 카드 청구는 진행되지 않습니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "지금 결제" })).toBeNull();
  });
  it("프로모션 조회 오류가 기존 구독 화면을 막지 않는다", async () => {
    server.use(http.get("/api/billing/promotion-periods/current", () => mockErrors.server()));
    show();
    expect(await screen.findByText("무료 이용 중")).not.toBeNull();
  });
  it("불러오는 동안 로딩을 보여준다", () => {
    show();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it("조회가 실패하면 오류와 다시 시도 버튼을 보여준다", async () => {
    server.use(http.get("/api/subscriptions/current", () => mockErrors.server()));
    const user = userEvent.setup();
    show();
    expect(await screen.findByText(/서버에서 요청을 처리하지 못했습니다/)).not.toBeNull();
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("무료 이용 중")).not.toBeNull();
  });

  it("적용할 가격 버전이 없으면 구독 상태와 인원만 표시한다", async () => {
    server.use(
      http.get("/api/subscriptions/current", () =>
        HttpResponse.json({ ...buildSubscription(), priceVersion: null }),
      ),
    );
    show();
    expect(await screen.findByText("무료 이용 중")).not.toBeNull();
    expect(screen.getByText(/현재 이용 인원/)).not.toBeNull();
    expect(screen.queryByText(/가격 버전/)).toBeNull();
  });

  it("정액 계약이 확정되면 구 가격 버전·과금 인원 대신 요금제와 정원을 표시한다", async () => {
    server.use(
      http.get("/api/subscriptions/flat-rate-paid-conversion", () =>
        HttpResponse.json({
          enabled: true,
          state: "FREE_PERIOD",
          contractId: "6f6a0f0e-4b1c-4a64-9d55-5d1f0d2a7c11",
          priceRevision: 3,
          planCode: "PRO",
          planName: "프로",
          memberLimit: 3,
          monthlyAmountWon: 59000,
          vatAmountWon: 5364,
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
          checkItems: [],
        }),
      ),
    );
    show();
    expect(await screen.findByText("무료 이용 중")).not.toBeNull();
    expect(await screen.findByText(/프로 · 전체 사용자 최대 3명/)).not.toBeNull();
    expect(screen.queryByText(/과금 인원/)).toBeNull();
    expect(screen.queryByText(/가격 버전/)).toBeNull();
  });

  it("정액 계약이 없으면 기존 구독 머리줄(요금제·과금 인원·가격 버전)을 그대로 보인다", async () => {
    show();
    expect(await screen.findByText("무료 이용 중")).not.toBeNull();
    expect(screen.getByText(/현재 이용 인원/)).not.toBeNull();
    expect(screen.getByText(/가격 버전/)).not.toBeNull();
    expect(screen.queryByText(/전체 사용자 최대/)).toBeNull();
  });

  it("권한이 없으면(403) 권한 없음 화면을 보여준다", async () => {
    server.use(http.get("/api/subscriptions/current", () => mockErrors.forbidden()));
    show();
    expect(await screen.findByRole("heading", { name: /권한/ })).not.toBeNull();
  });

  it("요청 제한(429)이면 대기 안내를 보여준다", async () => {
    // 남은 초는 시계에서 계산하므로 부하로 렌더가 늦어도 30초로 보이도록 Date만 멈춘다.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-24T00:00:00Z"));
    try {
      server.use(http.get("/api/subscriptions/current", () => mockErrors.rateLimited(30)));
      show();
      expect(await screen.findByText("30초 뒤에 다시 시도할 수 있습니다.")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("무료 이용 중에는 종료 예정과 결제 준비 상태를 보여주고 청구가 아님을 구분한다", async () => {
    show();
    expect(await screen.findByText("무료 이용 중")).not.toBeNull();
    expect(
      screen.getByText(/무료 종료 예정 2027-01-08 23:59 · 무료 기간 중에는 결제되지 않습니다/),
    ).not.toBeNull();
    expect(screen.getByText(/결제 준비와 실제 청구 시작은 다릅니다/)).not.toBeNull();
    // 발급 이용권 조회가 끝나면 무료 이용권이 없는 일반 체험이므로 준비 목록이 나타난다.
    const list = await screen.findByRole("list", { name: "결제 준비 상태" });
    expect(within(list).getAllByText("필요")).toHaveLength(2);
    expect(screen.getByText(/30일 뒤 종료됩니다/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "카드 등록" })).not.toBeNull();
  });

  it.each([
    ["FEATURE_NOT_OPEN", /카드 등록이 열려 있지 않습니다/],
    ["PAYMENT_SYSTEM_UNAVAILABLE", /결제 시스템을 이용할 수 없습니다/],
  ])("서버가 카드 등록을 막으면(%s) 등록 버튼 대신 이유를 보인다", async (reason, copy) => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      paymentMethod: null,
      readiness: {
        hasBillingKey: false,
        hasValidConsent: false,
        cardRegistrationAvailable: false,
        cardRegistrationBlockedReason: reason,
      },
    });
    show();
    expect((await screen.findAllByText(copy)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /^카드 등록/ })).toBeNull();
    expect(
      screen.getAllByRole("link", { name: "이용 가능 시점 문의하기" })[0]?.getAttribute("href"),
    ).toBe("/support");
  });

  it("준비가 끝나면 필요 표시와 경고를 숨긴다", async () => {
    billingState.subscription = buildSubscription({
      readiness: { hasBillingKey: true, hasValidConsent: true },
      paymentMethod: {
        cardIssuer: "신한카드",
        cardLast4: "1234",
        registeredAt: "2026-11-10T09:00:00+09:00",
      },
    });
    show();
    expect(await screen.findByText("신한카드 끝자리 1234")).not.toBeNull();
    expect(screen.queryByText(/30일 뒤 종료됩니다/)).toBeNull();
    expect(screen.queryAllByText("필요")).toHaveLength(0);
  });

  it("결제 전 상태는 청구가 시작된 것이 아니라고 안내하고 준비가 되면 결제할 수 있다", async () => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      prePaymentSince: "2027-01-09T00:00:00+09:00",
      currentPeriodEnd: null,
      readiness: { hasBillingKey: true, hasValidConsent: true },
    });
    const user = userEvent.setup();
    show();
    expect(await screen.findByText(/실제 청구가 시작된 것이 아닙니다/)).not.toBeNull();
    expect(screen.getByText(/2027-01-09 00:00부터 결제를 기다리고 있습니다/)).not.toBeNull();
    expect(screen.queryByText("결제 기한")).toBeNull();
    const pay = screen.getByRole("button", { name: "지금 결제" });
    await waitFor(() => expect(pay).toHaveProperty("disabled", false));
    await user.click(pay);
    expect(billingState.subscription.status).toBe("PRE_PAYMENT");
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
    );
    await waitFor(() => expect(billingState.subscription.status).toBe("ACTIVE"));
    expect(await screen.findByText("결제가 완료됐습니다.")).not.toBeNull();
  });

  it.each([
    [49_900, true],
    [39_900, false],
  ])(
    "이전 실패 청구서가 %d원이고 지금 안내한 금액이 39,900원이면 결제 차단은 %s다",
    async (outstandingAmount, blocked) => {
      billingState.subscription = buildSubscription({
        status: "PRE_PAYMENT",
        outstandingAmount,
        nextChargeAmount: 39_900,
        latestInvoice: { invoiceId: 501, status: "FAILED" },
        readiness: { hasBillingKey: true, hasValidConsent: true },
      });
      const posted = vi.fn(() => errorResponse(402, "PAYMENT_FAILED", "실패"));
      server.use(http.post("/api/subscriptions/first-payment", posted));
      const user = userEvent.setup();
      const { queryClient } = show();
      const pay = await screen.findByRole("button", { name: "지금 결제" });
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      if (!blocked) {
        await waitFor(() => expect(pay).toHaveProperty("disabled", false));
        expect(screen.queryByText(/이전에 결제하지 못한 청구서 금액/)).toBeNull();
        return;
      }
      expect(screen.getByText(/이전에 결제하지 못한 청구서 금액\(49,900원\)/)).not.toBeNull();
      expect(pay.getAttribute("aria-disabled")).toBe("true");
      await user.click(pay);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(posted).not.toHaveBeenCalled();
    },
  );

  it("준비가 안 된 결제 전 상태에서는 결제 버튼을 막는다", async () => {
    billingState.subscription = buildSubscription({ status: "PRE_PAYMENT" });
    show();
    const button = (await screen.findByRole("button", { name: "지금 결제" })) as HTMLButtonElement;
    expect(button.getAttribute("aria-disabled")).toBe("true");
  });

  it("첫 결제가 거절되면 사유를 알리고 다시 결제하기 전에 결제 내역을 확인하게 한다", async () => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      readiness: { hasBillingKey: true, hasValidConsent: true },
    });
    server.use(
      http.post("/api/subscriptions/first-payment", () =>
        errorResponse(402, "PAYMENT_FAILED", "실패"),
      ),
    );
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "지금 결제" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
    );
    const alert = (await screen.findByRole("alert")).textContent;
    expect(alert).toContain("카드사에서 결제를 승인하지 않았습니다");
    expect(alert).toContain("결제 내역을 확인해 주세요");
    expect(alert).not.toContain("결제된 금액은 없습니다");
  });

  it.each([
    ["닫힌 앞선 시도 때문이어도 거절인지 알 수 없으므로 문의를 안내하고 막아 둔다", false],
    ["정말 진행 중이면 결과가 나올 때까지 결제를 막아 둔다", true],
  ])("첫 결제가 확인 중으로 거절됐을 때 %s", async (_name, inFlight) => {
    const ready = buildSubscription({
      status: "PRE_PAYMENT",
      readiness: { hasBillingKey: true, hasValidConsent: true },
    });
    billingState.subscription = ready;
    let attempts = 0;
    server.use(
      http.post("/api/subscriptions/first-payment", () => {
        attempts += 1;
        if (inFlight) {
          billingState.subscription = {
            ...ready,
            latestInvoice: { invoiceId: 77, status: "VERIFYING" },
          };
        }
        return errorResponse(409, "PAYMENT_VERIFYING", "확인 중");
      }),
    );
    const user = userEvent.setup();
    const { queryClient } = show();
    await user.click(await screen.findByRole("button", { name: "지금 결제" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("그대로이면 고객지원으로 문의해 주세요");
    expect(alert.textContent).not.toContain("하루 뒤");
    expect(alert.textContent).not.toContain("알려드립니다");
    if (!inFlight)
      billingState.subscription = { ...ready, latestInvoice: { invoiceId: 77, status: "FAILED" } };
    await queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
    await expectStillLocked(queryClient, "지금 결제");
    expect(attempts).toBe(1);
  });

  it("결제 결과를 확인 중이면 중복 결제를 막는다는 안내를 보여준다", async () => {
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      canRetryPayment: true,
      outstandingAmount: 59900,
      pastDueSince: "2027-02-09T00:00:00+09:00",
      restrictedAt: "2027-02-17T00:00:00+09:00",
      terminationAt: "2027-03-11T00:00:00+09:00",
    });
    server.use(
      http.post("/api/subscriptions/retry-payment/confirmed", () =>
        errorResponse(409, "PAYMENT_VERIFYING", "확인 중"),
      ),
    );
    const user = userEvent.setup();
    show();
    await user.click(await readyRetryButton());
    expect((await screen.findByRole("alert")).textContent).toContain("중복 결제를 막기 위해");
  });

  it("앞선 재결제를 확인하던 청구서가 실패로 바뀌어도 다시 청구하지 않는다", async () => {
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      canRetryPayment: true,
      outstandingAmount: 59900,
    });
    const post = vi.fn();
    server.use(
      http.post("/api/subscriptions/retry-payment/confirmed", () => {
        post();
        billingState.subscription.latestInvoice = { invoiceId: 47, status: "VERIFYING" };
        return errorResponse(409, "PAYMENT_VERIFYING", "확인 중");
      }),
    );
    const user = userEvent.setup();
    const { queryClient } = show();
    await user.click(await readyRetryButton());
    await screen.findByText(/중복 결제를 막기 위해/);
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(screen.queryByRole("button", { name: "결제 결과 다시 확인" })).toBeNull();
    billingState.subscription.latestInvoice = { invoiceId: 47, status: "FAILED" };
    await queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
    await expectStillLocked(queryClient, "지금 재결제");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["미청구였던 청구서가 진행을 거쳐 실패", "UNBILLED", true, "FAILED"],
    ["미청구였던 청구서가 바로 실패", "UNBILLED", false, "FAILED"],
    ["실패했던 청구서가 진행을 거쳐 다시 실패", "FAILED", true, "FAILED"],
    ["실패했던 청구서가 그대로", "FAILED", false, "FAILED"],
    ["미청구였던 청구서가 진행을 거쳐 미청구", "UNBILLED", true, "UNBILLED"],
  ] as const)(
    "재결제 응답이 유실되면 청구서가 실패로 바뀌어도 잠금을 유지한다 (%s)",
    async (_, before, inFlight, after) => {
      const invoice = (status: "UNBILLED" | "VERIFYING" | "FAILED") => {
        billingState.subscription.latestInvoice = { invoiceId: 47, status };
        billingState.invoices = [buildInvoiceItem({ invoiceId: 47, status })];
      };
      billingState.subscription = buildSubscription({
        ...readyRetry(),
        status: "PAST_DUE_GRACE",
        canRetryPayment: true,
        outstandingAmount: 59900,
      });
      invoice(before);
      const post = vi.fn();
      server.use(
        http.post("/api/subscriptions/retry-payment/confirmed", () => {
          post();
          if (inFlight) invoice("VERIFYING");
          return HttpResponse.error();
        }),
      );
      const user = userEvent.setup();
      const { queryClient } = show();
      await user.click(await readyRetryButton());
      await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(queryClient.isMutating()).toBe(0));
      invoice(after);
      await queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
      await expectStillLocked(queryClient, "지금 재결제");
      expect(post).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ["화면에 머문 채 진행을 거쳐 다시 실패", false],
    ["사무소를 왕복한 사이 실패", true],
  ])("전송 중에 실패가 보였고 응답까지 유실되면 계속 잠근다 (%s)", async (_, away) => {
    const invoice = (status: "UNBILLED" | "VERIFYING" | "FAILED") => {
      billingState.subscription.latestInvoice = { invoiceId: 47, status };
      billingState.invoices = [buildInvoiceItem({ invoiceId: 47, status })];
    };
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      canRetryPayment: true,
      outstandingAmount: 59900,
    });
    if (away) invoice("UNBILLED");
    const release = Promise.withResolvers<void>();
    const post = vi.fn();
    server.use(
      http.post("/api/subscriptions/retry-payment/confirmed", async () => {
        post();
        await release.promise;
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    const first = show();
    const client = first.queryClient;
    const reload = () => client.invalidateQueries({ queryKey: billingKeys.subscription });
    try {
      await user.click(await readyRetryButton());
      await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
      const original = client
        .getMutationCache()
        .getAll()
        .find((item) => item.state.status === "pending");
      if (away) {
        first.unmount();
        client.clear();
        invoice("FAILED");
        show(client);
        const check = await screen.findByRole("button", { name: "결제 결과 다시 확인" });
        await user.click(check);
        await waitFor(() => expect(check.getAttribute("aria-disabled")).not.toBe("true"));
        expect(screen.queryByText(/재결제가 거절됐습니다/)).toBeNull();
        const retry = screen.getByRole("button", { name: "지금 재결제" });
        expect(retry.getAttribute("aria-disabled")).toBe("true");
      } else {
        invoice("VERIFYING");
        await reload();
        invoice("FAILED");
        await reload();
      }
      release.resolve();
      await waitFor(() => expect(original?.state.status).toBe("error"));
      await expectStillLocked(client, "지금 재결제");
      expect(post).toHaveBeenCalledTimes(1);
    } finally {
      release.resolve();
    }
  });

  it.each([
    ["응답 유실 뒤 청구 취소", "CANCELLED", null, null],
    ["결제 완료", "PAID", null, /앞선 청구서는 결제가 완료됐습니다/],
    ["예전부터 실패", "FAILED", null, null],
    ["확인 중", "VERIFYING", "PAYMENT_VERIFYING", null],
    ["확인 중으로 거절된 뒤 실패", "FAILED", "PAYMENT_VERIFYING", null],
  ] as const)(
    "새 청구서가 나오면 앞선 청구서의 결과가 확정됐을 때만 푼다 (%s)",
    async (_, before, code, released) => {
      billingState.subscription = buildSubscription({
        ...readyRetry(),
        status: "PAST_DUE_GRACE",
        canRetryPayment: true,
        outstandingAmount: 59900,
      });
      const post = vi.fn();
      server.use(
        http.post("/api/subscriptions/retry-payment/confirmed", () => {
          post();
          billingState.subscription.latestInvoice = { invoiceId: 48, status: "FAILED" };
          billingState.invoices = [
            buildInvoiceItem({ invoiceId: 48, status: "FAILED" }),
            buildInvoiceItem({ invoiceId: 47, status: before }),
          ];
          return code ? errorResponse(409, code, "확인 중") : HttpResponse.error();
        }),
      );
      const user = userEvent.setup();
      const { queryClient } = show();
      await user.click(await readyRetryButton());
      await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(queryClient.isMutating()).toBe(0));
      const check = await screen.findByRole("button", { name: "결제 결과 다시 확인" });
      await user.click(check);
      if (released) {
        await screen.findByText(released);
        await readyRetryButton();
      } else {
        await waitFor(() => expect(check.getAttribute("aria-disabled")).not.toBe("true"));
        const retry = screen.getByRole("button", { name: "지금 재결제" });
        expect(retry.getAttribute("aria-disabled")).toBe("true");
      }
      expect(post).toHaveBeenCalledTimes(1);
    },
  );

  it("새 청구서가 나온 뒤 앞선 청구서가 진행을 거쳐 실패해도 새 청구서를 결제하지 않는다", async () => {
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      canRetryPayment: true,
      outstandingAmount: 59900,
    });
    const invoices = (before: "VERIFYING" | "FAILED") => {
      billingState.subscription.latestInvoice = { invoiceId: 48, status: "FAILED" };
      billingState.invoices = [
        buildInvoiceItem({ invoiceId: 48, status: "FAILED" }),
        buildInvoiceItem({ invoiceId: 47, status: before }),
      ];
    };
    const post = vi.fn();
    server.use(
      http.post("/api/subscriptions/retry-payment/confirmed", async ({ request }) => {
        post(await request.json());
        invoices("VERIFYING");
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    const { queryClient } = show();
    await user.click(await readyRetryButton());
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    const check = await screen.findByRole("button", { name: "결제 결과 다시 확인" });
    await user.click(check);
    await waitFor(() => expect(check.getAttribute("aria-disabled")).not.toBe("true"));
    expect(screen.getByRole("button", { name: "지금 재결제" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
    invoices("FAILED");
    await expectStillLocked(queryClient, "지금 재결제");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["새 청구서가 나온 뒤", 48],
    ["같은 청구서에서", 47],
  ] as const)(
    "%s 한 번의 확인 중에 진행 중에서 실패로 바뀌어도 잠금을 유지한다",
    async (_, latestId) => {
      billingState.subscription = buildSubscription({
        ...readyRetry(),
        status: "PAST_DUE_GRACE",
        canRetryPayment: true,
        outstandingAmount: 59900,
      });
      const post = vi.fn();
      const seen: string[] = [];
      server.use(
        http.post("/api/subscriptions/retry-payment/confirmed", () => {
          post();
          billingState.subscription.latestInvoice = { invoiceId: latestId, status: "FAILED" };
          billingState.invoices = [
            buildInvoiceItem({ invoiceId: 48, status: "FAILED" }),
            buildInvoiceItem({ invoiceId: 47, status: "VERIFYING" }),
          ];
          return HttpResponse.error();
        }),
        // 첫 상세 조회만 확인 중으로 답하고, 바로 이어지는 조회부터 실패로 답한다.
        http.get("/api/billing/invoices/47", () => {
          const detail = invoiceDetail(47);
          if (!detail) return mockErrors.notFound();
          if (post.mock.calls.length > 0) {
            seen.push(detail.status);
            billingState.invoices = [
              buildInvoiceItem({ invoiceId: 48, status: "FAILED" }),
              buildInvoiceItem({ invoiceId: 47, status: "FAILED" }),
            ];
          }
          return HttpResponse.json(detail);
        }),
      );
      const user = userEvent.setup();
      const { queryClient } = show();
      await user.click(await readyRetryButton());
      await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(queryClient.isMutating()).toBe(0));
      await expectStillLocked(queryClient, "지금 재결제");
      expect(seen[0]).toBe("VERIFYING");
      expect(post).toHaveBeenCalledTimes(1);
    },
  );

  it("앞선 시도를 확인하던 재결제는 미청구로 돌아와도 풀지 않는다", async () => {
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      canRetryPayment: true,
      outstandingAmount: 59900,
    });
    server.use(
      http.post("/api/subscriptions/retry-payment/confirmed", () => {
        billingState.subscription.latestInvoice = { invoiceId: 47, status: "UNBILLED" };
        billingState.invoices = [buildInvoiceItem({ invoiceId: 47, status: "UNBILLED" })];
        return errorResponse(409, "PAYMENT_VERIFYING", "확인 중");
      }),
    );
    const user = userEvent.setup();
    show();
    await user.click(await readyRetryButton());
    const check = await screen.findByRole("button", { name: "결제 결과 다시 확인" });
    await user.click(check);
    await waitFor(() => expect(check.getAttribute("aria-disabled")).not.toBe("true"));
    const retry = screen.getByRole("button", { name: "지금 재결제" });
    expect(retry.getAttribute("aria-disabled")).toBe("true");
  });

  it("재결제 응답이 유실되면 청구서를 조회하고 재결제를 다시 요청하지 않는다", async () => {
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      outstandingAmount: 59_900,
      canRetryPayment: true,
    });
    let attempts = 0;
    let invoiceLookups = 0;
    server.use(
      http.post("/api/subscriptions/retry-payment/confirmed", () => {
        attempts += 1;
        return HttpResponse.error();
      }),
      http.get("/api/billing/invoices/47", () => {
        if (attempts > 0) invoiceLookups += 1;
      }),
    );
    const user = userEvent.setup();
    show();
    const retry = await readyRetryButton();
    await user.click(retry);

    expect(await screen.findByText(/결제 결과를 확인하고 있습니다/)).not.toBeNull();
    expect(retry.getAttribute("aria-disabled")).toBe("true");
    const beforeCheck = invoiceLookups;
    await user.click(screen.getByRole("button", { name: "결제 결과 다시 확인" }));
    await waitFor(() => expect(invoiceLookups).toBe(beforeCheck + 1));
    await user.click(retry);
    expect(attempts).toBe(1);
  });

  it.each([
    ["청구서가 새로 생겨 실패", null, false, { invoiceId: 9, status: "FAILED" }],
    [
      "앞선 실패 청구서가 진행을 거쳐 다시 실패",
      "FAILED",
      true,
      { invoiceId: 4, status: "FAILED" },
    ],
    ["앞선 실패 청구서가 그대로", "FAILED", false, { invoiceId: 4, status: "FAILED" }],
    ["아직 진행 중", null, true, { invoiceId: 9, status: "VERIFYING" }],
    ["청구서가 없음", null, false, null],
  ] as const)(
    "첫 결제 응답이 유실되면 청구서가 실패로 바뀌어도 같은 탭에서 다시 결제하지 않는다 (%s)",
    async (_, before, inFlight, after) => {
      const ready = { hasBillingKey: true, hasValidConsent: true };
      const subscription = (
        latestInvoice: { invoiceId: number; status: "FAILED" | "VERIFYING" } | null,
      ) => {
        billingState.subscription = buildSubscription({
          status: "PRE_PAYMENT",
          readiness: ready,
          latestInvoice,
        });
      };
      subscription(before === null ? null : { invoiceId: 4, status: before });
      const post = vi.fn();
      server.use(
        http.post("/api/subscriptions/first-payment", () => {
          post();
          if (inFlight) subscription({ invoiceId: after?.invoiceId ?? 9, status: "VERIFYING" });
          return HttpResponse.error();
        }),
      );
      const user = userEvent.setup();
      const { queryClient } = show();
      await user.click(await screen.findByRole("button", { name: "지금 결제" }));
      await user.click(
        within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
      );
      await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(queryClient.isMutating()).toBe(0));
      subscription(after);
      await queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
      await expectStillLocked(queryClient, "지금 결제");
      expect(post).toHaveBeenCalledTimes(1);
    },
  );

  it("첫 결제 응답이 유실된 뒤 서버에서 결제 완료가 확인되면 단추를 누르지 않아도 확인 중 상태를 푼다", async () => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      readiness: { hasBillingKey: true, hasValidConsent: true },
    });
    server.use(
      http.post("/api/subscriptions/first-payment", () => {
        billingState.subscription = buildSubscription({
          status: "ACTIVE",
          latestInvoice: { invoiceId: 9, status: "PAID" },
        });
        return errorResponse(408, "TEMPORARY_ERROR", "응답 중단");
      }),
    );
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "지금 결제" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
    );
    expect(await screen.findByText("청구서에서 결제 완료를 확인했습니다.")).not.toBeNull();
    await waitFor(() => expect(screen.queryByText(/결제 결과를 확인하고 있습니다/)).toBeNull());
  });

  it("미납 화면에 이미 결제된 청구서만 있으면 재결제를 요청하거나 완료로 간주하지 않는다", async () => {
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      outstandingAmount: 59900,
      canRetryPayment: true,
      latestInvoice: { invoiceId: 5, status: "PAID" },
    });
    const post = vi.fn(() => HttpResponse.error());
    server.use(http.post(/\/api\/subscriptions\/retry-payment(?:\/confirmed)?$/, post));
    const user = userEvent.setup();
    const { queryClient } = show();
    const retry = await screen.findByRole("button", { name: "지금 재결제" });
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(retry.getAttribute("aria-disabled")).toBe("true");
    await user.click(retry);
    expect(post).not.toHaveBeenCalled();
    expect(screen.queryByText("청구서에서 결제 완료를 확인했습니다.")).toBeNull();
  });
  it("결제 응답을 기다리는 사이 구독 조회가 먼저 결제 완료를 가져와도 확인 중 상태의 기준은 요청 전 값이다", async () => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      readiness: { hasBillingKey: true, hasValidConsent: true },
      latestInvoice: { invoiceId: 4, status: "PAID" },
    });
    let refetchNow: () => Promise<unknown> = () => Promise.resolve();
    server.use(
      http.post("/api/subscriptions/first-payment", async () => {
        // 서버는 결제를 승인했지만 응답이 늦어지는 사이 구독 조회가 먼저 새 청구서의 결제 완료를 가져온다.
        billingState.subscription = buildSubscription({
          status: "ACTIVE",
          latestInvoice: { invoiceId: 9, status: "PAID" },
        });
        await refetchNow();
        await new Promise((resolve) => setTimeout(resolve, 100));
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    const { queryClient } = show();
    refetchNow = () => queryClient.refetchQueries({ queryKey: billingKeys.subscription });
    await user.click(await screen.findByRole("button", { name: "지금 결제" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
    );
    // 기준이 요청 전(청구서 4)이므로 다른 청구서 9의 PAID가 이번 결제의 증거로 인정되어 잠금이 풀린다.
    expect(await screen.findByText("청구서에서 결제 완료를 확인했습니다.")).not.toBeNull();
  });

  it.each(["첫 결제", "재결제"])(
    "%s를 결제사에 보내지 않았다는 503이면 결제되지 않았음을 알리고 직접 다시 누를 수 있게 한다",
    async (kind) => {
      const first = kind === "첫 결제";
      billingState.subscription = first
        ? buildSubscription({
            status: "PRE_PAYMENT",
            readiness: { hasBillingKey: true, hasValidConsent: true },
          })
        : buildSubscription({
            ...readyRetry(),
            status: "PAST_DUE_GRACE",
            canRetryPayment: true,
            outstandingAmount: 59_900,
          });
      let attempts = 0;
      server.use(
        http.post(/\/api\/subscriptions\/(first-payment|retry-payment\/confirmed)$/, () => {
          attempts += 1;
          return errorResponse(503, "PAYMENT_SYSTEM_UNAVAILABLE", "결제 시스템 오류");
        }),
      );
      const user = userEvent.setup();
      show();
      if (first) {
        await user.click(await screen.findByRole("button", { name: "지금 결제" }));
        await user.click(
          within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
        );
      } else {
        await user.click(await readyRetryButton());
      }
      expect(await screen.findByText(/이번 요청으로 결제된 금액은 없습니다/)).not.toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(attempts).toBe(1);
      expect(screen.queryByText(/결제 결과를 확인하고 있습니다/)).toBeNull();
      // 단추가 실제로 다시 눌려 새 요청이 나가는지까지 본다.
      if (first) {
        await user.click(await screen.findByRole("button", { name: "지금 결제" }));
        await user.click(
          within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
        );
      } else {
        await user.click(await readyRetryButton());
      }
      await waitFor(() => expect(attempts).toBe(2));
    },
  );

  it.each(["조회 실패", "확인 중", "결제 완료", "이용 중"])(
    "보내지 않았다는 503 뒤 새로 읽은 상태가 %s이면 다시 결제하라고 권하지 않는다",
    async (after) => {
      const before = buildSubscription({
        status: "PRE_PAYMENT",
        readiness: { hasBillingKey: true, hasValidConsent: true },
      });
      billingState.subscription = before;
      let attempts = 0;
      server.use(
        http.post("/api/subscriptions/first-payment", () => {
          attempts += 1;
          if (after === "조회 실패")
            server.use(http.get("/api/subscriptions/current", () => mockErrors.server()));
          else if (after === "이용 중")
            billingState.subscription = buildSubscription({ status: "ACTIVE" });
          else
            billingState.subscription = {
              ...before,
              latestInvoice: { invoiceId: 88, status: after === "확인 중" ? "VERIFYING" : "PAID" },
            };
          return errorResponse(503, "PAYMENT_SYSTEM_UNAVAILABLE", "결제 시스템 오류");
        }),
      );
      const user = userEvent.setup();
      show();
      await user.click(await screen.findByRole("button", { name: "지금 결제" }));
      await user.click(
        within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
      );
      expect(await screen.findByText(/앞선 결제가 처리됐을 수 있으니/)).not.toBeNull();
      expect(screen.queryByText(/잠시 뒤에 다시 시도/)).toBeNull();
      const pay = screen.queryByRole<HTMLButtonElement>("button", { name: "지금 결제" });
      if (pay) await user.click(pay);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(attempts).toBe(1);
    },
  );

  it.each([
    [502, "BAD_GATEWAY"],
    [503, "SERVICE_UNAVAILABLE"],
    [504, "GATEWAY_TIMEOUT"],
  ])("첫 결제가 %s %s이면 결제 여부를 단정하지 않고 다시 요청하지 않는다", async (status, code) => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      readiness: { hasBillingKey: true, hasValidConsent: true },
    });
    let attempts = 0;
    server.use(
      http.post("/api/subscriptions/first-payment", () => {
        attempts += 1;
        return errorResponse(status, code, "서버 오류");
      }),
    );
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "지금 결제" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
    );
    expect(await screen.findByText(/결제 결과를 확인하고 있습니다/)).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(attempts).toBe(1);
    expect(document.body.textContent).not.toMatch(
      /카드 정보는 저장되지 않았|결제된 금액은 없습니다|Failed to fetch|서버에 연결하지 못했습니다/,
    );
    expect(screen.getByRole("button", { name: "결제 결과 다시 확인" })).not.toBeNull();
    expect(screen.getAllByRole("link", { name: "결제 내역" }).length).toBeGreaterThan(0);
  });

  it("변경 요청의 자동 재시도가 켜진 클라이언트에서도 첫 결제와 재결제 요청은 한 번만 나간다", async () => {
    for (const [path, subscription, open] of [
      [
        "/api/subscriptions/first-payment",
        () =>
          buildSubscription({
            status: "PRE_PAYMENT",
            readiness: { hasBillingKey: true, hasValidConsent: true },
          }),
        async (user: ReturnType<typeof userEvent.setup>) => {
          await user.click(await screen.findByRole("button", { name: "지금 결제" }));
          await user.click(
            within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
          );
        },
      ],
      [
        "/api/subscriptions/retry-payment/confirmed",
        () =>
          buildSubscription({
            ...readyRetry(),
            status: "PAST_DUE_GRACE",
            canRetryPayment: true,
            outstandingAmount: 59_900,
          }),
        async (user: ReturnType<typeof userEvent.setup>) => {
          await user.click(await readyRetryButton());
        },
      ],
    ] as const) {
      billingState.subscription = subscription();
      let attempts = 0;
      server.use(
        http.post(path, () => {
          attempts += 1;
          return HttpResponse.error();
        }),
      );
      const user = userEvent.setup();
      show(retryingClient());
      await open(user);
      expect(await screen.findByText(/결제 결과를 확인하고 있습니다/)).not.toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(attempts).toBe(1);
      cleanup();
      server.resetHandlers();
      resetBillingState();
    }
  });

  it("결제 확인 창에서 결제하기를 빠르게 두 번 눌러도 결제 요청은 한 번만 나간다", async () => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      readiness: { hasBillingKey: true, hasValidConsent: true },
    });
    let attempts = 0;
    server.use(
      http.post("/api/subscriptions/first-payment", async () => {
        attempts += 1;
        await delay(150);
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "지금 결제" }));
    await user.dblClick(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
    );
    expect(await screen.findByText(/결제 결과를 확인하고 있습니다/)).not.toBeNull();
    expect(attempts).toBe(1);
  });

  it("지금 재결제를 빠르게 두 번 눌러도 결제 요청은 한 번만 나간다", async () => {
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      outstandingAmount: 59_900,
      canRetryPayment: true,
    });
    let attempts = 0;
    server.use(
      http.post("/api/subscriptions/retry-payment/confirmed", async () => {
        attempts += 1;
        await delay(150);
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    show();
    await user.dblClick(await readyRetryButton());
    expect(await screen.findByText(/결제 결과를 확인하고 있습니다/)).not.toBeNull();
    expect(attempts).toBe(1);
  });

  it.each(["승인", "거절", "응답 유실"] as const)(
    "재결제 전송 중 같은 사무소를 다시 열어도 미납 조회만으로 잠금을 풀지 않는다 (%s)",
    async (outcome) => {
      const invoiceId = 47;
      billingState.subscription = buildSubscription({
        ...readyRetry(),
        status: "PAST_DUE_GRACE",
        outstandingAmount: 59_900,
        canRetryPayment: true,
      });
      const gate = Promise.withResolvers<void>();
      const posted = vi.fn();
      server.use(
        http.post("/api/subscriptions/retry-payment/confirmed", async () => {
          posted();
          await gate.promise;
          if (outcome === "거절") return errorResponse(402, "PAYMENT_FAILED", "거절");
          if (outcome === "응답 유실") return HttpResponse.error();
          billingState.subscription = buildSubscription({
            status: "ACTIVE",
            latestInvoice: { invoiceId, status: "PAID" },
          });
          return HttpResponse.json({ status: "ACTIVE", invoiceId, paymentStatus: "PAID" });
        }),
      );
      const user = userEvent.setup();
      const first = show();
      try {
        await user.click(await readyRetryButton());
        await waitFor(() => expect(posted).toHaveBeenCalledTimes(1));
        first.unmount();
        show(first.queryClient);
        await screen.findByText(/결제 처리 중입니다/);
        await act(async () => {
          await first.queryClient.refetchQueries({ queryKey: billingKeys.subscription });
        });
        const retry = screen.getByRole("button", { name: "지금 재결제" });
        expect(retry.getAttribute("aria-disabled")).toBe("true");
        await user.click(retry);
        expect(screen.queryByRole("button", { name: "결제 결과 다시 확인" })).toBeNull();
        expect(posted).toHaveBeenCalledTimes(1);
      } finally {
        gate.resolve();
      }
      if (outcome === "거절") {
        await screen.findByText(/카드사에서 결제를 승인하지 않았습니다/);
        expect(
          screen.getByRole("button", { name: "지금 재결제" }).getAttribute("aria-disabled"),
        ).toBeNull();
      } else if (outcome === "승인") {
        await screen.findByText("결제가 완료됐습니다.");
        expect(screen.queryByRole("button", { name: "지금 재결제" })).toBeNull();
      } else {
        await screen.findByRole("button", { name: "결제 결과 다시 확인" });
        expect(
          screen.getByRole("button", { name: "지금 재결제" }).getAttribute("aria-disabled"),
        ).toBe("true");
      }
      expect(posted).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["승인", "거절", "응답 유실"] as const)(
    "앞 사무소의 늦은 첫 결제 응답이 다른 사무소의 전송 잠금을 변경하지 않는다 (%s)",
    async (outcome) => {
      billingState.subscription = buildSubscription({
        status: "PRE_PAYMENT",
        readiness: { hasBillingKey: true, hasValidConsent: true },
      });
      const user = userEvent.setup();
      const a = Promise.withResolvers<void>();
      const b = Promise.withResolvers<void>();
      let posts = 0;
      server.use(
        http.post("/api/subscriptions/first-payment", async () => {
          posts += 1;
          if (posts === 1) {
            await a.promise;
            if (outcome === "승인")
              return HttpResponse.json({ status: "ACTIVE", paymentStatus: "PAID", invoiceId: 43 });
            if (outcome === "거절") return errorResponse(402, "PAYMENT_FAILED", "거절");
            return HttpResponse.error();
          }
          await b.promise;
          return HttpResponse.error();
        }),
      );
      async function pay() {
        const open = await screen.findByRole("button", { name: "지금 결제" });
        await waitFor(() => expect(open.getAttribute("aria-disabled")).toBeNull());
        await user.click(open);
        await user.click(
          within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
        );
      }
      const first = show();
      const client = first.queryClient;
      try {
        await pay();
        await waitFor(() => expect(posts).toBe(1));
        first.unmount();
        renderOffice(<SubscriptionScreen />, {
          role: "OWNER",
          context: { officeId: 13 },
          queryClient: client,
        });
        await pay();
        await waitFor(() => expect(posts).toBe(2));
        const second = client.getQueryData(billingKeys.pendingPaymentCheck(13));
        expect(second).toMatchObject({ phase: "sending" });
        a.resolve();
        await waitFor(() => expect(client.isMutating()).toBe(1));
        expect(client.getQueryData(billingKeys.pendingPaymentCheck(13))).toBe(second);
        expect(
          screen.getByRole("button", { name: "지금 결제" }).getAttribute("aria-disabled"),
        ).toBe("true");
        expect(screen.queryByRole("button", { name: "결제 결과 다시 확인" })).toBeNull();
      } finally {
        a.resolve();
        b.resolve();
      }
      await screen.findByRole("button", { name: "결제 결과 다시 확인" });
      expect(posts).toBe(2);
    },
  );

  it.each([
    "전송 중",
    "결과 불명",
    "확정 거절",
    "응답 유실과 새로 실패한 청구서",
    "응답 유실과 전부터 실패였던 청구서",
  ])("첫 결제 %s에 조회를 비우고 사무소를 왕복해도 다시 청구하지 않는다", async (timing) => {
    // 거절 응답을 직접 받았을 때만 푼다. 서버는 승인될 수도 있는 청구서를 실패로 닫기도 한다.
    const isConfirmed = timing === "확정 거절";
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      readiness: { hasBillingKey: true, hasValidConsent: true },
      latestInvoice:
        timing === "응답 유실과 전부터 실패였던 청구서"
          ? { invoiceId: 45, status: "FAILED" }
          : null,
    });
    const user = userEvent.setup();
    const release = Promise.withResolvers<void>();
    const posted = vi.fn();
    server.use(
      http.post("/api/subscriptions/first-payment", async () => {
        posted();
        await release.promise;
        if (timing === "확정 거절") return errorResponse(402, "PAYMENT_FAILED", "거절");
        return HttpResponse.error();
      }),
    );
    const first = show();
    const client = first.queryClient;
    try {
      const pay = await screen.findByRole("button", { name: "지금 결제" });
      await waitFor(() => expect(pay).toHaveProperty("disabled", false));
      await user.click(pay);
      await user.click(
        within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
      );
      await waitFor(() => expect(posted).toHaveBeenCalledTimes(1));
      if (timing === "결과 불명") {
        release.resolve();
        await screen.findByRole("button", { name: "결제 결과 다시 확인" });
      }
      const firstRequest = client
        .getMutationCache()
        .getAll()
        .find((item) => item.state.status === "pending");
      first.unmount();
      client.clear();
      const second = renderOffice(<SubscriptionScreen />, {
        role: "OWNER",
        context: { officeId: 13 },
        queryClient: client,
      });
      const otherPay = await screen.findByRole("button", { name: "지금 결제" });
      await waitFor(() => expect(otherPay).toHaveProperty("disabled", false));
      expect(screen.queryByRole("button", { name: "결제 결과 다시 확인" })).toBeNull();
      second.unmount();
      client.clear();
      if (timing !== "전송 중" && timing !== "결과 불명") {
        billingState.subscription = buildSubscription({
          ...billingState.subscription,
          latestInvoice: { invoiceId: 45, status: "FAILED" },
        });
        release.resolve();
        await waitFor(() => expect(firstRequest?.state.status).toBe("error"));
      }
      show(client);
      const recheck = await screen.findByRole("button", { name: "결제 결과 다시 확인" });
      release.resolve();
      await user.click(recheck);
      const returned = screen.getByRole("button", { name: "지금 결제" });
      if (isConfirmed) {
        await waitFor(() => expect(returned).toHaveProperty("disabled", false));
        expect(posted).toHaveBeenCalledTimes(1);
        return;
      }
      await waitFor(() => expect(client.isMutating()).toBe(0));
      expect(returned).toHaveProperty("disabled", true);
      await user.click(returned);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(posted).toHaveBeenCalledTimes(1);
    } finally {
      release.resolve();
    }
  });

  it("종료 청구서 승인 응답 뒤 미납 조회가 남아 있어도 다시 구독을 보내지 않는다", async () => {
    billingState.subscription = buildSubscription({
      status: "ENDED",
      isInReturnPeriod: true,
      canRetryPayment: true,
      outstandingAmount: 59900,
      nextChargeAmount: null,
      latestInvoice: { invoiceId: 501, status: "FAILED" },
      readiness: {
        hasBillingKey: true,
        hasValidConsent: true,
        cardRegistrationAvailable: true,
      },
    });
    billingState.invoices = [buildInvoiceItem({ invoiceId: 501, status: "FAILED" })];
    const posted = vi.fn();
    const gate = Promise.withResolvers<void>();
    server.use(
      http.post("/api/subscriptions/retry-payment/confirmed", async () => {
        posted();
        await gate.promise;
        return HttpResponse.json({ status: "ACTIVE", invoiceId: 501, paymentStatus: "PAID" });
      }),
    );
    const user = userEvent.setup();
    const first = show();
    try {
      await user.click(await screen.findByRole("button", { name: "다시 구독하기" }));
      await waitFor(() => expect(posted).toHaveBeenCalledTimes(1));
      first.unmount();
      show(first.queryClient);
      const retry = await screen.findByRole("button", { name: "다시 구독하기" });
      expect(retry.getAttribute("aria-disabled")).toBe("true");
      await user.click(retry);
    } finally {
      gate.resolve();
    }
    await screen.findByRole("button", { name: "결제 결과 다시 확인" });
    const retry = await screen.findByRole("button", { name: "다시 구독하기" });
    expect(retry.getAttribute("aria-disabled")).toBe("true");
    await user.click(retry);
    expect(posted).toHaveBeenCalledTimes(1);
  });

  it("결제 요청의 시간 제한은 서버가 카드사 승인을 기다리는 65초보다 길다", () => {
    expect(PAYMENT_REQUEST_TIMEOUT_MS).toBeGreaterThan(65_000);
  });

  it.each([
    ["/api/subscriptions/first-payment", () => requestFirstPayment()],
    ["/api/subscriptions/retry-payment/confirmed", () => requestConfirmedRetryPayment(47, 59900)],
    [
      "/api/subscriptions/billing-key",
      () => registerBillingKey({ authKey: "a", customerKey: "c", cardNoticeVersion: "1" }),
    ],
  ])("%s 요청에는 결제 시간 제한이 적용된다", async (path, send) => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    server.use(http.post(path, () => HttpResponse.json({})));
    await send().catch(() => undefined);
    expect(timeoutSpy).toHaveBeenCalledWith(PAYMENT_REQUEST_TIMEOUT_MS);
    timeoutSpy.mockRestore();
  });

  it.each(["PRE_PAYMENT", "PAST_DUE_GRACE", "PAST_DUE_RESTRICTED"] as const)(
    "청구서가 결제 완료로 바뀌어도 구독이 %s이면 결과 조회만 허용한다",
    async (status) => {
      const first = status === "PRE_PAYMENT";
      const invoiceId = 47;
      billingState.subscription = buildSubscription({
        status,
        outstandingAmount: first ? 0 : 59_900,
        canRetryPayment: !first,
        readiness: { hasBillingKey: true, hasValidConsent: true, cardRegistrationAvailable: true },
        latestInvoice: first ? null : { invoiceId, status: "FAILED" },
      });
      billingState.invoices = [buildInvoiceItem({ invoiceId, status: "FAILED" })];
      const posted = vi.fn();
      server.use(
        http.post(
          first ? "/api/subscriptions/first-payment" : "/api/subscriptions/retry-payment/confirmed",
          () => {
            billingState.invoices = [buildInvoiceItem({ invoiceId, status: "PAID" })];
            posted();
            billingState.subscription = {
              ...billingState.subscription,
              latestInvoice: { invoiceId, status: "PAID" },
            };
            return HttpResponse.error();
          },
        ),
      );
      const user = userEvent.setup();
      show();
      const label = first ? "지금 결제" : "지금 재결제";
      const button = await screen.findByRole("button", { name: label });
      await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
      await user.click(button);
      if (first) {
        const dialog = await screen.findByRole("dialog");
        await user.click(within(dialog).getByRole("button", { name: "결제하기" }));
      }

      await user.click(await screen.findByRole("button", { name: "결제 결과 다시 확인" }));
      await screen.findByText(/청구서는 결제 완료이지만/);
      const again = screen.getByRole("button", { name: label });
      expect(again.getAttribute("aria-disabled")).toBe("true");
      await user.click(again);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(posted).toHaveBeenCalledTimes(1);

      billingState.subscription = buildSubscription({
        status: "ACTIVE",
        latestInvoice: { invoiceId, status: "PAID" },
      });
      const check = screen.getByRole("button", { name: "결제 결과 다시 확인" });
      await waitFor(() => expect(check.getAttribute("aria-disabled")).toBeNull());
      await user.click(check);
      await screen.findByText("청구서에서 결제 완료를 확인했습니다.");
      expect(posted).toHaveBeenCalledTimes(1);
    },
  );

  it("재결제 응답 유실 뒤 기존 청구서가 결제 완료되면 단추를 누르지 않아도 알린다", async () => {
    const invoiceId = 47;
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      outstandingAmount: 59_900,
      canRetryPayment: true,
    });
    server.use(
      http.post("/api/subscriptions/retry-payment/confirmed", () => {
        billingState.invoices = [buildInvoiceItem({ invoiceId, status: "PAID" })];
        billingState.subscription = buildSubscription({
          status: "ACTIVE",
          latestInvoice: { invoiceId, status: "PAID" },
        });
        return errorResponse(408, "TEMPORARY_ERROR", "응답 중단");
      }),
    );

    const user = userEvent.setup();
    show();
    await user.click(await readyRetryButton());
    expect(await screen.findByText("청구서에서 결제 완료를 확인했습니다.")).not.toBeNull();
  });

  it("청구서 상세만 결제 완료이고 현재 청구 상태가 미납이면 완료를 표시하지 않는다", async () => {
    const invoiceId = 47;
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      outstandingAmount: 59_900,
      canRetryPayment: true,
    });
    server.use(
      http.post("/api/subscriptions/retry-payment/confirmed", () => {
        billingState.invoices = [buildInvoiceItem({ invoiceId, status: "PAID" })];
        return errorResponse(408, "TEMPORARY_ERROR", "응답 중단");
      }),
    );
    const user = userEvent.setup();
    show();
    const retry = await readyRetryButton();
    await user.click(retry);
    const check = await screen.findByRole("button", { name: "결제 결과 다시 확인" });
    await user.click(check);
    await waitFor(() => expect(check.getAttribute("aria-disabled")).not.toBe("true"));

    expect(screen.queryByText("청구서에서 결제 완료를 확인했습니다.")).toBeNull();
    expect(screen.getByText(/결제 결과를 확인하고 있습니다/)).not.toBeNull();
    expect(retry.getAttribute("aria-disabled")).toBe("true");
  });

  it("결제 응답 유실 뒤 구독 조회가 실패했다 복구돼도 재결제를 잠근다", async () => {
    let subscriptionReadFailed = false;
    let attempts = 0;
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      outstandingAmount: 59_900,
      canRetryPayment: true,
    });
    server.use(
      http.get("/api/subscriptions/current", () =>
        subscriptionReadFailed ? mockErrors.server() : HttpResponse.json(billingState.subscription),
      ),
      http.post("/api/subscriptions/retry-payment/confirmed", () => {
        attempts += 1;
        subscriptionReadFailed = true;
        return errorResponse(408, "TEMPORARY_ERROR", "응답 중단");
      }),
    );
    const user = userEvent.setup();
    show();
    await user.click(await readyRetryButton());
    // 이미 불러온 구독 화면은 다시 불러오기에 실패해도 유지되고 안내만 더해진다. 그동안에도 재결제는 잠겨 있어야 한다.
    const refetch = await screen.findByRole("button", { name: "다시 불러오기" });
    expect(screen.getByText(/최신 내용을 불러오지 못했습니다/)).not.toBeNull();
    expect(screen.getByRole("button", { name: "지금 재결제" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
    subscriptionReadFailed = false;
    await user.click(refetch);
    const retry = await screen.findByRole("button", { name: "지금 재결제" });
    expect(retry.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText(/결제 결과를 확인하고 있습니다/)).not.toBeNull();

    await user.click(retry);
    expect(attempts).toBe(1);
  });

  it("결제 결과를 다시 확인할 때 구독 조회가 실패하면 결제 완료로 보지 않고 재결제를 계속 잠근다", async () => {
    let subscriptionReadFailed = false;
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      outstandingAmount: 59_900,
      canRetryPayment: true,
    });
    server.use(
      http.get("/api/subscriptions/current", () =>
        subscriptionReadFailed ? mockErrors.server() : HttpResponse.json(billingState.subscription),
      ),
      http.post("/api/subscriptions/retry-payment/confirmed", () => {
        billingState.invoices = [buildInvoiceItem({ invoiceId: 47, status: "PAID" })];
        return errorResponse(408, "TEMPORARY_ERROR", "응답 중단");
      }),
    );
    const user = userEvent.setup();
    show();
    await user.click(await readyRetryButton());
    const check = await screen.findByRole("button", { name: "결제 결과 다시 확인" });
    subscriptionReadFailed = true;
    await user.click(check);
    await waitFor(() => expect(check.getAttribute("aria-disabled")).not.toBe("true"));
    expect(screen.queryByText("청구서에서 결제 완료를 확인했습니다.")).toBeNull();
    expect(screen.getByRole("button", { name: "지금 재결제" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
  });

  it("카드나 동의가 없으면 결제 수단 필요 오류를 보여준다", async () => {
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      outstandingAmount: 59_900,
      canRetryPayment: true,
    });
    server.use(
      http.post("/api/subscriptions/retry-payment/confirmed", () =>
        errorResponse(402, "PAYMENT_METHOD_REQUIRED", "필요"),
      ),
    );
    const user = userEvent.setup();
    show();
    await user.click(await readyRetryButton());
    expect((await screen.findByRole("alert")).textContent).toContain(
      "결제수단 등록과 결제 조건 동의가 먼저 필요합니다",
    );
  });

  it("미납 유예에서는 밀린 금액과 단계별 시각을 보여주고 재결제가 불가하면 버튼을 막는다", async () => {
    billingState.subscription = buildSubscription({
      status: "PAST_DUE_GRACE",
      canRetryPayment: false,
      outstandingAmount: 59900,
      pastDueSince: "2027-02-09T00:00:00+09:00",
      restrictedAt: "2027-02-17T00:00:00+09:00",
      terminationAt: "2027-03-11T00:00:00+09:00",
      latestInvoice: {
        invoiceId: 5,
        status: "FAILED",
        nextRetryAt: "2027-02-09T01:00:00+09:00",
        lastFailureCategory: "CARD_UNUSABLE",
      },
    });
    show();
    expect(await screen.findByText("미납 유예")).not.toBeNull();
    expect(screen.getByText("59,900원")).not.toBeNull();
    expect(screen.getByText("2027-02-17 00:00")).not.toBeNull();
    expect(screen.getByText("2027-03-11 00:00")).not.toBeNull();
    expect(screen.getByText(/다른 카드로 교체해 주세요/)).not.toBeNull();
    expect(screen.getByText(/다음 자동 재시도 2027-02-09 01:00/)).not.toBeNull();
    const button = screen.getByRole("button", { name: "지금 재결제" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
  });

  it("미납 제한 상태는 쓰기 제한과 허용 범위를 안내한다", async () => {
    billingState.subscription = buildSubscription({
      status: "PAST_DUE_RESTRICTED",
      outstandingAmount: 59_900,
      canRetryPayment: true,
    });
    show();
    expect(await screen.findByText(/새 업무 입력이 제한됐습니다/)).not.toBeNull();
  });

  it("인증 중단 상태는 안내로 연결한다", async () => {
    billingState.subscription = buildSubscription({ status: "SUSPENDED" });
    show();
    expect(await screen.findByText("인증 중단")).not.toBeNull();
    expect(screen.getByRole("link", { name: "인증 중단 안내 보기" })).not.toBeNull();
  });

  it("종료 상태에서는 반환 기간 종료일을 보여준다", async () => {
    billingState.subscription = buildSubscription({
      status: "ENDED",
      isInReturnPeriod: true,
      returnPeriodEndsAt: "2027-04-10T00:00:00+09:00",
      canRetryPayment: true,
    });
    show();
    expect(await screen.findByText("2027-04-10까지 자료를 내보낼 수 있습니다.")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "다시 구독하기" })).toBeNull();
    expect(screen.queryByRole("button", { name: "지금 재결제" })).toBeNull();
    expect(screen.getByRole("list", { name: "결제 준비 상태" })).not.toBeNull();
    expect(screen.getByRole("link", { name: "자료 내보내기 안내 보기" })).not.toBeNull();
  });

  it.each([
    { hasValidConsent: false, outstandingAmount: 39900 },
    { hasValidConsent: true, outstandingAmount: 39000 },
  ])(
    "종료 후 동의 또는 금액이 맞지 않으면 재구독 청구를 막는다 (%j)",
    async ({ hasValidConsent, outstandingAmount }) => {
      billingState.subscription = buildSubscription({
        status: "ENDED",
        isInReturnPeriod: true,
        canRetryPayment: true,
        outstandingAmount,
        readiness: { hasBillingKey: true, hasValidConsent },
      });
      const { queryClient } = show();
      await screen.findByText("구독이 종료됐습니다.");
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      expect(screen.queryByRole("button", { name: "다시 구독하기" })).toBeNull();
      expect(screen.getByRole("link", { name: "재구독 조건 문의하기" })).not.toBeNull();
    },
  );

  it.each([
    { label: "청구서 번호 없음", latest: null, detail: null },
    { label: "청구서 상세 없음", latest: "FAILED", detail: null },
    { label: "청구서 처리 중", latest: "FAILED", detail: { status: "VERIFYING" } },
    { label: "청구서 금액 불일치", latest: "FAILED", detail: { status: "FAILED", amount: 39_900 } },
    {
      label: "부분 환불 기록이 있는 청구서",
      latest: "FAILED",
      detail: { status: "FAILED", refundedAmount: 19_500 },
    },
    {
      label: "구독기간 없는 일회성 청구",
      latest: "FAILED",
      detail: { status: "FAILED", periodStart: null },
    },
  ])(
    "$label: 미납 합계만 동의 금액과 같으면 종료 후 재결제를 보내지 않는다",
    async ({ latest, detail }) => {
      const invoiceId = 47;
      billingState.subscription = buildSubscription({
        status: "ENDED",
        isInReturnPeriod: true,
        canRetryPayment: true,
        outstandingAmount: 59_900,
        latestInvoice: latest ? { invoiceId, status: latest } : null,
        nextChargeAmount: null,
        readiness: {
          hasBillingKey: true,
          hasValidConsent: true,
          cardRegistrationAvailable: true,
        },
      });
      billingState.invoices = detail ? [buildInvoiceItem({ invoiceId, ...detail })] : [];
      const retryPayment = vi.fn(() => errorResponse(409, "INVALID_TRANSITION", "재결제 불가"));
      server.use(http.post(/\/api\/subscriptions\/retry-payment(?:\/confirmed)?$/, retryPayment));
      const user = userEvent.setup();
      const { queryClient } = show();
      await screen.findByText("구독이 종료됐습니다.");
      if (latest) {
        await waitFor(() =>
          expect(queryClient.getQueryState(billingKeys.invoice(invoiceId))?.status).toBe(
            detail ? "success" : "error",
          ),
        );
      }
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      const retry = screen.queryByRole("button", { name: "다시 구독하기" });
      if (retry) await user.click(retry);
      expect(retry).toBeNull();
      expect(retryPayment).not.toHaveBeenCalled();
      expect(screen.getByRole("link", { name: "재구독 조건 문의하기" })).not.toBeNull();
    },
  );

  it("캐시에 남은 청구서를 검증하는 중과 다른 청구서가 반환된 뒤에는 재결제할 수 없다", async () => {
    const invoiceId = 47;
    billingState.subscription = buildSubscription({
      status: "ENDED",
      isInReturnPeriod: true,
      canRetryPayment: true,
      outstandingAmount: 59_900,
      latestInvoice: { invoiceId, status: "FAILED" },
      readiness: {
        hasBillingKey: true,
        hasValidConsent: true,
        cardRegistrationAvailable: true,
      },
    });
    const queryClient = retryingClient();
    queryClient.setQueryData(
      billingKeys.invoice(invoiceId),
      buildInvoiceItem({ invoiceId, status: "FAILED" }),
    );
    const fetchInvoice = vi.fn(async () => {
      await delay(200);
      return HttpResponse.json({
        ...buildInvoiceItem({ invoiceId: invoiceId + 1, status: "FAILED" }),
        supplyAmount: 54_455,
        vatAmount: 5_445,
        vatRateBp: 1_000,
        supplier: null,
        attempts: [],
        taxDocuments: [],
      });
    });
    const retryPayment = vi.fn(() => errorResponse(409, "INVALID_TRANSITION", "재결제 불가"));
    server.use(
      http.get(`/api/billing/invoices/${invoiceId}`, fetchInvoice),
      http.post(/\/api\/subscriptions\/retry-payment(?:\/confirmed)?$/, retryPayment),
    );
    const user = userEvent.setup();
    show(queryClient);
    await waitFor(() => expect(fetchInvoice).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: "다시 구독하기" })).toBeNull();
    await waitFor(() =>
      expect(queryClient.getQueryState(billingKeys.invoice(invoiceId))?.fetchStatus).toBe("idle"),
    );
    const retry = screen.queryByRole("button", { name: "다시 구독하기" });
    if (retry) await user.click(retry);
    expect(retry).toBeNull();
    expect(retryPayment).not.toHaveBeenCalled();
  });

  it.each(["FAILED", "UNBILLED"])(
    "현재 구독의 미납 청구와 유효한 구매 동의 금액이 같을 때만 재시도한다 (%s)",
    async (status) => {
      const posts = vi.fn();
      billingState.subscription = buildSubscription({
        status: "ENDED",
        isInReturnPeriod: true,
        canRetryPayment: true,
        outstandingAmount: 59900,
        nextChargeAmount: null,
        latestInvoice: { invoiceId: 501, status },
        readiness: {
          hasBillingKey: true,
          hasValidConsent: true,
          cardRegistrationAvailable: true,
        },
      });
      billingState.invoices = [buildInvoiceItem({ invoiceId: 501, status })];
      server.use(
        http.post("/api/subscriptions/retry-payment/confirmed", async ({ request }) => {
          posts(await request.json());
          return HttpResponse.json({ status: "ACTIVE", invoiceId: 501, paymentStatus: "PAID" });
        }),
      );
      show();
      await userEvent.setup().click(await screen.findByRole("button", { name: "다시 구독하기" }));
      await waitFor(() => expect(posts).toHaveBeenCalledTimes(1));
      expect(posts).toHaveBeenCalledWith({ invoiceId: 501, amount: 59900 });
    },
  );

  it("청구서를 지정하는 재구독 경로가 없는 서버에서는 단추 대신 문의 안내를 보인다", async () => {
    billingState.subscription = buildSubscription({
      status: "ENDED",
      isInReturnPeriod: true,
      canRetryPayment: true,
      outstandingAmount: 59900,
      nextChargeAmount: null,
      latestInvoice: { invoiceId: 501, status: "FAILED" },
      readiness: { hasBillingKey: true, hasValidConsent: true },
    });
    billingState.invoices = [buildInvoiceItem({ invoiceId: 501, status: "FAILED" })];
    const { queryClient } = show();
    expect(await screen.findByRole("link", { name: "재구독 조건 문의하기" })).not.toBeNull();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.queryByRole("button", { name: "다시 구독하기" })).toBeNull();
  });

  it.each([404, 409])(
    "종료 구독 재결제 %s 응답에도 구 결제 경로로 돌아가지 않는다",
    async (code) => {
      billingState.subscription = buildSubscription({
        status: "ENDED",
        isInReturnPeriod: true,
        canRetryPayment: true,
        outstandingAmount: 59900,
        nextChargeAmount: null,
        latestInvoice: { invoiceId: 501, status: "FAILED" },
        readiness: {
          hasBillingKey: true,
          hasValidConsent: true,
          cardRegistrationAvailable: true,
        },
      });
      billingState.invoices = [buildInvoiceItem({ invoiceId: 501, status: "FAILED" })];
      const legacy = vi.fn(() => HttpResponse.error());
      const confirmed = vi.fn(() =>
        errorResponse(
          code,
          code === 409 ? "INVALID_TRANSITION" : "RESOURCE_NOT_FOUND",
          "확인 필요",
        ),
      );
      server.use(
        http.post("/api/subscriptions/retry-payment", legacy),
        http.post("/api/subscriptions/retry-payment/confirmed", confirmed),
      );
      const { queryClient } = show();
      await userEvent.setup().click(await screen.findByRole("button", { name: "다시 구독하기" }));
      await waitFor(() => expect(confirmed).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(queryClient.isMutating()).toBe(0));
      expect(legacy).not.toHaveBeenCalled();
    },
  );

  it.each(["FAILED", "UNBILLED"] as const)(
    "재결제가 청구 전에 거절됐어도 구독을 새로 읽지 못하면 잠그고, 다시 확인한 뒤에 푼다 (%s)",
    async (invoiceStatus) => {
      billingState.subscription = buildSubscription({
        status: "ENDED",
        isInReturnPeriod: true,
        canRetryPayment: true,
        outstandingAmount: 59900,
        nextChargeAmount: null,
        latestInvoice: { invoiceId: 501, status: invoiceStatus },
        readiness: { hasBillingKey: true, hasValidConsent: true, cardRegistrationAvailable: true },
      });
      billingState.invoices = [
        buildInvoiceItem({
          invoiceId: 501,
          status: invoiceStatus,
          amount: 59900,
          refundedAmount: 0,
        }),
      ];
      let broken = false;
      const posted = vi.fn();
      server.use(
        http.get("/api/subscriptions/current", () =>
          broken ? errorResponse(500, "INTERNAL_ERROR", "오류") : undefined,
        ),
        http.post("/api/subscriptions/retry-payment/confirmed", () => {
          posted();
          broken = true;
          return errorResponse(402, "PAYMENT_METHOD_REQUIRED", "카드 필요");
        }),
      );
      const user = userEvent.setup();
      const { queryClient } = show();
      await user.click(await screen.findByRole("button", { name: "다시 구독하기" }));
      await waitFor(() => expect(posted).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(queryClient.isMutating()).toBe(0));
      expect(screen.queryByRole("button", { name: "다시 구독하기" })).toBeNull();
      broken = false;
      await user.click(await screen.findByRole("button", { name: "결제 결과 다시 확인" }));
      expect(await screen.findByRole("button", { name: "다시 구독하기" })).toHaveProperty(
        "disabled",
        false,
      );
      expect(screen.queryByRole("button", { name: "결제 결과 다시 확인" })).toBeNull();
      expect(posted).toHaveBeenCalledTimes(1);
    },
  );

  it("최신 구독을 다시 가져오는 중이거나 실패하면 이전 구독의 재결제를 보내지 않는다", async () => {
    const invoiceId = 47;
    billingState.subscription = buildSubscription({
      status: "ENDED",
      isInReturnPeriod: true,
      canRetryPayment: true,
      outstandingAmount: 59_900,
      latestInvoice: { invoiceId, status: "FAILED" },
      readiness: {
        hasBillingKey: true,
        hasValidConsent: true,
        cardRegistrationAvailable: true,
      },
    });
    billingState.invoices = [buildInvoiceItem({ invoiceId, status: "FAILED" })];
    const retryPayment = vi.fn(() => errorResponse(409, "INVALID_TRANSITION", "재결제 불가"));
    server.use(http.post(/\/api\/subscriptions\/retry-payment(?:\/confirmed)?$/, retryPayment));
    const user = userEvent.setup();
    const { queryClient } = show();
    expect(await screen.findByRole("button", { name: "다시 구독하기" })).not.toBeNull();

    server.use(
      http.get("/api/subscriptions/current", async () => {
        await delay(200);
        return mockErrors.maintenance();
      }),
    );
    const refresh = queryClient.refetchQueries({ queryKey: billingKeys.subscription });
    await waitFor(() => {
      expect(queryClient.getQueryState(billingKeys.subscription)?.fetchStatus).toBe("fetching");
      expect(screen.queryByRole("button", { name: "다시 구독하기" })).toBeNull();
    });
    await refresh;
    expect(await screen.findByText(/최신 내용을 불러오지 못했습니다/)).not.toBeNull();
    expect(screen.getByText("구독이 종료됐습니다.")).not.toBeNull();
    const retry = screen.queryByRole("button", { name: "다시 구독하기" });
    if (retry) await user.click(retry);
    expect(retry).toBeNull();
    expect(retryPayment).not.toHaveBeenCalled();
  });

  it("해지를 예약하면 종료 시각을 알리고 예약 취소 버튼으로 바뀐다", async () => {
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      nextChargeAt: "2099-02-09T00:00:00+09:00",
      nextChargeAmount: 59900,
      currentPeriodEnd: "2099-02-09T00:00:00+09:00",
    });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "해지 예약" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("구독 해지를 예약하시겠습니까?")).not.toBeNull();
    expect(dialog.textContent).toContain(
      "2099-02-09 00:00에 구독이 끝나고 그 뒤로는 결제되지 않습니다",
    );
    await user.click(within(dialog).getByRole("button", { name: "해지 예약" }));
    expect(
      await screen.findByText(/해지가 예약됐습니다. 종료 예정 2099-02-09 00:00/),
    ).not.toBeNull();
    expect(await screen.findByRole("button", { name: "해지 예약 취소" })).not.toBeNull();
  });

  it.each([
    ["VERIFYING", true],
    ["PAID", false],
  ] as const)(
    "결제 결과를 확인하는 동안에만 해지 창에서 나중에 승인될 수 있다고 알린다 (%s)",
    async (invoiceStatus, warned) => {
      billingState.subscription = buildSubscription({
        status: "ACTIVE",
        nextChargeAt: "2099-02-09T00:00:00+09:00",
        nextChargeAmount: 59900,
        currentPeriodEnd: "2099-02-09T00:00:00+09:00",
        latestInvoice: { invoiceId: 47, status: invoiceStatus },
      });
      const user = userEvent.setup();
      show();
      await user.click(await screen.findByRole("button", { name: "해지 예약" }));
      const dialog = await screen.findByRole("dialog");
      expect(
        within(dialog).queryAllByText(/해지한 뒤에도 그 결제가 승인될 수 있습니다/),
      ).toHaveLength(warned ? 1 : 0);
      expect(within(dialog).getByRole("button", { name: "해지 예약" })).toHaveProperty(
        "disabled",
        false,
      );
    },
  );

  it("이용 기간이 지났고 다음 결제일이 없으면 자동결제나 이용 지속을 단정하지 않고 해지는 바로 종료될 수 있다고 안내한다", async () => {
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      ...READY,
      trialEndsAt: null,
      nextChargeAt: null,
      nextChargeAmount: null,
      currentPeriodEnd: "2026-01-09T00:00:00+09:00",
    });
    const user = userEvent.setup();
    show();
    expect(
      await screen.findByText(
        /현재 확인된 다음 결제일이 없습니다\. 자동결제 여부와 이용이 언제까지/,
      ),
    ).not.toBeNull();
    expect(screen.queryByText(/이용은 계속|자동 ?결제가 없습니다/)).toBeNull();
    expect(screen.queryByText(/결제일이 없는 달에는/)).toBeNull();
    expect(screen.queryByRole("button", { name: "해지 예약" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "구독 해지" }));
    const dialog = await screen.findByRole("dialog", { name: "구독을 해지하시겠습니까?" });
    expect(dialog.textContent).toContain("이용 기간은 2026-01-09 00:00까지입니다");
    expect(dialog.textContent).toContain("이미 끝났으면 해지하는 즉시 구독이 종료되고");
    await user.click(within(dialog).getByRole("button", { name: "해지" }));
    expect(await screen.findByText(/구독이 종료됐습니다\. 종료 후 30일 동안/)).not.toBeNull();
    expect(screen.queryByText(/해지가 예약됐습니다/)).toBeNull();
  });

  it("해지 예약 창을 연 사이 이용 기간이 끝나면 보내지 않고 바로 종료될 수 있다는 확인을 다시 받는다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2027-02-08T14:59:00Z"));
      billingState.subscription = buildSubscription({
        status: "ACTIVE",
        ...READY,
        trialEndsAt: null,
        nextChargeAt: null,
        nextChargeAmount: null,
        currentPeriodEnd: "2027-02-09T00:00:00+09:00",
      });
      const cancelled = vi.fn();
      server.use(
        http.post("/api/subscriptions/cancel", () => {
          cancelled();
          return undefined;
        }),
      );
      const user = userEvent.setup();
      show();
      await user.click(await screen.findByRole("button", { name: "해지 예약" }));
      const reserve = await screen.findByRole("dialog", { name: "구독 해지를 예약하시겠습니까?" });
      vi.setSystemTime(new Date("2027-02-08T15:00:01Z"));
      await user.click(within(reserve).getByRole("button", { name: "해지 예약" }));
      expect(await screen.findByText(/바뀌어 해지하지 않았습니다/)).not.toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(cancelled).not.toHaveBeenCalled();

      await user.click(await screen.findByRole("button", { name: "구독 해지" }));
      const now = await screen.findByRole("dialog", { name: "구독을 해지하시겠습니까?" });
      expect(now.textContent).toContain("이미 끝났으면 해지하는 즉시 구독이 종료되고");
      await user.click(within(now).getByRole("button", { name: "해지" }));
      expect(await screen.findByText(/구독이 종료됐습니다\. 종료 후 30일 동안/)).not.toBeNull();
      expect(cancelled).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("해지 예약을 취소하면 구독이 계속된다", async () => {
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      cancellationEffectiveAt: "2099-02-09T00:00:00+09:00",
      currentPeriodEnd: "2099-02-09T00:00:00+09:00",
    });
    const user = userEvent.setup();
    show();
    expect(
      await screen.findByText(/해지가 예약되어 2099-02-09 00:00에 구독이 끝납니다/),
    ).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "해지 예약 취소" }));
    const dialog = await screen.findByRole("dialog", { name: "해지 예약을 취소하시겠습니까?" });
    // 서버는 해지가 예약된 동안 다음 결제일을 주지 않는다. 날짜는 지어내지 않되 자동결제가 이어질 수 있다고 알린다.
    expect(dialog.textContent).toContain("자동결제가 다시 진행될 수 있습니다");
    expect(dialog.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}|\d원/);
    await user.click(within(dialog).getByRole("button", { name: "예약 취소" }));
    expect(await screen.findByText("해지 예약이 취소됐습니다.")).not.toBeNull();
    expect(await screen.findByRole("button", { name: "해지 예약" })).not.toBeNull();
  });

  it("이미 발효된 해지의 취소는 거절 안내를 보여준다", async () => {
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      cancellationEffectiveAt: "2099-02-09T00:00:00+09:00",
    });
    server.use(
      http.post("/api/subscriptions/cancel/withdraw", () =>
        errorResponse(409, "CANCELLATION_ALREADY_EFFECTIVE", "이미 발효"),
      ),
    );
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "해지 예약 취소" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "예약 취소" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "해지 시각이 지나 해지 예약을 취소할 수 없습니다",
    );
  });

  it("이미 예약됐거나 종료된 구독의 해지는 거절 안내를 보여준다", async () => {
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      currentPeriodEnd: "2099-02-09T00:00:00+09:00",
    });
    server.use(
      http.post("/api/subscriptions/cancel", () =>
        errorResponse(409, "INVALID_TRANSITION", "불가"),
      ),
    );
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "해지 예약" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "해지 예약" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain("진행할 수 없습니다");
  });
});

describe("무료 종료 안내 시점", () => {
  const trialEnd = "2027-01-08T00:00:00+09:00";
  const base = new Date(trialEnd).getTime();
  const day = 86_400_000;

  it.each([
    [31, null],
    [30, 30],
    [14, 14],
    [7, 7],
    [1, 1],
    [-1, null],
  ])("종료 %i일 전이면 %s을 돌려준다", (daysBefore, expected) => {
    expect(trialReminder(trialEnd, base - daysBefore * day)).toBe(expected);
  });

  it("종료 시각이 없으면 안내하지 않는다", () => {
    expect(trialReminder(null)).toBeNull();
  });
});

const READY = {
  readiness: { hasBillingKey: true, hasValidConsent: true },
  paymentMethod: {
    cardIssuer: "신한카드",
    cardLast4: "1234",
    registeredAt: "2026-11-10T09:00:00+09:00",
  },
};

const PROMOTION_CONTRACT: NonNullable<
  NonNullable<Parameters<typeof openMockPaidPromotion>[1]>["contract"]
> = {
  contractId: "2f83e704-1c91-4ddb-9545-49fc85aa4595",
  policyRevisionId: 7,
  planCode: "PRO",
  planName: "프로",
  memberLimit: 3,
  monthlyAmountWon: 59000,
  vatAmountWon: 5364,
  vatIncluded: true,
  discountPercent: 50,
  firstPaymentAmountWon: 29500,
  firstPaymentVatAmountWon: 2682,
  discountAmountWon: 29500,
  freeMonths: 3,
  freeBenefitAmountWon: 177000,
  termsVersion: "1.1",
  statementVersion: "LAUNCH_PAID_PROMOTION_CONTRACT_V2",
  statement: "서버 신청 확정 문구",
  statementHash: "contract-hash",
  confirmedAt: "2026-12-12T12:00:00+09:00",
  firstPaymentDeadlineAt: null,
  withdrawnAt: null,
};

const PAID_CONVERSION = {
  enabled: true,
  state: "PAID",
  contractId: "0e7f3c52-6f0d-4f0e-9a55-3d2f5d0c9a11",
  planCode: "PERSONAL",
  planName: "개인",
  memberLimit: 1,
  monthlyAmountWon: 39_000,
  vatAmountWon: 3_545,
  vatIncluded: true,
  termsVersion: null,
  chargeNotBefore: null,
  cardReady: true,
  statement: null,
  statementHash: null,
  statementVersion: "FLAT_RATE_PAID_CONVERSION_V1",
  consentedAt: null,
  firstPaymentAvailable: false,
  firstPaymentRequiresExplicitAction: true,
};

describe("구독 흐름 보완", () => {
  it("무료 종료 시각을 서버 시각 그대로 보여준다", async () => {
    billingState.subscription = buildSubscription({ trialEndsAt: "2027-01-08T00:00:00+09:00" });
    show();
    expect(await screen.findByText(/무료 종료 예정 2027-01-08 00:00 ·/)).not.toBeNull();
  });

  it("결제 전 상태는 결제 예정 금액과 카드와 결제 기한을 보여주고 결제 전에 확인창을 거친다", async () => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      prePaymentSince: "2027-01-09T00:00:00+09:00",
      currentPeriodEnd: "2027-02-08T00:00:00+09:00",
      ...READY,
    });
    const user = userEvent.setup();
    show();
    expect(await screen.findByText("59,900원 (부가세 포함)")).not.toBeNull();
    expect(screen.getAllByText("신한카드 끝자리 1234").length).toBeGreaterThan(0);
    expect(screen.getByText("2027-02-08 00:00")).not.toBeNull();
    expect(screen.getByText(/기한까지 결제하지 않으면 구독이 종료됩니다/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "지금 결제" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("59,900원(부가가치세 포함)을 지금 결제합니다");
    await user.click(within(dialog).getByRole("button", { name: "취소" }));
    expect(billingState.subscription.status).toBe("PRE_PAYMENT");
  });

  it("결제 결과를 확인 중이면 완료라고 하지 않고 확인 중 안내를 보이며 결제 버튼을 막는다", async () => {
    billingState.subscription = buildSubscription({ status: "PRE_PAYMENT", ...READY });
    server.use(
      http.post("/api/subscriptions/first-payment", () => {
        billingState.subscription = {
          ...billingState.subscription,
          latestInvoice: { invoiceId: 9, status: "VERIFYING" },
        };
        return HttpResponse.json({ status: "PRE_PAYMENT" });
      }),
    );
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "지금 결제" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
    );
    expect(await screen.findByText(/결제사에 결제 결과를 확인하고 있습니다/)).not.toBeNull();
    expect(screen.queryByText("결제가 완료됐습니다.")).toBeNull();
    expect(screen.getByText(/지금은 다시 결제할 수 없습니다/)).not.toBeNull();
    expect(screen.getByRole("button", { name: "지금 결제" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
  });

  it("결제 전 상태는 서버가 준 다음 결제 예상 금액을 보여준다", async () => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      nextChargeAmount: 71_000,
      ...READY,
    });
    const user = userEvent.setup();
    show();
    expect(await screen.findByText("71,000원 (부가세 포함)")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "지금 결제" }));
    expect((await screen.findByRole("dialog")).textContent).toContain(
      "71,000원(부가가치세 포함)을 지금 결제합니다",
    );
  });

  it("결제 응답이 처리 중이면 완료라고 하지 않고 확인 중으로 안내한다", async () => {
    billingState.subscription = buildSubscription({ status: "PRE_PAYMENT", ...READY });
    server.use(
      http.post("/api/subscriptions/first-payment", () =>
        HttpResponse.json({ status: "ACTIVE", invoiceId: 9, paymentStatus: "PROCESSING" }),
      ),
    );
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "지금 결제" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
    );
    expect(await screen.findByText(/결제사에 결제 결과를 확인하고 있습니다/)).not.toBeNull();
    expect(screen.queryByText("결제가 완료됐습니다.")).toBeNull();
  });

  it.each(
    (["첫 결제", "미납 재결제", "종료 뒤 재구독"] as const).flatMap((kind) =>
      (["FAILED", "PAID"] as const).map((end) => [kind, end] as const),
    ),
  )("%s 응답이 확인 중이었으면 청구서가 %s로 바뀐 뒤에도 한 번만 청구한다", async (kind, end) => {
    const first = kind === "첫 결제";
    const invoiceId = first ? 9 : 47;
    const name = first ? "지금 결제" : kind === "미납 재결제" ? "지금 재결제" : "다시 구독하기";
    const before = buildSubscription(
      first
        ? { status: "PRE_PAYMENT", ...READY }
        : {
            ...readyRetry(),
            status: kind === "미납 재결제" ? "PAST_DUE_GRACE" : "ENDED",
            isInReturnPeriod: kind === "종료 뒤 재구독",
            outstandingAmount: 59_900,
            canRetryPayment: true,
          },
    );
    billingState.subscription = before;
    const invoice = (status: "VERIFYING" | "FAILED" | "PAID") => {
      billingState.subscription =
        status === "PAID"
          ? buildSubscription({ status: "ACTIVE", latestInvoice: { invoiceId, status } })
          : { ...before, latestInvoice: { invoiceId, status } };
      billingState.invoices = [buildInvoiceItem({ invoiceId, status })];
    };
    const post = vi.fn();
    const reply = () => {
      post();
      invoice("VERIFYING");
      return HttpResponse.json({ status: before.status, invoiceId, paymentStatus: "VERIFYING" });
    };
    server.use(
      http.post("/api/subscriptions/first-payment", reply),
      http.post("/api/subscriptions/retry-payment/confirmed", reply),
    );
    const user = userEvent.setup();
    const { queryClient } = show();
    const button = await screen.findByRole("button", { name });
    await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
    await user.click(button);
    if (first)
      await user.click(
        within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
      );
    expect(await screen.findByText(/결제사에 결제 결과를 확인하고 있습니다/)).not.toBeNull();
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    invoice(end);
    await queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
    if (end === "PAID") {
      expect(await screen.findByText("청구서에서 결제 완료를 확인했습니다.")).not.toBeNull();
      expect(screen.queryByRole("button", { name: "결제 결과 다시 확인" })).toBeNull();
      expect(screen.queryByRole("button", { name })).toBeNull();
    } else {
      await expectStillLocked(queryClient, name);
    }
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["확인 중", "VERIFYING", /보낸 결제의 결과를 확인하고 있습니다/, true],
    ["결제 완료 기록", "PAID", /앞선 청구 기록이 있으니 결제 내역을 먼저 확인/, false],
    ["실패 기록", "FAILED", /앞선 청구 기록이 있으니 결제 내역을 먼저 확인/, false],
  ])(
    "결제 전이라도 청구 기록이 있으면 청구가 시작되지 않았다고 하지 않는다 (%s)",
    async (_, invoiceStatus, copy, locked) => {
      billingState.subscription = buildSubscription({
        status: "PRE_PAYMENT",
        ...READY,
        latestInvoice: { invoiceId: 9, status: invoiceStatus },
      });
      const user = userEvent.setup();
      show();
      expect(await screen.findByText(copy)).not.toBeNull();
      expect(screen.queryByText(/실제 청구가 시작된 것이 아닙니다/)).toBeNull();
      expect(screen.queryByRole("button", { name: "결제하지 않고 해지" })).toBeNull();
      // 승인이 취소됐다가 다시 승인된 사무소에는 예전 결제 완료 청구서가 남는다. 기록만으로 결제를 막지 않는다.
      const pay = screen.getByRole("button", { name: "지금 결제" });
      await waitFor(() => expect(pay.getAttribute("aria-disabled")).toBe(locked ? "true" : null));
      await user.click(screen.getByRole("button", { name: "구독 해지" }));
      expect(
        await screen.findByRole("dialog", { name: "구독을 해지하시겠습니까?" }),
      ).not.toBeNull();
    },
  );

  it.each([
    ["정상 요금 계약", "PAYMENT_VERIFYING", /보낸 결제의 결과를 확인하고 있습니다/, true],
    ["정상 요금 계약", "ALREADY_PAID", /결제 완료 기록이 확인됐습니다.*다시 결제하지 말고/, false],
    [
      "무료 이용 이후 유료 전환",
      "PAID",
      /결제 완료 기록이 확인됐습니다.*다시 결제하지 말고/,
      false,
    ],
    ["출시 프로모션", "PAYMENT_VERIFYING", /보낸 결제의 결과를 확인하고 있습니다/, true],
    ["출시 프로모션", "PAID_PERIOD", /결제 완료 기록이 확인됐습니다.*다시 결제하지 말고/, false],
    ["요금제별 출시 프로모션", "PAYMENT_VERIFYING", /보낸 결제의 결과를 확인하고 있습니다/, true],
    [
      "요금제별 출시 프로모션",
      "PAID_PERIOD",
      /결제 완료 기록이 확인됐습니다.*다시 결제하지 말고/,
      false,
    ],
  ])(
    "구독에 청구서가 없어도 %s 조회가 %s이면 청구되지 않았다고 하지 않는다",
    async (source, state, copy, checking) => {
      billingState.subscription = buildSubscription({
        status: "PRE_PAYMENT",
        ...READY,
        latestInvoice: null,
        currentPeriodEnd: "2099-02-09T00:00:00+09:00",
        prePaymentSince: "2027-01-01T00:00:00+09:00",
      });
      let verifying = false;
      const reads = vi.fn();
      server.use(
        http.get("/api/subscriptions/current", () => {
          reads();
          return HttpResponse.json(billingState.subscription);
        }),
        // 결제 상태를 한 번 알게 된 뒤의 재조회가 실패해도 이미 받은 상태를 버리지 않아야 한다.
        http.get("/api/subscriptions/launch-paid-promotion", () =>
          verifying ? HttpResponse.error() : undefined,
        ),
        http.get("/api/subscriptions/flat-rate-paid-conversion", () =>
          verifying && source === "무료 이용 이후 유료 전환"
            ? HttpResponse.json({ ...PAID_CONVERSION, state })
            : undefined,
        ),
        http.get("/api/subscriptions/flat-rate-contract", () =>
          HttpResponse.json({
            enabled: true,
            chargeEnabled: false,
            generalFirstPaid:
              verifying && source === "정상 요금 계약"
                ? {
                    available: false,
                    firstPaymentReady: false,
                    reason: state,
                    nextAction: state === "ALREADY_PAID" ? "NONE" : "WAIT_PAYMENT_RESULT",
                  }
                : { available: true, firstPaymentReady: true, reason: null, nextAction: "PAY" },
          }),
        ),
      );
      const user = userEvent.setup();
      const { queryClient } = show();
      expect(await screen.findByText(/실제 청구가 시작된 것이 아닙니다/)).not.toBeNull();
      await screen.findByRole("button", { name: "결제하지 않고 해지" });
      const before = reads.mock.calls.length;

      // 다른 탭에서 첫 결제를 시작했다. 이 화면의 구독은 아직 청구서가 없는 예전 값이다.
      verifying = true;
      if (source === "정상 요금 계약") {
        await queryClient.invalidateQueries({ queryKey: ["billing", "flat-rate-contract"] });
      } else if (source === "무료 이용 이후 유료 전환") {
        await queryClient.invalidateQueries({ queryKey: flatRatePaidConversionKey });
      } else {
        const plan = source === "요금제별 출시 프로모션" ? "PRO" : null;
        act(() => {
          queryClient.setQueryData(launchPaidPromotionKeys.status(plan), {
            enabled: true,
            state,
            contract: null,
            schedule: null,
            policy: null,
          });
        });
      }
      expect(await screen.findByText(copy)).not.toBeNull();
      expect(screen.queryByText(/실제 청구가 시작된 것이 아닙니다/)).toBeNull();
      expect(screen.queryByText(/구독이 아직 시작되지 않았습니다/)).toBeNull();
      expect(screen.queryByRole("button", { name: "결제하지 않고 해지" })).toBeNull();
      await waitFor(() => expect(reads.mock.calls.length).toBeGreaterThan(before));
      await user.click(screen.getByRole("button", { name: "구독 해지" }));
      const dialog = await screen.findByRole("dialog", { name: "구독을 해지하시겠습니까?" });
      expect(dialog.textContent?.includes("해지한 뒤에도 그 결제가 승인될 수 있습니다")).toBe(
        checking,
      );
      expect(document.body.textContent).not.toContain("기한까지 결제하지 않으면");
      if (checking) return;
      expect(dialog.textContent).toContain("결제 완료 기록이 확인됐습니다");
      expect(document.body.textContent).not.toMatch(/결제 기한|기한까지 결제|결제를 기다리고/);
    },
  );

  it.each([
    ["구독 현황 다시 확인", "그대로 흐르면", null],
    ["다시 불러오기", "그대로 흐르면", null],
    ["구독 현황 다시 확인", "멈춰 있으면", 0],
    ["다시 불러오기", "멈춰 있으면", 0],
    ["구독 현황 다시 확인", "10분 뒤로 가면", -600_000],
    ["다시 불러오기", "10분 뒤로 가면", -600_000],
  ] as const)(
    "해지 예약 직후 다른 탭에서 예약을 취소했으면 확인 중에 머물지 않고 예약이 없다고 알린다 (%s, PC 시각이 %s)",
    async (reload, _, shift) => {
      const start = Date.now();
      if (shift !== null) {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(start);
      }
      billingState.subscription = buildSubscription({
        status: "ACTIVE",
        ...READY,
        currentPeriodEnd: "2099-02-09T00:00:00+09:00",
      });
      const before = billingState.subscription;
      const user = userEvent.setup();
      show();
      await user.click(await screen.findByRole("button", { name: "해지 예약" }));
      const dialog = await screen.findByRole("dialog");
      let failing = true;
      server.use(
        http.get("/api/subscriptions/current", () =>
          failing ? HttpResponse.error() : HttpResponse.json(before),
        ),
      );
      if (shift !== null) vi.setSystemTime(start + shift);
      await user.click(within(dialog).getByRole("button", { name: "해지 예약" }));
      const recheck = await screen.findByRole("button", { name: reload }, { timeout: 15_000 });
      await screen.findByRole("button", { name: "구독 현황 다시 확인" }, { timeout: 15_000 });
      expect(screen.queryByRole("button", { name: "해지 예약" })).toBeNull();
      failing = false;
      await user.click(recheck);
      expect(await screen.findByText(/새로 읽은 구독에는 해지 예약이 없습니다/)).not.toBeNull();
      expect(screen.queryByText(/해지가 예약됐습니다/)).toBeNull();
      expect(screen.getByRole("button", { name: "해지 예약" })).not.toBeNull();
      // 안내가 다시 확인하라고 하므로 그 단추도 남아 있어야 한다.
      expect(screen.getByRole("button", { name: "구독 현황 다시 확인" })).not.toBeNull();
    },
    30_000,
  );

  it("해지한 뒤 다른 탭에서 상태가 바뀌면 안내도 마지막으로 읽은 구독을 따른다", async () => {
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      ...READY,
      currentPeriodEnd: "2099-02-09T00:00:00+09:00",
    });
    const active = billingState.subscription;
    const user = userEvent.setup();
    const { queryClient } = show();
    const reread = async (next: typeof active) => {
      billingState.subscription = next;
      await queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
    };
    await user.click(await screen.findByRole("button", { name: "해지 예약" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "해지 예약" }),
    );
    expect(await screen.findByText(/해지가 예약됐습니다/)).not.toBeNull();
    const reserved = billingState.subscription;

    await reread(active);
    expect(await screen.findByText(/해지 예약이 없습니다/)).not.toBeNull();
    expect(screen.queryByText(/해지가 예약됐습니다/)).toBeNull();
    expect(screen.getByRole("button", { name: "해지 예약" })).not.toBeNull();

    await reread({ ...reserved, cancellationEffectiveAt: "2099-03-09T00:00:00+09:00" });
    expect(await screen.findByText(/해지가 예약됐습니다\. 종료 예정 2099-03-09/)).not.toBeNull();
    expect(screen.queryByText(/해지 예약이 없습니다/)).toBeNull();

    await reread({ ...reserved, status: "ENDED", cancellationEffectiveAt: null });
    expect(await screen.findByText(/구독이 종료됐습니다\. 종료 후/)).not.toBeNull();
    expect(screen.queryByText(/해지가 예약됐습니다|해지 예약이 없습니다/)).toBeNull();

    // 다른 탭에서 새로 구독했다. 앞선 해지의 안내로 새 구독을 해지하라고 권하지 않는다.
    await reread(active);
    expect(await screen.findByRole("button", { name: "해지 예약" })).not.toBeNull();
    expect(
      screen.queryByText(/구독이 종료됐습니다|해지가 예약됐습니다|해지 예약이 없습니다/),
    ).toBeNull();
  });

  it.each([
    ["다른 조회가 결제를 알리지 않으면", false],
    ["출시 프로모션이 결제 완료를 알리면", true],
  ])("보내지 않은 청구서만 있을 때 %s 청구 안내가 그에 맞는다", async (_, paid) => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      ...READY,
      latestInvoice: { invoiceId: 9, status: "UNBILLED" },
    });
    if (paid) {
      openMockPaidPromotion(Date.now(), {
        contract: PROMOTION_CONTRACT,
        paidAtMs: Date.now() - 86_400_000,
      });
    }
    const user = userEvent.setup();
    show();
    expect(
      await screen.findByText(
        paid ? /앞선 청구 기록이 있으니 결제 내역을 먼저 확인/ : /실제 청구가 시작된 것이 아닙니다/,
      ),
    ).not.toBeNull();
    // 청구서가 남은 재승인 사무소의 해지 창은 본문과 다르게 결제 완료를 단정하지 않는다.
    await user.click(
      screen.getByRole("button", { name: paid ? "구독 해지" : "결제하지 않고 해지" }),
    );
    expect((await screen.findByRole("dialog")).textContent).not.toContain(
      "결제 완료 기록이 확인됐습니다",
    );
  });

  it("예약을 취소한 뒤 다른 탭에서 다시 예약하면 예약이 취소됐다는 안내를 거둔다", async () => {
    const reserved = buildSubscription({
      status: "ACTIVE",
      ...READY,
      currentPeriodEnd: "2099-02-09T00:00:00+09:00",
      cancellationEffectiveAt: "2099-02-09T00:00:00+09:00",
    });
    billingState.subscription = reserved;
    const user = userEvent.setup();
    const { queryClient } = show();
    await user.click(await screen.findByRole("button", { name: "해지 예약 취소" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "예약 취소" }),
    );
    expect(await screen.findByText("해지 예약이 취소됐습니다.")).not.toBeNull();
    await screen.findByRole("button", { name: "해지 예약" });
    expect(screen.getByText("해지 예약이 취소됐습니다.")).not.toBeNull();
    billingState.subscription = reserved;
    await queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
    await waitFor(() => expect(screen.queryByText("해지 예약이 취소됐습니다.")).toBeNull());
    expect(screen.getByRole("button", { name: "해지 예약 취소" })).not.toBeNull();
  });

  it("청구서가 없어도 유료 전환 조회가 결제 완료를 알리면 지금 결제를 막는다", async () => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      ...READY,
      latestInvoice: null,
    });
    let paid = false;
    const post = vi.fn();
    server.use(
      http.get("/api/subscriptions/flat-rate-contract", () =>
        HttpResponse.json({
          enabled: true,
          chargeEnabled: false,
          generalFirstPaid: {
            available: true,
            firstPaymentReady: true,
            reason: null,
            nextAction: "PAY",
          },
        }),
      ),
      http.get("/api/subscriptions/flat-rate-paid-conversion", () =>
        paid ? HttpResponse.json(PAID_CONVERSION) : undefined,
      ),
      http.post("/api/subscriptions/first-payment", () => {
        post();
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    const { queryClient } = show();
    const pay = await screen.findByRole("button", { name: "지금 결제" });
    await waitFor(() => expect(pay.getAttribute("aria-disabled")).toBeNull());
    paid = true;
    await queryClient.invalidateQueries({ queryKey: flatRatePaidConversionKey });
    expect(await screen.findByText(/결제 완료 기록이 확인됐습니다/)).not.toBeNull();
    const blocked = screen.queryByRole("button", { name: "지금 결제" });
    if (blocked) {
      expect(blocked.getAttribute("aria-disabled")).toBe("true");
      await user.click(blocked);
    }
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    ["PAYMENT_VERIFYING", { verifying: true }, /보낸 결제의 결과를 확인하고 있습니다/],
    ["PAID_PERIOD", { paidAtMs: Date.now() - 86_400_000 }, /결제 완료 기록이 확인됐습니다/],
  ] as const)(
    "출시 프로모션을 다시 읽어 계약과 일정이 있는 %s 응답을 받아도 결제 상태 안내를 유지한다",
    async (state, change, copy) => {
      billingState.subscription = buildSubscription({
        status: "PRE_PAYMENT",
        ...READY,
        latestInvoice: null,
      });
      openMockPaidPromotion(Date.now(), { contract: PROMOTION_CONTRACT });
      const { queryClient } = show();
      expect(await screen.findByText(/실제 청구가 시작된 것이 아닙니다/)).not.toBeNull();
      openMockPaidPromotion(Date.now(), { contract: PROMOTION_CONTRACT, ...change });
      const promotionKey = launchPaidPromotionKeys.status(null);
      await queryClient.invalidateQueries({ queryKey: promotionKey, exact: true });
      expect(await screen.findByText(copy)).not.toBeNull();
      // 상태가 바뀌면 화면이 한 번 더 읽는다. 그 정상 응답 뒤에도 같아야 한다.
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      await queryClient.invalidateQueries({ queryKey: promotionKey, exact: true });
      expect(queryClient.getQueryData(promotionKey)).toMatchObject({
        state,
        contract: { planCode: PROMOTION_CONTRACT.planCode },
      });
      expect(screen.getByText(copy)).not.toBeNull();
      expect(screen.queryByText(/실제 청구가 시작된 것이 아닙니다/)).toBeNull();
    },
  );

  it("요금제 안내는 구독을 읽지 못한 뒤 다시 읽는 동안 이미 연 내용을 가리지 않는다", async () => {
    let failing = true;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held = vi.fn();
    server.use(
      http.get("/api/subscriptions/current", async () => {
        if (failing) return HttpResponse.error();
        held();
        await gate;
        return HttpResponse.json(billingState.subscription);
      }),
    );
    const { queryClient } = renderOffice(<BillingPlansScreen />, { role: "OWNER" });
    expect(screen.queryByText("결제 준비")).toBeNull();
    expect(await screen.findByText("결제 준비", {}, { timeout: 15_000 })).not.toBeNull();
    failing = false;
    const reread = queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
    await waitFor(() => expect(held).toHaveBeenCalled());
    expect(screen.getByText("결제 준비")).not.toBeNull();
    release();
    await reread;
    expect(screen.getByText("결제 준비")).not.toBeNull();
  }, 30_000);

  it("예약을 취소한 뒤 구독을 다시 읽지 못하면 남은 예약 안내가 취소 전 내용이라고 알린다", async () => {
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      ...READY,
      currentPeriodEnd: "2099-02-09T00:00:00+09:00",
      cancellationEffectiveAt: "2099-02-09T00:00:00+09:00",
    });
    const user = userEvent.setup();
    const { queryClient } = show();
    await user.click(await screen.findByRole("button", { name: "해지 예약 취소" }));
    const dialog = await screen.findByRole("dialog");
    let failing = true;
    server.use(
      http.get("/api/subscriptions/current", () =>
        failing ? HttpResponse.error() : HttpResponse.json(billingState.subscription),
      ),
    );
    await user.click(within(dialog).getByRole("button", { name: "예약 취소" }));
    await waitFor(() =>
      expect(queryClient.getQueryState(billingKeys.subscription)?.status).toBe("error"),
    );
    expect(screen.getByText(/예약 안내는 취소하기 전 내용입니다/)).not.toBeNull();
    failing = false;
    await queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
    expect(await screen.findByText("해지 예약이 취소됐습니다.")).not.toBeNull();
  });

  it("해지 예약 취소의 응답을 받지 못하면 취소됐을 수 있다고 알린다", async () => {
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      ...READY,
      currentPeriodEnd: "2099-02-09T00:00:00+09:00",
      cancellationEffectiveAt: "2099-02-09T00:00:00+09:00",
    });
    server.use(http.post("/api/subscriptions/cancel/withdraw", () => HttpResponse.error()));
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "해지 예약 취소" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "예약 취소" }),
    );
    expect(await screen.findByText(/취소됐을 수 있으니 구독 현황에서 예약이/)).not.toBeNull();
  });

  it("보이던 구독의 번호를 함께 보내고, 그사이 다른 사무소로 바뀌었으면 해지하지 않았다고 알린다", async () => {
    billingState.subscription = buildSubscription({
      subscriptionId: 77,
      status: "ACTIVE",
      ...READY,
      currentPeriodEnd: "2099-02-09T00:00:00+09:00",
    });
    const sent: (string | null)[] = [];
    server.use(
      http.post("/api/subscriptions/cancel", ({ request }) => {
        sent.push(new URL(request.url).searchParams.get("subscriptionId"));
        return errorResponse(409, "VERSION_CONFLICT", "구독이 다릅니다");
      }),
    );
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "해지 예약" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "해지 예약" }));
    expect(await screen.findByText(/다른 사무소로 로그인했거나 구독이 바뀌어/)).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent).toEqual(["77"]);
  });

  it("구독 번호를 모르면 해지 요청을 보내지 않고 다시 확인하게 한다", async () => {
    billingState.subscription = buildSubscription({
      subscriptionId: undefined,
      status: "ACTIVE",
      ...READY,
      currentPeriodEnd: "2099-02-09T00:00:00+09:00",
    });
    let sent = 0;
    server.use(
      http.post("/api/subscriptions/cancel", () => {
        sent += 1;
        return mockErrors.server();
      }),
    );
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "해지 예약" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "해지 예약" }));
    expect(await screen.findByText(/어느 구독인지 확인하지 못해 요청을 보내지/)).not.toBeNull();
    expect(sent).toBe(0);
  });

  it("해지 응답을 받지 못하면 처리됐을 수 있다고 알린다", async () => {
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      ...READY,
      currentPeriodEnd: "2099-02-09T00:00:00+09:00",
    });
    server.use(http.post("/api/subscriptions/cancel", () => HttpResponse.error()));
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "해지 예약" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "해지 예약" }));
    const alert = await screen.findByText(/해지가 처리됐을 수 있으니/);
    expect(alert.textContent).toContain("해지 예약이나 종료 여부를 먼저 확인");
  });

  it.each([
    ["남은", "FAILED", "2099-02-09T00:00:00+09:00", /^다음 자동 재시도 2099-02-09 00:00$/],
    [
      "지났지만 아직 재시도하지 않은",
      "FAILED",
      "2026-01-09T00:00:00+09:00",
      /자동 재시도 예정 시각은 2026-01-09 00:00입니다\. 이 시각이 지났다면 곧 재시도하거나/,
    ],
    ["청구가 끝난 청구서에 남은 지난", "CANCELLED", "2026-01-09T00:00:00+09:00", null],
  ])("%s 자동 재시도 시각은 처리 상태에 맞게 안내한다", async (_, status, nextRetryAt, copy) => {
    billingState.subscription = buildSubscription({
      status: "PAST_DUE_GRACE",
      ...READY,
      outstandingAmount: 59_000,
      latestInvoice: { invoiceId: 9, status, nextRetryAt },
    });
    show();
    expect(await screen.findByText(/이용료가 미납 상태입니다/)).not.toBeNull();
    if (copy) expect(screen.getByText(copy)).not.toBeNull();
    else expect(screen.queryByText(/자동 재시도/)).toBeNull();
  });

  it("즉시 종료로 안내했어도 서버가 예약으로 처리하면 예약됐다고 알린다", async () => {
    billingState.subscription = buildSubscription({
      status: "PAST_DUE_GRACE",
      ...READY,
      trialEndsAt: null,
      nextChargeAt: null,
      currentPeriodEnd: "2026-01-09T00:00:00+09:00",
    });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "구독 해지" }));
    const dialog = await screen.findByRole("dialog", { name: "구독을 해지하시겠습니까?" });
    // 창을 연 사이 미납 결제가 끝나 이용 중으로 돌아왔다.
    billingState.subscription = {
      ...billingState.subscription,
      status: "ACTIVE",
      currentPeriodEnd: "2099-02-09T00:00:00+09:00",
    };
    await user.click(within(dialog).getByRole("button", { name: "지금 해지" }));
    const notice = await screen.findByText(/바로 종료되지 않고 해지가 예약됐습니다/);
    expect(notice.textContent).toContain("2099-02-09 00:00");
    expect(screen.queryByText(/구독이 종료됐습니다/)).toBeNull();
  });

  it("PC 시각이 서버보다 빨라 이용 기간이 지난 것처럼 보여도 바로 종료된다고 단정하지 않는다", async () => {
    // 서버 시각으로는 이용 기간이 5분 남았고 PC 시각은 10분 빠르다.
    const end = new Date(Date.now() - 5 * 60_000).toISOString();
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      ...READY,
      currentPeriodEnd: end,
    });
    server.use(
      http.post("/api/subscriptions/cancel", () => {
        billingState.subscription = {
          ...billingState.subscription,
          cancellationEffectiveAt: end,
        };
        return HttpResponse.json({ effectiveAt: end, revokedAt: null });
      }),
    );
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "구독 해지" }));
    const dialog = await screen.findByRole("dialog", { name: "구독을 해지하시겠습니까?" });
    expect(dialog.textContent).not.toContain("지금 바로 종료됩니다");
    expect(dialog.textContent).toContain("아직 끝나지 않았으면 그때 종료되도록 해지가 예약됩니다");
    await user.click(within(dialog).getByRole("button", { name: "해지" }));
    expect(await screen.findByText(/해지가 예약됐습니다\. 종료 예정/)).not.toBeNull();
    expect(screen.queryByText(/구독이 종료됐습니다/)).toBeNull();
  });

  it("예약으로 안내했어도 서버가 바로 종료하면 종료됐다고 알린다", async () => {
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      ...READY,
      currentPeriodEnd: "2099-02-09T00:00:00+09:00",
    });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "해지 예약" }));
    const dialog = await screen.findByRole("dialog", { name: "구독 해지를 예약하시겠습니까?" });
    billingState.subscription = { ...billingState.subscription, status: "PAST_DUE_GRACE" };
    await user.click(within(dialog).getByRole("button", { name: "해지 예약" }));
    expect(await screen.findByText(/구독이 종료됐습니다\. 종료 후 30일 동안/)).not.toBeNull();
    expect(screen.queryByText(/해지가 예약됐습니다/)).toBeNull();
  });

  it.each([
    [
      "예약",
      "2099-02-09T00:00:00+09:00",
      "해지 예약",
      /해지가 예약됐습니다\. 종료 예정 2099-02-09/,
    ],
    ["즉시 종료", "2026-01-09T00:00:00+09:00", "해지", /구독이 종료됐습니다\. 종료 후/],
  ])(
    "해지 뒤 구독을 새로 읽지 못하면 방식과 시각을 말하지 않고, 다시 읽으면 알린다 (%s)",
    async (_, currentPeriodEnd, confirm, done) => {
      billingState.subscription = buildSubscription({
        status: "ACTIVE",
        ...READY,
        currentPeriodEnd,
        nextChargeAt: currentPeriodEnd,
        nextChargeAmount: 59_900,
      });
      const user = userEvent.setup();
      show();
      await user.click(await screen.findByRole("button", { name: /^(해지 예약|구독 해지)$/ }));
      const dialog = await screen.findByRole("dialog");
      let failing = true;
      server.use(
        http.get("/api/subscriptions/current", () =>
          failing ? HttpResponse.error() : HttpResponse.json(billingState.subscription),
        ),
      );
      await user.click(within(dialog).getByRole("button", { name: confirm }));
      const notice = await screen.findByText(
        /언제 종료되는지는 아직 확인하지 못했습니다/,
        {},
        { timeout: 15_000 },
      );
      expect(notice.textContent).toContain("위의 결제 예정 정보는 해지 전 내용일 수 있으니");
      // 서버가 준 시각은 지난 이용 종료일일 수 있어 종료 시각으로 보이지 않는다.
      expect(notice.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
      expect(screen.queryByText(/해지가 예약됐습니다|구독이 종료됐습니다/)).toBeNull();
      expect(screen.queryByRole("button", { name: /^(해지 예약|구독 해지)$/ })).toBeNull();
      failing = false;
      await user.click(screen.getByRole("button", { name: "구독 현황 다시 확인" }));
      expect(await screen.findByText(done)).not.toBeNull();
      expect(screen.queryByText(/아직 확인하지 못했습니다/)).toBeNull();
    },
    30_000,
  );

  it("해지가 처리되면 구독을 다시 읽기 전에 창을 닫고 처리됐다고 알린다", async () => {
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      ...READY,
      currentPeriodEnd: "2099-02-09T00:00:00+09:00",
    });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "해지 예약" }));
    const dialog = await screen.findByRole("dialog");
    const gate = Promise.withResolvers<void>();
    server.use(
      http.get("/api/subscriptions/current", async () => {
        await gate.promise;
        return HttpResponse.json(billingState.subscription);
      }),
    );
    try {
      await user.click(within(dialog).getByRole("button", { name: "해지 예약" }));
      expect(await screen.findByText(/해지 요청이 처리됐습니다/)).not.toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
      gate.resolve();
    }
    expect(await screen.findByText(/해지가 예약됐습니다/)).not.toBeNull();
  });

  it.each([
    ["PC 시각이 10분 빨라 5분 뒤의 결제일이 지난 것처럼 보여도", 5 * 60_000],
    ["결제일이 지났는데 결제 작업이 아직 시작되지 않았어도", 24 * 3_600_000],
  ])("%s 서버가 준 결제일과 금액을 숨기지 않는다", async (_, ago) => {
    const date = new Date(Date.now() - ago).toISOString();
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      ...READY,
      nextChargeAt: date,
      nextChargeAmount: 59_000,
      currentPeriodEnd: date,
      latestInvoice: { invoiceId: 9, status: "PAID" },
    });
    show();
    const line = await screen.findByText(/다음 결제일/);
    expect(line.textContent).toContain(formatSeoulDate(date));
    expect(line.textContent).toContain("59,000원");
    expect(screen.getByText(/결제일이 됐다면 결제를 처리하는 중일 수 있습니다/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "결제 내역 보기" })).not.toBeNull();
    expect(screen.queryByText(/결제일이 지났거나/)).toBeNull();
  });

  it("체험 중에는 PC 시각으로 첫 결제 시각이 지난 것처럼 보여도 첫 결제 예정을 숨기지 않는다", async () => {
    const at = new Date(Date.now() - 5 * 60_000).toISOString();
    const trial = buildSubscription({
      status: "TRIAL",
      trialEndsAt: at,
      firstBillingScheduledAt: at,
    });
    server.use(http.get("/api/subscriptions/current", () => HttpResponse.json(trial)));
    show();
    expect(await screen.findByText(/첫 결제 예정/)).not.toBeNull();
  });

  it.each([
    ["결제를 확인 중인", "2099-02-09T00:00:00+09:00", "VERIFYING"],
    ["결제일이 지났고 결제를 확인 중인", "2026-01-09T00:00:00+09:00", "VERIFYING"],
  ])("%s 이용 중 구독에는 다음 결제일을 예정으로 안내하지 않는다", async (_, date, status) => {
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      ...READY,
      nextChargeAt: date,
      nextChargeAmount: 59_000,
      currentPeriodEnd: date,
      latestInvoice: { invoiceId: 9, status },
    });
    show();
    expect(
      await screen.findByText(/결제일이 지났거나 결제 결과를 확인하고 있습니다/),
    ).not.toBeNull();
    expect(screen.queryByText(/다음 결제일/)).toBeNull();
  });

  it("다른 사무소의 구독이 오면 금액과 결제 단추를 보이지 않고 다시 불러오게 한다", async () => {
    const own = buildSubscription({ status: "PRE_PAYMENT", officeId: 12, ...READY });
    billingState.subscription = { ...own, officeId: 13 };
    const user = userEvent.setup();
    show();
    await screen.findByText(/다른 사무소의 구독 정보를 받아 표시하지 않았습니다/);
    expect(screen.queryByRole("button", { name: "지금 결제" })).toBeNull();
    expect(screen.queryByText(/결제 카드/)).toBeNull();
    billingState.subscription = own;
    await user.click(screen.getByRole("button", { name: "구독 정보 다시 불러오기" }));
    expect(await screen.findByRole("button", { name: "지금 결제" })).not.toBeNull();
  });

  it("다른 사무소의 이용 중 구독이 들어와도 첫 결제 잠금을 풀지 않는다", async () => {
    const before = buildSubscription({ status: "PRE_PAYMENT", officeId: 12, ...READY });
    billingState.subscription = before;
    const post = vi.fn(() => HttpResponse.error());
    server.use(http.post("/api/subscriptions/first-payment", post));
    const user = userEvent.setup();
    const { queryClient } = show();
    await user.click(await screen.findByRole("button", { name: "지금 결제" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
    );
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    const read = async (subscription: typeof before) => {
      billingState.subscription = subscription;
      await queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
      const check = screen.queryByRole("button", { name: "결제 결과 다시 확인" });
      if (check) await user.click(check);
      await waitFor(() => expect(queryClient.isMutating()).toBe(0));
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    };
    const paid = { invoiceId: 9, status: "PAID" as const };
    await read(buildSubscription({ status: "ACTIVE", officeId: 13, latestInvoice: paid }));
    expect(screen.queryByText("청구서에서 결제 완료를 확인했습니다.")).toBeNull();
    await read({ ...before, latestInvoice: { invoiceId: 9, status: "FAILED" } });
    await expectStillLocked(queryClient, "지금 결제");
    await read(buildSubscription({ status: "ACTIVE", officeId: 12, latestInvoice: paid }));
    expect(await screen.findByText("청구서에서 결제 완료를 확인했습니다.")).not.toBeNull();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("결제는 완료됐는데 구독에 반영되지 않았으면 실패할 수 있다고 하지 않고 기다리게 한다", async () => {
    billingState.subscription = buildSubscription({ status: "PRE_PAYMENT", ...READY });
    server.use(
      http.post("/api/subscriptions/first-payment", () =>
        HttpResponse.json({ status: "PRE_PAYMENT", invoiceId: 9, paymentStatus: "PAID" }),
      ),
    );
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "지금 결제" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
    );
    expect(
      await screen.findByText(/결제 완료이지만 구독 상태에 아직 반영되지 않았습니다/),
    ).not.toBeNull();
    expect(screen.queryByText(/뒤늦게 승인될 수 있습니다/)).toBeNull();
    expect(screen.getByRole("link", { name: "결제 확인 문의하기" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "지금 결제" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
    await user.click(screen.getByRole("button", { name: "구독 해지" }));
    const cancel = await screen.findByRole("dialog", { name: /해지하시겠습니까/ });
    expect(within(cancel).getByText(/구독에 아직 반영되지 않았습니다/)).not.toBeNull();
    expect(within(cancel).queryByText(/승인될 수 있습니다/)).toBeNull();
  });

  it("첫 결제 응답이 알려 준 청구서와 다른 청구서의 완료로는 확인을 끝내지 않는다", async () => {
    billingState.subscription = buildSubscription({ status: "PRE_PAYMENT", ...READY });
    server.use(
      http.post("/api/subscriptions/first-payment", () =>
        HttpResponse.json({ status: "PRE_PAYMENT", invoiceId: 9, paymentStatus: "VERIFYING" }),
      ),
    );
    const user = userEvent.setup();
    const { queryClient } = show();
    await user.click(await screen.findByRole("button", { name: "지금 결제" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
    );
    await screen.findByText(/결제사에 결제 결과를 확인하고 있습니다/);
    const settle = async (invoiceId: number) => {
      billingState.subscription = buildSubscription({
        status: "ACTIVE",
        latestInvoice: { invoiceId, status: "PAID" },
      });
      await queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    };
    await settle(8);
    expect(screen.queryByText("청구서에서 결제 완료를 확인했습니다.")).toBeNull();
    await settle(9);
    expect(await screen.findByText("청구서에서 결제 완료를 확인했습니다.")).not.toBeNull();
  });

  it("결제 응답이 PAID이면 완료로 안내한다", async () => {
    billingState.subscription = buildSubscription({ status: "PRE_PAYMENT", ...READY });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "지금 결제" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "결제하기" }),
    );
    expect(await screen.findByText("결제가 완료됐습니다.")).not.toBeNull();
  });

  it("미납 상태의 재결제도 확인 중이면 완료라고 하지 않는다", async () => {
    billingState.subscription = buildSubscription({
      ...readyRetry(),
      status: "PAST_DUE_GRACE",
      outstandingAmount: 59_900,
      canRetryPayment: true,
    });
    server.use(
      http.post("/api/subscriptions/retry-payment/confirmed", () => {
        billingState.subscription = {
          ...billingState.subscription,
          latestInvoice: { invoiceId: 9, status: "VERIFYING" },
        };
        return HttpResponse.json({ status: "PAST_DUE_GRACE" });
      }),
    );
    const user = userEvent.setup();
    show();
    await user.click(await readyRetryButton());
    expect(await screen.findByText(/결제사에 결제 결과를 확인하고 있습니다/)).not.toBeNull();
    expect(screen.queryByText("결제가 완료됐습니다.")).toBeNull();
  });

  it("처리 중이거나 확인 중인 청구서가 있을 때만 구독 현황을 다시 조회한다", () => {
    const base = buildSubscription();
    const withInvoice = (status: string) => ({ ...base, latestInvoice: { invoiceId: 1, status } });
    expect(subscriptionRefetchInterval(undefined)).toBe(false);
    expect(subscriptionRefetchInterval(base)).toBe(false);
    expect(subscriptionRefetchInterval(withInvoice("PAID"))).toBe(false);
    expect(subscriptionRefetchInterval(withInvoice("VERIFYING"))).toBe(10_000);
    expect(subscriptionRefetchInterval(withInvoice("PROCESSING"))).toBe(10_000);
  });

  it("미납 상태에서도 해지할 수 있고 즉시 종료임을 확인창에서 알린다", async () => {
    billingState.subscription = buildSubscription({
      status: "PAST_DUE_RESTRICTED",
      outstandingAmount: 59_900,
      canRetryPayment: true,
    });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "구독 해지" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("구독을 해지하시겠습니까?")).not.toBeNull();
    expect(dialog.textContent).toContain("구독이 지금 바로 종료됩니다");
    expect(dialog.textContent).toContain("아직 결제되지 않은 청구서는 취소 처리");
    expect(within(dialog).queryByRole("link", { name: "지금 바로 종료" })).toBeNull();
    expect(within(dialog).getByRole("link", { name: "자료 내보내기" }).getAttribute("href")).toBe(
      "/exports",
    );
    expect(dialog.textContent).toContain("지금 받지 않아도 해지할 수 있습니다");
    await user.click(within(dialog).getByRole("button", { name: "지금 해지" }));
    expect(await screen.findByText(/구독이 종료됐습니다. 종료 후 30일 동안/)).not.toBeNull();
  });

  it("결제 전 상태의 해지 버튼도 즉시 종료 확인창을 연다", async () => {
    billingState.subscription = buildSubscription({ status: "PRE_PAYMENT" });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "결제하지 않고 해지" }));
    expect((await screen.findByRole("dialog")).textContent).toContain("지금 바로 종료됩니다");
  });

  it("해지 예약 확인창에서 사무소 바로 종료로 갈 수 있다", async () => {
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      ...READY,
      currentPeriodEnd: "2099-02-09T00:00:00+09:00",
    });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "해지 예약" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("link", { name: "지금 바로 종료" }).getAttribute("href")).toBe(
      "/office/close",
    );
  });

  it("구독 중에 카드나 동의가 없으면 준비 상태와 경고를 보여준다", async () => {
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      readiness: { hasBillingKey: true, hasValidConsent: false },
      paymentMethod: READY.paymentMethod,
    });
    show();
    expect(await screen.findByText(/자동결제 준비가 끝나지 않아/)).not.toBeNull();
    const list = screen.getByRole("list", { name: "결제 준비 상태" });
    expect(within(list).getAllByText("필요")).toHaveLength(1);
    expect(screen.getByText(/다시 동의가 필요한 상태입니다/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "구독 구매 동의하기" })).not.toBeNull();
  });

  it("구독 중에 준비가 끝났으면 경고를 숨긴다", async () => {
    billingState.subscription = buildSubscription({ status: "ACTIVE", ...READY });
    show();
    await screen.findByText("구독 중");
    expect(screen.queryByText(/자동결제 준비가 끝나지 않아/)).toBeNull();
  });

  it("카드를 쓸 수 없으면 카드 교체 링크를 같은 자리에 보여준다", async () => {
    billingState.subscription = buildSubscription({
      status: "PAST_DUE_GRACE",
      outstandingAmount: 59_900,
      latestInvoice: { invoiceId: 5, status: "FAILED", lastFailureCategory: "CARD_UNUSABLE" },
    });
    show();
    expect((await screen.findByRole("link", { name: "카드 교체" })).getAttribute("href")).toBe(
      "/billing/card",
    );
  });
});

describe("유료 이어가기와 구독 화면", () => {
  const conversion = {
    enabled: true,
    state: "READY_FOR_CONSENT",
    contractId: "018d7680-8fa2-7af1-8b91-d96dca04ef02",
    planCode: "PRO",
    planName: "프로",
    memberLimit: 3,
    monthlyAmountWon: 59000,
    vatAmountWon: 5364,
    vatIncluded: true,
    termsVersion: "TEST-V1",
    chargeNotBefore: "2027-03-14T00:00:00+09:00",
    cardReady: true,
    statement: "프로 정액 요금제로 유료 이용을 직접 선택해 시작합니다.",
    statementHash: "c".repeat(64),
    statementVersion: "FLAT_RATE_PAID_CONVERSION_V1",
    consentedAt: null,
    firstPaymentAvailable: false,
    firstPaymentRequiresExplicitAction: true,
  };

  it.each([null, undefined])(
    "정액 계약이 없고 예정 청구액이 %s이면 0원 또는 과거 요금을 표시하지 않고 결제를 막는다",
    async (nextChargeAmount) => {
      billingState.subscription = buildSubscription({
        status: "PRE_PAYMENT",
        nextChargeAmount,
        readiness: {
          hasBillingKey: true,
          hasValidConsent: true,
          legacyPurchaseConsentAvailable: false,
        },
      });
      const { queryClient } = show();
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      expect(screen.getByText("요금제와 결제 조건을 확인하면 금액이 표시됩니다.")).not.toBeNull();
      expect(screen.getByText("결제 예정 금액").nextElementSibling?.textContent).toBe(
        "요금제와 결제 조건을 확인하면 금액이 표시됩니다.",
      );
      expect(screen.queryByText(/39,900원/)).toBeNull();
      expect(screen.getByRole("button", { name: "지금 결제" })).toHaveProperty("disabled", true);
      expect(screen.queryByRole("link", { name: "구독 구매 동의하기" })).toBeNull();
      // 서버가 이용 인원으로 계산한 구간을 고른 요금제처럼 보이지 않는다.
      expect(screen.getByText(/요금제 선택 전 · 현재 이용 인원 \d+명/)).not.toBeNull();
      // 접수가 닫혀 있으면 시작할 수 없는 요금제를 찾아가게 하지 않는다.
      expect(await screen.findByText(/지금은 새 요금제를 신청하거나 결제할 수 없/)).not.toBeNull();
      server.use(
        http.get("/api/public/launch-offer", () =>
          HttpResponse.json({ ...MOCK_LAUNCH_OFFER, quoteAcceptanceEnabled: true }),
        ),
      );
      await userEvent.click(screen.getByRole("button", { name: "신청 가능 여부 다시 확인" }));
      expect(await screen.findByText(/아직 확정한 요금제가 없어/)).not.toBeNull();
      expect(screen.getByRole("link", { name: "요금제 안내" }).getAttribute("href")).toBe(
        "/billing/plans",
      );
    },
  );

  it("정액 계약 조회가 실패하면 본문 없는 결제를 막고 조회 성공 후 기존 계약 경로를 복구한다", async () => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      nextChargeAmount: 59000,
      readiness: { hasBillingKey: true, hasValidConsent: true },
    });
    let allowRead = false;
    server.use(
      http.get("/api/subscriptions/flat-rate-paid-conversion", () =>
        allowRead ? undefined : errorResponse(503, "SERVICE_UNAVAILABLE", "응답 실패"),
      ),
    );
    const user = userEvent.setup();
    const { queryClient } = show();
    const button = await screen.findByRole("button", { name: "지금 결제" });
    expect(button).toHaveProperty("disabled", true);
    await waitFor(() =>
      expect(queryClient.getQueryState(flatRatePaidConversionKey)?.status).toBe("error"),
    );
    expect(await screen.findByText(/결제 조건을 불러오지 못해/)).not.toBeNull();
    expect(screen.queryByText(/아직 확정한 요금제가 없어/)).toBeNull();
    expect(screen.queryByText(/지금은 새 요금제를 신청하거나 결제할 수 없/)).toBeNull();
    allowRead = true;
    await user.click(screen.getByRole("button", { name: "결제 조건 다시 확인" }));
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
  });

  it("결제 조건을 모두 갖췄어도 출시 프로모션이 결제 완료를 알리면 지금 결제를 막는다", async () => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      ...READY,
      latestInvoice: null,
      nextChargeAmount: 59000,
    });
    const posted = vi.fn();
    server.use(
      http.get("/api/subscriptions/flat-rate-paid-conversion", () =>
        HttpResponse.json({
          ...conversion,
          state: "CONSENTED",
          priceRevision: 7,
          firstPaymentAvailable: true,
        }),
      ),
      http.post("/api/subscriptions/first-payment", () => {
        posted();
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    const { queryClient } = show();
    const pay = await screen.findByRole("button", { name: "지금 결제" });
    await waitFor(() => expect(pay).toHaveProperty("disabled", false));
    openMockPaidPromotion(Date.now(), {
      contract: PROMOTION_CONTRACT,
      paidAtMs: Date.now() - 86_400_000,
    });
    await queryClient.invalidateQueries({ queryKey: launchPaidPromotionKeys.status(null) });
    expect(await screen.findByText(/결제 완료 기록이 확인됐습니다/)).not.toBeNull();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    const blocked = screen.queryByRole("button", { name: "지금 결제" });
    if (blocked) {
      expect(blocked).toHaveProperty("disabled", true);
      await user.click(blocked);
    }
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posted).not.toHaveBeenCalled();
  });

  it.each(["OFFICE_NOT_OPENED", "PAYMENT_VERIFYING"])(
    "동의 뒤 사무소가 %s 상태로 바뀌면 열어 둔 결제 확인도 거절한다",
    async (reason) => {
      billingState.subscription = buildSubscription({
        status: "PRE_PAYMENT",
        nextChargeAmount: 59000,
        readiness: {
          hasBillingKey: true,
          hasValidConsent: true,
          legacyPurchaseConsentAvailable: false,
        },
      });
      let ready = true;
      const posted = vi.fn();
      server.use(
        http.get("/api/subscriptions/flat-rate-contract", () =>
          HttpResponse.json({
            enabled: true,
            chargeEnabled: false,
            generalFirstPaid: ready
              ? { available: true, firstPaymentReady: true, reason: null, nextAction: "PAY" }
              : { available: false, firstPaymentReady: false, reason, nextAction: "WAIT" },
          }),
        ),
        http.get("/api/subscriptions/flat-rate-paid-conversion", () =>
          HttpResponse.json({
            ...conversion,
            contractKind: "GENERAL_FIRST_PAID",
            state: "CONSENTED",
            priceRevision: 7,
            firstPaymentAvailable: true,
          }),
        ),
        http.post("/api/subscriptions/first-payment", () => {
          posted();
          return errorResponse(409, "INVALID_TRANSITION", "상태 변경");
        }),
      );
      const user = userEvent.setup();
      const { queryClient } = show();
      const pay = await screen.findByRole("button", { name: "지금 결제" });
      await waitFor(() => expect(pay).toHaveProperty("disabled", false));
      await user.click(pay);
      const dialog = await screen.findByRole("dialog");
      ready = false;
      await queryClient.invalidateQueries({ queryKey: ["billing", "flat-rate-contract"] });
      await waitFor(() => expect(pay).toHaveProperty("disabled", true));
      await user.click(within(dialog).getByRole("button", { name: "결제하기" }));
      expect(posted).not.toHaveBeenCalled();
      expect(
        await screen.findByText(
          reason === "OFFICE_NOT_OPENED"
            ? "아직 결제를 시작할 수 없습니다"
            : "첫 결제 결과를 확인하고 있습니다",
        ),
      ).toBeTruthy();
      expect(screen.queryByText(/위 구독 현황의 지금 결제/)).toBeNull();
      expect(screen.getByText("동의한 문구")).toBeTruthy();
      expect(screen.getByText(conversion.statement)).toBeTruthy();
      billingState.subscription = buildSubscription({
        ...billingState.subscription,
        latestInvoice: {
          invoiceId: 77,
          status: reason === "PAYMENT_VERIFYING" ? "VERIFYING" : "PROCESSING",
        },
      });
      await queryClient.invalidateQueries({ queryKey: billingKeys.subscription });
      await waitFor(() =>
        expect(queryClient.getQueryData(billingKeys.subscription)).toMatchObject({
          latestInvoice: billingState.subscription.latestInvoice,
        }),
      );
      await waitFor(() => expect(screen.getByText(conversion.statement)).toBeTruthy());
      await screen.findByText("첫 결제 결과를 확인하고 있습니다");
      expect(screen.queryByText("아직 결제를 시작할 수 없습니다")).toBeNull();
      expect(screen.queryByText("첫 결제를 할 수 있습니다")).toBeNull();
      expect(screen.queryByText(/위 구독 현황의 지금 결제/)).toBeNull();
    },
  );

  it("일반 정액 첫 결제에 동의한 계약 번호와 가격 리비전, 화면의 금액을 보낸다", async () => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      nextChargeAmount: 59000,
      readiness: {
        hasBillingKey: true,
        hasValidConsent: true,
        legacyPurchaseConsentAvailable: false,
      },
    });
    const posted = vi.fn();
    server.use(
      http.get("/api/subscriptions/flat-rate-paid-conversion", () =>
        HttpResponse.json({
          ...conversion,
          state: "CONSENTED",
          priceRevision: 7,
          termsVersion: "1.1",
          firstPaymentAvailable: true,
        }),
      ),
      http.post("/api/subscriptions/first-payment", async ({ request }) => {
        posted(await request.json());
        return errorResponse(409, "QUOTE_SUPERSEDED", "견적 변경");
      }),
    );
    const user = userEvent.setup();
    show();
    const pay = await screen.findByRole("button", { name: "지금 결제" });
    await waitFor(() => expect(pay).toHaveProperty("disabled", false));
    await user.click(pay);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("59,000원");
    expect(dialog.textContent).toContain("5,364원");
    expect(dialog.textContent).toContain("사용자 최대 3명");
    expect(dialog.textContent).toContain("자동결제");
    expect(
      within(dialog).getByRole("link", { name: "구독·결제 약관 1.1" }).getAttribute("href"),
    ).toBe("/legal/subscription-terms?version=1.1");
    await user.click(within(dialog).getByRole("button", { name: "결제하기" }));
    await waitFor(() =>
      expect(posted).toHaveBeenCalledExactlyOnceWith({
        contractId: conversion.contractId,
        expectedPriceRevision: 7,
        expectedAmountWon: 59000,
      }),
    );
  });

  it.each([
    { nextChargeAmount: 39900, priceRevision: 1 },
    { nextChargeAmount: 59000, priceRevision: null },
  ])("금액 또는 리비전을 확인하지 못한 정액 계약의 결제를 막는다 (%j)", async (value) => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      nextChargeAmount: value.nextChargeAmount,
      readiness: {
        hasBillingKey: true,
        hasValidConsent: true,
        legacyPurchaseConsentAvailable: false,
      },
    });
    server.use(
      http.get("/api/subscriptions/flat-rate-paid-conversion", () =>
        HttpResponse.json({
          ...conversion,
          state: "CONSENTED",
          priceRevision: value.priceRevision,
          firstPaymentAvailable: true,
        }),
      ),
    );
    show();
    await screen.findByText(/정액제 계약과 결제 금액을 확인할 수 없어/);
    expect(screen.getByRole("button", { name: "지금 결제" })).toHaveProperty("disabled", true);
    expect(screen.queryByText(/39,900원/)).toBeNull();
  });

  it("이어가기 계약이 있으면 서버가 막는 이전 구매 동의 링크를 숨기고 동의를 이어가기 카드로 모은다", async () => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      readiness: { hasBillingKey: true, hasValidConsent: false },
    });
    server.use(
      http.get("/api/subscriptions/flat-rate-paid-conversion", () => HttpResponse.json(conversion)),
    );
    show();
    expect(await screen.findByText("유료로 이어가기")).not.toBeNull();
    const list = screen.getByRole("list", { name: "결제 준비 상태" });
    expect(within(list).queryByText(/구독 구매 동의/)).toBeNull();
    expect(screen.queryByRole("link", { name: "구독 구매 동의하기" })).toBeNull();
    expect(screen.queryByRole("link", { name: "구독 구매 동의" })).toBeNull();
    expect(screen.getByText(/구독 구매 동의는 아래 유료로 이어가기에서/)).not.toBeNull();
  });

  it("자격 확인 중이면 확인 중이라고만 알리고 동의를 이어가기 카드에서 기록하라고 안내하지 않는다", async () => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      readiness: { hasBillingKey: true, hasValidConsent: false },
    });
    server.use(
      http.get("/api/subscriptions/flat-rate-paid-conversion", () =>
        HttpResponse.json({
          ...conversion,
          state: "NOT_AVAILABLE",
          unavailableReason: "ELIGIBILITY_UNDER_REVIEW",
        }),
      ),
    );
    show();
    expect(await screen.findByText(/사무소 자격을 확인하고 있습니다/)).not.toBeNull();
    expect(screen.queryByText(/구독 구매 동의는 아래 유료로 이어가기에서/)).toBeNull();
  });

  it("이어가기 계약이 없으면 기존 구매 동의 링크가 그대로 보인다", async () => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      readiness: { hasBillingKey: true, hasValidConsent: false },
    });
    const { queryClient } = show();
    // 이어가기 조회가 끝난 뒤에도 링크가 남아 있어야 한다. 조회 전에는 어떤 경우에도 링크가 보이므로 끝나기를 기다린다.
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(queryClient.getQueryData(["billing", "flat-rate-paid-conversion"])).toMatchObject({
      state: "NOT_AVAILABLE",
    });
    expect(screen.getByRole("link", { name: "구독 구매 동의하기" })).not.toBeNull();
    expect(screen.queryByText("유료로 이어가기")).toBeNull();
  });

  it("이어가기 계약이 있어도 카드가 숨은 상태(구독 종료)에서는 막힌 구매 동의 경로로 안내하지 않는다", async () => {
    billingState.subscription = buildSubscription({
      status: "ENDED",
      isInReturnPeriod: true,
      readiness: { hasBillingKey: true, hasValidConsent: false },
    });
    server.use(
      http.get("/api/subscriptions/flat-rate-paid-conversion", () =>
        HttpResponse.json({ ...conversion, state: "FREE_PERIOD" }),
      ),
    );
    const { queryClient } = show();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(queryClient.getQueryData(["billing", "flat-rate-paid-conversion"])).toMatchObject({
      state: "FREE_PERIOD",
    });
    expect(screen.queryByText("유료로 이어가기")).toBeNull();
    expect(screen.queryByRole("link", { name: "구독 구매 동의하기" })).toBeNull();
    expect(screen.queryByRole("link", { name: "구독 구매 동의" })).toBeNull();
    expect(screen.queryByText(/구독 구매 동의는 아래 유료로 이어가기에서/)).toBeNull();
  });

  it("서버가 이전 구매 동의 경로를 닫았다고 알리면 이어가기 응답이 없어도 막힌 링크를 보이지 않는다(종료된 유료 사무소)", async () => {
    billingState.subscription = buildSubscription({
      status: "ENDED",
      isInReturnPeriod: true,
      readiness: {
        hasBillingKey: true,
        hasValidConsent: false,
        legacyPurchaseConsentAvailable: false,
      },
    });
    const { queryClient } = show();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(queryClient.getQueryData(["billing", "flat-rate-paid-conversion"])).toMatchObject({
      state: "NOT_AVAILABLE",
    });
    expect(await screen.findByRole("list", { name: "결제 준비 상태" })).not.toBeNull();
    expect(screen.queryByRole("link", { name: "구독 구매 동의하기" })).toBeNull();
    expect(screen.queryByRole("link", { name: "구독 구매 동의" })).toBeNull();
  });

  it("서버가 이전 구매 동의 경로를 열어 두었다고 알리면 기존 링크가 그대로 보인다", async () => {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      readiness: {
        hasBillingKey: true,
        hasValidConsent: false,
        legacyPurchaseConsentAvailable: true,
      },
    });
    const { queryClient } = show();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.getByRole("link", { name: "구독 구매 동의하기" })).not.toBeNull();
    expect(screen.getByRole("link", { name: "구독 구매 동의" })).not.toBeNull();
  });
});

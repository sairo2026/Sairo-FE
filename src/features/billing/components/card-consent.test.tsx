// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import {
  billingState,
  billingKeySessionHandler,
  buildConsentPreview,
  buildSubscription,
  MOCK_LAUNCH_OFFER,
  MOCK_PUBLIC_PRICING,
  openMockPaidPromotion,
  resetBillingState,
} from "@/mocks/handlers/billing";
import type { PaidPromotionMock } from "@/mocks/handlers/launch-paid-promotion";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { readLaunchPaidPromotion } from "../api/launch-paid-promotion.api";
import type { BillingAuthLauncher } from "../lib/payment-widget";
import { PaymentWidgetUnavailableError, tossBillingAuthLauncher } from "../lib/payment-widget";
import { CardGuideScreen, CARD_GUIDE_SKIP_KEY } from "./card-guide-screen";
import { CardResultScreen, CardScreen } from "./card-screen";
import { BillingPlansScreen } from "./billing-plans-screen";
import { ConsentScreen } from "./consent-screen";
import { PromotionPeriodsScreen } from "./promotion-periods-screen";

const router = { push: vi.fn(), replace: vi.fn() };

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/billing/card",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  router.push.mockClear();
  router.replace.mockClear();
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
  server.resetHandlers();
  resetBillingState();
});

afterAll(() => stopServer());

function fakeLauncher(overrides: Partial<BillingAuthLauncher> = {}): BillingAuthLauncher {
  return {
    isConfigured: () => true,
    requestBillingAuth: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe("카드 등록 전 안내", () => {
  it.each([CardGuideScreen, BillingPlansScreen, CardScreen])(
    "각 진입점에서 테스트 설정과 청구 시작 전 안내를 보여주고 삼성카드 제한은 안내하지 않는다",
    async (Screen) => {
      vi.stubEnv("NEXT_PUBLIC_SAIRO_TOSS_CLIENT_KEY", "test_ck_example1234567890");
      renderOffice(<Screen />, { role: "OWNER" });
      expect(await screen.findByText(/현재 카드 등록창은 테스트용입니다/)).not.toBeNull();
      expect(
        await screen.findByText(/일반 신규 유료 구매는 아직 열리지 않았습니다/),
      ).not.toBeNull();
      expect(screen.queryByText(/삼성카드는 심사 중입니다/)).toBeNull();
      expect(screen.queryByText(/삼성카드는 현재 사용할 수 없습니다/)).toBeNull();
    },
  );

  it("출시 프로모션을 신청할 수 있으면 요금제 화면에서 정상 요금 계약 대신 신청 화면으로 보낸다", async () => {
    const contractRead = vi.fn();
    server.use(
      http.get("/api/subscriptions/launch-paid-promotion", () =>
        HttpResponse.json({
          enabled: true,
          state: "ELIGIBLE",
          cardReady: false,
          reconsentRequired: false,
          firstPaymentRequiresExplicitAction: true,
        }),
      ),
      http.get(/flat-rate/, () => {
        contractRead();
        return undefined;
      }),
    );
    renderOffice(<BillingPlansScreen />, { role: "OWNER" });
    const link = await screen.findByRole("link", { name: "구독·결제에서 신청하기" });
    expect(link.getAttribute("href")).toBe("/billing");
    expect(contractRead).not.toHaveBeenCalled();
  });

  it("가격이 확정돼도 일반 구매가 닫혀 있으면 안내를 유지한다", async () => {
    server.use(
      http.get("/api/public/pricing", () =>
        HttpResponse.json({ ...MOCK_PUBLIC_PRICING, provisionalPrice: false }),
      ),
      http.get("/api/public/launch-offer", () => HttpResponse.json(MOCK_LAUNCH_OFFER)),
    );
    renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
    expect(await screen.findByText(/일반 신규 유료 구매는 아직 열리지 않았습니다/)).not.toBeNull();
    expect(await screen.findByRole("button", { name: "카드 등록" })).not.toBeNull();
  });

  it("일반 구매를 열면 카드 등록을 계속 제공한다", async () => {
    vi.stubEnv("NEXT_PUBLIC_SAIRO_TOSS_CLIENT_KEY", "live_ck_example1234567890");
    vi.stubEnv("NEXT_PUBLIC_SAIRO_TOSS_LIVE", "enabled");
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({ ...MOCK_LAUNCH_OFFER, published: true, quoteAcceptanceEnabled: true }),
      ),
    );
    renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
    const button = await screen.findByRole("button", { name: "카드 등록" });
    await waitFor(() =>
      expect(screen.queryByText(/일반 신규 구매 가능 여부를 확인하는 중/)).toBeNull(),
    );
    expect(screen.queryByText(/일반 신규 유료 구매는 아직 열리지 않았습니다/)).toBeNull();
    expect(screen.queryByText(/2026년 12월 5일 기준/)).toBeNull();
    expect(screen.queryByText(/현재 카드 등록창은 테스트용/)).toBeNull();
    expect(screen.queryByText(/삼성카드는 현재 사용할 수 없습니다/)).toBeNull();
    expect(button).not.toBeNull();
  });

  describe("열림 판단은 purchaseEnabled가 아니라 정상 구매·프로모션 접수 필드를 따른다", () => {
    const closedText = /일반 신규 유료 구매는 아직 열리지 않았습니다/;
    const checkingText = /일반 신규 구매 가능 여부를 확인하는 중/;
    const openPromotion = {
      status: "OPEN",
      applicationOpen: true,
      applicationEnabled: true,
      programCode: "LAUNCH_PAID_TEST",
      applicationStartsAt: "2031-03-02T00:00:00+09:00",
      applicationEndsAt: "2031-04-01T00:00:00+09:00",
      firstPaymentDeadlineAt: null,
      firstPaymentDiscountPercent: 50,
      freeMonthsAfterFirstPayment: 3,
      remainingCapacity: null,
      title: null,
      description: null,
      plans: [],
    };
    const activeContract: NonNullable<PaidPromotionMock["contract"]> = {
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
    const withdrawnContract = { ...activeContract, withdrawnAt: "2026-12-13T12:00:00+09:00" };
    const serveOffer = (body: Record<string, unknown>) =>
      server.use(
        http.get("/api/public/launch-offer", () =>
          HttpResponse.json({ ...MOCK_LAUNCH_OFFER, published: true, ...body }),
        ),
      );

    it("purchaseEnabled가 true여도 정상 구매·프로모션 접수 필드가 닫혀 있으면 닫힘 안내를 유지한다", async () => {
      serveOffer({ purchaseEnabled: true, quoteAcceptanceEnabled: false });
      renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
      expect(await screen.findByText(closedText)).not.toBeNull();
    });

    it("purchaseEnabled가 false여도 quoteAcceptanceEnabled가 true이면 닫힘 안내가 나오지 않는다", async () => {
      serveOffer({ purchaseEnabled: false, quoteAcceptanceEnabled: true });
      renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
      expect(await screen.findByRole("button", { name: "카드 등록" })).not.toBeNull();
      await waitFor(() =>
        expect(screen.queryByText(/일반 신규 구매 가능 여부를 확인하는 중/)).toBeNull(),
      );
      expect(screen.queryByText(closedText)).toBeNull();
    });

    it("purchaseEnabled가 false여도 프로모션 접수가 열려 있으면 닫힘 안내가 나오지 않는다", async () => {
      serveOffer({ purchaseEnabled: false, launchPaidPromotion: openPromotion });
      renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
      expect(await screen.findByRole("button", { name: "카드 등록" })).not.toBeNull();
      await waitFor(() =>
        expect(screen.queryByText(/일반 신규 구매 가능 여부를 확인하는 중/)).toBeNull(),
      );
      expect(screen.queryByText(closedText)).toBeNull();
    });

    it("프로모션 접수 필드가 닫혀 있으면 닫힘 안내를 보인다", async () => {
      serveOffer({
        purchaseEnabled: false,
        launchPaidPromotion: {
          ...openPromotion,
          applicationOpen: false,
          applicationEnabled: false,
        },
      });
      renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
      expect(await screen.findByText(closedText)).not.toBeNull();
    });

    /** 사무소 단위 프로모션 응답을 풀어 줄 때까지 붙잡고, 응답이 끝난 시점을 센다. */
    function holdOfficePromotion() {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const served = { count: 0 };
      server.use(
        http.get("/api/subscriptions/launch-paid-promotion", async () => {
          await gate;
          served.count += 1;
          // 응답은 기본 모의 핸들러가 이어서 만든다.
          return undefined;
        }),
      );
      return { release, served };
    }

    it("공개 응답은 닫혀 있어도 사무소 단위로 프로모션이 열린 사무소에는 조회가 끝나면 닫힘 안내가 사라진다", async () => {
      serveOffer({ purchaseEnabled: false });
      openMockPaidPromotion();
      const office = holdOfficePromotion();
      renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
      // 사무소 단위 응답을 받기 전에는 닫혔다고 단정하지 않는다.
      expect(await screen.findByText(checkingText)).not.toBeNull();
      expect(screen.queryByText(closedText)).toBeNull();
      office.release();
      await waitFor(() => expect(office.served.count).toBeGreaterThan(0));
      await waitFor(() => expect(screen.queryByText(checkingText)).toBeNull());
      expect(screen.queryByText(closedText)).toBeNull();
    });

    it("사무소 신청을 철회해 닫힌 사무소는 공개 열림 필드가 닫혀 있으면 닫힘 안내를 유지한다", async () => {
      serveOffer({ purchaseEnabled: false, quoteAcceptanceEnabled: false });
      openMockPaidPromotion(Date.now(), { contract: withdrawnContract });
      const office = holdOfficePromotion();
      renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
      expect(await screen.findByText(checkingText)).not.toBeNull();
      expect(screen.queryByText(closedText)).toBeNull();
      office.release();
      await waitFor(() => expect(office.served.count).toBeGreaterThan(0));
      expect(await screen.findByText(closedText)).not.toBeNull();
      // 늦게 도착한 응답이 화면에 반영될 시간을 준 뒤에도 닫힘 안내가 그대로여야 한다.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });
      expect(screen.getByText(closedText)).not.toBeNull();
    });
    const DAY = 86_400_000;
    // 사무소 단위 응답의 BE 상태별로, 공개 열림 필드가 모두 닫힌 때 닫힘 안내가 어떻게 되는지 확인한다.
    it.each([
      ["ELIGIBLE", { contract: null }, false],
      ["CARD_REQUIRED", { contract: activeContract }, false],
      ["PAYMENT_VERIFYING", { contract: activeContract, verifying: true }, false],
      ["PAID_PERIOD", { contract: activeContract, paidAtMs: Date.now() - DAY }, true],
      ["FREE_PERIOD", { contract: activeContract, paidAtMs: Date.now() - 45 * DAY }, true],
      ["NORMAL_BILLING", { contract: activeContract, paidAtMs: Date.now() - 400 * DAY }, true],
    ] as const)(
      "사무소 프로모션이 %s 단계이면 공개 열림 필드가 닫혀 있을 때 닫힘 안내 유지 여부는 %s",
      async (state, mock, closedStays) => {
        serveOffer({ purchaseEnabled: false, quoteAcceptanceEnabled: false });
        billingState.subscription = buildSubscription({
          status: state === "PAID_PERIOD" || state === "FREE_PERIOD" ? "ACTIVE" : "PRE_PAYMENT",
          readiness: { hasValidConsent: false, hasBillingKey: false },
        });
        openMockPaidPromotion(Date.now(), mock);
        // 시험이 가정한 BE 상태가 실제로 내려오는지 먼저 확인한다.
        expect((await readLaunchPaidPromotion(null))?.state).toBe(state);
        const office = holdOfficePromotion();
        renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
        expect(await screen.findByText(checkingText)).not.toBeNull();
        expect(screen.queryByText(closedText)).toBeNull();
        office.release();
        await waitFor(() => expect(office.served.count).toBeGreaterThan(0));
        await waitFor(() => expect(screen.queryByText(checkingText)).toBeNull());
        if (closedStays) expect(await screen.findByText(closedText)).not.toBeNull();
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 100));
        });
        expect(screen.queryByText(closedText) !== null).toBe(closedStays);
      },
    );
  });

  it("구매 개방 조회에 실패하면 확인 실패를 표시한다", async () => {
    server.use(http.get("/api/public/launch-offer", () => HttpResponse.json({}, { status: 503 })));
    renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
    expect(
      await screen.findByText(/일반 신규 구매 가능 여부를 불러오지 못했습니다/),
    ).not.toBeNull();
    expect(screen.queryByText(/삼성카드는 심사 중입니다/)).toBeNull();
  });
});

describe("카드 등록", () => {
  it("불러오는 동안 로딩을 보여준다", () => {
    renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it("등록 전에는 결제되지 않는다는 안내와 첫 결제 예정일을 보여주고 안내 확인 전에는 등록하지 않고 오류를 보여준다", async () => {
    billingState.subscription = buildSubscription({
      firstBillingScheduledAt: "2099-01-09T00:00:00+09:00",
    });
    renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
    expect(
      await screen.findByText(
        /결제수단을 등록해도 지금 결제되지 않습니다. 첫 결제 예정일은 2099-01-09이며/,
      ),
    ).not.toBeNull();
    expect(screen.getByText(/카드 정보는 결제대행사 결제창에서 직접 입력되며/)).not.toBeNull();
    const user = userEvent.setup();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "카드 등록" }).getAttribute("aria-disabled"),
      ).toBeNull(),
    );
    await user.click(screen.getByRole("button", { name: "카드 등록" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "카드 등록 안내를 확인해야 카드를 등록할 수 있습니다.",
    );
  });

  it.each([
    ["FEATURE_NOT_OPEN", "카드 등록이 열려 있지 않습니다"],
    ["PAYMENT_SYSTEM_UNAVAILABLE", "결제 시스템을 이용할 수 없습니다"],
    [null, "카드를 등록할 수 없습니다"],
  ] as const)(
    "사무소 카드 등록 차단(%s)은 재인증과 세션 요청 전에 알린다",
    async (reason, message) => {
      const launcher = fakeLauncher();
      const user = userEvent.setup();
      const requested = vi.fn();
      const current = buildSubscription();
      server.use(
        http.get("/api/subscriptions/current", () =>
          HttpResponse.json({
            ...current,
            readiness: {
              ...current.readiness,
              cardRegistrationAvailable: false,
              cardRegistrationBlockedReason: reason,
            },
          }),
        ),
        http.post("/api/subscriptions/billing-key/session", () => {
          requested();
          return errorResponse(403, "FEATURE_NOT_OPEN", "미개방");
        }),
      );
      renderOffice(<CardScreen launcher={launcher} />, { role: "OWNER" });
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(message);
      expect(within(alert).getByRole("link").getAttribute("href")).toBe("/support");
      await user.click(screen.getByRole("checkbox"));
      const register = screen.getByRole("button", { name: "카드 등록" });
      expect(register).toHaveProperty("disabled", true);
      await user.click(register);
      expect(requested).not.toHaveBeenCalled();
      expect(launcher.requestBillingAuth).not.toHaveBeenCalled();
    },
  );

  it("사무소 카드 등록이 열리지 않았으면 사유와 문의 경로를 보이고 재요청을 막는다", async () => {
    const launcher = fakeLauncher();
    const user = userEvent.setup();
    const requested = vi.fn();
    server.use(
      // 카드 등록 가능 여부를 미리 알려 주지 않는 서버다.
      http.get("/api/subscriptions/current", () =>
        HttpResponse.json({
          ...buildSubscription(),
          readiness: { hasValidConsent: false, hasBillingKey: false },
        }),
      ),
      http.post("/api/subscriptions/billing-key/session", () => {
        requested();
        return errorResponse(403, "FEATURE_NOT_OPEN", "미개방");
      }),
    );
    renderOffice(<CardScreen launcher={launcher} />, { role: "OWNER" });
    expect(await screen.findByText(/대표 본인 확인 후 사무소별 이용/)).not.toBeNull();
    await waitFor(() => expect(screen.getByRole("checkbox")).toHaveProperty("disabled", false));
    await user.click(await screen.findByRole("checkbox"));
    const register = screen.getByRole("button", { name: "카드 등록" });
    await waitFor(() => expect(register).toHaveProperty("disabled", false));
    await user.click(register);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("카드 등록이 열려 있지 않습니다");
    expect(within(alert).getByRole("link").getAttribute("href")).toBe("/support");
    expect(register).toHaveProperty("disabled", true);
    await user.click(register);
    expect(requested).toHaveBeenCalledTimes(1);
    expect(launcher.requestBillingAuth).not.toHaveBeenCalled();
    // 다시 확인하는 조회가 실패하면 닫힌 상태를 유지한다.
    let failing = true;
    server.use(
      http.get("/api/subscriptions/current", () =>
        failing ? mockErrors.maintenance() : undefined,
      ),
    );
    await user.click(screen.getByRole("button", { name: "카드 등록 가능 여부 다시 확인" }));
    await waitFor(() => expect(screen.getAllByRole("alert").length).toBeGreaterThan(1), {
      timeout: 5000,
    });
    expect(screen.getByRole("button", { name: "카드 등록" })).toHaveProperty("disabled", true);
    expect(requested).toHaveBeenCalledTimes(1);
    failing = false;
    // 운영자가 개방한 뒤에는 화면을 나갔다 오지 않고 다시 시도할 수 있다. 확인과 동의는 새로 받는다.
    await user.click(screen.getByRole("button", { name: "카드 등록 가능 여부 다시 확인" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByRole("checkbox")).toHaveProperty("checked", false);
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "카드 등록" }));
    await waitFor(() => expect(requested).toHaveBeenCalledTimes(2));
  });

  it("안내를 확인하면 세션을 발급받아 등록창을 연다", async () => {
    const current = buildSubscription();
    server.use(
      http.get("/api/subscriptions/current", () =>
        HttpResponse.json({
          ...current,
          readiness: {
            ...current.readiness,
            cardRegistrationAvailable: true,
            cardRegistrationBlockedReason: null,
          },
        }),
      ),
    );
    const launcher = fakeLauncher();
    const user = userEvent.setup();
    renderOffice(<CardScreen launcher={launcher} />, { role: "OWNER" });
    expect(await screen.findByText(/이 사무소는 카드 등록이 가능합니다/)).not.toBeNull();
    await waitFor(() => expect(screen.getByRole("checkbox")).toHaveProperty("disabled", false));
    await user.click(await screen.findByRole("checkbox", { name: /^위 안내를 확인했습니다\./ }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "카드 등록" }).getAttribute("aria-disabled"),
      ).toBeNull(),
    );
    await user.click(screen.getByRole("button", { name: "카드 등록" }));
    await waitFor(() => expect(launcher.requestBillingAuth).toHaveBeenCalledTimes(1));
    const request = (launcher.requestBillingAuth as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(request.customerKey).toBe("customer-key-0001");
    expect(request.successUrl).toContain("/billing/card/result?v=1.0");
    expect(request.failUrl).toContain("/billing/card/result");
    expect(billingState.sessionIssued).toBe(true);
  });

  it("테스트 키가 없으면 등록창을 열지 않고 준비 중 안내를 보여준다", async () => {
    const launcher = fakeLauncher({ isConfigured: () => false });
    const user = userEvent.setup();
    renderOffice(<CardScreen launcher={launcher} />, { role: "OWNER" });
    await waitFor(() => expect(screen.getByRole("checkbox")).toHaveProperty("disabled", false));
    await user.click(await screen.findByRole("checkbox"));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "카드 등록" }).getAttribute("aria-disabled"),
      ).toBeNull(),
    );
    await user.click(screen.getByRole("button", { name: "카드 등록" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "카드 등록 기능을 준비하고 있습니다",
    );
    expect(launcher.requestBillingAuth).not.toHaveBeenCalled();
  });

  it.each(["USER_CANCEL", "PAY_PROCESS_CANCELED"])(
    "등록창에서 사용자가 취소(%s)하면 장애 안내 없이 취소 안내를 보여준다",
    async (code) => {
      const launcher = fakeLauncher({
        requestBillingAuth: vi.fn().mockRejectedValue({ code, message: "사용자가 취소했습니다." }),
      });
      const user = userEvent.setup();
      renderOffice(<CardScreen launcher={launcher} />, { role: "OWNER" });
      await waitFor(() => expect(screen.getByRole("checkbox")).toHaveProperty("disabled", false));
      await user.click(await screen.findByRole("checkbox", { name: /^위 안내를 확인했습니다\./ }));
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "카드 등록" }).getAttribute("aria-disabled"),
        ).toBeNull(),
      );
      await user.click(screen.getByRole("button", { name: "카드 등록" }));
      expect(await screen.findByText(/카드 등록이 완료되지 않았습니다/)).not.toBeNull();
      expect(screen.queryByText(/카드 등록 준비 중 문제가 생겼습니다/)).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );

  it("SDK에서 카드 번호 오류가 발생하면 입력 정보를 확인하도록 안내한다", async () => {
    const launcher = fakeLauncher({
      requestBillingAuth: vi.fn().mockRejectedValue({ code: "INVALID_CARD_NUMBER" }),
    });
    const user = userEvent.setup();
    renderOffice(<CardScreen launcher={launcher} />, { role: "OWNER" });
    await waitFor(() => expect(screen.getByRole("checkbox")).toHaveProperty("disabled", false));
    await user.click(await screen.findByRole("checkbox", { name: /^위 안내를 확인했습니다\./ }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "카드 등록" }).getAttribute("aria-disabled"),
      ).toBeNull(),
    );
    await user.click(screen.getByRole("button", { name: "카드 등록" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "토스 카드 등록창에서 입력한 카드 정보를 확인해 주세요",
    );
  });

  it("적용할 가격 버전이 없어도 카드 등록 안내를 확인할 수 있다", async () => {
    server.use(
      http.get("/api/subscriptions/current", () =>
        HttpResponse.json({ ...buildSubscription(), priceVersion: null }),
      ),
    );
    renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
    expect(await screen.findByRole("checkbox", { name: /^위 안내를 확인했습니다/ })).not.toBeNull();
    expect(billingState.sessionIssued).toBe(false);
  });

  it("세션 발급이 실패하면 결제된 금액이 없다고 안내한다", async () => {
    server.use(http.post("/api/subscriptions/billing-key/session", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
    await waitFor(() => expect(screen.getByRole("checkbox")).toHaveProperty("disabled", false));
    await user.click(await screen.findByRole("checkbox"));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "카드 등록" }).getAttribute("aria-disabled"),
      ).toBeNull(),
    );
    await user.click(screen.getByRole("button", { name: "카드 등록" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "서버에서 요청을 처리하지 못했습니다",
    );
  });

  it("카드 등록창을 열기 전 세션 발급에서 결제 시스템이 응답하지 못하면 아직 등록되지 않았다고 안내한다", async () => {
    server.use(
      http.post("/api/subscriptions/billing-key/session", () =>
        errorResponse(503, "PAYMENT_SYSTEM_UNAVAILABLE", "결제 시스템 오류"),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
    await waitFor(() => expect(screen.getByRole("checkbox")).toHaveProperty("disabled", false));
    await user.click(await screen.findByRole("checkbox"));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "카드 등록" }).getAttribute("aria-disabled"),
      ).toBeNull(),
    );
    await user.click(screen.getByRole("button", { name: "카드 등록" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("카드 등록창을 열지 못했습니다");
    expect(alert.textContent).toContain("아직 카드는 등록되지 않았");
    expect(alert.textContent).not.toContain("점검");
  });

  it("등록창 호출이 실패하면 오류를 보여준다", async () => {
    const launcher = fakeLauncher({
      requestBillingAuth: vi.fn().mockRejectedValue(new PaymentWidgetUnavailableError()),
    });
    const user = userEvent.setup();
    renderOffice(<CardScreen launcher={launcher} />, { role: "OWNER" });
    await waitFor(() => expect(screen.getByRole("checkbox")).toHaveProperty("disabled", false));
    await user.click(await screen.findByRole("checkbox"));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "카드 등록" }).getAttribute("aria-disabled"),
      ).toBeNull(),
    );
    await user.click(screen.getByRole("button", { name: "카드 등록" }));
    expect((await screen.findByRole("alert")).textContent).toContain("준비하고 있습니다");
  });

  it("등록된 카드를 카드사와 끝 4자리로 보여주고 해제할 수 있다", async () => {
    billingState.subscription = buildSubscription({
      paymentMethod: {
        cardIssuer: "신한카드",
        cardLast4: "1234",
        registeredAt: "2026-11-10T09:00:00+09:00",
      },
      readiness: { hasBillingKey: true, hasValidConsent: false },
    });
    const user = userEvent.setup();
    renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
    expect(await screen.findByText("신한카드 끝자리 1234")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "카드 해제" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "해제" }),
    );
    expect(await screen.findByText("등록된 카드를 해제했습니다.")).not.toBeNull();
    expect(await screen.findByText("등록된 카드가 없습니다.")).not.toBeNull();
  });

  it("구독 중에 카드를 해제하려면 자동결제가 멈출 수 있다고 먼저 경고한다", async () => {
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      paymentMethod: {
        cardIssuer: "신한카드",
        cardLast4: "1234",
        registeredAt: "2026-11-10T09:00:00+09:00",
      },
      readiness: { hasBillingKey: true, hasValidConsent: true },
    });
    const user = userEvent.setup();
    renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "카드 해제" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("다음 결제부터 자동결제가 되지 않아");
    await user.click(within(dialog).getByRole("button", { name: "취소" }));
    expect(billingState.subscription.readiness.hasBillingKey).toBe(true);
  });

  it("확인 중인 결제가 있으면 카드를 바꿔도 그 결제가 취소되지 않는다고 안내한다", async () => {
    billingState.subscription = buildSubscription({
      paymentMethod: {
        cardIssuer: "신한카드",
        cardLast4: "1234",
        registeredAt: "2026-11-10T09:00:00+09:00",
      },
      latestInvoice: {
        invoiceId: 1,
        status: "VERIFYING",
        nextRetryAt: null,
        lastFailureCategory: null,
      },
    });
    renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
    expect(await screen.findByText(/이미 보낸 결제는 취소되지 않습니다/)).not.toBeNull();
  });

  it("해제가 실패하면 오류를 보여준다", async () => {
    billingState.subscription = buildSubscription({
      paymentMethod: {
        cardIssuer: "신한카드",
        cardLast4: "1234",
        registeredAt: "2026-11-10T09:00:00+09:00",
      },
    });
    server.use(http.delete("/api/subscriptions/billing-key", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "카드 해제" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "해제" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "서버에서 요청을 처리하지 못했습니다",
    );
  });

  it("조회 실패(500)와 권한 없음(403)을 구분해 보여준다", async () => {
    server.use(http.get("/api/subscriptions/current", () => mockErrors.forbidden()));
    renderOffice(<CardScreen launcher={fakeLauncher()} />, { role: "OWNER" });
    expect(await screen.findByRole("heading", { name: /권한/ })).not.toBeNull();
  });
});

describe("카드 등록 결과", () => {
  it("성공하면 결제된 금액이 없고 첫 결제 예정일이 있다고 알린다", async () => {
    billingState.subscription = buildSubscription({
      firstBillingScheduledAt: "2099-01-09T00:00:00+09:00",
    });
    renderOffice(
      <CardResultScreen authKey="auth-ok" customerKey="customer-key-0001" version="1.0" />,
      { role: "OWNER" },
    );
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(
      await screen.findByText(
        /이번 등록으로 결제된 금액은 없습니다. 첫 결제 예정일은 2099-01-09입니다/,
      ),
    ).not.toBeNull();
    expect(billingState.subscription.readiness.hasBillingKey).toBe(true);
  });

  it("성공하면 주소의 인증 정보를 지우고 아직 동의 전이면 동의를 주 버튼으로 안내한다", async () => {
    renderOffice(
      <CardResultScreen authKey="auth-ok" customerKey="customer-key-0001" version="1.0" />,
      { role: "OWNER" },
    );
    const next = await screen.findByRole("link", { name: "구독 구매 동의하기" });
    expect(next.getAttribute("href")).toBe("/billing/consent");
    expect(router.replace).toHaveBeenCalledWith("/billing/card/result");
  });

  it("서버가 이전 구매 동의 경로를 닫았다고 알리면 동의 버튼 대신 구독 화면 안내를 보여 준다", async () => {
    billingState.subscription = buildSubscription({
      readiness: {
        hasBillingKey: false,
        hasValidConsent: false,
        legacyPurchaseConsentAvailable: false,
      },
    });
    renderOffice(
      <CardResultScreen authKey="auth-ok" customerKey="customer-key-0001" version="1.0" />,
      { role: "OWNER" },
    );
    expect(
      await screen.findByText(/유료 이용 동의가 필요하면 구독 화면에서 안내합니다/),
    ).not.toBeNull();
    expect(screen.queryByRole("link", { name: "구독 구매 동의하기" })).toBeNull();
    expect(screen.getByRole("link", { name: "구독 현황으로" })).not.toBeNull();
  });

  it("성공했고 동의도 끝나 있으면 결제 준비 완료를 알린다", async () => {
    billingState.subscription = buildSubscription({
      readiness: { hasBillingKey: false, hasValidConsent: true },
    });
    renderOffice(
      <CardResultScreen authKey="auth-ok" customerKey="customer-key-0001" version="1.0" />,
      { role: "OWNER" },
    );
    expect(await screen.findByText(/결제 준비가 완료됐습니다/)).not.toBeNull();
    expect(screen.queryByRole("link", { name: "구독 구매 동의하기" })).toBeNull();
    expect(screen.getByRole("link", { name: "구독 현황으로" })).not.toBeNull();
  });

  it("새로고침 후에는 현재 등록된 카드를 보여 주고 이번 인증의 성공을 단정하지 않는다", async () => {
    billingState.subscription = buildSubscription({
      paymentMethod: {
        cardIssuer: "신한카드",
        cardLast4: "1234",
        registeredAt: "2026-11-10T09:00:00+09:00",
      },
      readiness: { hasBillingKey: true, hasValidConsent: false },
    });
    renderOffice(<CardResultScreen />, { role: "OWNER" });
    expect(await screen.findByText(/현재 등록된 카드 신한카드 끝자리 1234/)).not.toBeNull();
    expect(screen.queryByText(/이번 등록으로 결제된 금액은 없습니다/)).toBeNull();
    expect(screen.queryByText(/카드 등록이 완료되지 않았습니다/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    { failCode: "PAY_PROCESS_CANCELED" },
    { failCode: "USER_CANCEL" },
    { failCode: "INVALID_CARD" },
    { authKey: "incomplete-callback", version: "1.0" },
  ])("취소·실패·누락된 인증 정보에 기존 카드를 이번 등록 결과로 표시하지 않는다 (%j)", (params) => {
    billingState.subscription = buildSubscription({
      paymentMethod: {
        cardIssuer: "신한카드",
        cardLast4: "1234",
        registeredAt: "2026-11-10T09:00:00+09:00",
      },
    });
    renderOffice(<CardResultScreen {...params} />, { role: "OWNER" });
    expect(screen.getByRole("alert")).not.toBeNull();
    expect(screen.queryByText(/등록된 카드|결제수단이 등록됐습니다/)).toBeNull();
  });

  it("성공 뒤 새로고침했는데 결제수단 조회가 실패하면 완료되지 않았다고 단정하지 않고 다시 시도할 수 있다", async () => {
    server.use(
      http.get("/api/subscriptions/current", () => errorResponse(500, "INTERNAL", "오류")),
    );
    const user = userEvent.setup();
    renderOffice(<CardResultScreen />, { role: "OWNER" });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).not.toContain("카드 등록이 완료되지 않았습니다");
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    // 다시 불러오면 카드가 없는 상태가 확인되므로 그때는 완료되지 않았다고 안내한다.
    expect(await screen.findByText(/카드 등록이 완료되지 않았습니다/)).not.toBeNull();
  });

  it("인증 정보도 등록된 카드도 없이 열리면 완료되지 않았다고 안내한다", async () => {
    renderOffice(<CardResultScreen />, { role: "OWNER" });
    expect((await screen.findByRole("alert")).textContent).toContain(
      "카드 등록이 완료되지 않았습니다",
    );
  });

  it("카드사 창에서 취소하고 돌아오면 이미 카드가 있어도 취소 안내를 보여준다", async () => {
    billingState.subscription = buildSubscription({
      paymentMethod: {
        cardIssuer: "신한카드",
        cardLast4: "1234",
        registeredAt: "2026-11-10T09:00:00+09:00",
      },
      readiness: { hasBillingKey: true, hasValidConsent: false },
    });
    renderOffice(<CardResultScreen failCode="PAY_PROCESS_CANCELED" />, { role: "OWNER" });
    expect((await screen.findByRole("alert")).textContent).toContain(
      "카드 등록이 완료되지 않았습니다",
    );
  });

  it("카드사가 승인하지 않으면 결제된 금액이 없다고 안내한다", async () => {
    renderOffice(
      <CardResultScreen authKey="bad-auth" customerKey="customer-key-0001" version="1.0" />,
      { role: "OWNER" },
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "토스 인증 뒤 카드 등록 정보를 발급하지 못했습니다",
    );
  });

  it.each([408, 503])(
    "카드 등록 응답이 %d면 등록을 재요청하지 않고 현재 상태를 조회한다",
    async (status) => {
      let registrations = 0;
      server.use(
        http.post("/api/subscriptions/billing-key", () => {
          registrations += 1;
          return errorResponse(status, "TEMPORARY_ERROR", "응답 중단");
        }),
      );
      const user = userEvent.setup();
      renderOffice(
        <CardResultScreen authKey="auth-ok" customerKey="customer-key-0001" version="1.0" />,
        { role: "OWNER" },
      );
      expect(await screen.findByText(/카드 등록 결과를 아직 확인하지 못했습니다/)).not.toBeNull();
      expect(router.replace).toHaveBeenCalledWith("/billing/card/result?status=checking");
      expect(screen.queryByRole("link", { name: "카드 등록으로 돌아가기" })).toBeNull();
      expect(registrations).toBe(1);

      billingState.subscription = buildSubscription({
        paymentMethod: {
          cardIssuer: "신한카드",
          cardLast4: "1234",
          registeredAt: "2026-11-10T09:00:00+09:00",
        },
        readiness: { hasBillingKey: true, hasValidConsent: false },
      });
      await user.click(await screen.findByRole("button", { name: "카드 상태 다시 확인" }));
      expect(await screen.findByText(/현재 등록된 카드 신한카드 끝자리 1234/)).not.toBeNull();
      expect(screen.queryByText(/이번 등록으로 결제된 금액은 없습니다/)).toBeNull();
      expect(registrations).toBe(1);
    },
  );

  it.each([
    ["연결 끊김", () => HttpResponse.error()],
    [
      "결제 시스템 응답 불가 503",
      () => errorResponse(503, "PAYMENT_SYSTEM_UNAVAILABLE", "결제 시스템 오류"),
    ],
  ])(
    "카드 등록 요청에서 %s이면 카드가 저장되지 않았다고 단정하지 않고 같은 등록을 다시 보내지 않는다",
    async (_name, respond) => {
      let registrations = 0;
      server.use(
        http.post("/api/subscriptions/billing-key", () => {
          registrations += 1;
          return respond();
        }),
      );
      renderOffice(
        <CardResultScreen authKey="auth-ok" customerKey="customer-key-0001" version="1.0" />,
        { role: "OWNER" },
      );
      expect(await screen.findByText(/카드 등록 결과를 아직 확인하지 못했습니다/)).not.toBeNull();
      expect(screen.getByRole("button", { name: "카드 상태 다시 확인" })).not.toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(registrations).toBe(1);
      expect(document.body.textContent).not.toMatch(
        /카드 정보는 저장되지 않았|결제된 금액은 없습니다|Failed to fetch|서버에 연결하지 못했습니다/,
      );
      expect(screen.queryByRole("link", { name: "카드 등록으로 돌아가기" })).toBeNull();
    },
  );

  it("변경 요청의 자동 재시도가 켜진 클라이언트에서도 카드 등록 요청은 한 번만 나간다", async () => {
    let registrations = 0;
    server.use(
      http.post("/api/subscriptions/billing-key", () => {
        registrations += 1;
        return HttpResponse.error();
      }),
    );
    renderOffice(
      <CardResultScreen authKey="auth-ok" customerKey="customer-key-0001" version="1.0" />,
      {
        role: "OWNER",
        queryClient: new QueryClient({
          defaultOptions: {
            queries: { retry: false, networkMode: "always", refetchOnWindowFocus: false },
            mutations: { retry: 3, retryDelay: 1, networkMode: "always" },
          },
        }),
      },
    );
    expect(await screen.findByText(/카드 등록 결과를 아직 확인하지 못했습니다/)).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(registrations).toBe(1);
  });

  it("등록 결과 확인 주소로 재접속해도 카드 인증 요청을 만들지 않는다", async () => {
    const register = vi.fn(() => mockErrors.server());
    server.use(http.post("/api/subscriptions/billing-key", register));
    renderOffice(<CardResultScreen checkingRegistration />, { role: "OWNER" });

    expect(await screen.findByText("현재 등록된 카드가 조회되지 않습니다.")).not.toBeNull();
    expect(screen.queryByText(/카드 등록이 완료되지 않았습니다/)).toBeNull();
    expect(register).not.toHaveBeenCalled();
  });

  it("고객 키가 맞지 않으면 처음부터 다시 시도하라고 안내한다", async () => {
    renderOffice(<CardResultScreen authKey="auth-ok" customerKey="other-key" version="1.0" />, {
      role: "OWNER",
    });
    expect((await screen.findByRole("alert")).textContent).toContain("처음부터 다시 시도해 주세요");
  });

  it("안내 버전이 바뀌었으면 다시 확인하라고 안내한다", async () => {
    server.use(
      http.post("/api/subscriptions/billing-key", () =>
        errorResponse(409, "TERMS_VERSION_CHANGED", "바뀜"),
      ),
    );
    renderOffice(
      <CardResultScreen authKey="auth-ok" customerKey="customer-key-0001" version="old" />,
      { role: "OWNER" },
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "카드 등록 안내가 바뀌었습니다",
    );
  });

  it("등록창을 닫고 돌아오면 완료되지 않았다고 안내한다", () => {
    renderOffice(<CardResultScreen failCode="PAY_PROCESS_CANCELED" />, { role: "OWNER" });
    expect(screen.getByRole("alert").textContent).toContain("카드 등록이 완료되지 않았습니다");
  });

  it.each([
    // 월말에 시작한 구독은 2월 28일 다음에 3월 31일로 돌아간다. 미리보기의 3월 28일을 결제일로 보이지 않는다.
    ["이용 중", "ACTIVE", "2027-02-28T00:00:00+09:00", null, null, "2027-02-28"],
    [
      "다음 결제가 동의할 기간보다 먼저인",
      "ACTIVE",
      "2027-01-31T00:00:00+09:00",
      null,
      null,
      undefined,
    ],
    ["해지를 예약한", "ACTIVE", null, "2027-02-28T00:00:00+09:00", null, undefined],
    ["다음 결제가 정해지지 않은", "ACTIVE", null, null, null, undefined],
    ["미납", "PAST_DUE_GRACE", "2027-02-28T00:00:00+09:00", null, null, undefined],
    ["미납으로 제한된", "PAST_DUE_RESTRICTED", "2027-02-28T00:00:00+09:00", null, null, undefined],
    ["체험 중 해지를 예약한", "TRIAL", null, "2026-12-31T00:00:00+09:00", null, undefined],
    ["종료된", "ENDED", null, null, null, undefined],
    ["결제 전", "PRE_PAYMENT", null, null, "구독·결제 화면에서 확인", "2027-03-28"],
    ["인증이 중단된", "SUSPENDED", null, null, "구독·결제 화면에서 확인", undefined],
  ])(
    "%s 구독의 구매 동의 화면은 확인되지 않은 결제일을 예정으로 보이지 않는다",
    async (_, status, nextChargeAt, cancellationEffectiveAt, firstPayment, nextPayment) => {
      // 서버는 첫 결제가 끝난 뒤에도 체험이 끝난 시각을 그대로 준다.
      const subscription = buildSubscription({ status, nextChargeAt, cancellationEffectiveAt });
      server.use(
        http.get("/api/subscriptions/current", () => HttpResponse.json(subscription)),
        http.get("/api/subscriptions/purchase-consent/preview", () =>
          HttpResponse.json({
            ...buildConsentPreview(null),
            firstBillingScheduledAt: "2026-12-31T00:00:00+09:00",
            periodStart: "2027-02-28T00:00:00+09:00",
            periodEnd: "2027-03-28T00:00:00+09:00",
            nextChargeAt: "2027-03-28T00:00:00+09:00",
          }),
        ),
      );
      renderOffice(<ConsentScreen />, { role: "OWNER" });
      await screen.findByRole("button", { name: "동의하고 확인 완료" });
      const value = (label: string) => screen.queryByText(label)?.nextElementSibling?.textContent;
      expect(value("첫 결제") ?? null).toBe(firstPayment);
      expect(value("다음 결제")).toBe(nextPayment);
      expect(screen.queryByText("그다음 결제")).toBeNull();
      expect(document.body.textContent).not.toMatch(/별도 안내|직접 결제할 때|2026-12-31/);
      expect(document.body.textContent).toContain("이후 매월 자동 결제");
      expect(document.body.textContent).not.toMatch(/매월 \d+일 자동 결제/);
    },
  );

  it.each([
    ["ACTIVE", true],
    ["PAST_DUE_GRACE", true],
    ["PAST_DUE_RESTRICTED", true],
    ["PAST_DUE_GRACE", false],
  ])(
    "결제 중인 구독이 카드를 바꾸면 준비가 끝났다고 단정하지 않고, 구매 동의가 필요하면 바로 이어 준다 (%s, %s)",
    async (status, hasValidConsent) => {
      billingState.subscription = buildSubscription({
        status,
        readiness: { hasBillingKey: true, hasValidConsent, legacyPurchaseConsentAvailable: true },
      });
      renderOffice(
        <CardResultScreen authKey="auth-ok" customerKey="customer-key-0001" version="1.0" />,
        { role: "OWNER" },
      );
      if (hasValidConsent)
        expect(
          await screen.findByText(/다시 동의가 필요한지는 구독·결제 화면에서 확인/),
        ).not.toBeNull();
      else expect(await screen.findByRole("link", { name: "구독 구매 동의하기" })).not.toBeNull();
      expect(screen.queryByText(/결제 준비가 완료/)).toBeNull();
    },
  );

  it.each([
    ["TRIAL", /첫 결제 예정일은 .+결제 전에 금액과 조건을 다시 안내하고/],
    ["ACTIVE", /다음 결제일과 다시 동의가 필요한지는 구독·결제 화면에서 확인해 주세요/],
  ])(
    "체험이 끝난 시각이 지났을 때 카드 등록 안내를 구독 상태에 맞춘다 (%s)",
    async (status, copy) => {
      const subscription = buildSubscription({
        status,
        firstBillingScheduledAt: "2026-12-31T00:00:00+09:00",
      });
      server.use(http.get("/api/subscriptions/current", () => HttpResponse.json(subscription)));
      renderOffice(<CardScreen />, { role: "OWNER" });
      expect(await screen.findByText(copy)).not.toBeNull();
      if (status === "ACTIVE") {
        expect(screen.queryByText(/결제가 시작되기 전에|결제 전에 금액/)).toBeNull();
      }
    },
  );

  it.each([
    ["카드 관리", () => <CardScreen />],
    ["카드 등록 결과", () => <CardResultScreen />],
    ["구매 동의", () => <ConsentScreen />],
    ["요금제", () => <BillingPlansScreen />],
    ["무료 프로모션", () => <PromotionPeriodsScreen />],
  ])("%s 화면은 다른 사무소의 구독이 오면 그 사무소의 카드를 보이지 않는다", async (_, view) => {
    const card = { cardIssuer: "신한", cardLast4: "4321", registeredAt: "2027-01-01T00:00:00Z" };
    billingState.subscription = buildSubscription({ officeId: 13, paymentMethod: card });
    renderOffice(view(), { role: "OWNER" });
    expect(
      await screen.findByText(/다른 사무소의 구독 정보를 받아 표시하지 않았습니다/),
    ).not.toBeNull();
    expect(document.body.textContent).not.toContain("4321");
    expect(screen.queryByRole("button", { name: /카드 해제|동의하고/ })).toBeNull();
    // 함께 읽은 계약, 인원, 프로모션 내역도 그 사무소 것일 수 있으므로 보이지 않는다.
    expect(document.body.textContent).not.toMatch(/[0-9],[0-9]{3}원|이용 인원|현재 프로모션/);
  });

  it("구독을 아직 읽지 못했으면 구매 동의 조건과 제출 단추를 보이지 않는다", async () => {
    let previewed = false;
    server.use(
      http.get("/api/subscriptions/current", () => errorResponse(500, "INTERNAL_ERROR", "오류")),
      http.get("/api/subscriptions/purchase-consent/preview", () => {
        previewed = true;
        return HttpResponse.json(buildConsentPreview(null));
      }),
    );
    renderOffice(<ConsentScreen />, { role: "OWNER" });
    await waitFor(() => expect(previewed).toBe(true));
    await screen.findByRole("button", { name: /다시/ });
    expect(screen.queryByRole("button", { name: "동의하고 확인 완료" })).toBeNull();
    expect(screen.queryByText(/59,900원/)).toBeNull();
  });

  it("등록 실패로 돌아오면 결제된 금액이 없다고 안내한다", () => {
    renderOffice(<CardResultScreen failCode="INVALID_CARD" />, { role: "OWNER" });
    expect(screen.getByRole("alert").textContent).toContain("이번 등록으로 결제된 금액은 없습니다");
  });

  it.each([
    ["UNAUTHORIZED_KEY", "연결 설정을 확인해야 합니다"],
    ["NOT_FOUND_TERMINAL_ID", "계약 또는 상점 설정"],
    ["NOT_SUPPORTED_CARD_TYPE", "이 카드 유형은 자동결제에 등록할 수 없습니다"],
    ["REJECT_CARD_COMPANY", "카드사에 문의해 주세요"],
    ["INVALID_CARD_IDENTITY", "카드 명의자 정보를 확인해 주세요"],
    ["외부에서 보낸 민감한 문자열", "사이로 고객지원에 문의해 주세요"],
  ])("토스 인증 실패 코드를 안전한 안내로 변환한다 (%s)", (failCode, expected) => {
    renderOffice(<CardResultScreen failCode={failCode} />, { role: "OWNER" });
    expect(screen.getByRole("alert").textContent).toContain(expected);
    expect(screen.getByRole("alert").textContent).not.toContain("외부에서 보낸 민감한 문자열");
  });

  it("등록 응답이 유실되면 인증 파라미터를 제거하고 등록을 반복하지 않는다", async () => {
    let requests = 0;
    server.use(
      http.post("/api/subscriptions/billing-key", () => {
        requests += 1;
        return errorResponse(504, "INTERNAL", "외부 오류 본문");
      }),
    );
    const user = userEvent.setup();
    renderOffice(
      <CardResultScreen authKey="auth-ok" customerKey="customer-key-0001" version="1.0" />,
      { role: "OWNER" },
    );
    expect(await screen.findByText(/등록 결과를 아직 확인하지 못했습니다/)).not.toBeNull();
    expect(window.location.search).toBe("?status=checking");
    await user.click(await screen.findByRole("button", { name: "카드 상태 다시 확인" }));
    expect(requests).toBe(1);
  });

  it("요청 제한(429)이면 대기 시간을 안내한다", async () => {
    server.use(http.post("/api/subscriptions/billing-key", () => mockErrors.rateLimited(60)));
    renderOffice(
      <CardResultScreen authKey="auth-ok" customerKey="customer-key-0001" version="1.0" />,
      { role: "OWNER" },
    );
    expect((await screen.findByRole("alert")).textContent).toContain("1분 뒤에 다시 시도해 주세요");
  });
});

describe("결제 대행 SDK 래퍼", () => {
  it("테스트 키 환경변수가 없으면 설정되지 않은 것으로 본다", async () => {
    expect(tossBillingAuthLauncher.isConfigured()).toBe(false);
    await expect(
      tossBillingAuthLauncher.requestBillingAuth({
        customerKey: "k",
        successUrl: "s",
        failUrl: "f",
      }),
    ).rejects.toBeInstanceOf(PaymentWidgetUnavailableError);
  });

  describe("서버가 내려준 공개 키", () => {
    const SERVER_KEY = "test_ck_serverdummy1234567890";
    const ENV_KEY = "test_ck_envdummy1234567890";
    const request = { customerKey: "k", successUrl: "s", failUrl: "f" };

    function stubSdk() {
      const requestBillingAuth = vi.fn().mockResolvedValue(undefined);
      const payment = vi.fn().mockReturnValue({ requestBillingAuth });
      const factory = vi.fn().mockReturnValue({ payment });
      window.TossPayments = factory;
      return { factory, payment, requestBillingAuth };
    }

    afterEach(() => {
      delete window.TossPayments;
    });

    it("유효한 서버 키가 있으면 환경변수 키보다 먼저 SDK에 넘긴다", async () => {
      vi.stubEnv("NEXT_PUBLIC_SAIRO_TOSS_CLIENT_KEY", ENV_KEY);
      const sdk = stubSdk();
      await tossBillingAuthLauncher.requestBillingAuth({ ...request, clientKey: SERVER_KEY });
      expect(sdk.factory).toHaveBeenCalledWith(SERVER_KEY);
      expect(sdk.payment).toHaveBeenCalledWith({ customerKey: "k" });
      expect(sdk.requestBillingAuth).toHaveBeenCalledWith({
        method: "CARD",
        successUrl: "s",
        failUrl: "f",
      });
    });

    it("환경변수 키가 없어도 유효한 서버 키만으로 설정된 것으로 본다", async () => {
      const sdk = stubSdk();
      expect(tossBillingAuthLauncher.isConfigured()).toBe(false);
      expect(tossBillingAuthLauncher.isConfigured(SERVER_KEY)).toBe(true);
      await tossBillingAuthLauncher.requestBillingAuth({ ...request, clientKey: SERVER_KEY });
      expect(sdk.factory).toHaveBeenCalledWith(SERVER_KEY);
    });

    it.each([null, undefined, ""])("서버 키가 %j이면 환경변수 키를 쓴다", async (serverKey) => {
      vi.stubEnv("NEXT_PUBLIC_SAIRO_TOSS_CLIENT_KEY", ENV_KEY);
      const sdk = stubSdk();
      expect(tossBillingAuthLauncher.isConfigured(serverKey)).toBe(true);
      await tossBillingAuthLauncher.requestBillingAuth({ ...request, clientKey: serverKey });
      expect(sdk.factory).toHaveBeenCalledWith(ENV_KEY);
    });

    it.each([
      ["위젯용 키", "test_gck_widgetdummy1234567890"],
      ["비밀 키", "test_sk_secretdummy1234567890"],
      ["보안 키", "test_gsk_securitydummy1234567890"],
      ["너무 짧은 키", "test_ck_short"],
      ["접두어가 다른 키", "dev_ck_serverdummy1234567890"],
      ["임의 문자열", "아무 문자열"],
    ])("형식이 맞지 않는 서버 키(%s)는 무시하고 환경변수 키를 쓴다", async (_label, serverKey) => {
      vi.stubEnv("NEXT_PUBLIC_SAIRO_TOSS_CLIENT_KEY", ENV_KEY);
      const sdk = stubSdk();
      await tossBillingAuthLauncher.requestBillingAuth({ ...request, clientKey: serverKey });
      expect(sdk.factory).toHaveBeenCalledTimes(1);
      expect(sdk.factory).toHaveBeenCalledWith(ENV_KEY);
    });

    it("서버 키가 잘못된 형식이고 환경변수 키도 없으면 등록창을 열 수 없다", async () => {
      const sdk = stubSdk();
      expect(tossBillingAuthLauncher.isConfigured("test_sk_secretdummy1234567890")).toBe(false);
      await expect(
        tossBillingAuthLauncher.requestBillingAuth({
          ...request,
          clientKey: "test_sk_secretdummy1234567890",
        }),
      ).rejects.toBeInstanceOf(PaymentWidgetUnavailableError);
      expect(sdk.factory).not.toHaveBeenCalled();
    });

    it("Preview의 서버 LIVE 세션을 TEST 공개 키로 열지 않는다", async () => {
      vi.stubEnv("NEXT_PUBLIC_SAIRO_TOSS_CLIENT_KEY", ENV_KEY);
      vi.stubEnv("NEXT_PUBLIC_SAIRO_TOSS_LIVE", "disabled");
      const sdk = stubSdk();
      const clientKey = "live_ck_serverdummy1234567890";
      expect(tossBillingAuthLauncher.isConfigured(clientKey)).toBe(false);
      await expect(
        tossBillingAuthLauncher.requestBillingAuth({ ...request, clientKey }),
      ).rejects.toBeInstanceOf(PaymentWidgetUnavailableError);
      expect(sdk.factory).not.toHaveBeenCalled();
    });

    it("Production의 카드 세션은 승인된 LIVE 공개 키를 SDK에 전달한다", async () => {
      vi.stubEnv("NEXT_PUBLIC_SAIRO_TOSS_LIVE", "enabled");
      const sdk = stubSdk();
      const clientKey = "live_ck_serverdummy1234567890";
      await tossBillingAuthLauncher.requestBillingAuth({ ...request, clientKey });
      expect(sdk.factory).toHaveBeenCalledWith(clientKey);
    });

    it.each([undefined, null, "", "live_ck_short", SERVER_KEY, "live_sk_secretdummy1234567890"])(
      "Production 세션 공개 키가 없거나 부적합할 때 배포 키로 등록창을 열지 않는다 (%s)",
      async (clientKey) => {
        vi.stubEnv("NEXT_PUBLIC_SAIRO_TOSS_LIVE", "enabled");
        vi.stubEnv("NEXT_PUBLIC_SAIRO_TOSS_CLIENT_KEY", "live_ck_builddummy1234567890");
        const sdk = stubSdk();

        expect(tossBillingAuthLauncher.isConfigured(clientKey)).toBe(false);
        await expect(
          tossBillingAuthLauncher.requestBillingAuth({ ...request, clientKey }),
        ).rejects.toBeInstanceOf(PaymentWidgetUnavailableError);
        expect(sdk.factory).not.toHaveBeenCalled();
      },
    );

    it("모의 빌드에서는 서버 TEST 키도 실제 SDK로 전달하지 않는다", async () => {
      vi.stubEnv("NEXT_PUBLIC_API_MOCKING", "enabled");
      const sdk = stubSdk();
      await expect(
        tossBillingAuthLauncher.requestBillingAuth({ ...request, clientKey: SERVER_KEY }),
      ).rejects.toBeInstanceOf(PaymentWidgetUnavailableError);
      expect(sdk.factory).not.toHaveBeenCalled();
    });

    it("카드 등록 화면은 세션 응답의 clientKey를 등록창에 전달한다", async () => {
      server.use(billingKeySessionHandler(SERVER_KEY));
      const launcher = fakeLauncher();
      const user = userEvent.setup();
      renderOffice(<CardScreen launcher={launcher} />, { role: "OWNER" });
      await waitFor(() => expect(screen.getByRole("checkbox")).toHaveProperty("disabled", false));
      await user.click(await screen.findByRole("checkbox", { name: /^위 안내를 확인했습니다\./ }));
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "카드 등록" }).getAttribute("aria-disabled"),
        ).toBeNull(),
      );
      await user.click(screen.getByRole("button", { name: "카드 등록" }));
      await waitFor(() => expect(launcher.requestBillingAuth).toHaveBeenCalledTimes(1));
      const sent = (launcher.requestBillingAuth as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
      expect(sent.clientKey).toBe(SERVER_KEY);
    });

    it("세션 응답에 clientKey가 null이어도 기존처럼 등록창을 연다", async () => {
      server.use(billingKeySessionHandler(null));
      const launcher = fakeLauncher();
      const user = userEvent.setup();
      renderOffice(<CardScreen launcher={launcher} />, { role: "OWNER" });
      await waitFor(() => expect(screen.getByRole("checkbox")).toHaveProperty("disabled", false));
      await user.click(await screen.findByRole("checkbox", { name: /^위 안내를 확인했습니다\./ }));
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "카드 등록" }).getAttribute("aria-disabled"),
        ).toBeNull(),
      );
      await user.click(screen.getByRole("button", { name: "카드 등록" }));
      await waitFor(() => expect(launcher.requestBillingAuth).toHaveBeenCalledTimes(1));
      const sent = (launcher.requestBillingAuth as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
      expect(sent.clientKey).toBeNull();
    });
  });
});

describe("로그인 직후 카드 등록 안내", () => {
  it("카드가 없으면 안내를 보여주고 청구가 아니라고 알린다", async () => {
    const user = userEvent.setup();
    renderOffice(<CardGuideScreen />, { role: "OWNER" });
    expect(await screen.findByRole("heading", { name: "카드 등록" })).not.toBeNull();
    expect(screen.getByText(/카드 등록은 결제 준비이며 청구가 아닙니다/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "카드 등록하기" }));
    expect(router.push).toHaveBeenCalledWith("/billing/card");
  });

  it("나중에 하기를 누르면 이번 접속 동안 다시 묻지 않는다", async () => {
    const user = userEvent.setup();
    const view = renderOffice(<CardGuideScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "나중에 하기" }));
    expect(router.replace).toHaveBeenCalledWith("/home");
    expect(window.sessionStorage.getItem(CARD_GUIDE_SKIP_KEY)).toBe("1");
    view.unmount();
    router.replace.mockClear();
    renderOffice(<CardGuideScreen />, { role: "OWNER" });
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/home"));
  });

  it("이미 카드가 있으면 바로 홈으로 보낸다", async () => {
    billingState.subscription = buildSubscription({
      readiness: { hasBillingKey: true, hasValidConsent: true },
    });
    renderOffice(<CardGuideScreen />, { role: "OWNER" });
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/home"));
  });

  it("조회가 실패해도 로그인 흐름을 막지 않고 홈으로 보낸다", async () => {
    server.use(http.get("/api/subscriptions/current", () => mockErrors.server()));
    renderOffice(<CardGuideScreen />, { role: "OWNER" });
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/home"));
  });
});

describe("구독 구매 동의", () => {
  it("구매 동의가 닫혀 있으면(403) 권한 오류 대신 다음 단계를 안내한다", async () => {
    server.use(
      http.get("/api/subscriptions/purchase-consent/preview", () => mockErrors.forbidden()),
    );
    renderOffice(<ConsentScreen />, { role: "OWNER" });
    expect(
      await screen.findByRole("heading", { name: "지금은 구매 동의를 진행할 수 없습니다" }),
    ).not.toBeNull();
    const link = screen.getByRole("link", { name: "구독 현황 보기" });
    expect(link.getAttribute("href")).toBe("/billing");
    expect(screen.queryByRole("heading", { name: /권한/ })).toBeNull();
  });

  it("서버가 제시한 결제와 해지·환불 조건을 체크 항목에 그대로 표시한다", async () => {
    renderOffice(<ConsentScreen />, { role: "OWNER" });
    expect(
      await screen.findByRole("checkbox", { name: /월 선불 자동결제에 동의합니다/ }),
    ).not.toBeNull();
    expect(
      screen.getByRole("checkbox", { name: /해지와 환불 조건을 확인했습니다/ }),
    ).not.toBeNull();
    expect(screen.getByText(/금액이 커지면 다시 동의받기 전에는 결제되지 않습니다/)).not.toBeNull();
  });
  it("불러오는 동안 로딩을 보여주고 조건 요약을 서버 값 그대로 보여준다", async () => {
    server.use(
      http.get("/api/subscriptions/purchase-consent/preview", () =>
        HttpResponse.json({
          ...buildConsentPreview(null),
          firstBillingScheduledAt: "2099-01-09T00:00:00+09:00",
        }),
      ),
    );
    renderOffice(<ConsentScreen />, { role: "OWNER" });
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(await screen.findByText("59,900원 (부가세 5,445원 포함)")).not.toBeNull();
    expect(screen.getByText("사이로 월 구독 (다인)")).not.toBeNull();
    expect(screen.getByText("3명")).not.toBeNull();
    expect(screen.getByText("2027-01-09 ~ 2027-02-09")).not.toBeNull();
    expect(screen.getByText("2099-01-09 00:00")).not.toBeNull();
    expect(screen.getByText(/동의를 저장해도 결제되지 않습니다/)).not.toBeNull();
    expect(screen.getByText(/자동으로 결제하지 않고 다시 동의를 요청합니다/)).not.toBeNull();
  });

  it("두 항목을 체크하기 전에는 제출할 수 없다", async () => {
    const user = userEvent.setup();
    renderOffice(<ConsentScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "동의하고 확인 완료" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "두 필수 항목에 모두 동의해야",
    );
    expect(billingState.subscription.readiness.hasValidConsent).toBe(false);
  });

  it("체크를 마치고 제출하면 동의가 기록되고 청구되지 않는다고 알린다", async () => {
    const user = userEvent.setup();
    renderOffice(<ConsentScreen />, { role: "OWNER" });
    const boxes = await screen.findAllByRole("checkbox");
    expect(boxes.every((box) => !(box as HTMLInputElement).checked)).toBe(true);
    for (const box of boxes) await user.click(box);
    await user.click(screen.getByRole("button", { name: "동의하고 확인 완료" }));
    expect(
      await screen.findByText(/구독 조건 확인이 기록됐습니다. 동의를 저장해도 결제되지 않습니다/),
    ).not.toBeNull();
    expect(billingState.subscription.readiness.hasValidConsent).toBe(true);
    expect(screen.getByRole("link", { name: "카드 등록하기" }).getAttribute("href")).toBe(
      "/billing/card",
    );
  });

  it("동의 저장 실패 시 체크 상태를 유지하고 완료로 표시하지 않는다", async () => {
    let submissions = 0;
    server.use(
      http.post("/api/subscriptions/purchase-consent", () => {
        submissions += 1;
        return errorResponse(500, "INTERNAL_ERROR", "Internal diagnostic information");
      }),
    );
    const user = userEvent.setup();
    renderOffice(<ConsentScreen />, { role: "OWNER" });
    for (const box of await screen.findAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "동의하고 확인 완료" }));
    await screen.findAllByText(/서버에서 요청을 처리하지 못했습니다/);
    expect(screen.getAllByRole<HTMLInputElement>("checkbox").every((box) => box.checked)).toBe(
      true,
    );
    expect(screen.queryByText(/Internal diagnostic information/)).toBeNull();
    expect(submissions).toBe(1);
    expect(billingState.subscription.readiness.hasValidConsent).toBe(false);
  });

  it("연속 클릭은 한 번만 처리하고 같은 요청을 다시 시도할 때 기존 키를 보낸다", async () => {
    const received: { key: string | null; body: unknown }[] = [];
    server.use(
      http.post("/api/subscriptions/purchase-consent", async ({ request }) => {
        received.push({ key: request.headers.get("Idempotency-Key"), body: await request.json() });
        if (received.length === 1) return errorResponse(500, "INTERNAL_ERROR", "Temporary failure");
        return HttpResponse.json({
          termsVersion: "1.0",
          totalAmountInclVat: 59900,
          vatAmount: 5445,
          amountLimit: 59900,
          agreedAt: "2026-11-10T09:00:00+09:00",
        });
      }),
    );
    const user = userEvent.setup();
    const form = renderOffice(<ConsentScreen />, { role: "OWNER" });
    for (const box of await screen.findAllByRole("checkbox")) await user.click(box);
    const save = screen.getByRole("button", { name: "동의하고 확인 완료" });
    act(() => {
      fireEvent.click(save);
      fireEvent.click(save);
    });
    await screen.findAllByText(/서버에서 요청을 처리하지 못했습니다/);
    expect(received).toHaveLength(1);
    expect(received[0]?.key).toBeTruthy();

    await user.click(save);
    await screen.findByText(/구독 조건 확인이 기록됐습니다/);
    expect(received).toHaveLength(2);
    expect(received[1]).toEqual(received[0]);

    form.unmount();
    renderOffice(<ConsentScreen />, { role: "OWNER" });
    for (const box of await screen.findAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "동의하고 확인 완료" }));
    await screen.findByText(/구독 조건 확인이 기록됐습니다/);
    expect(received).toHaveLength(3);
    expect(received[2]?.key).not.toBe(received[0]?.key);
  });

  it("동의를 마쳤고 카드도 있으면 결제 준비 완료를 알린다", async () => {
    billingState.subscription = buildSubscription({
      readiness: { hasBillingKey: true, hasValidConsent: false },
      paymentMethod: {
        cardIssuer: "신한카드",
        cardLast4: "1234",
        registeredAt: "2026-11-10T09:00:00+09:00",
      },
    });
    const user = userEvent.setup();
    renderOffice(<ConsentScreen />, { role: "OWNER" });
    for (const box of await screen.findAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "동의하고 확인 완료" }));
    expect(await screen.findByText(/결제 준비가 완료됐습니다/)).not.toBeNull();
    expect(screen.queryByRole("link", { name: "카드 등록하기" })).toBeNull();
  });

  it("서버 재계산값과 다르면 미리보기를 다시 받아 재확인을 받는다", async () => {
    let staleKey: string | null = null;
    let confirmedKey: string | null = null;
    server.use(
      http.post(
        "/api/subscriptions/purchase-consent",
        ({ request }) => {
          staleKey = request.headers.get("Idempotency-Key");
          return errorResponse(409, "CONSENT_TERMS_MISMATCH", "불일치");
        },
        { once: true },
      ),
      http.post("/api/subscriptions/purchase-consent", ({ request }) => {
        confirmedKey = request.headers.get("Idempotency-Key");
        return HttpResponse.json({
          termsVersion: "1.0",
          totalAmountInclVat: 59900,
          vatAmount: 5445,
          amountLimit: 59900,
          agreedAt: "2026-11-10T09:00:00+09:00",
        });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<ConsentScreen />, { role: "OWNER" });
    for (const box of await screen.findAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "동의하고 확인 완료" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "인원이 늘어 결제 금액이 동의한 금액보다 커졌습니다",
    );
    await waitFor(() => {
      const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
      expect(boxes.every((box) => !box.checked)).toBe(true);
    });
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "동의하고 확인 완료" }));
    await screen.findByText(/구독 조건 확인이 기록됐습니다/);
    expect(staleKey).toBeTruthy();
    expect(confirmedKey).toBeTruthy();
    expect(confirmedKey).not.toBe(staleKey);
    expect(screen.queryByText(/인원이 늘어 결제 금액이 동의한 금액보다 커졌습니다/)).toBeNull();
  });

  it("약관 버전이 바뀌면 새 조건을 확인하라고 안내한다", async () => {
    server.use(
      http.post(
        "/api/subscriptions/purchase-consent",
        () => errorResponse(409, "TERMS_VERSION_CHANGED", "버전"),
        {
          once: true,
        },
      ),
    );
    const user = userEvent.setup();
    renderOffice(<ConsentScreen />, { role: "OWNER" });
    for (const box of await screen.findAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "동의하고 확인 완료" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "결제 조건 안내가 새로 바뀌었습니다",
    );
  });

  it("가격 변경 안내에서 넘어오면 새 가격 버전과 금액을 보여주고 안내 번호를 보낸다", async () => {
    let sent: Record<string, unknown> = {};
    server.use(
      http.post("/api/subscriptions/purchase-consent", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return Response.json({
          termsVersion: "1.0",
          totalAmountInclVat: 64900,
          vatAmount: 5900,
          amountLimit: 64900,
          agreedAt: "2026-11-10T09:00:00+09:00",
        });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<ConsentScreen noticeId={31} />, { role: "OWNER" });
    expect(await screen.findByText("64,900원 (부가세 5,900원 포함)")).not.toBeNull();
    expect(screen.getByText("2027-03")).not.toBeNull();
    expect(screen.getByText(/가격 변경 안내에 대한 동의입니다/)).not.toBeNull();
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "동의하고 확인 완료" }));
    await screen.findByText(/구독 조건 확인이 기록됐습니다/);
    expect(sent.priceChangeNoticeId).toBe(31);
    expect(sent.agreed).toBe(true);
    expect(sent.amountLimit).toBe(64900);
  });

  it("닫힌 가격 변경 안내이면 응답 기한 안내를 보여준다", async () => {
    server.use(
      http.post("/api/subscriptions/purchase-consent", () =>
        errorResponse(409, "PRICE_CHANGE_NOTICE_CLOSED", "닫힘"),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<ConsentScreen noticeId={31} />, { role: "OWNER" });
    for (const box of await screen.findAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "동의하고 확인 완료" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "가격 변경 안내가 이미 닫혔습니다",
    );
  });

  it("미리보기 조회가 실패하면 오류와 다시 시도 버튼을 보여준다", async () => {
    server.use(http.get("/api/subscriptions/purchase-consent/preview", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<ConsentScreen />, { role: "OWNER" });
    expect(await screen.findByRole("button", { name: "다시 시도" })).not.toBeNull();
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("사이로 월 구독 (다인)")).not.toBeNull();
  });

  it("권한이 없으면(403) 권한 없음 화면을 보여준다", async () => {
    server.use(http.post("/api/subscriptions/purchase-consent", () => mockErrors.forbidden()));
    const user = userEvent.setup();
    renderOffice(<ConsentScreen />, { role: "OWNER" });
    for (const box of await screen.findAllByRole("checkbox")) await user.click(box);
    await user.click(screen.getByRole("button", { name: "동의하고 확인 완료" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "이 작업을 할 권한이 없습니다",
    );
  });
});

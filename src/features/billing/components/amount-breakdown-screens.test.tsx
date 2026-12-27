// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  billingState,
  buildInvoiceItem,
  buildSubscription,
  MOCK_LAUNCH_OFFER,
  resetBillingState,
} from "@/mocks/handlers/billing";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { renderOffice } from "@/shared/testing/office-render";
import type { SubscriptionCurrent } from "../api/wire";
import { InvoiceDetailScreen } from "./invoice-detail-screen";
import { InvoicesScreen } from "./invoices-screen";
import { PublicPricingScreen } from "./public-pricing-screen";
import { SubscriptionScreen } from "./subscription-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/billing",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetBillingState();
});

afterAll(() => stopServer());

function renderPublic(ui: ReactNode) {
  return render(<QueryClientProvider client={createQueryClient()}>{ui}</QueryClientProvider>);
}

const bd = (supplyAmount: number, vatAmount: number, totalAmount: number) => ({
  supplyAmount,
  vatAmount,
  totalAmount,
});

/** BE 계약의 가격 3종(세율 1000bp) 분해 값. */
const PRICES = [
  { code: "PERSONAL", name: "개인", limit: 1, total: 39000, supply: 35455, vat: 3545 },
  { code: "PRO", name: "프로", limit: 3, total: 59000, supply: 53636, vat: 5364 },
  { code: "BUSINESS", name: "비즈니스", limit: 5, total: 79000, supply: 71818, vat: 7182 },
] as const;
const FIRSTS = [
  { total: 19500, supply: 17727, vat: 1773 },
  { total: 29500, supply: 26818, vat: 2682 },
  { total: 39500, supply: 35909, vat: 3591 },
] as const;

const paidBase = {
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
};

/** noUncheckedIndexedAccess 아래에서 값이 있어야 하는 자리를 꺼낸다. */
function at<T>(items: readonly T[], index: number): T {
  const value = items[index];
  if (value === undefined) throw new Error(`${index}번째 값이 필요하다`);
  return value;
}

function serveOffer(plans: unknown[], launchPaidPromotion?: unknown) {
  server.use(
    http.get("/api/public/launch-offer", () =>
      HttpResponse.json({
        ...MOCK_LAUNCH_OFFER,
        plannedGeneralPromotion: null,
        plans,
        launchPaidPromotion,
      }),
    ),
  );
}

function offerPlan(index: number, extra: Record<string, unknown> = {}) {
  const price = at(PRICES, index);
  return {
    planCode: price.code,
    displayName: price.name,
    priceRevision: 1,
    memberLimit: price.limit,
    monthlyAmountWon: price.total,
    vatIncluded: true,
    ...extra,
  };
}

async function planCard(name: string) {
  const catalog = await screen.findByRole("list", { name: "정액 요금제" });
  return within(catalog).getByRole("heading", { name }).parentElement as HTMLElement;
}

describe("공개 요금: 서버 분해 표시", () => {
  it("서버가 준 분해를 그대로 보이고 계약의 가격 3종 값과 일치한다", async () => {
    serveOffer(
      PRICES.map((price, index) =>
        offerPlan(index, { amountBreakdown: bd(price.supply, price.vat, price.total) }),
      ),
    );
    renderPublic(<PublicPricingScreen />);
    for (const price of PRICES) {
      const card = await planCard(price.name);
      expect(card.textContent).toContain(
        `공급가액 ${price.supply.toLocaleString("ko-KR")}원 + 부가세 ${price.vat.toLocaleString("ko-KR")}원`,
      );
    }
  });

  it("서버 값이 임시 표와 다르면 서버 값을 쓰고 표 값은 보이지 않는다", async () => {
    serveOffer([offerPlan(1, { amountBreakdown: bd(53637, 5363, 59000) })]);
    renderPublic(<PublicPricingScreen />);
    const card = await planCard("프로");
    expect(card.textContent).toContain("공급가액 53,637원 + 부가세 5,363원");
    expect(card.textContent).not.toContain("53,636원");
  });

  it("서버 분해가 없으면 지금과 같이 알려진 금액만 임시 표로 나눈다", async () => {
    serveOffer([offerPlan(0), offerPlan(1, { monthlyAmountWon: 61000 })]);
    renderPublic(<PublicPricingScreen />);
    expect((await planCard("개인")).textContent).toContain("공급가액 35,455원 + 부가세 3,545원");
    expect((await planCard("프로")).textContent).not.toContain("공급가액");
  });

  it.each([
    ["합이 맞지 않는", bd(53636, 5365, 59000)],
    ["합계가 기존 금액과 다른", bd(53636, 5364, 59001)],
    ["모양이 깨진", { supplyAmount: "x" }],
  ])("%s 분해는 쓰지 않고 알려진 금액은 임시 표 값으로 되돌아간다", async (_title, broken) => {
    serveOffer([offerPlan(1, { amountBreakdown: broken })]);
    renderPublic(<PublicPricingScreen />);
    const card = await planCard("프로");
    expect(card.textContent).toContain("공급가액 53,636원 + 부가세 5,364원");
  });

  it("알 수 없는 금액에 어긋난 분해가 오면 분해를 보이지 않고 합계만 보인다", async () => {
    serveOffer([
      offerPlan(1, { monthlyAmountWon: 61000, amountBreakdown: bd(55455, 5546, 61000) }),
    ]);
    renderPublic(<PublicPricingScreen />);
    const card = await planCard("프로");
    expect(card.textContent).toContain("월 61,000원");
    expect(card.textContent).toContain("부가세 포함");
    expect(card.textContent).not.toContain("공급가액");
  });

  it("프로모션 요약은 첫 결제 분해와 정상가 분해를 각각 서버 값으로 보인다", async () => {
    serveOffer(
      PRICES.map((_price, index) => offerPlan(index)),
      {
        ...paidBase,
        plans: PRICES.map((price, index) => ({
          planCode: price.code,
          displayName: price.name,
          monthlyAmountWon: price.total,
          firstPaymentAmountWon: at(FIRSTS, index).total,
          discountAmountWon: price.total - at(FIRSTS, index).total,
          freeMonths: 3,
          freeBenefitAmountWon: price.total * 3,
          amountBreakdown: bd(price.supply, price.vat, price.total),
          firstPaymentBreakdown: bd(
            at(FIRSTS, index).supply,
            at(FIRSTS, index).vat,
            at(FIRSTS, index).total,
          ),
        })),
      },
    );
    renderPublic(<PublicPricingScreen />);
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    const items = within(
      within(promotion).getByRole("list", { name: "출시 프로모션 요금제별 금액" }),
    ).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    PRICES.forEach((price, index) => {
      const first = at(FIRSTS, index);
      const text = at(items, index).textContent ?? "";
      expect(text).toContain(`첫 달 ${first.total.toLocaleString("ko-KR")}원`);
      expect(text).toContain(
        `공급가액 ${first.supply.toLocaleString("ko-KR")}원 + 부가세 ${first.vat.toLocaleString("ko-KR")}원`,
      );
      expect(text).toContain(
        `월 ${price.total.toLocaleString("ko-KR")}원 (공급가액 ${price.supply.toLocaleString("ko-KR")}원 + 부가세 ${price.vat.toLocaleString("ko-KR")}원)`,
      );
    });
  });

  it("프로모션 분해가 어긋나면 그 줄만 임시 표나 합계로 되돌아간다", async () => {
    serveOffer([offerPlan(1)], {
      ...paidBase,
      plans: [
        {
          planCode: "PRO",
          displayName: "프로",
          monthlyAmountWon: 59000,
          firstPaymentAmountWon: 36600,
          discountAmountWon: 22400,
          freeMonths: 3,
          freeBenefitAmountWon: 177000,
          // 정상가 분해의 합계가 어긋났고 첫 결제 분해는 알 수 없는 금액에 대한 어긋난 값이다.
          amountBreakdown: bd(53636, 5364, 58999),
          firstPaymentBreakdown: bd(33273, 3328, 36600),
        },
      ],
    });
    renderPublic(<PublicPricingScreen />);
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    const item = within(
      within(promotion).getByRole("list", { name: "출시 프로모션 요금제별 금액" }),
    ).getByRole("listitem");
    const text = item.textContent ?? "";
    expect(text).toContain("첫 달 36,600원");
    expect(text).not.toContain("33,273");
    expect(text).toContain("월 59,000원 (공급가액 53,636원 + 부가세 5,364원)");
  });
});

describe("청구서: 저장된 분해 표시", () => {
  it("목록은 저장된 분해가 있으면 합계 아래에 보이고 과거 청구서(null)는 합계만 보인다", async () => {
    billingState.invoices = [
      buildInvoiceItem({
        invoiceId: 601,
        amount: 29500,
        consentAmountLimit: 29500,
        refundableAmount: 29500,
        amountBreakdown: bd(26818, 2682, 29500),
      }),
      buildInvoiceItem({
        invoiceId: 602,
        amount: 59900,
        periodStart: "2026-08-26T09:00:00+09:00",
        periodEnd: "2026-09-26T09:00:00+09:00",
        amountBreakdown: null,
      }),
    ];
    renderOffice(<InvoicesScreen />, { role: "OWNER" });
    const link = await screen.findByRole("link", { name: "2026-09-26 ~ 2026-10-26" });
    const stored = link.closest("tr") as HTMLElement;
    expect(within(stored).getByText("공급가액 26,818원 + 부가세 2,682원")).not.toBeNull();
    const past = (await screen.findByRole("link", { name: "2026-08-26 ~ 2026-09-26" })).closest(
      "tr",
    ) as HTMLElement;
    expect(within(past).getAllByText("59,900원").length).toBeGreaterThan(0);
    expect(past.textContent).not.toContain("공급가액");
  });

  it("합계와 맞지 않는 분해는 목록에서 쓰지 않는다", async () => {
    billingState.invoices = [
      buildInvoiceItem({ amount: 29500, amountBreakdown: bd(53636, 5364, 59000) }),
    ];
    renderOffice(<InvoicesScreen />, { role: "OWNER" });
    const row = (await screen.findByRole("link", { name: "2026-09-26 ~ 2026-10-26" })).closest(
      "tr",
    ) as HTMLElement;
    expect(within(row).getAllByText("29,500원").length).toBeGreaterThan(0);
    expect(row.textContent).not.toContain("공급가액");
  });

  function serveDetail(overrides: Record<string, unknown>) {
    server.use(
      http.get("/api/billing/invoices/501", () =>
        HttpResponse.json({
          ...buildInvoiceItem({ amount: 29500, refundableAmount: 29500 }),
          nextRetryAt: null,
          vatRateBp: 1000,
          attempts: [],
          supplier: null,
          taxDocuments: [],
          supplyAmount: null,
          vatAmount: null,
          ...overrides,
        }),
      ),
    );
  }

  it("상세는 저장된 분해를 공급가액과 세액으로 보인다", async () => {
    serveDetail({ amountBreakdown: bd(26818, 2682, 29500) });
    renderOffice(<InvoiceDetailScreen invoiceId={501} />, { role: "OWNER" });
    expect(await screen.findByText("29,500원 (부가세 포함)")).not.toBeNull();
    expect(screen.getByText("26,818원")).not.toBeNull();
    expect(screen.getByText("2,682원")).not.toBeNull();
  });

  it("분해가 없는 과거 청구서는 공급가액과 세액을 비워 두고 합계만 보인다", async () => {
    serveDetail({ amountBreakdown: null });
    renderOffice(<InvoiceDetailScreen invoiceId={501} />, { role: "OWNER" });
    expect(await screen.findByText("29,500원 (부가세 포함)")).not.toBeNull();
    expect(screen.getByText("공급가액").nextElementSibling?.textContent).toBe("-");
    expect(screen.getByText("세액").nextElementSibling?.textContent).toBe("-");
  });

  it("분해가 기존 공급가액·세액과 어긋나면 서버의 기존 필드를 그대로 보인다", async () => {
    serveDetail({
      amountBreakdown: bd(26000, 3500, 29500),
      supplyAmount: 26818,
      vatAmount: 2682,
    });
    renderOffice(<InvoiceDetailScreen invoiceId={501} />, { role: "OWNER" });
    expect(await screen.findByText("29,500원 (부가세 포함)")).not.toBeNull();
    expect(screen.getByText("26,818원")).not.toBeNull();
    expect(screen.getByText("2,682원")).not.toBeNull();
    expect(screen.queryByText("26,000원")).toBeNull();
  });
});

describe("구독 현황: 다음 결제 분해", () => {
  function activeSubscription(extra: Partial<SubscriptionCurrent>) {
    billingState.subscription = buildSubscription({
      status: "ACTIVE",
      plan: "PRO",
      memberCount: 3,
      trialEndsAt: null,
      nextChargeAt: "2027-02-09T09:00:00+09:00",
      nextChargeAmount: 59000,
      readiness: { hasBillingKey: true, hasValidConsent: true },
      paymentMethod: {
        cardIssuer: "시험카드",
        cardLast4: "1234",
        registeredAt: "2026-11-10T09:00:00+09:00",
      },
      ...extra,
    });
  }

  it("서버가 다음 결제 분해를 주면 예정 금액에 공급가액과 부가세를 붙인다", async () => {
    activeSubscription({ nextChargeBreakdown: bd(53636, 5364, 59000) });
    renderOffice(<SubscriptionScreen />, { role: "OWNER" });
    expect(
      await screen.findByText(
        /예정 금액 59,000원 \(부가세 포함 · 공급가액 53,636원 \+ 부가세 5,364원\)/,
      ),
    ).not.toBeNull();
  });

  it("필드가 없는 응답은 기존 문구 그대로 보인다", async () => {
    activeSubscription({});
    renderOffice(<SubscriptionScreen />, { role: "OWNER" });
    expect(await screen.findByText(/예정 금액 59,000원\(부가세 포함\)$/)).not.toBeNull();
  });

  it.each([
    ["null", null],
    ["합이 맞지 않는 값", bd(53636, 5365, 59000)],
    ["합계가 예정 금액과 다른 값", bd(53636, 5364, 59001)],
  ])("분해가 %s이면 분해를 보이지 않는다", async (_title, value) => {
    activeSubscription({ nextChargeBreakdown: value });
    renderOffice(<SubscriptionScreen />, { role: "OWNER" });
    expect(await screen.findByText(/예정 금액 59,000원\(부가세 포함\)$/)).not.toBeNull();
    expect(screen.queryByText(/공급가액/)).toBeNull();
  });
});

describe("출시 프로모션 계약: 첫 결제와 정상가 분해", () => {
  const contract = {
    contractId: "8b2d3c1e-0f4a-4b7c-9d3e-5a6b7c8d9e0f",
    policyRevisionId: 7,
    priceRevision: 1,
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
    statementVersion: "LAUNCH_PAID_PROMOTION_CONTRACT_V1",
    statement: "계약 문구",
    statementHash: "a".repeat(64),
    confirmedAt: "2026-12-27T10:00:00+09:00",
    firstPaymentDeadlineAt: null,
    withdrawnAt: null,
  };

  function serveContract(extra: Record<string, unknown>) {
    billingState.subscription = buildSubscription({
      status: "PRE_PAYMENT",
      plan: "PRO",
      memberCount: 3,
      trialEndsAt: null,
      currentPeriodEnd: null,
      firstBillingScheduledAt: null,
      nextChargeAmount: null,
      paymentMethod: null,
      readiness: { hasValidConsent: false, hasBillingKey: false },
    });
    server.use(
      http.get("/api/subscriptions/launch-paid-promotion", () =>
        HttpResponse.json({
          enabled: true,
          state: "CARD_REQUIRED",
          policy: null,
          offer: null,
          contract: { ...contract, ...extra },
          consent: null,
          schedule: null,
          cardReady: false,
          reconsentRequired: false,
          firstPaymentRequiresExplicitAction: true,
        }),
      ),
    );
  }

  async function promotionCard() {
    const heading = await screen.findByRole("heading", { name: "출시 프로모션" });
    return heading.closest("section") as HTMLElement;
  }

  it("firstPaymentBreakdown과 amountBreakdown을 각각 첫 결제와 정상가에 보인다", async () => {
    serveContract({
      amountBreakdown: bd(53636, 5364, 59000),
      firstPaymentBreakdown: bd(26818, 2682, 29500),
    });
    renderOffice(<SubscriptionScreen />, { role: "OWNER" });
    const card = within(await promotionCard());
    const first = card.getByText("첫 결제 금액").nextElementSibling;
    expect(first?.textContent).toBe("29,500원 (부가세 포함 · 공급가액 26,818원 + 부가세 2,682원)");
    expect(card.getByText("무료 기간 뒤 정상 요금").nextElementSibling?.textContent).toBe(
      "월 59,000원 (부가세 포함 · 공급가액 53,636원 + 부가세 5,364원)",
    );
    // 구독 현황의 첫 결제 금액도 같은 서버 분해를 쓴다.
    const status = await screen.findByText("출시 프로모션 첫 결제 금액");
    expect(status.nextElementSibling?.textContent).toBe(
      "29,500원 (부가세 포함 · 공급가액 26,818원 + 부가세 2,682원)",
    );
  });

  it("서버 값이 기존 부가세와 어긋나면 서버 분해 대신 응답의 기존 부가세로 되돌아간다", async () => {
    serveContract({
      // 첫 결제 분해의 부가세(2,681)가 같은 응답의 firstPaymentVatAmountWon(2,682)과 다르다.
      firstPaymentBreakdown: bd(26819, 2681, 29500),
      amountBreakdown: bd(53636, 5364, 59000),
    });
    renderOffice(<SubscriptionScreen />, { role: "OWNER" });
    const card = within(await promotionCard());
    await waitFor(() =>
      expect(card.getByText("첫 결제 금액").nextElementSibling?.textContent).toBe(
        "29,500원 (부가세 포함 · 공급가액 26,818원 + 부가세 2,682원)",
      ),
    );
    expect(card.queryByText(/26,819/)).toBeNull();
  });

  it("필드가 없는 응답은 기존과 같은 값을 보인다", async () => {
    serveContract({});
    renderOffice(<SubscriptionScreen />, { role: "OWNER" });
    const card = within(await promotionCard());
    expect(card.getByText("첫 결제 금액").nextElementSibling?.textContent).toBe(
      "29,500원 (부가세 포함 · 공급가액 26,818원 + 부가세 2,682원)",
    );
    expect(card.getByText("무료 기간 뒤 정상 요금").nextElementSibling?.textContent).toBe(
      "월 59,000원 (부가세 포함 · 공급가액 53,636원 + 부가세 5,364원)",
    );
  });
});

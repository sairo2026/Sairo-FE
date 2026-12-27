// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  billingState,
  buildSubscription,
  MOCK_LAUNCH_OFFER,
  resetBillingState,
} from "@/mocks/handlers/billing";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { BillingPlansScreen } from "./billing-plans-screen";
import { ConsentScreen } from "./consent-screen";
import { FlatRateContractCard } from "./flat-rate-contract-card";
import { FlatRatePaidConversionCard } from "./flat-rate-paid-conversion-card";
import { FlatRateQuoteCard } from "./flat-rate-quote-card";
import { SubscriptionScreen } from "./subscription-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/billing",
}));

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

const bd = (supplyAmount: number, vatAmount: number, totalAmount: number) => ({
  supplyAmount,
  vatAmount,
  totalAmount,
});
const GOOD = bd(53636, 5364, 59000);
/** 같은 응답의 기존 부가세(5,364)와 어긋난 분해. */
const CONFLICTING = bd(53637, 5363, 59000);

function row(label: string) {
  return screen.queryByText(label)?.nextElementSibling?.textContent ?? null;
}

describe("정액 견적 카드", () => {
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
    expiresAt: "2027-01-07T14:30:00+09:00",
    acceptedAt: null,
    acceptanceEnabled: true,
    chargeEnabled: false,
  };

  async function openQuote(extra: Record<string, unknown>) {
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({ ...MOCK_LAUNCH_OFFER, quoteAcceptanceEnabled: true }),
      ),
      http.post("/api/subscriptions/flat-rate-quotes", () =>
        HttpResponse.json({ ...quote, ...extra }, { status: 201 }),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<FlatRateQuoteCard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "프로 견적 보기" }));
    await screen.findByText("59,000원 (부가세 포함)");
  }

  it("서버 분해가 합계·부가세와 맞으면 공급가액 줄을 더한다", async () => {
    await openQuote({ amountBreakdown: GOOD });
    expect(row("공급가액")).toBe("53,636원");
    expect(row("부가세")).toBe("5,364원");
  });

  it.each([
    ["없으면", undefined],
    ["null이면", null],
    ["기존 부가세와 어긋나면", CONFLICTING],
    ["합계가 어긋나면", bd(53636, 5364, 59001)],
  ])("서버 분해가 %s 공급가액 줄을 만들지 않는다", async (_title, value) => {
    await openQuote({ amountBreakdown: value });
    expect(screen.queryByText("공급가액")).toBeNull();
    expect(row("부가세")).toBe("5,364원");
  });
});

describe("정액 계약 확정 카드", () => {
  const checkItems = [
    { code: "FLAT_CONTRACT_CONFIRM_V2", text: "서버 계약 조건 확인", sha256: "1".repeat(64) },
    {
      code: "FLAT_CONTRACT_REFUND_ACK_V2",
      text: "서버 해지·환불 조건 확인",
      sha256: "2".repeat(64),
    },
  ];
  const offer = {
    kind: "GENERAL_FIRST_PAID",
    status: "AWAITING_CHARGE_APPROVAL",
    quoteId: "018d7680-8fa2-7af1-8b91-d96dca04eff1",
    planCode: "PRO",
    planName: "프로",
    priceRevision: 1,
    memberLimit: 3,
    occupiedSeats: 2,
    monthlyAmountWon: 59000,
    vatAmountWon: 5364,
    vatIncluded: true,
    termsVersion: "TEST-V1",
    termsContentHash: "a".repeat(64),
    termsUrl: "/legal/subscription-terms",
    firstChargeEligibleAt: "2027-03-14T00:00:00+09:00",
    statementVersion: "FLAT_RATE_CONTRACT_V2",
    statement: "월 59,000원(부가세 포함)으로 이용하는 데 동의합니다.",
    statementHash: "b".repeat(64),
    checkItems,
  };
  const contract = {
    contractId: "018d7680-8fa2-7af1-8b91-d96dca04ef02",
    kind: offer.kind,
    quoteId: offer.quoteId,
    planCode: "PRO",
    priceRevision: 1,
    memberLimit: 3,
    occupiedSeats: 2,
    monthlyAmountWon: 59000,
    vatAmountWon: 5364,
    vatIncluded: true,
    termsVersion: "TEST-V1",
    termsContentHash: offer.termsContentHash,
    statementVersion: offer.statementVersion,
    statement: offer.statement,
    statementHash: offer.statementHash,
    confirmedAt: "2026-12-20T10:00:00+09:00",
    firstChargeEligibleAt: offer.firstChargeEligibleAt,
    status: "AWAITING_CHARGE_APPROVAL",
    chargeEnabled: false,
  };

  function serve(body: Record<string, unknown>) {
    server.use(http.get("/api/subscriptions/flat-rate-contract", () => HttpResponse.json(body)));
  }

  it("확정할 내용과 확정된 계약 모두 서버 분해가 맞을 때만 공급가액 줄을 보인다", async () => {
    serve({
      enabled: true,
      contract: null,
      offer: { ...offer, amountBreakdown: GOOD },
      chargeEnabled: false,
    });
    renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    await screen.findByText("월 이용료");
    expect(row("공급가액")).toBe("53,636원");
    expect(row("부가세")).toBe("5,364원");
    cleanup();
    serve({
      enabled: true,
      contract: { ...contract, amountBreakdown: GOOD },
      offer: null,
      chargeEnabled: false,
    });
    renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    await screen.findByText("월 이용료");
    expect(row("공급가액")).toBe("53,636원");
  });

  it.each([
    ["없으면", undefined],
    ["기존 부가세와 어긋나면", CONFLICTING],
    ["합이 맞지 않으면", bd(53636, 5365, 59000)],
  ])("서버 분해가 %s 기존 줄만 보인다", async (_title, value) => {
    serve({
      enabled: true,
      contract: null,
      offer: { ...offer, amountBreakdown: value },
      chargeEnabled: false,
    });
    renderOffice(<FlatRateContractCard />, { role: "OWNER" });
    await screen.findByText("월 이용료");
    expect(screen.queryByText("공급가액")).toBeNull();
    expect(row("부가세")).toBe("5,364원");
  });
});

describe("유료로 이어가기 카드", () => {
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
    termsContentHash: "a".repeat(64),
    chargeNotBefore: "2027-03-14T00:00:00+09:00",
    cardReady: true,
    cardRegisteredAt: "2027-03-15T08:42:05.123456+09:00",
    statement: "프로 정액 요금제로 유료 이용을 직접 선택해 시작합니다.",
    statementHash: "c".repeat(64),
    statementVersion: "FLAT_RATE_PAID_CONVERSION_V2",
    contractKind: "GENERAL_FIRST_PAID",
    checkItems: [
      { code: "FLAT_CONVERSION_RECURRING_V2", text: "서버 정기결제 확인", sha256: "1".repeat(64) },
      { code: "FLAT_CONVERSION_REFUND_ACK_V2", text: "서버 환불 확인", sha256: "2".repeat(64) },
    ],
    consentedAt: null,
    firstPaymentAvailable: false,
    firstPaymentRequiresExplicitAction: true,
  };

  it.each([
    ["서버 분해가 맞으면 공급가액 줄을 더한다", GOOD, "53,636원"],
    ["서버 분해가 없으면 기존 줄만 보인다", undefined, null],
    ["서버 분해가 기존 부가세와 어긋나면 기존 줄만 보인다", CONFLICTING, null],
  ])("%s", async (_title, value, supply) => {
    server.use(
      http.get("/api/subscriptions/flat-rate-paid-conversion", () =>
        HttpResponse.json({ ...conversion, amountBreakdown: value }),
      ),
    );
    renderOffice(
      <FlatRatePaidConversionCard subscription={buildSubscription({ status: "PRE_PAYMENT" })} />,
      { role: "OWNER" },
    );
    await screen.findByText("월 이용료");
    expect(row("공급가액")).toBe(supply);
    expect(row("부가세")).toBe("5,364원");
  });

  describe("구독 화면의 첫 결제 확인창", () => {
    async function openPayDialog(amountBreakdown: unknown) {
      billingState.subscription = buildSubscription({
        status: "PRE_PAYMENT",
        nextChargeAmount: 59000,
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
            priceRevision: 7,
            termsVersion: "1.1",
            firstPaymentAvailable: true,
            amountBreakdown,
          }),
        ),
      );
      const user = userEvent.setup();
      renderOffice(<SubscriptionScreen />, { role: "OWNER" });
      const pay = await screen.findByRole("button", { name: "지금 결제" });
      await waitFor(() => expect(pay).toHaveProperty("disabled", false));
      await user.click(pay);
      return await screen.findByRole("dialog");
    }

    it("서버 분해가 맞으면 결제 금액에 공급가액과 부가세를 붙인다", async () => {
      const dialog = await openPayDialog(GOOD);
      expect(dialog.textContent).toContain(
        "59,000원 (부가세 포함 · 공급가액 53,636원 + 부가세 5,364원)을 지금 결제합니다",
      );
    });

    it("서버 분해가 없거나 어긋나면 기존 문구 그대로 보인다", async () => {
      const dialog = await openPayDialog(CONFLICTING);
      expect(dialog.textContent).toContain("59,000원(부가세 5,364원 포함)을 지금 결제합니다");
      expect(within(dialog).queryByText(/공급가액/)).toBeNull();
    });
  });
});

describe("구형 인원 기반 경로는 서버 분해가 있을 때만 분해를 보인다", () => {
  const preview = {
    termsVersion: "1.0",
    plan: "TEAM",
    memberCount: 3,
    priceVersion: "2026-11",
    priceChangeNoticeId: null,
    totalAmountInclVat: 59000,
    // 구형 규칙(내림)의 부가세다.
    vatAmount: 5363,
    amountLimit: 59000,
    periodStart: "2027-01-09T00:00:00+09:00",
    periodEnd: "2027-02-09T00:00:00+09:00",
    nextChargeAt: "2027-02-09T00:00:00+09:00",
    firstBillingScheduledAt: "2027-01-09T00:00:00+09:00",
    autoRenewal: true,
    cancellationTerms: "해지는 구독 설정에서 예약할 수 있습니다.",
    refundTerms: "환불 기준은 환불정책을 따릅니다.",
    checkItems: [
      "[필수] 월 선불 자동결제에 동의합니다.",
      "[필수] 해지와 환불 조건을 확인했습니다.",
    ],
    errorMessages: {},
  };

  it.each([
    ["서버 분해(내림)가 맞으면 그 값을 보인다", bd(53637, 5363, 59000), "53,637원"],
    ["서버 분해가 없으면 표로 추정하지 않고 보이지 않는다", undefined, null],
    ["서버 분해가 기존 부가세와 어긋나면 보이지 않는다", bd(53636, 5364, 59000), null],
  ])("동의 화면: %s", async (_title, value, supply) => {
    server.use(
      http.get("/api/subscriptions/purchase-consent/preview", () =>
        HttpResponse.json({ ...preview, amountBreakdown: value }),
      ),
    );
    renderOffice(<ConsentScreen />, { role: "OWNER" });
    expect(await screen.findByText("59,000원 (부가세 5,363원 포함)")).not.toBeNull();
    expect(row("공급가액")).toBe(supply);
  });

  const plans = (estimatedAmountBreakdown: unknown) => ({
    priceVersion: "2026-11",
    priceKind: "STANDARD",
    vatIncluded: true,
    memberCount: 3,
    plans: [
      {
        planCode: "TEAM",
        basePrice: 59000,
        perSeatPrice: null,
        estimatedAmount: 59000,
        estimatedAmountBreakdown,
        tiers: [
          {
            minMembers: 1,
            maxMembers: null,
            basePrice: 59000,
            includedMembers: 3,
            perSeatPrice: null,
          },
        ],
      },
    ],
  });

  it.each([
    [
      "서버 분해(내림)가 맞으면 그 값을 보인다",
      bd(53637, 5363, 59000),
      "공급가액 53,637원 + 부가세 5,363원",
    ],
    ["서버 분해가 없으면 표로 추정하지 않고 보이지 않는다", undefined, null],
    ["서버 분해의 합계가 어긋나면 보이지 않는다", bd(53637, 5363, 59001), null],
  ])("요금제 안내: %s", async (_title, value, text) => {
    server.use(http.get("/api/billing/plans", () => HttpResponse.json(plans(value))));
    renderOffice(<BillingPlansScreen />, { role: "OWNER" });
    expect(
      await screen.findByText(/현재 과금 인원 3명 기준 59,000원\(부가세 포함\)/),
    ).not.toBeNull();
    if (text) {
      expect(screen.getByText(text)).not.toBeNull();
    } else {
      expect(screen.queryByText(/공급가액/)).toBeNull();
    }
  });
});

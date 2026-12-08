// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { MOCK_LAUNCH_OFFER } from "@/mocks/handlers/billing";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { billingKeys } from "../hooks/billing-queries";
import { FlatRateQuoteCard } from "./flat-rate-quote-card";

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

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => stop());

describe("대표 정액제 견적", () => {
  it("정원을 포함한 서버 금액으로 견적을 수락하고 청구를 시작하지 않는다", async () => {
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({ ...MOCK_LAUNCH_OFFER, quoteAcceptanceEnabled: true }),
      ),
      http.post("/api/subscriptions/flat-rate-quotes", async ({ request }) => {
        expect(request.headers.get("Idempotency-Key")).toBeTruthy();
        expect(await request.json()).toEqual({ planCode: "PRO" });
        return HttpResponse.json(quote, { status: 201 });
      }),
      http.post(
        `/api/subscriptions/flat-rate-quotes/${quote.quoteId}/accept`,
        async ({ request }) => {
          expect(await request.json()).toEqual({
            termsVersion: quote.termsVersion,
            termsContentHash: quote.termsContentHash,
            totalAmountWon: quote.totalAmountWon,
            agreed: true,
          });
          return HttpResponse.json({ ...quote, acceptedAt: "2026-12-07T09:30:00+09:00" });
        },
      ),
    );
    const user = userEvent.setup();
    renderOffice(<FlatRateQuoteCard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "프로 견적 보기" }));
    expect(await screen.findByText("59,000원 (부가세 포함)")).not.toBeNull();
    expect(screen.getByText("현재 2명 · 최대 3명")).not.toBeNull();
    const accept = screen.getByRole("button", { name: "견적 수락 기록" });
    expect(accept).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("checkbox"));
    await user.click(accept);
    expect(
      await screen.findByText("견적 수락을 기록했습니다. 결제는 진행되지 않았습니다."),
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: /지금 결제|구매하기/ })).toBeNull();
  });

  it("승인된 약관 주소가 아니면 수락 동작을 열지 않는다", async () => {
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({ ...MOCK_LAUNCH_OFFER, quoteAcceptanceEnabled: true }),
      ),
      http.post("/api/subscriptions/flat-rate-quotes", () =>
        HttpResponse.json(
          { ...quote, termsUrl: "https://test.invalid/legal/subscription-terms" },
          { status: 201 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<FlatRateQuoteCard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "프로 견적 보기" }));
    expect(await screen.findByText("59,000원 (부가세 포함)")).not.toBeNull();
    expect(screen.queryByRole("link", { name: /견적 약관/ })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it.each([
    { displayedMonthlyAmountWon: 39900 },
    { totalAmountWon: 39900 },
    { priceRevision: 2 },
    { planCode: "PERSONAL" },
    { planCode: "BUSINESS_MAX" },
    { memberLimit: 4 },
    { vatIncluded: false },
    { vatAmountWon: 59001 },
  ])("공개 요금표와 다른 신규 견적은 숨기고 수락을 막는다 (%j)", async (difference) => {
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({ ...MOCK_LAUNCH_OFFER, quoteAcceptanceEnabled: true }),
      ),
      http.post("/api/subscriptions/flat-rate-quotes", () =>
        HttpResponse.json({ ...quote, ...difference }, { status: 201 }),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<FlatRateQuoteCard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "프로 견적 보기" }));
    expect((await screen.findByText(/현재 요금표와 다릅니다/)).textContent).toBeTruthy();
    expect(screen.queryByText(/39,900원/)).toBeNull();
    expect(screen.queryByRole("button", { name: "견적 수락 기록" })).toBeNull();
  });

  it("견적 확인 중 요금표가 개정되면 기존 견적 수락을 막는다", async () => {
    let revision = quote.priceRevision;
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({
          ...MOCK_LAUNCH_OFFER,
          quoteAcceptanceEnabled: true,
          plans: MOCK_LAUNCH_OFFER.plans.map((plan) =>
            plan.planCode === quote.planCode ? { ...plan, priceRevision: revision } : plan,
          ),
        }),
      ),
      http.post("/api/subscriptions/flat-rate-quotes", () =>
        HttpResponse.json(quote, { status: 201 }),
      ),
    );
    const user = userEvent.setup();
    const { queryClient } = renderOffice(<FlatRateQuoteCard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "프로 견적 보기" }));
    await user.click(await screen.findByRole("checkbox"));
    revision += 1;
    await queryClient.invalidateQueries({ queryKey: billingKeys.publicLaunchOffer });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "견적 수락 기록" })).toBeNull(),
    );
    expect(await screen.findByText(/현재 요금표와 다릅니다/)).not.toBeNull();
  });

  it("새 카탈로그와 달라도 이미 수락한 견적 이력의 금액을 보존한다", async () => {
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({ ...MOCK_LAUNCH_OFFER, quoteAcceptanceEnabled: true }),
      ),
      http.post("/api/subscriptions/flat-rate-quotes", () =>
        HttpResponse.json({
          ...quote,
          acceptedAt: "2026-12-07T09:30:00+09:00",
          displayedMonthlyAmountWon: 39900,
          totalAmountWon: 39900,
        }),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<FlatRateQuoteCard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "프로 견적 보기" }));
    expect(await screen.findByText("39,900원 (부가세 포함)")).not.toBeNull();
    expect(screen.getByText(/견적 수락을 기록했습니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "견적 수락 기록" })).toBeNull();
  });
});

// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PublicPricingScreen } from "@/features/billing/components/public-pricing-screen";
import { LandingPage } from "@/features/landing/components/landing-page";
import { MOCK_LAUNCH_OFFER } from "@/mocks/handlers/billing";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { PublicSiteLayout } from "@/shared/layouts/layouts";
import {
  LaunchOnboardingPricing,
  OfficeSetupPricingNote,
  SignupPricingNote,
} from "./onboarding-pricing";

// 앱 안에서는 새 구독을 팔지 않는다. 가입에서 요금표까지 이어지는 연결과 금액이 한 곳도 남지 않아야 한다.
let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
beforeEach(() => {
  server.use(http.get("/api/public/launch-offer", () => HttpResponse.json(MOCK_LAUNCH_OFFER)));
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  delete window.__SAIRO_APP__;
});
afterAll(() => stopServer());

const show = (node: ReactNode) =>
  render(<QueryClientProvider client={createQueryClient()}>{node}</QueryClientProvider>);

const toPricing = () =>
  screen
    .queryAllByRole("link")
    .map((link) => link.getAttribute("href") ?? "")
    .filter((href) => href.startsWith("/pricing") || href === "#pricing");

const ENTRANCES = [
  ["첫 화면", <LandingPage key="a" pricing={<p>월 39,000원</p>} footer={null} />],
  ["가입 안내", <SignupPricingNote key="b" />],
  ["사무소 등록 안내", <OfficeSetupPricingNote key="c" />],
  ["접수 전 요금 카드", <LaunchOnboardingPricing key="d" showPlans />],
  [
    "공개 안내 머리글",
    <PublicSiteLayout key="e">
      <p>본문</p>
    </PublicSiteLayout>,
  ],
] as const;

describe("앱 안의 요금 안내", () => {
  it.each(ENTRANCES)("%s: 브라우저에는 요금 연결이 있고 앱에는 없다", (_name, node) => {
    show(node);
    expect(toPricing().length).toBeGreaterThan(0);
    cleanup();

    window.__SAIRO_APP__ = { platform: "ios", version: "1.0.0" };
    show(node);
    expect(toPricing()).toEqual([]);
    expect(document.body.textContent).not.toMatch(/\d,\d{3}원|출시 프로모션|출시 혜택/);
  });

  it("요금 주소를 직접 열어도 금액과 가입 단추 없이 이용 중인 구독 안내를 보인다", async () => {
    window.__SAIRO_APP__ = { platform: "ios", version: "1.0.0" };
    show(<PublicPricingScreen initialOffer={MOCK_LAUNCH_OFFER} />);
    expect(screen.getByRole("heading", { name: "구독 안내" })).toBeTruthy();
    expect(screen.getByText(/구독 상태와 결제 내역을 확인하고 해지와 환불을 신청/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /가입/ })).toBeNull();
    expect(screen.queryByRole("list", { name: "정액 요금제" })).toBeNull();
    expect(document.body.textContent).not.toMatch(/\d,\d{3}원/);
  });
});

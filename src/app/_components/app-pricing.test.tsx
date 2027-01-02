// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type * as Navigation from "next/navigation";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import ComingSoonPage from "@/app/coming-soon/page";
import { PromotionPeriodsScreen } from "@/features/billing/components/promotion-periods-screen";
import { PublicPricingScreen } from "@/features/billing/components/public-pricing-screen";
import { LandingPage } from "@/features/landing/components/landing-page";
import { MemberRequestsScreen } from "@/features/office/components/member-requests-screen";
import { OfficeReviewScreen } from "@/features/office/components/office-review-screen";
import { MOCK_LAUNCH_OFFER } from "@/mocks/handlers/billing";
import { resetMockOfficeState, setMockOfficeState } from "@/mocks/handlers/office";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { renderOffice } from "@/shared/testing/office-render";
import { PublicSiteLayout } from "@/shared/layouts/layouts";
import {
  LaunchOnboardingPricing,
  OfficeSetupPricingNote,
  SignupPricingNote,
} from "./onboarding-pricing";

vi.mock("next/navigation", async (load) => ({
  ...(await load<typeof Navigation>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/office/review",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/features/billing/components/public-business-footer.server", () => ({
  PublicBusinessFooterServer: () => null,
}));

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
  resetMockOfficeState();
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

const REVIEWING = { registrationId: 31, currentRevisionNo: 1, entityType: "INDIVIDUAL" } as const;

// 첫 화면의 요금 연결은 메뉴, 시작 단추, 자주 묻는 질문 세 곳이다. 한 곳만 남아도 통과하지 않게 개수를 적는다.
const ENTRANCES = [
  ["첫 화면", 3, <LandingPage key="a" pricing={<p>월 39,000원</p>} footer={null} />],
  ["가입 안내", 1, <SignupPricingNote key="b" />],
  ["사무소 등록 안내", 1, <OfficeSetupPricingNote key="c" />],
  ["접수 전 요금 카드", 1, <LaunchOnboardingPricing key="d" showPlans />],
  [
    "공개 안내 머리글",
    1,
    <PublicSiteLayout key="e">
      <p>본문</p>
    </PublicSiteLayout>,
  ],
  ["준비 중 화면", 1, <ComingSoonPage key="f" />],
] as const;

describe("앱 안의 요금 안내", () => {
  it.each(ENTRANCES)("%s: 브라우저에는 요금 연결이 있고 앱에는 없다", (_name, count, node) => {
    show(node);
    expect(toPricing()).toHaveLength(count);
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
    expect(screen.getByRole("link", { name: "구독·결제 화면으로 이동" }).getAttribute("href")).toBe(
      "/billing",
    );
    expect(screen.queryByRole("link", { name: /가입/ })).toBeNull();
    expect(screen.queryByRole("list", { name: "정액 요금제" })).toBeNull();
    expect(document.body.textContent).not.toMatch(/\d,\d{3}원/);
  });

  // 알림으로 바로 열리는 화면도 있어 사무소 화면의 안내도 함께 본다.
  it.each([
    [/요금제를 선택해 주세요/, <MemberRequestsScreen key="a" />],
    [/요금제와 그때 신청할 수 있는 혜택/, <OfficeReviewScreen key="b" />],
    [/예상 월 금액은 49,900원/, <PromotionPeriodsScreen key="c" />],
  ])("사무소 화면의 %s 안내는 브라우저에만 나온다", async (copy, screenNode) => {
    setMockOfficeState({ registration: { ...REVIEWING, status: "PENDING_REVIEW" } });
    server.use(
      http.get("/api/billing/promotion-periods/current", () =>
        HttpResponse.json({
          campaignName: "모의 행사",
          campaignCode: "MOCK",
          startsAt: "2027-01-31T14:30:00+09:00",
          freeEndsAt: "2027-03-31T14:30:00+09:00",
          nextFreeRenewalAt: "2027-02-28T14:30:00+09:00",
          conversionStatus: "CONFIRMATION_REQUIRED",
          potentialPaidAmount: 49900,
        }),
      ),
      http.get("/api/billing/promotion-periods", () => HttpResponse.json([])),
    );
    const options = {
      role: "OWNER",
      context: { accessCondition: "VERIFIED_UNPAID" },
    } as const;
    renderOffice(screenNode, options);
    expect(await screen.findByText(copy)).not.toBeNull();
    cleanup();

    window.__SAIRO_APP__ = { platform: "ios", version: "1.0.0" };
    renderOffice(screenNode, options);
    // 안내를 뺀 나머지가 그려진 뒤에 확인해야 빈 화면을 통과로 보지 않는다.
    await waitFor(() => expect(screen.queryByText(copy)).toBeNull());
    expect(await screen.findAllByText(/무료 종료만으로|구독 현황 확인|신청 철회/)).not.toHaveLength(
      0,
    );
    expect(screen.queryByText(copy)).toBeNull();
  });
});

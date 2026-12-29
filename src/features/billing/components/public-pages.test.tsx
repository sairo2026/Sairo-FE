// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PublicLaunchOfferResponseSchema } from "@/lib/api/contracts/billing.schema";
import { mockErrors } from "@/mocks/error-responses";
import {
  EMPTY_COMPANY_INFO,
  MOCK_COMPANY_INFO,
  MOCK_LAUNCH_OFFER,
  MOCK_PUBLIC_PRICING,
} from "@/mocks/handlers/billing";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { LegalDocumentScreen } from "./legal-document-screen";
import { PublicBusinessFooter } from "./public-business-footer";
import { PublicPricingScreen } from "./public-pricing-screen";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
});

afterAll(() => stopServer());

function renderPublic(ui: ReactNode) {
  return render(<QueryClientProvider client={createQueryClient()}>{ui}</QueryClientProvider>);
}

describe("공개 요금 페이지", () => {
  it("공개 승인된 서버 정액과 정원을 그대로 표시하고 기존 추가 인원 요금을 숨긴다", async () => {
    server.use(
      http.get("/api/public/launch-offer", () => HttpResponse.json(MOCK_LAUNCH_OFFER)),
      http.get("/api/public/pricing", () => mockErrors.server()),
    );
    renderPublic(<PublicPricingScreen />);
    const catalog = await screen.findByRole("list", { name: "정액 요금제" });
    expect(within(catalog).getAllByRole("listitem")).toHaveLength(4);
    for (const [name, total, limit] of [
      ["개인", "39,000원", 1],
      ["프로", "59,000원", 3],
      ["비즈니스", "79,000원", 5],
    ] as const) {
      const plan = within(catalog).getByRole("heading", { name }).parentElement as HTMLElement;
      expect(plan.textContent).toContain(`월 ${total}`);
      expect(plan.textContent).toContain(`전체 사용자 ${limit}명까지`);
      expect(plan.textContent).toContain("부가세 포함");
    }
    expect(
      within(catalog).getByRole("link", { name: "도입 문의 연락처" }).getAttribute("href"),
    ).toBe("/pricing#pricing-contact");
    expect(screen.queryByText(/39,900원|추가 1명당/)).toBeNull();
    expect(screen.getByText("신규 요금제 구매를 준비 중입니다.")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /구매하기|지금 결제/ })).toBeNull();
  });

  it("미공개 응답의 상품 데이터는 표시하지 않는다", async () => {
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({ ...MOCK_LAUNCH_OFFER, published: false }),
      ),
    );
    renderPublic(<PublicPricingScreen />);
    expect(
      await screen.findByText("지금 신청할 수 있는 혜택이 있으면 여기에 표시합니다."),
    ).not.toBeNull();
    expect(screen.queryByText(/2027년 3월 31일|3개월 무료/)).toBeNull();
    expect(screen.queryByRole("list", { name: "정액 요금제" })).toBeNull();
  });

  it("purchaseEnabled는 열림 판단에 쓰지 않고 정상 구매 필드가 열리면 준비 중 안내를 숨긴다", async () => {
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({
          ...MOCK_LAUNCH_OFFER,
          published: true,
          purchaseEnabled: true,
          quoteAcceptanceEnabled: false,
        }),
      ),
    );
    const { unmount } = renderPublic(<PublicPricingScreen />);
    expect(await screen.findByText("신규 요금제 구매를 준비 중입니다.")).not.toBeNull();
    unmount();
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({
          ...MOCK_LAUNCH_OFFER,
          published: true,
          purchaseEnabled: false,
          quoteAcceptanceEnabled: true,
        }),
      ),
    );
    renderPublic(<PublicPricingScreen />);
    await screen.findByRole("list", { name: "정액 요금제" });
    expect(screen.queryByText("신규 요금제 구매를 준비 중입니다.")).toBeNull();
    expect(screen.queryByText(/아직 열리지 않았습니다/)).toBeNull();
  });

  it("서버가 공개한 정책의 제목·설명·남은 정원을 그대로 보여 주고 공개 예정 문구는 숨긴다", async () => {
    server.use(
      http.get("/api/public/launch-promotion-policy", () =>
        HttpResponse.json({
          status: "ACTIVE",
          joinedFrom: "2026-12-14",
          joinedThrough: "2027-03-13",
          timeZone: "Asia/Seoul",
          freeCalendarMonths: 3,
          effectiveAt: "2026-12-01T00:00:00Z",
          title: "정식 출시 기념 무료 이용",
          description: "가입한 사무소에 무료 이용 기간을 드립니다.\n카드는 필요하지 않습니다.",
          remainingCapacity: 37,
        }),
      ),
    );
    renderPublic(<PublicPricingScreen />);
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    await within(promotion).findByText("정식 출시 기념 무료 이용");
    expect(promotion.textContent).toContain("가입한 사무소에 무료 이용 기간을 드립니다.");
    expect(promotion.textContent).toContain("현재 남은 혜택 정원은 37곳입니다.");
    expect(promotion.textContent).not.toContain(
      "지금 신청할 수 있는 혜택이 있으면 여기에 표시합니다",
    );
  });

  it("정원이 모두 찼으면 혜택을 약속하는 설명을 숨기고 정원이 찼다고만 알린다", async () => {
    server.use(
      http.get("/api/public/launch-promotion-policy", () =>
        HttpResponse.json({
          status: "ACTIVE",
          title: "정식 출시 기념 무료 이용",
          description: "가입한 사무소에 무료 이용 기간을 드립니다.",
          remainingCapacity: 0,
        }),
      ),
    );
    renderPublic(<PublicPricingScreen />);
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    await within(promotion).findByText("혜택 정원이 모두 찼습니다.");
    expect(promotion.textContent).toContain("정식 출시 기념 무료 이용");
    expect(promotion.textContent).not.toMatch(/무료 이용 기간을 드립니다|남은 혜택 정원은/);
  });

  it("게시된 정액 요금제에서도 정원이 모두 찼으면 기간·무료 혜택 약속 문장을 숨긴다", async () => {
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({ ...MOCK_LAUNCH_OFFER, published: true }),
      ),
      http.get("/api/public/launch-promotion-policy", () =>
        HttpResponse.json({
          status: "ACTIVE",
          title: "정식 출시 기념 무료 이용",
          remainingCapacity: 0,
        }),
      ),
    );
    renderPublic(<PublicPricingScreen />);
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    await within(promotion).findByText("혜택 정원이 모두 찼습니다.");
    expect(promotion.textContent).not.toMatch(/개월 무료 혜택|정상 요금|실제 적용 여부/);
  });

  it("게시된 정액 요금제에서 정원이 남아 있으면 남은 정원만 보여 주고 옛 3개월 무료 문장은 약속하지 않는다", async () => {
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({ ...MOCK_LAUNCH_OFFER, published: true }),
      ),
      http.get("/api/public/launch-promotion-policy", () =>
        HttpResponse.json({ status: "ACTIVE", remainingCapacity: 12 }),
      ),
    );
    renderPublic(<PublicPricingScreen />);
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    await within(promotion).findByText("현재 남은 혜택 정원은 12곳입니다.");
    expect(promotion.textContent).not.toMatch(/3개월 무료 혜택|실제 적용 여부/);
  });

  it("일시 중지·종료된 정책은 정원과 문구를 보여 주지 않는다", async () => {
    server.use(
      http.get("/api/public/launch-promotion-policy", () =>
        HttpResponse.json({
          status: "PAUSED",
          title: "중지된 혜택",
          description: "보이면 안 되는 설명",
          remainingCapacity: 5,
        }),
      ),
    );
    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <PublicPricingScreen />
      </QueryClientProvider>,
    );
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    // 정책 응답이 캐시에 들어온 뒤에 검사해야 상태 가드가 빠진 회귀를 확실히 잡는다.
    await waitFor(() =>
      expect(client.getQueryData(["billing", "public-promotion-policy"])).toBeDefined(),
    );
    expect(promotion.textContent).toContain("지금 신청할 수 있는 혜택이 있으면 여기에 표시합니다");
    expect(promotion.textContent).not.toMatch(/중지된 혜택|보이면 안 되는 설명|남은 혜택 정원/);
  });

  it("서버가 공개 정책 경로를 아직 열지 않았으면(404) 기존 안내를 그대로 보인다", async () => {
    server.use(http.get("/api/public/launch-promotion-policy", () => mockErrors.notFound()));
    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <PublicPricingScreen />
      </QueryClientProvider>,
    );
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    await waitFor(() =>
      expect(client.getQueryState(["billing", "public-promotion-policy"])?.status).toBe("success"),
    );
    expect(client.getQueryData(["billing", "public-promotion-policy"])).toBeNull();
    expect(promotion.textContent).toContain("지금 신청할 수 있는 혜택이 있으면 여기에 표시합니다");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("서버가 예정 없음(NOT_SCHEDULED)으로 답해도 기존 안내를 그대로 보인다", async () => {
    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <PublicPricingScreen />
      </QueryClientProvider>,
    );
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    // 정책 응답이 캐시에 들어온 뒤에 검사해야 상태 가드가 빠진 회귀를 확실히 잡는다.
    await waitFor(() =>
      expect(client.getQueryData(["billing", "public-promotion-policy"])).toMatchObject({
        status: "NOT_SCHEDULED",
      }),
    );
    expect(promotion.textContent).toContain("지금 신청할 수 있는 혜택이 있으면 여기에 표시합니다");
    expect(promotion.textContent).not.toMatch(/남은 혜택 정원/);
  });

  it("공개 정책 경로가 오류여도 요금 안내는 그대로 보인다", async () => {
    server.use(http.get("/api/public/launch-promotion-policy", () => mockErrors.server()));
    renderPublic(<PublicPricingScreen />);
    expect(await screen.findByText("새 요금제 안내")).not.toBeNull();
    const promotion = screen.getByRole("region", { name: "출시 프로모션 안내" });
    expect(promotion.textContent).toContain("지금 신청할 수 있는 혜택이 있으면 여기에 표시합니다");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("불러오는 동안 로딩을 보여준다", () => {
    renderPublic(<PublicPricingScreen />);
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it("새 요금표가 공개되기 전에는 옛 구간 금액과 인원별 예시를 보이지 않는다", async () => {
    renderPublic(<PublicPricingScreen />);
    expect(await screen.findByText("새 요금제 안내")).not.toBeNull();
    expect(screen.queryByText(/39,900원|69,900원|추가 1명당|10,000원|8,000원/)).toBeNull();
    expect(screen.queryByText(/1인|2~4인|5인 이상/)).toBeNull();
    expect(screen.queryByText("인원별 월 금액 예시")).toBeNull();
    expect(screen.queryByText("기존 구독 요금 참고")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText("결제 준비 중")).not.toBeNull();
  });

  it("60일 정책을 신규 가입 혜택으로 표시하지 않고 출시 계획을 안내한다", async () => {
    server.use(
      http.get("/api/public/launch-availability", () =>
        HttpResponse.json({
          memberSignup: false,
          officeAdmission: false,
          customerIntake: false,
          customerEmailVerification: false,
        }),
      ),
    );
    renderPublic(<PublicPricingScreen />);
    expect(await screen.findByText(/현재 실청구 시작 전입니다/)).not.toBeNull();
    expect(screen.getByText("결제 준비 중")).not.toBeNull();
    const promotion = screen.getByRole("region", { name: "출시 프로모션 안내" });
    expect(promotion.textContent).toContain("지금 신청할 수 있는 혜택이 있으면 여기에 표시합니다");
    expect(promotion.textContent).not.toMatch(/2027년 3월 31일|3개월 무료/);
    expect(screen.queryByText(/60일 동안 무료/)).toBeNull();
    expect(screen.getByText("새 요금제 안내")).not.toBeNull();
    expect(screen.getByText("청약철회와 환불")).not.toBeNull();
    expect(screen.getByText("신용카드와 체크카드 자동결제만 지원합니다.")).not.toBeNull();
    expect(screen.getByRole("link", { name: "구독·결제 약관" }).getAttribute("href")).toBe(
      "/legal/subscription-terms",
    );
    expect(screen.getByRole("link", { name: "가입 안내" }).getAttribute("href")).toBe("/signup");
    expect(
      screen.getByText(
        "가입과 사무소 등록에는 카드가 필요하지 않습니다. 카드 등록이나 동의만으로는 결제되지 않고, 첫 결제는 대표가 구독 화면에서 금액을 확인하고 직접 승인해야 진행됩니다.",
      ),
    ).not.toBeNull();
    expect(screen.queryByText(/카드를 등록해도 무료 기간/)).toBeNull();
    expect(screen.getByRole("link", { name: "환불정책" }).getAttribute("href")).toBe(
      "/legal/refund-policy",
    );
    expect(screen.queryByTestId("pricing-image")).toBeNull();
  });

  it("환불 요약은 환불정책의 기준을 그대로 담고 전문 링크로 연결한다", async () => {
    renderPublic(<PublicPricingScreen />);
    const summary = (await screen.findByText(/무료 체험 기간에는 결제가 발생하지 않습니다/))
      .textContent;
    expect(summary).toContain("월 선불 자동결제 구독 서비스");
    expect(summary).toContain(
      "해지를 예약하면 이미 결제한 이용기간이 끝날 때까지 이용할 수 있고 다음 결제부터 청구되지 않으며",
    );
    expect(summary).toContain("이미 결제한 기간은 환불하지 않습니다");
    expect(summary).toContain(
      "사무소를 지금 바로 종료하거나 사무소 인증이 중단된 경우에는 남은 이용기간을 일할 계산하여 환불합니다",
    );
    expect(summary).toContain(
      "사이로의 서비스 장애로 이용하지 못한 경우에는 회사가 장애의 영향을 확인해 정한 금액을 환불하며 이미 결제한 금액을 넘지 않습니다",
    );
    expect(summary).toContain("결제 오류나 중복 결제는 전액 환불합니다");
    expect(summary).not.toContain("해지를 신청하면 다음 결제일부터");
    expect(screen.getByRole("link", { name: "환불정책 전문 보기" }).getAttribute("href")).toBe(
      "/legal/refund-policy",
    );
  });

  it("기존 고정 종료 정책을 신규 무료 기간으로 표시하지 않는다", async () => {
    server.use(
      http.get("/api/public/pricing", () =>
        HttpResponse.json({
          ...MOCK_PUBLIC_PRICING,
          provisionalPrice: false,
          generalTrial: {
            freeEndMode: "FIXED_END",
            durationDays: null,
            fixedFreeEndsAt: "2027-04-01T00:00:00+09:00",
            applicantWindowEndsAt: "2027-03-01T00:00:00+09:00",
          },
        }),
      ),
    );
    renderPublic(<PublicPricingScreen />);
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    expect(promotion.textContent).toContain("지금 신청할 수 있는 혜택이 있으면 여기에 표시합니다");
    expect(promotion.textContent).not.toContain("3개월 무료");
    expect(screen.queryByText(/2027-04-01까지 무료/)).toBeNull();
  });

  it("운영 프로모션 없이도 예정임을 분명히 표시한다", async () => {
    server.use(
      http.get("/api/public/pricing", () =>
        HttpResponse.json({ ...MOCK_PUBLIC_PRICING, generalTrial: null }),
      ),
    );
    renderPublic(<PublicPricingScreen />);
    expect(await screen.findByText("새 요금제 안내")).not.toBeNull();
    expect(screen.getByText("지금 신청할 수 있는 혜택이 있으면 여기에 표시합니다.")).not.toBeNull();
    expect(screen.queryByText("무료 이용 기간")).toBeNull();
    expect(screen.queryByText(/고객지원으로 문의/)).toBeNull();
    expect(screen.queryByText(/무료로 사용합니다/)).toBeNull();
  });

  it("요금표를 불러오지 못하면 결제가 진행되지 않았다고 알리고 다시 시도할 수 있다", async () => {
    server.use(http.get("/api/public/launch-offer", () => mockErrors.server()));
    const user = userEvent.setup();
    renderPublic(<PublicPricingScreen />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "현재 적용 중인 요금표를 불러오지 못했습니다. 결제는 진행되지 않았습니다.",
    );
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("새 요금제 안내")).not.toBeNull();
  });

  it("요금 게시 경로가 없는 서버(404)여도 옛 금액 없이 준비 중 안내를 보인다", async () => {
    server.use(http.get("/api/public/launch-offer", () => mockErrors.notFound()));
    renderPublic(<PublicPricingScreen />);
    expect(await screen.findByText("새 요금제 안내")).not.toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/39,900원|추가 1명당/)).toBeNull();
  });

  it("요청 제한(429)이면 대기 시간을 알린다", async () => {
    server.use(http.get("/api/public/launch-offer", () => mockErrors.rateLimited(90)));
    renderPublic(<PublicPricingScreen />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "1분 30초 뒤에 다시 시도해 주세요.",
    );
  });
});

describe("출시 유료 프로모션 공개 안내", () => {
  const paid = {
    status: "OPEN",
    applicationOpen: true,
    applicationEnabled: true,
    programCode: "LAUNCH_PAID_TEST",
    applicationStartsAt: "2031-03-02T00:00:00+09:00",
    applicationEndsAt: "2031-04-01T00:00:00+09:00",
    firstPaymentDeadlineAt: null,
    firstPaymentDiscountPercent: 40,
    freeMonthsAfterFirstPayment: 2,
    remainingCapacity: null,
    title: null,
    description: null,
    plans: [
      {
        planCode: "PRO",
        displayName: "프로",
        monthlyAmountWon: 61000,
        firstPaymentAmountWon: 36600,
        discountAmountWon: 24400,
        freeMonths: 2,
        freeBenefitAmountWon: 122000,
      },
    ],
  };

  function serveOffer(launchPaidPromotion: unknown) {
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({
          ...MOCK_LAUNCH_OFFER,
          plannedGeneralPromotion: null,
          launchPaidPromotion,
        }),
      ),
    );
  }

  it("서버가 준 할인율·무료 개월·첫 결제액과 신청 기간(마감 전날까지)을 그대로 보인다", async () => {
    serveOffer(paid);
    renderPublic(<PublicPricingScreen />);
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    expect(within(promotion).getByText("첫 결제 40% 할인, 이어서 2개월 무료")).not.toBeNull();
    expect(within(promotion).getByText("신청 가능")).not.toBeNull();
    const plans = within(promotion).getByRole("list", { name: "출시 프로모션 요금제별 금액" });
    expect(plans.textContent).toContain("첫 달 36,600원");
    expect(plans.textContent).toContain("정상 월 61,000원에서 24,400원 할인");
    expect(plans.textContent).toContain("이후 2개월 0원");
    expect(promotion.textContent).toContain("2031년 3월 2일부터 2031년 3월 31일까지");
    expect(promotion.textContent).toContain("별도 가입비는 없습니다");
    expect(promotion.textContent).toContain("신청이나 동의만으로는 결제되지 않습니다");
    expect(promotion.textContent).not.toContain(
      "지금 신청할 수 있는 혜택이 있으면 여기에 표시합니다",
    );
    expect(screen.getByText(/지금은 아래 출시 프로모션으로 시작할 수 있습니다/)).not.toBeNull();
    expect(screen.queryByText("신규 요금제 구매를 준비 중입니다.")).toBeNull();
  });

  const NO_PROMOTION = "지금 신청할 수 있는 혜택이 있으면 여기에 표시합니다.";

  /** 실제 서버처럼 마감 전에만 프로모션을 싣고, 마감 뒤에는 키 자체를 뺀다. */
  function serveUntilDeadline(serverLagMs = 0) {
    const calls = { count: 0, blocked: false };
    server.use(
      http.get("/api/public/launch-offer", () => {
        calls.count += 1;
        if (calls.blocked) return mockErrors.maintenance();
        const open = Date.now() - serverLagMs < Date.parse(paid.applicationEndsAt);
        return HttpResponse.json({
          ...MOCK_LAUNCH_OFFER,
          plannedGeneralPromotion: null,
          ...(open ? { launchPaidPromotion: paid } : {}),
        });
      }),
    );
    return calls;
  }

  async function withClock(iso: string, run: () => Promise<void>) {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(iso);
      await run();
    } finally {
      vi.useRealTimers();
    }
  }

  it("마감 직후 다시 읽지 못해도 끝난 프로모션을 신청 가능으로 두지 않는다", () =>
    withClock("2031-03-31T23:59:30+09:00", async () => {
      const calls = serveUntilDeadline();
      renderPublic(<PublicPricingScreen />);
      expect(await screen.findByText("신청 가능")).not.toBeNull();
      calls.blocked = true;
      await act(() => vi.advanceTimersByTimeAsync(31_000));
      expect(calls.count).toBeGreaterThan(1);
      expect(screen.queryByText("신청 가능")).toBeNull();
      expect(screen.getByText(NO_PROMOTION)).not.toBeNull();
    }));

  it("서버 시계가 늦어 아직 열려 있다고 하면 그대로 보이고, 닫히면 이어서 내린다", () =>
    withClock("2031-03-31T23:59:30+09:00", async () => {
      serveUntilDeadline(20_000);
      renderPublic(<PublicPricingScreen />);
      expect(await screen.findByText("신청 가능")).not.toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(32_000));
      expect(await screen.findByText("신청 가능")).not.toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(31_000));
      expect(await screen.findByText(NO_PROMOTION)).not.toBeNull();
      expect(screen.queryByText("신청 가능")).toBeNull();
    }));

  it("서버가 마감 전에 그린 화면을 마감 뒤에 열면 끝난 프로모션을 보이지 않고 다시 읽는다", () =>
    withClock("2031-04-01T00:00:02+09:00", async () => {
      const calls = serveUntilDeadline();
      const initial = { ...MOCK_LAUNCH_OFFER, plannedGeneralPromotion: null };
      renderPublic(
        <PublicPricingScreen
          initialOffer={PublicLaunchOfferResponseSchema.parse({
            ...initial,
            launchPaidPromotion: paid,
          })}
        />,
      );
      expect(screen.queryByText("신청 가능")).toBeNull();
      await waitFor(() => expect(calls.count).toBe(1));
      expect(await screen.findByText(NO_PROMOTION)).not.toBeNull();
    }));

  it("공개 화면도 마감 정각부터 응답을 기다리는 동안 신청 가능으로 두지 않는다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    try {
      const endsAt = Date.parse(paid.applicationEndsAt);
      vi.setSystemTime(endsAt - 5_000);
      const to = (ms: number) =>
        act(async () => void (await vi.advanceTimersByTimeAsync(ms - Date.now())));
      let gate: Promise<void> | null = null;
      let open = () => {};
      server.use(
        http.get("/api/public/launch-offer", async () => {
          if (gate) await gate;
          const isOpen = Date.now() < endsAt;
          return HttpResponse.json({
            ...MOCK_LAUNCH_OFFER,
            plannedGeneralPromotion: null,
            ...(isOpen ? { launchPaidPromotion: paid } : {}),
          });
        }),
      );
      renderPublic(<PublicPricingScreen />);
      await to(endsAt - 1);
      expect(screen.getByText("신청 가능")).not.toBeNull();
      gate = new Promise((resolve) => (open = resolve));
      await to(endsAt);
      expect(screen.queryByText("신청 가능")).toBeNull();
      await to(endsAt + 5_000);
      expect(screen.queryByText("신청 가능")).toBeNull();
      gate = null;
      open();
      await to(endsAt + 6_000);
      expect(screen.getByText(NO_PROMOTION)).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("마감 전에 서버가 만든 응답이 마감 뒤에 도착해도 신청 가능으로 보이지 않는다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    try {
      const endsAt = Date.parse(paid.applicationEndsAt);
      vi.setSystemTime(endsAt - 1_000);
      const to = (ms: number) =>
        act(async () => void (await vi.advanceTimersByTimeAsync(ms - Date.now())));
      const releases: Array<() => void> = [];
      server.use(
        http.get("/api/public/launch-offer", async () => {
          // 열림 여부는 요청을 받은 때에 정하고, 응답은 시험이 풀어 줄 때 보낸다.
          const isOpen = Date.now() < endsAt;
          await new Promise<void>((resolve) => releases.push(resolve));
          return HttpResponse.json({
            ...MOCK_LAUNCH_OFFER,
            plannedGeneralPromotion: null,
            ...(isOpen ? { launchPaidPromotion: paid } : {}),
          });
        }),
      );
      renderPublic(<PublicPricingScreen />);
      await to(endsAt - 500);
      expect(releases).toHaveLength(1);
      await to(endsAt + 1_000);
      releases[0]?.();
      await to(endsAt + 2_000);
      expect(releases).toHaveLength(2);
      expect(screen.queryByText("신청 가능")).toBeNull();
      releases[1]?.();
      await to(endsAt + 3_000);
      expect(screen.queryByText("신청 가능")).toBeNull();
      expect(screen.getByText(NO_PROMOTION)).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("보조 정책 응답의 프로모션도 마감 뒤 다시 들어오면 새 응답 전까지 보이지 않는다", () =>
    withClock("2031-03-31T23:59:55+09:00", async () => {
      let calls = 0;
      server.use(
        http.get("/api/public/launch-offer", () =>
          HttpResponse.json({ ...MOCK_LAUNCH_OFFER, plannedGeneralPromotion: null }),
        ),
        http.get("/api/public/launch-promotion-policy", () => {
          calls += 1;
          const isOpen = Date.now() < Date.parse(paid.applicationEndsAt);
          return HttpResponse.json({
            status: isOpen ? "ACTIVE" : "ENDED",
            ...(isOpen ? { launchPaidPromotion: paid } : {}),
          });
        }),
      );
      const queryClient = createQueryClient();
      const page = () =>
        render(
          <QueryClientProvider client={queryClient}>
            <PublicPricingScreen />
          </QueryClientProvider>,
        );
      const first = page();
      expect(await screen.findByText(/첫 달 36,600원/)).not.toBeNull();
      first.unmount();
      vi.setSystemTime("2031-04-01T00:00:02+09:00");
      const before = calls;
      page();
      expect(screen.queryByText(/첫 달 36,600원/)).toBeNull();
      await waitFor(() => expect(calls).toBe(before + 1));
      expect(await screen.findByText(NO_PROMOTION)).not.toBeNull();
    }));

  it("마감 직전에 읽은 캐시로 마감 뒤 다시 들어오면 곧바로 다시 읽는다", () =>
    withClock("2031-03-31T23:59:55+09:00", async () => {
      const calls = serveUntilDeadline();
      const queryClient = createQueryClient();
      const page = () =>
        render(
          <QueryClientProvider client={queryClient}>
            <PublicPricingScreen />
          </QueryClientProvider>,
        );
      const first = page();
      expect(await screen.findByText("신청 가능")).not.toBeNull();
      first.unmount();
      vi.setSystemTime("2031-04-01T00:00:02+09:00");
      const before = calls.count;
      page();
      expect(screen.queryByText("신청 가능")).toBeNull();
      await waitFor(() => expect(calls.count).toBe(before + 1));
      expect(await screen.findByText(NO_PROMOTION)).not.toBeNull();
    }));

  it("신청 마감을 넘겨 열어 둔 화면은 새로고침 없이 끝난 프로모션을 내린다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime("2031-03-31T23:59:30+09:00");
      serveUntilDeadline();
      renderPublic(<PublicPricingScreen />);
      const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
      expect(within(promotion).getByText("신청 가능")).not.toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(32_000));
      await screen.findByText(NO_PROMOTION);
      expect(screen.queryByText("신청 가능")).toBeNull();
      expect(screen.queryByText(/첫 달 36,600원/)).toBeNull();
      expect(screen.queryByText(/지금은 아래 출시 프로모션으로 시작할 수 있습니다/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("정책은 진행 중이어도 접수 스위치가 꺼져 있으면 신청할 수 있다고 보이지 않는다", async () => {
    serveOffer({ ...paid, applicationOpen: false, applicationEnabled: false });
    renderPublic(<PublicPricingScreen />);
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    expect(within(promotion).getByText("접수 준비 중")).not.toBeNull();
    expect(within(promotion).queryByText("신청 가능")).toBeNull();
    expect(screen.getByText("신규 요금제 구매를 준비 중입니다.")).not.toBeNull();
  });

  it("초기 도입 모드를 알 수 없으면 승인 사무소 안내를 하지 않고 접수 준비 중으로 둔다", async () => {
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({
          ...MOCK_LAUNCH_OFFER,
          plannedGeneralPromotion: null,
          launchPaidPromotion: { ...paid, applicationOpen: false, applicationEnabled: false },
          limitedIntroduction: { active: true, mode: "SOMETHING_NEW" },
        }),
      ),
    );
    renderPublic(<PublicPricingScreen />);
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    expect(within(promotion).getByText("접수 준비 중")).not.toBeNull();
    expect(within(promotion).queryByText("초기 도입 사무소 대상")).toBeNull();
  });

  it("초기 도입 상태면 일반 접수 준비 중이라고 하지 않고 승인된 사무소만 이용한다고 알린다", async () => {
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({
          ...MOCK_LAUNCH_OFFER,
          plannedGeneralPromotion: null,
          launchPaidPromotion: { ...paid, applicationOpen: false, applicationEnabled: false },
          limitedIntroduction: { active: true, mode: "APPROVED_OFFICES_ONLY" },
        }),
      ),
    );
    renderPublic(<PublicPricingScreen />);
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    expect(within(promotion).getByText("초기 도입 사무소 대상")).not.toBeNull();
    expect(within(promotion).queryByText("접수 준비 중")).toBeNull();
    expect(within(promotion).queryByText("신청 가능")).toBeNull();
    expect(promotion.textContent).toContain("초기 도입 사무소를 대상으로 승인 후 이용");
    expect(screen.getByText("일반 신규 구매는 아직 열리지 않았습니다.")).not.toBeNull();
    expect(screen.queryByText("신규 요금제 구매를 준비 중입니다.")).toBeNull();
  });

  it("초기 도입 상태여도 일반 신청이 열려 있으면 신청 가능으로 보인다", async () => {
    server.use(
      http.get("/api/public/launch-offer", () =>
        HttpResponse.json({
          ...MOCK_LAUNCH_OFFER,
          plannedGeneralPromotion: null,
          launchPaidPromotion: paid,
          limitedIntroduction: { active: true, mode: "APPROVED_OFFICES_ONLY" },
        }),
      ),
    );
    renderPublic(<PublicPricingScreen />);
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    expect(within(promotion).getByText("신청 가능")).not.toBeNull();
    expect(within(promotion).queryByText("초기 도입 사무소 대상")).toBeNull();
  });

  it("프로모션 요약이 첫 결제 승인을 이미 알리면 하단 안내는 그 문장만 빼고 카드 등록 고지는 유지한다", async () => {
    serveOffer(paid);
    renderPublic(<PublicPricingScreen />);
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    expect(
      screen.getByText(
        "가입과 사무소 등록에는 카드가 필요하지 않습니다. 카드 등록이나 동의만으로는 결제되지 않습니다.",
      ),
    ).not.toBeNull();
    // 요약에 있는 '첫 결제는 대표가 승인해야 진행' 문장은 한 번만 보인다.
    expect(
      screen.getAllByText(/첫 결제는 대표가 구독 화면에서 금액을 확인하고 직접 승인/),
    ).toHaveLength(1);
    expect(promotion.textContent).toContain("첫 결제는 대표가 구독 화면에서 금액을 확인하고");
    expect(screen.queryByText(/카드 등록이나 동의만으로는 결제되지 않고/)).toBeNull();
  });

  it("정원이 찬 프로모션은 결제 안내를 하지 않으므로 하단 안내를 전부 보인다", async () => {
    serveOffer({ ...paid, status: "FULL", applicationOpen: false, remainingCapacity: 0 });
    renderPublic(<PublicPricingScreen />);
    await screen.findByRole("region", { name: "출시 프로모션 안내" });
    expect(screen.getByText(/카드 등록이나 동의만으로는 결제되지 않고/)).not.toBeNull();
  });

  it("승인된 6개 금액은 공급가액과 부가세를 나누어 보이고 그 밖의 금액은 부가세 포함만 보인다", async () => {
    serveOffer({
      ...paid,
      plans: [
        {
          planCode: "PRO",
          displayName: "프로",
          monthlyAmountWon: 59000,
          firstPaymentAmountWon: 29500,
          discountAmountWon: 29500,
          freeMonths: 2,
          freeBenefitAmountWon: 118000,
        },
        {
          planCode: "PERSONAL",
          displayName: "시험",
          monthlyAmountWon: 61000,
          firstPaymentAmountWon: 36600,
          discountAmountWon: 24400,
          freeMonths: 2,
          freeBenefitAmountWon: 122000,
        },
      ],
    });
    renderPublic(<PublicPricingScreen />);
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    const plans = within(promotion).getByRole("list", { name: "출시 프로모션 요금제별 금액" });
    expect(plans.textContent).toContain("공급가액 26,818원 + 부가세 2,682원");
    expect(plans.textContent).toContain("공급가액 53,636원 + 부가세 5,364원");
    expect(plans.textContent).not.toContain("36,600원 (");
  });

  it("정원이 찼으면 금액과 혜택 약속 없이 마감만 알린다", async () => {
    serveOffer({ ...paid, status: "FULL", applicationOpen: false, remainingCapacity: 0 });
    renderPublic(<PublicPricingScreen />);
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    expect(within(promotion).getByText("출시 프로모션 정원이 모두 찼습니다.")).not.toBeNull();
    expect(promotion.textContent).not.toMatch(/36,600원|무료 기간에는|할인, 이어서/);
  });

  it("블록 모양이 어긋나면 블록만 버리고 요금표와 안전한 안내를 그대로 보인다", async () => {
    serveOffer({ ...paid, status: "SOMETHING_NEW" });
    renderPublic(<PublicPricingScreen />);
    expect(await screen.findByRole("list", { name: "정액 요금제" })).not.toBeNull();
    const promotion = screen.getByRole("region", { name: "출시 프로모션 안내" });
    expect(promotion.textContent).toContain("지금 신청할 수 있는 혜택이 있으면 여기에 표시합니다");
    expect(promotion.textContent).not.toContain("36,600원");
  });

  it("요금표가 미공개여도 공개 정책 요약에 실린 프로모션은 보인다", async () => {
    server.use(
      http.get("/api/public/launch-promotion-policy", () =>
        HttpResponse.json({
          status: "NOT_SCHEDULED",
          launchPaidPromotion: { ...paid, status: "SCHEDULED", applicationOpen: false },
        }),
      ),
    );
    renderPublic(<PublicPricingScreen />);
    const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
    expect(await within(promotion).findByText("신청 예정")).not.toBeNull();
    expect(promotion.textContent).toContain("신청 기간이 시작되면");
  });
});

describe("게시된 표준 요금표", () => {
  it("모의 요금표는 게시된 표준 요금표 시드와 같은 버전과 금액이다", () => {
    expect(MOCK_PUBLIC_PRICING.priceVersion).toBe("2026-STANDARD");
    expect(MOCK_PUBLIC_PRICING.effectiveAt).toBe("2026-11-01T00:00:00+09:00");
    const [solo, team, large] = MOCK_PUBLIC_PRICING.plans;
    expect(solo?.baseAmount).toBe(39900);
    expect(team?.baseAmount).toBe(39900);
    expect(team?.perSeatAmount).toBe(10000);
    expect(large?.perSeatAmount).toBe(8000);
  });

  it("예시 금액은 구간식으로 계산한 값과 같다", () => {
    const expected = Array.from({ length: 10 }, (_, index) => {
      const members = index + 1;
      if (members === 1) return 39900;
      if (members <= 4) return 39900 + (members - 1) * 10000;
      return 69900 + (members - 4) * 8000;
    });
    expect(MOCK_PUBLIC_PRICING.examples.map((item) => item.monthlyAmount)).toEqual(expected);
  });
});

describe("공개 사업자 정보 하단", () => {
  it("게시된 회사 정보를 보여주고 신고번호가 비어 있으면 그 줄을 숨긴다", async () => {
    server.use(http.get("/api/public/company-info", () => HttpResponse.json(MOCK_COMPANY_INFO)));
    renderPublic(<PublicBusinessFooter />);
    const info = await screen.findByTestId("business-info");
    expect(within(info).getByText("사이로(SAIRO)")).not.toBeNull();
    expect(within(info).getByText("김태환")).not.toBeNull();
    expect(within(info).getByText("사업자등록번호")).not.toBeNull();
    expect(within(info).getByText("전화번호")).not.toBeNull();
    expect(within(info).queryByText("통신판매업 신고번호")).toBeNull();
    expect(screen.getByRole("link", { name: "환불정책" }).getAttribute("href")).toBe(
      "/legal/refund-policy",
    );
    expect(screen.getByRole("link", { name: "고객문의" }).getAttribute("href")).toBe("/support");
  });

  it("서버가 값이 없는 항목을 생략해도 있는 항목은 보여준다", async () => {
    server.use(
      http.get("/api/public/company-info", () =>
        HttpResponse.json({
          ...EMPTY_COMPANY_INFO,
          businessName: "사이로(SAIRO)",
          representativeName: "김태환",
          businessNumber: "704-16-02872",
          address: "경기도 고양시 덕양구 백양로 51, 902호 A-5(화정동, 네이버타운)",
        }),
      ),
    );
    renderPublic(<PublicBusinessFooter />);
    const info = await screen.findByTestId("business-info");
    expect(within(info).getByText("704-16-02872")).not.toBeNull();
    expect(within(info).queryByText("전화번호")).toBeNull();
    expect(within(info).queryByText("이메일")).toBeNull();
    expect(within(info).queryByText("통신판매업 신고번호")).toBeNull();
    expect(screen.getByRole("link", { name: "이용약관" }).getAttribute("href")).toBe(
      "/legal/terms",
    );
  });

  it("통신판매업 신고번호가 있으면 줄을 보여준다", async () => {
    server.use(
      http.get("/api/public/company-info", () =>
        HttpResponse.json({ ...MOCK_COMPANY_INFO, ecommerceNotice: "2026-서울-0000" }),
      ),
    );
    renderPublic(<PublicBusinessFooter />);
    expect(await screen.findByText("2026-서울-0000")).not.toBeNull();
  });

  it("게시된 회사 정보가 없으면 링크 줄만 보여준다", async () => {
    renderPublic(<PublicBusinessFooter />);
    expect(await screen.findByRole("link", { name: "이용약관" })).not.toBeNull();
    expect(screen.queryByTestId("business-info")).toBeNull();
    expect(screen.getByRole("link", { name: "개인정보처리방침" }).getAttribute("href")).toBe(
      "/legal/privacy",
    );
  });
});

describe("약관과 환불정책 페이지", () => {
  it("광고 동의 문서에서 현재 내 정보 설정 이름과 이동 경로를 안내한다", () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <LegalDocumentScreen slug="marketing" />
      </QueryClientProvider>,
    );
    const settings = screen.getByRole("link", { name: "내 정보" });
    expect(settings.getAttribute("href")).toBe("/account");
    expect(settings.parentElement?.textContent).toContain("이메일 광고성 정보 수신");
    expect(screen.getByText(/이메일로 공지·혜택 안내 받기/)).not.toBeNull();
  });

  it("이용약관 1.2 시행 연기 중에는 현행 1.1만 현재 판으로 안내하고 이전 판의 시행일을 유지한다", () => {
    const postponed =
      "이용약관 1.2의 시행을 연기합니다. 시행 일정은 필요한 확인을 마친 뒤 다시 안내하며, 그때까지 현행 이용약관 1.1이 계속 적용됩니다.";
    const asOf = Date.parse("2026-12-15T19:30:00+09:00");
    const renderTerms = (previousVersion?: string) =>
      render(
        <QueryClientProvider client={createQueryClient()}>
          <LegalDocumentScreen
            slug="terms"
            previousVersion={previousVersion}
            asOf={asOf}
            activeVersion="1.1"
          />
        </QueryClientProvider>,
      );

    const current = renderTerms("1.1");
    expect(current.container.textContent).toContain(
      `이 문서는 현재 시행 중인 버전 1.1입니다. ${postponed}`,
    );
    expect(screen.getByText("시행 버전 1.1 / 시행일 2026년 12월 1일")).not.toBeNull();
    expect(screen.getByText("이 약관은 2026년 12월 1일부터 시행합니다.")).not.toBeNull();
    expect(current.container.textContent).not.toMatch(/추후 안내할 날|시행 확인 대기|시행 예정/);
    cleanup();

    const old = renderTerms("1.0");
    expect(old.container.textContent).toContain("이 문서는 시행 버전 1.0입니다.");
    expect(old.container.textContent).not.toContain("현재 시행 중인 버전 1.0");
    expect(screen.getByText("시행 버전 1.0 / 시행일 2026년 11월 10일")).not.toBeNull();
    cleanup();

    const revision = renderTerms();
    expect(revision.container.textContent).toContain(postponed);
    expect(screen.getByText("시행 버전 1.2 / 시행일 추후 안내할 날")).not.toBeNull();
    expect(revision.container.textContent).not.toMatch(/2026년 12월 15일|시행 확인 대기/);
  });

  it("이용약관 조항과 목차를 보여준다", () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <LegalDocumentScreen
          slug="terms"
          previousVersion="1.1"
          activeVersion="1.1"
          asOf={Date.parse("2026-12-13T12:00:00+09:00")}
        />
      </QueryClientProvider>,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "이용약관 (시행 버전 1.1)" }),
    ).not.toBeNull();
    expect(screen.getByRole("heading", { name: "제1조 (목적)" })).not.toBeNull();
    expect(screen.getByRole("heading", { name: "제23조 (준거법과 관할)" })).not.toBeNull();
    const toc = screen.getByRole("navigation", { name: "이용약관 (시행 버전 1.1) 목차" });
    expect(within(toc).getAllByRole("link").length).toBeGreaterThanOrEqual(23);
    expect(screen.getByText(/버전 1\.1.*현재 시행 중.*지금 보는 문서/)).not.toBeNull();
    const previous = screen.getByRole("link", { name: "버전 1.0" });
    expect(previous.getAttribute("href")).toBe("/legal/previous/terms/1.0");
  });

  it("환불정책은 환불 기준을 보여주고 초안 표기를 노출하지 않는다", () => {
    const { container } = render(
      <QueryClientProvider client={createQueryClient()}>
        <LegalDocumentScreen slug="refund-policy" />
      </QueryClientProvider>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "환불정책" })).not.toBeNull();
    expect(screen.getByRole("heading", { name: "2. 환불 대상과 금액" })).not.toBeNull();
    expect(container.textContent).not.toMatch(/변호사|초안|내부 기준안/);
  });

  it("개인정보처리방침 조항을 보여준다", () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <LegalDocumentScreen slug="privacy" />
      </QueryClientProvider>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "개인정보처리방침" })).not.toBeNull();
    expect(
      screen.getByRole("heading", { name: /제7조 \(개인정보 처리업무의 위탁\)/ }),
    ).not.toBeNull();
  });
});

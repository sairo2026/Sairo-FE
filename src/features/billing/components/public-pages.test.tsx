// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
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
      await screen.findByText("출시 혜택의 상세 조건은 공개되는 대로 안내합니다."),
    ).not.toBeNull();
    expect(screen.queryByText(/2027년 3월 31일|3개월 무료/)).toBeNull();
    expect(screen.queryByRole("list", { name: "정액 요금제" })).toBeNull();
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
    expect(promotion.textContent).not.toContain("공개되는 대로 안내합니다");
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

  it("게시된 정액 요금제에서 정원이 남아 있으면 기간·무료 혜택 문장과 남은 정원을 함께 보여 준다", async () => {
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
    expect(promotion.textContent).toMatch(/3개월 무료 혜택/);
    expect(promotion.textContent).toMatch(/실제 적용 여부/);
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
    expect(promotion.textContent).toContain("공개되는 대로 안내합니다");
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
    expect(promotion.textContent).toContain("공개되는 대로 안내합니다");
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
    expect(promotion.textContent).toContain("공개되는 대로 안내합니다");
    expect(promotion.textContent).not.toMatch(/남은 혜택 정원/);
  });

  it("공개 정책 경로가 오류여도 요금표는 그대로 보인다", async () => {
    server.use(http.get("/api/public/launch-promotion-policy", () => mockErrors.server()));
    renderPublic(<PublicPricingScreen />);
    expect(await screen.findByText("요금 구간 안내")).not.toBeNull();
    const promotion = screen.getByRole("region", { name: "출시 프로모션 안내" });
    expect(promotion.textContent).toContain("공개되는 대로 안내합니다");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("불러오는 동안 로딩을 보여준다", () => {
    renderPublic(<PublicPricingScreen />);
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it("확정 구간식과 부가세 포함 표시, 1명부터 10명까지 예시를 보여준다", async () => {
    renderPublic(<PublicPricingScreen />);
    expect(await screen.findByRole("heading", { name: "사무소 단위 월 구독 요금" })).not.toBeNull();
    expect(screen.getByText("1인")).not.toBeNull();
    expect(screen.getByText("2~4인")).not.toBeNull();
    expect(screen.getByText("5인 이상")).not.toBeNull();
    expect(screen.queryByText("기업")).toBeNull();
    expect(screen.queryByText(/별도 견적|도입 문의/)).toBeNull();
    expect(screen.getByText(/월 39,900원 \(부가세 포함\)/)).not.toBeNull();
    expect(screen.getByText(/월 39,900원\(1명 포함\), 추가 1명당 10,000원/)).not.toBeNull();
    expect(screen.getByText(/월 69,900원\(4명 포함\), 추가 1명당 8,000원/)).not.toBeNull();
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(11);
    expect(within(table).getByText("117,900원")).not.toBeNull();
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
    expect(promotion.textContent).toContain("상세 조건은 공개되는 대로 안내합니다");
    expect(promotion.textContent).not.toMatch(/2027년 3월 31일|3개월 무료/);
    expect(screen.queryByText(/60일 동안 무료/)).toBeNull();
    expect(screen.getByText("요금 구간 안내")).not.toBeNull();
    expect(screen.getByText(/모든 구간의 기능은 같습니다/)).not.toBeNull();
    expect(screen.getByText("청약철회와 환불")).not.toBeNull();
    expect(screen.getByText("신용카드와 체크카드 자동결제만 지원합니다.")).not.toBeNull();
    expect(screen.getByRole("link", { name: "구독·결제 약관" }).getAttribute("href")).toBe(
      "/legal/subscription-terms",
    );
    expect(screen.getByRole("link", { name: "가입 안내" }).getAttribute("href")).toBe("/signup");
    expect(
      screen.getByText(
        "무료로 시작할 때 카드 등록은 필요하지 않습니다. 유료 이용에 동의하기 전에는 결제되지 않으며, 동의한 뒤의 결제 시점은 구독 화면에서 안내합니다.",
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
    expect(promotion.textContent).toContain("상세 조건은 공개되는 대로 안내합니다");
    expect(promotion.textContent).not.toContain("3개월 무료");
    expect(screen.queryByText(/2027-04-01까지 무료/)).toBeNull();
    expect(screen.queryByText(/현재 실청구 시작 전입니다/)).toBeNull();
  });

  it("운영 프로모션 없이도 예정임을 분명히 표시한다", async () => {
    server.use(
      http.get("/api/public/pricing", () =>
        HttpResponse.json({ ...MOCK_PUBLIC_PRICING, generalTrial: null }),
      ),
    );
    renderPublic(<PublicPricingScreen />);
    expect(await screen.findByText("요금 구간 안내")).not.toBeNull();
    expect(screen.getByText("출시 혜택의 상세 조건은 공개되는 대로 안내합니다.")).not.toBeNull();
    expect(screen.queryByText("무료 이용 기간")).toBeNull();
    expect(screen.queryByText(/고객지원으로 문의/)).toBeNull();
    expect(screen.queryByText(/무료로 사용합니다/)).toBeNull();
  });

  it("요금표를 불러오지 못하면 결제가 진행되지 않았다고 알리고 다시 시도할 수 있다", async () => {
    server.use(http.get("/api/public/pricing", () => mockErrors.server()));
    const user = userEvent.setup();
    renderPublic(<PublicPricingScreen />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "현재 적용 중인 요금표를 불러오지 못했습니다. 결제는 진행되지 않았습니다.",
    );
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("1인")).not.toBeNull();
  });

  it("요금표가 게시되지 않았으면 같은 오류 안내를 보여준다", async () => {
    server.use(
      http.get("/api/public/pricing", () =>
        HttpResponse.json(
          { code: "PRICE_SCHEDULE_NOT_PUBLISHED", message: "없음", traceId: "t" },
          { status: 404 },
        ),
      ),
    );
    renderPublic(<PublicPricingScreen />);
    expect((await screen.findByRole("alert")).textContent).toContain("결제는 진행되지 않았습니다.");
  });

  it("요청 제한(429)이면 대기 시간을 알린다", async () => {
    server.use(http.get("/api/public/pricing", () => mockErrors.rateLimited(90)));
    renderPublic(<PublicPricingScreen />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "1분 30초 뒤에 다시 시도해 주세요.",
    );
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

  it("로그인 없이 서버가 게시한 요금표 구간과 금액을 그대로 보여준다", async () => {
    server.use(
      http.get("/api/public/pricing", () =>
        HttpResponse.json({
          ...MOCK_PUBLIC_PRICING,
          plans: MOCK_PUBLIC_PRICING.plans.map((plan) =>
            plan.planCode === "SOLO" ? { ...plan, baseAmount: 41900 } : plan,
          ),
        }),
      ),
    );
    renderPublic(<PublicPricingScreen />);
    expect(await screen.findByText(/월 41,900원 \(부가세 포함\)/)).not.toBeNull();
    expect(screen.queryByText(/월 39,900원 \(부가세 포함\)/)).toBeNull();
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

  it("이용약관 조항과 목차를 보여준다", () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <LegalDocumentScreen slug="terms" />
      </QueryClientProvider>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "이용약관" })).not.toBeNull();
    expect(screen.getByRole("heading", { name: "제1조 (목적)" })).not.toBeNull();
    expect(screen.getByRole("heading", { name: "제23조 (준거법과 관할)" })).not.toBeNull();
    const toc = screen.getByRole("navigation", { name: "이용약관 목차" });
    expect(within(toc).getAllByRole("link").length).toBeGreaterThanOrEqual(23);
    expect(screen.getByText("시행 버전 1.1 / 시행일 2026년 12월 1일")).not.toBeNull();
    const previous = screen.getByRole("link", { name: "다른 버전 1.0 보기" });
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

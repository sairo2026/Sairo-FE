// @vitest-environment jsdom
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import OfficeStartPage from "@/app/office/start/page";
import { renderWithQuery } from "@/features/auth/components/test-utils";
import { resetMockAuthState, setMockAuthContext } from "@/mocks/handlers/auth";
import { launchAvailabilityFixture } from "@/mocks/handlers";
import { server, startMockServer } from "@/mocks/server";
import { accessContext } from "@/shared/testing/office-render";
import SignupEmailPage from "./email/page";
import SignupKakaoPage from "./kakao/page";
import SignupPage from "./page";

const navigation = vi.hoisted(() => ({ pathname: "/signup", push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => navigation.pathname,
}));

let stopServer: () => void;

beforeAll(() => {
  vi.stubEnv("NEXT_PUBLIC_API_MOCKING", "enabled");
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockAuthState();
  navigation.pathname = "/signup";
});

afterAll(() => {
  stopServer();
  vi.unstubAllEnvs();
});

it("가입 접수가 닫히면 기존 로그인과 출시 혜택 예정 안내를 제공한다", async () => {
  setMockAuthContext(null);
  server.use(
    http.get("/api/public/launch-availability", () =>
      HttpResponse.json({
        ...launchAvailabilityFixture,
        memberSignup: false,
        officeAdmission: false,
      }),
    ),
    http.get("/api/public/launch-offer", () =>
      HttpResponse.json({
        published: true,
        plans: [],
        businessMaxAvailableForInquiry: true,
        quoteAcceptanceEnabled: false,
        purchaseEnabled: false,
        plannedGeneralPromotion: {
          joinedFrom: "2026-12-07",
          joinedThrough: "2027-03-31",
          timeZone: "Asia/Seoul",
          freeCalendarMonths: 3,
        },
      }),
    ),
  );
  renderWithQuery(<SignupPage />);

  expect(
    await screen.findByText(/출시 혜택의 상세 조건은 공개되는 대로 안내합니다/),
  ).not.toBeNull();
  expect(screen.queryByText(/3개월 무료/)).toBeNull();
  expect(screen.queryByText(/2027년 3월 31일/)).toBeNull();
  expect(screen.getByRole("link", { name: "요금 자세히 보기" }).getAttribute("href")).toBe(
    "/pricing",
  );
  expect(screen.getByRole("link", { name: "기존 계정으로 로그인" }).getAttribute("href")).toBe(
    "/login",
  );
  expect(screen.queryByRole("link", { name: "이메일로 회원가입하기" })).toBeNull();
  expect(screen.queryByRole("link", { name: "카카오로 시작하기" })).toBeNull();
  expect(screen.getAllByRole("main")).toHaveLength(1);
});

it("신규 접수 상태를 조회하지 못해도 오류 안내를 유지하고 사용자가 요청할 때만 다시 확인한다", async () => {
  setMockAuthContext(null);
  let requests = 0;
  server.use(
    http.get("/api/public/launch-availability", () => {
      requests += 1;
      return requests === 1
        ? HttpResponse.json({}, { status: 404 })
        : HttpResponse.json(launchAvailabilityFixture);
    }),
  );
  renderWithQuery(<SignupPage />);

  expect(await screen.findByText(/이용 가능 범위를 확인하지 못했습니다/)).not.toBeNull();
  expect(screen.getByText(/출시 혜택의 상세 조건은 공개되는 대로/)).not.toBeNull();
  expect(screen.queryByRole("link", { name: "이메일로 회원가입하기" })).toBeNull();
  expect(requests).toBe(1);

  await userEvent.click(screen.getByRole("button", { name: "다시 확인" }));
  expect(await screen.findByRole("link", { name: "이메일로 회원가입하기" })).not.toBeNull();
  expect(requests).toBe(2);
});

it.each([
  [SignupEmailPage, "기본 가입 정보 입력"],
  [SignupKakaoPage, "카카오 회원가입"],
])("가입 폼 %s에는 요금 상세 대신 요금 안내 링크 한 줄만 둔다", async (Page, title) => {
  renderWithQuery(<Page />);

  expect(await screen.findByRole("heading", { name: title })).not.toBeNull();
  expect(screen.getByRole("link", { name: "요금 안내" }).getAttribute("href")).toBe("/pricing");
  expect(screen.queryByText(/출시 혜택|3개월 무료|첫 결제/)).toBeNull();
});

it("가입 첫 화면에는 요금제와 프로모션 상세를 싣지 않는다", async () => {
  setMockAuthContext(null);
  renderWithQuery(<SignupPage />);

  expect(await screen.findByRole("link", { name: "이메일로 회원가입하기" })).not.toBeNull();
  expect(screen.getByRole("link", { name: "요금 안내" }).getAttribute("href")).toBe("/pricing");
  expect(screen.queryByText("사무소 요금과 출시 혜택")).toBeNull();
  expect(screen.queryByText(/출시 프로모션|3개월 무료|월 요금과 요금제별/)).toBeNull();
});

it("사무소 선택 화면은 요금제 목록 대신 요금 안내 링크만 보인다", async () => {
  navigation.pathname = "/office/start";
  setMockAuthContext(accessContext());
  server.use(
    http.get("/api/public/launch-offer", () =>
      HttpResponse.json({
        published: true,
        plans: [
          {
            planCode: "PRO",
            displayName: "시험용 정액제",
            priceRevision: 1,
            memberLimit: 4,
            monthlyAmountWon: 43210,
            vatIncluded: true,
          },
        ],
        businessMaxAvailableForInquiry: false,
        quoteAcceptanceEnabled: false,
        purchaseEnabled: false,
        plannedGeneralPromotion: null,
      }),
    ),
  );
  renderWithQuery(<OfficeStartPage />);

  expect(await screen.findByRole("link", { name: "요금 안내" })).not.toBeNull();
  expect(screen.queryByText("월 요금과 요금제별 이용 인원 보기")).toBeNull();
  expect(screen.queryByText(/시험용 정액제|43,210원/)).toBeNull();
  expect(screen.getByRole("button", { name: "다음" })).toHaveProperty("disabled", true);
  expect(screen.queryByRole("button", { name: /구매|결제/ })).toBeNull();
});

it("요금제 요청이 실패해도 사무소 등록 선택을 유지한다", async () => {
  navigation.pathname = "/office/start";
  setMockAuthContext(accessContext());
  server.use(http.get("/api/public/launch-offer", () => HttpResponse.json({}, { status: 500 })));
  renderWithQuery(<OfficeStartPage />);

  expect(await screen.findByRole("radio", { name: /새 사무소 생성/ })).toHaveProperty(
    "disabled",
    false,
  );
  expect(screen.queryByText(/요금제를 불러오지 못했습니다/)).toBeNull();
  expect(screen.queryByText(/2027년 3월 31일|3개월 무료/)).toBeNull();
});

const paidPromotion = {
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
  plans: [
    {
      planCode: "PRO",
      displayName: "프로",
      monthlyAmountWon: 59000,
      firstPaymentAmountWon: 29500,
      discountAmountWon: 29500,
      freeMonths: 3,
      freeBenefitAmountWon: 177000,
    },
  ],
};

function serveClosedSignup(options: {
  officeAdmission: boolean;
  paid: Record<string, unknown> | null;
  limitedIntroduction?: { active: boolean; mode: string };
}) {
  server.use(
    http.get("/api/public/launch-availability", () =>
      HttpResponse.json({
        ...launchAvailabilityFixture,
        memberSignup: false,
        officeAdmission: options.officeAdmission,
      }),
    ),
    http.get("/api/public/launch-promotion-policy", () =>
      HttpResponse.json({
        status: "ACTIVE",
        ...(options.paid ? { launchPaidPromotion: options.paid } : {}),
      }),
    ),
    http.get("/api/public/launch-offer", () =>
      HttpResponse.json({
        published: true,
        plans: [],
        businessMaxAvailableForInquiry: true,
        quoteAcceptanceEnabled: false,
        purchaseEnabled: false,
        plannedGeneralPromotion: null,
        ...(options.limitedIntroduction
          ? { limitedIntroduction: options.limitedIntroduction }
          : {}),
      }),
    ),
  );
}

it("가입이 닫힌 화면은 접수 정책이 열려 있어도 신청 가능이라고 보이지 않는다", async () => {
  setMockAuthContext(null);
  serveClosedSignup({ officeAdmission: true, paid: paidPromotion });
  renderWithQuery(<SignupPage />);

  const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
  expect(await within(promotion).findByText("접수 준비 중")).not.toBeNull();
  expect(within(promotion).queryByText("신청 가능")).toBeNull();
  expect(promotion.textContent).toContain("첫 결제 50% 할인, 이어서 3개월 무료");
  expect(promotion.textContent).toContain("지금은 신청 접수를 안내하지 않습니다");
  expect(screen.queryByRole("link", { name: "이메일로 회원가입하기" })).toBeNull();
});

it("사무소 접수가 닫힌 가입 화면에서 승인된 사무소 전용 상태를 접수 준비 중이라고 하지 않는다", async () => {
  setMockAuthContext(null);
  serveClosedSignup({
    officeAdmission: false,
    paid: { ...paidPromotion, applicationOpen: false, applicationEnabled: false },
    limitedIntroduction: { active: true, mode: "APPROVED_OFFICES_ONLY" },
  });
  renderWithQuery(<SignupPage />);

  const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
  expect(await within(promotion).findByText("초기 도입 사무소 대상")).not.toBeNull();
  expect(within(promotion).queryByText("접수 준비 중")).toBeNull();
  expect(within(promotion).queryByText("신청 가능")).toBeNull();
  expect(promotion.textContent).toContain("초기 도입 사무소를 대상으로 승인 후 이용");
});

it("승인된 사무소 전용 상태가 아니면 닫힌 화면에서 접수 준비 중으로 보인다", async () => {
  setMockAuthContext(null);
  serveClosedSignup({
    officeAdmission: false,
    paid: { ...paidPromotion, applicationOpen: false, applicationEnabled: false },
  });
  renderWithQuery(<SignupPage />);

  const promotion = await screen.findByRole("region", { name: "출시 프로모션 안내" });
  expect(await within(promotion).findByText("접수 준비 중")).not.toBeNull();
  expect(within(promotion).queryByText("초기 도입 사무소 대상")).toBeNull();
  expect(within(promotion).queryByText("신청 가능")).toBeNull();
});

it("사무소 등록 화면의 안내는 신청이 열려 있다고 말하지 않고 확인 위치만 알린다", async () => {
  navigation.pathname = "/office/start";
  setMockAuthContext(accessContext());
  renderWithQuery(<OfficeStartPage />);

  expect(await screen.findByRole("link", { name: "요금 안내" })).not.toBeNull();
  expect(
    screen.getByText(
      /요금과 출시 혜택의 신청 가능 여부는 사무소 등록 후 구독·결제 화면에서 확인할 수 있습니다/,
    ),
  ).not.toBeNull();
  expect(screen.queryByText(/확인하고 신청합니다/)).toBeNull();
});

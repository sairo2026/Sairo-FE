import { QueryClientProvider } from "@tanstack/react-query";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MOCK_COMPANY_INFO,
  MOCK_LAUNCH_OFFER,
  MOCK_PUBLIC_PRICING,
} from "@/mocks/handlers/billing";
import { createQueryClient } from "@/shared/api/query-client";
import { loadPublicCompanyInfo, loadPublicPricing } from "@/shared/lib/server-public-data";
import { PricingSummaryServer } from "./pricing-summary.server";
import { PublicBusinessFooterServer } from "./public-business-footer.server";
import { PublicPricingScreenServer } from "./public-pricing-screen.server";

const request = vi.hoisted(() => ({ userAgent: "Mozilla/5.0" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "user-agent": request.userAgent }),
}));

function stubFetch(handler: (url: string) => Response | Promise<Response>) {
  const fetchMock = vi.fn((url: string) => Promise.resolve(handler(url)));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function backendResponse(url: string): Response {
  if (url.endsWith("/api/public/company-info")) return Response.json(MOCK_COMPANY_INFO);
  if (url.endsWith("/api/public/pricing")) return Response.json(MOCK_PUBLIC_PRICING);
  if (url.endsWith("/api/public/launch-offer"))
    return Response.json({
      published: false,
      plans: [],
      businessMaxAvailableForInquiry: false,
      quoteAcceptanceEnabled: false,
      purchaseEnabled: false,
      plannedGeneralPromotion: null,
    });
  return new Response(null, { status: 404 });
}

async function renderFirstHtml(element: Promise<React.ReactElement>): Promise<string> {
  return renderToString(
    <QueryClientProvider client={createQueryClient()}>{await element}</QueryClientProvider>,
  );
}

afterEach(() => {
  request.userAgent = "Mozilla/5.0";
  vi.unstubAllGlobals();
});

describe("서버에서 가져오는 공개 정보", () => {
  it("공개 API 응답을 검증해 돌려주고 60초마다 다시 가져온다", async () => {
    const fetchMock = stubFetch(backendResponse);
    expect(await loadPublicCompanyInfo()).toEqual(MOCK_COMPANY_INFO);
    expect(await loadPublicPricing()).toEqual(MOCK_PUBLIC_PRICING);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit & { next: object }];
    expect(init.next).toEqual({ revalidate: 60 });
  });

  it("오류 응답, 형식 불일치, 네트워크 실패는 값 없음으로 처리한다", async () => {
    stubFetch(() => new Response(null, { status: 503 }));
    expect(await loadPublicCompanyInfo()).toBeUndefined();
    stubFetch(() => Response.json({ unexpected: true }));
    expect(await loadPublicPricing()).toBeUndefined();
    stubFetch(() => Promise.reject(new Error("connect ECONNREFUSED")));
    expect(await loadPublicCompanyInfo()).toBeUndefined();
  });
});

describe("첫 HTML에 담기는 공개 정보", () => {
  it("하단 사업자 정보가 서버 응답 HTML에 들어 있다", async () => {
    stubFetch(backendResponse);
    const html = await renderFirstHtml(PublicBusinessFooterServer());
    expect(html).toContain('data-testid="business-info"');
    expect(html).toContain(MOCK_COMPANY_INFO.businessName);
    expect(html).toContain(MOCK_COMPANY_INFO.businessNumber ?? "");
    expect(html).toContain(MOCK_COMPANY_INFO.contactPhone ?? "");
  });

  it("랜딩 요금 요약과 요금 페이지의 요금표가 서버 응답 HTML에 들어 있다", async () => {
    stubFetch(backendResponse);
    const summary = await renderFirstHtml(PricingSummaryServer());
    const screen = await renderFirstHtml(PublicPricingScreenServer());
    expect(summary).toContain("지금 신청할 수 있는 혜택이 있으면 여기에 표시합니다.");
    expect(summary).not.toContain("가입일로부터 3개월 무료");
    expect(summary).not.toContain("39,900원");
    expect(summary).not.toContain("요금표를 불러오는 중입니다");
    expect(screen).not.toContain("요금표를 불러오는 중입니다");
    expect(screen).toContain("새 요금제 안내");
    expect(screen).not.toContain("39,900원");
    expect(screen).not.toContain("기존 구독 요금 참고");
  });

  it("공개 승인된 정액제와 적용 대상은 처음 HTML에도 서버 응답대로 들어 있다", async () => {
    const fetchMock = stubFetch((url) =>
      url.endsWith("/api/public/launch-offer")
        ? Response.json(MOCK_LAUNCH_OFFER)
        : backendResponse(url),
    );
    const summary = await renderFirstHtml(PricingSummaryServer());
    const screen = await renderFirstHtml(PublicPricingScreenServer());
    for (const html of [summary, screen]) {
      expect(html).toContain("39,000원");
      expect(html).not.toContain("2027년 3월 31일");
      expect(html).not.toContain("3개월 무료");
      expect(html).not.toContain("39,900원");
    }
    const call = fetchMock.mock.calls.find(([url]) => url.endsWith("/api/public/launch-offer"));
    expect((call as unknown as [string, RequestInit])[1].cache).toBe("no-store");
  });

  it("앱이 연 요금 페이지는 처음 HTML부터 금액과 가입 단추 없이 구독 안내만 담는다", async () => {
    stubFetch((url) =>
      url.endsWith("/api/public/launch-offer")
        ? Response.json(MOCK_LAUNCH_OFFER)
        : backendResponse(url),
    );
    request.userAgent = "Mozilla/5.0 (Linux; Android 15; wv) SairoApp/1.0.0 (android; shell/1)";
    const html = await renderFirstHtml(PublicPricingScreenServer());
    expect(html).toContain("앱에서는 새 구독을 신청할 수 없습니다.");
    expect(html).not.toContain("39,000원");
    expect(html).not.toContain('href="/signup"');
  });

  it("요금 페이지 본문의 문의 안내도 푸터 없이 서버 응답 HTML에 문의 이메일이 들어 있다", async () => {
    // 본문과 푸터가 같은 회사 정보 쿼리를 쓰므로 둘 다 서버 값으로 시작해야 하이드레이션 오류가 나지 않는다.
    stubFetch(backendResponse);
    const html = await renderFirstHtml(PublicPricingScreenServer());
    expect(MOCK_COMPANY_INFO.supportEmail).toBeTruthy();
    expect(html).toContain(MOCK_COMPANY_INFO.supportEmail as string);
  });

  it("서버 조회가 실패하면 현재처럼 불러오는 중 상태로 시작해 클라이언트가 이어받는다", async () => {
    stubFetch(() => new Response(null, { status: 503 }));
    const footer = await renderFirstHtml(PublicBusinessFooterServer());
    const summary = await renderFirstHtml(PricingSummaryServer());
    expect(footer).not.toContain('data-testid="business-info"');
    expect(footer).toContain("이용약관");
    expect(summary).toContain("요금표를 불러오는 중입니다");
  });
});

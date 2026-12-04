// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { billingKeys } from "../hooks/billing-queries";
import { SeatPlanPreview, UserSeatCapacity } from "./user-seat-capacity";

const endpoint = "/api/subscriptions/seat-capacity";
const legacy = {
  contractStatus: "LEGACY",
  planCode: null,
  occupiedSeats: 2,
  remainingSeats: null,
  memberLimit: null,
  monthlyAmountWon: null,
  activatedAt: null,
  expiresAt: null,
};
let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.unstubAllEnvs();
});
afterAll(() => stop());

describe("사무소 사용자 정원", () => {
  it("이전 서버의 404에서는 정원 카드와 오류를 표시하지 않습니다", async () => {
    server.use(
      http.get(endpoint, () => HttpResponse.json({ code: "RESOURCE_NOT_FOUND" }, { status: 404 })),
    );
    const { queryClient } = renderOffice(<UserSeatCapacity />);
    await waitFor(() =>
      expect(queryClient.getQueryState(billingKeys.seatCapacity)?.status).toBe("error"),
    );
    expect(screen.queryByText("서비스 사용자 정원")).toBeNull();
    expect(screen.queryByText("사용자 정원을 확인하지 못했습니다.")).toBeNull();
  });

  it("경과 계약에는 서버의 전체 이용자 수만 표시하고 상한을 단정하지 않는다", async () => {
    server.use(http.get(endpoint, () => HttpResponse.json(legacy)));
    renderOffice(<UserSeatCapacity />);
    expect(await screen.findByText("현재 이용 중인 사용자 2명")).not.toBeNull();
    expect(screen.queryByText("최대 정원")).toBeNull();
  });

  it("개인 계약이 포화되면 서버의 정원과 추가 승인 불가 이유를 표시한다", async () => {
    server.use(
      http.get(endpoint, () =>
        HttpResponse.json({
          ...legacy,
          contractStatus: "ACTIVE",
          planCode: "PERSONAL",
          occupiedSeats: 1,
          memberLimit: 1,
          remainingSeats: 0,
          monthlyAmountWon: 39000,
        }),
      ),
    );
    renderOffice(<UserSeatCapacity />);
    expect(await screen.findByText(/남은 정원이 없어 새 사용자를 승인하거나/)).not.toBeNull();
    expect(screen.getByText("개인")).not.toBeNull();
    expect(screen.getByText("0명")).not.toBeNull();
    expect(screen.getByRole("link", { name: "정원 변경 문의" }).getAttribute("href")).toBe(
      "/support/new",
    );
  });

  it("승인 전에는 가격을 게시하지 않고 설정한 검증 화면에서만 서버의 네 가지 준비 요금제를 표시한다", async () => {
    let requests = 0;
    server.use(
      http.get("/api/billing/seat-plan-preview", () => {
        requests += 1;
        return HttpResponse.json([
          {
            code: "PERSONAL",
            displayName: "개인",
            memberLimit: 1,
            monthlyAmountWon: 39000,
            availableForPurchase: false,
          },
          {
            code: "PRO",
            displayName: "프로",
            memberLimit: 3,
            monthlyAmountWon: 59000,
            availableForPurchase: false,
          },
          {
            code: "BUSINESS",
            displayName: "비즈니스",
            memberLimit: 5,
            monthlyAmountWon: 79000,
            availableForPurchase: false,
          },
          {
            code: "BUSINESS_MAX",
            displayName: "비즈니스 맥스",
            memberLimit: null,
            monthlyAmountWon: null,
            availableForPurchase: false,
          },
        ]);
      }),
    );
    vi.stubEnv("NEXT_PUBLIC_SEAT_PLAN_PREVIEW", "false");
    const closed = renderOffice(<SeatPlanPreview />);
    expect(screen.queryByText("비즈니스 맥스")).toBeNull();
    expect(requests).toBe(0);
    closed.unmount();
    vi.stubEnv("NEXT_PUBLIC_SEAT_PLAN_PREVIEW", "true");
    renderOffice(<SeatPlanPreview />);
    expect(await screen.findByText("비즈니스 맥스")).not.toBeNull();
    expect(screen.getByText(/최대 1명.*39,000원/)).not.toBeNull();
    expect(screen.getByText(/최대 3명.*59,000원/)).not.toBeNull();
    expect(screen.getByText(/최대 5명.*79,000원/)).not.toBeNull();
    expect(screen.getByText("본사와 별도 협의")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /구매/ })).toBeNull();
  });
});

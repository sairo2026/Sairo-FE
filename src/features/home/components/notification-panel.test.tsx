// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { resetBillingState } from "@/mocks/handlers/billing";
import {
  buildMockNotification,
  getMockWorkState,
  resetMockWorkState,
  setMockWorkState,
} from "@/mocks/handlers/work";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { NotificationPanel } from "./notification-panel";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/home",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockWorkState();
  resetBillingState();
});

afterAll(() => stopServer());

// 무료 종료 시각은 실제 현재 시각과 비교하므로 날짜를 고정하지 않고 오늘 기준으로 만든다.
const inDays = (days: number) => new Date(new Date().getTime() + days * 86_400_000).toISOString();

describe("알림 패널", () => {
  it("대표의 카드 미등록 안내를 홈 본문 대신 알림 패널에 보여준다", async () => {
    renderOffice(<NotificationPanel onClose={vi.fn()} onNavigate={vi.fn()} />, { role: "OWNER" });
    const panel = await screen.findByRole("dialog", { name: "알림" });
    expect(
      (await within(panel).findByRole("link", { name: "카드 등록 안내" })).getAttribute("href"),
    ).toBe("/billing/card-guide");
    cleanup();
    renderOffice(<NotificationPanel onClose={vi.fn()} onNavigate={vi.fn()} />, { role: "AGENT" });
    expect(screen.queryByRole("link", { name: "카드 등록 안내" })).toBeNull();
  });

  describe("무료 이용 사무소의 카드 안내", () => {
    const issuedTrial = {
      planCode: "PRO",
      memberLimit: 3,
      monthlyAmountWon: 59000,
      startsAt: "2026-12-14T10:00:00+09:00",
      endsAt: inDays(90),
      status: "ACTIVE",
    };

    async function openedPanel() {
      const { queryClient } = renderOffice(
        <NotificationPanel onClose={vi.fn()} onNavigate={vi.fn()} />,
        { role: "OWNER" },
      );
      const panel = await screen.findByRole("dialog", { name: "알림" });
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      return panel;
    }

    it("발급된 무료 이용권이 있으면 카드 등록을 안내하지 않는다", async () => {
      server.use(
        http.get("/api/subscriptions/launch-promotion", () =>
          HttpResponse.json({
            eligibility: null,
            currentTrialEndsAt: null,
            application: { enabled: true, canApply: false, issuedTrial },
          }),
        ),
      );
      const panel = await openedPanel();
      expect(within(panel).queryByRole("link", { name: "카드 등록 안내" })).toBeNull();
    });

    it("진행 중인 무료 프로모션 이용권이 있으면 카드 등록을 안내하지 않는다", async () => {
      server.use(
        http.get("/api/billing/promotion-periods/current", () =>
          HttpResponse.json({
            campaignName: "출시 프로모션",
            campaignCode: "LAUNCH",
            startsAt: "2026-12-14T10:00:00+09:00",
            freeEndsAt: inDays(90),
            nextFreeRenewalAt: null,
            conversionStatus: "CONFIRMATION_REQUIRED",
            potentialPaidAmount: null,
          }),
        ),
      );
      const panel = await openedPanel();
      expect(within(panel).queryByRole("link", { name: "카드 등록 안내" })).toBeNull();
    });

    it.each([
      ["전환 대기로 끝난 이용권", { status: "CONVERSION_PENDING", endsAt: inDays(90) }],
      ["취소된 이용권", { status: "REVOKED", endsAt: inDays(90) }],
      ["종료 시각이 지난 이용권", { status: "ACTIVE", endsAt: "2026-12-01T10:00:00+09:00" }],
    ])("%s은 무료 이용으로 보지 않고 카드 등록을 안내한다", async (_name, ended) => {
      server.use(
        http.get("/api/subscriptions/launch-promotion", () =>
          HttpResponse.json({
            eligibility: null,
            currentTrialEndsAt: null,
            application: {
              enabled: true,
              canApply: false,
              issuedTrial: { ...issuedTrial, ...ended },
            },
          }),
        ),
      );
      renderOffice(<NotificationPanel onClose={vi.fn()} onNavigate={vi.fn()} />, {
        role: "OWNER",
      });
      const panel = await screen.findByRole("dialog", { name: "알림" });
      expect(await within(panel).findByRole("link", { name: "카드 등록 안내" })).not.toBeNull();
    });

    it("무료 프로모션이 전환 대기로 끝났으면 카드 등록을 안내한다", async () => {
      server.use(
        http.get("/api/billing/promotion-periods/current", () =>
          HttpResponse.json({
            campaignName: "출시 프로모션",
            campaignCode: "LAUNCH",
            startsAt: "2026-12-14T10:00:00+09:00",
            freeEndsAt: inDays(90),
            nextFreeRenewalAt: null,
            conversionStatus: "CONVERSION_PENDING",
            potentialPaidAmount: 59000,
          }),
        ),
      );
      renderOffice(<NotificationPanel onClose={vi.fn()} onNavigate={vi.fn()} />, {
        role: "OWNER",
      });
      const panel = await screen.findByRole("dialog", { name: "알림" });
      expect(await within(panel).findByRole("link", { name: "카드 등록 안내" })).not.toBeNull();
    });

    // 두 조회가 각각 따로 무료 이용으로 판정되는지 확인하려고 한쪽만 확인 필요 상태로 준다.
    it.each([
      ["무료 프로모션 이용권", "grant"],
      ["발급된 무료 이용권", "issued"],
    ])(
      "서버 대사를 기다리는 확인 필요 상태의 %s만 있어도 무료 기간이 계속되므로 카드 등록을 안내하지 않는다",
      async (_name, only) => {
        const reconciling = only === "grant" ? "RECONCILIATION_REQUIRED" : "CONFIRMATION_REQUIRED";
        server.use(
          http.get("/api/billing/promotion-periods/current", () =>
            only === "grant"
              ? HttpResponse.json({
                  campaignName: "출시 프로모션",
                  campaignCode: "LAUNCH",
                  startsAt: "2026-12-14T10:00:00+09:00",
                  freeEndsAt: inDays(90),
                  nextFreeRenewalAt: null,
                  conversionStatus: reconciling,
                  potentialPaidAmount: null,
                })
              : HttpResponse.json(null),
          ),
          http.get("/api/subscriptions/launch-promotion", () =>
            HttpResponse.json({
              eligibility: null,
              currentTrialEndsAt: null,
              application:
                only === "issued"
                  ? {
                      enabled: true,
                      canApply: false,
                      issuedTrial: { ...issuedTrial, status: "RECONCILIATION_REQUIRED" },
                    }
                  : { enabled: true, canApply: false, issuedTrial: null },
            }),
          ),
        );
        const panel = await openedPanel();
        expect(within(panel).queryByRole("link", { name: "카드 등록 안내" })).toBeNull();
      },
    );

    it("무료 이용 여부를 확인하지 못하면 이전처럼 카드 등록을 안내한다", async () => {
      server.use(http.get("/api/subscriptions/launch-promotion", () => HttpResponse.error()));
      renderOffice(<NotificationPanel onClose={vi.fn()} onNavigate={vi.fn()} />, {
        role: "OWNER",
      });
      const panel = await screen.findByRole("dialog", { name: "알림" });
      expect(await within(panel).findByRole("link", { name: "카드 등록 안내" })).not.toBeNull();
    });
  });

  it("이동할 화면이 없는 읽지 않은 알림은 눌러서 읽음 처리한다", async () => {
    setMockWorkState({
      notifications: [
        buildMockNotification({
          notificationId: 7,
          type: "NOTICE",
          message: "공지입니다.",
          targetType: "NONE",
          targetId: null,
        }),
      ],
    });
    const user = userEvent.setup();
    renderOffice(<NotificationPanel onClose={vi.fn()} onNavigate={vi.fn()} />, { role: "OWNER" });
    const panel = await screen.findByRole("dialog", { name: "알림" });
    await user.click(await within(panel).findByRole("button", { name: "공지입니다. 읽음 처리" }));
    await waitFor(() => expect(getMockWorkState().notifications[0]?.read).toBe(true));
    await waitFor(() =>
      expect(within(panel).queryByRole("button", { name: "공지입니다. 읽음 처리" })).toBeNull(),
    );
  });

  it("이미 읽은 알림은 누를 수 있는 항목으로 만들지 않는다", async () => {
    setMockWorkState({
      notifications: [
        buildMockNotification({
          notificationId: 8,
          type: "NOTICE",
          message: "읽은 공지입니다.",
          targetType: "NONE",
          targetId: null,
          read: true,
        }),
      ],
    });
    renderOffice(<NotificationPanel onClose={vi.fn()} onNavigate={vi.fn()} />, { role: "OWNER" });
    const panel = await screen.findByRole("dialog", { name: "알림" });
    expect(await within(panel).findByText("읽은 공지입니다.")).not.toBeNull();
    expect(within(panel).queryByRole("button", { name: /읽음 처리/ })).toBeNull();
  });
});

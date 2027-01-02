// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { server, startMockServer } from "@/mocks/server";
import {
  parseNotificationId,
  rememberNotification,
  takePendingNotification,
} from "../model/pending-notification";
import { NotificationOpenScreen } from "./notification-open-screen";

const replace = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ replace, push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/notifications/open",
}));

function renderWithQuery(ui: ReactNode) {
  return render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
}

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
beforeEach(() => {
  replace.mockClear();
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => stopServer());

const OPENED = {
  notificationId: 5,
  available: true,
  reason: null,
  type: "CONTRACT_EXPIRY",
  targetType: "CONTRACT",
  targetId: 45,
};

function answer(body: object | (() => Response)) {
  const opened: string[] = [];
  server.use(
    http.post("/api/me/notifications/:id/open", ({ params }) => {
      opened.push(String(params.id));
      return typeof body === "function" ? body() : HttpResponse.json(body);
    }),
  );
  return opened;
}

describe("휴대전화 알림 열기", () => {
  it.each([
    [{}, "/contracts/45"],
    [{ type: "OWNER_TRANSFER", targetType: "NONE", targetId: null }, "/members/owner-transfer"],
    [{ type: "EXPORT_SCHEDULE", targetType: "NONE", targetId: null }, "/notifications"],
    [{ type: "NEW_KIND", targetType: "NEW_TARGET", targetId: 3 }, "/notifications"],
  ])("서버가 알려 준 대상 %o의 화면으로 한 번 옮긴다", async (change, path) => {
    const opened = answer({ ...OPENED, ...change });
    renderWithQuery(<NotificationOpenScreen notificationId={5} />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith(path));
    expect(opened).toEqual(["5"]);
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["OTHER_OFFICE", /다른 사무소에서 받은 알림/],
    ["UNAVAILABLE", /볼 수 있는 권한이 바뀌었을 수/],
  ])("%s이면 옮기지 않고 까닭과 알림함을 보인다", async (reason, text) => {
    answer({ ...OPENED, available: false, reason, type: null, targetType: "NONE", targetId: null });
    renderWithQuery(<NotificationOpenScreen notificationId={5} />);
    expect(await screen.findByText(text)).not.toBeNull();
    expect(screen.getByRole("link", { name: "알림함 보기" }).getAttribute("href")).toBe(
      "/notifications",
    );
    expect(replace).not.toHaveBeenCalled();
  });

  it("남의 알림이거나 없는 알림이면 찾을 수 없다고만 알린다", async () => {
    answer(() => mockErrors.notFound());
    renderWithQuery(<NotificationOpenScreen notificationId={5} />);
    expect(await screen.findByText(/알림을 찾을 수 없습니다/)).not.toBeNull();
    expect(replace).not.toHaveBeenCalled();
    expect(takePendingNotification()).toBeNull();
  });

  it("로그인이 필요하면 로그인 뒤 이어 열 번호만 남긴다", async () => {
    answer(() => mockErrors.unauthenticated());
    renderWithQuery(<NotificationOpenScreen notificationId={5} />);
    await waitFor(() =>
      expect(window.sessionStorage.getItem("sairo.notification.pending")).not.toBeNull(),
    );
    expect(replace).not.toHaveBeenCalled();
    expect(takePendingNotification()).toBe(5);
    expect(takePendingNotification()).toBeNull();
  });

  it("서버 오류이면 그 자리에서 다시 시도할 수 있다", async () => {
    answer(() => mockErrors.server());
    const user = userEvent.setup();
    renderWithQuery(<NotificationOpenScreen notificationId={5} />);
    const retry = await screen.findByRole("button", { name: /다시/ });
    answer(OPENED);
    await user.click(retry);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/contracts/45"));
  });

  it("번호가 없으면 서버를 부르지 않고 알림함으로 간다", async () => {
    const opened = answer(OPENED);
    renderWithQuery(<NotificationOpenScreen notificationId={null} />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/notifications"));
    expect(opened).toEqual([]);
  });

  it("주소의 번호는 양의 정수만 받고, 남긴 번호는 30분이 지나면 버린다", () => {
    for (const bad of [undefined, "", "0", "-1", "1e3", "5/../x", "99999999999999999"])
      expect(parseNotificationId(bad)).toBeNull();
    expect(parseNotificationId(["12", "13"])).toBe(12);
    rememberNotification(12);
    expect(takePendingNotification(new Date().getTime() + 31 * 60_000)).toBeNull();
  });
});

// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import {
  readTrustedDeviceHint,
  writeTrustedDeviceHint,
} from "../trusted-device/trusted-device-api";
import { OpsSessionProvider } from "../model/ops-session";
import type { OpsSession } from "../model/ops-session";
import { OpsConsoleShell } from "./ops-console-shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/ops",
  useSearchParams: () => new URLSearchParams(),
}));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => stopServer());

function renderShell(session: Partial<OpsSession>) {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <OpsSessionProvider
        value={{ operatorId: 1, name: "운영 김사이", roles: ["OPS"], ...session }}
      >
        <OpsConsoleShell>
          <p>본문</p>
        </OpsConsoleShell>
      </OpsSessionProvider>
    </QueryClientProvider>,
  );
}

describe("운영 콘솔 로그아웃과 신뢰 기기 표시", () => {
  it("로그아웃하면 이 브라우저의 신뢰 기기 표시를 지운다", async () => {
    server.use(http.post("/api/ops/auth/logout", () => new HttpResponse(null, { status: 204 })));
    writeTrustedDeviceHint(1);
    renderShell({ trustedDeviceEnabled: true });
    const [logoutButton] = screen.getAllByRole("button", { name: "로그아웃" });
    if (!logoutButton) throw new Error("로그아웃 버튼이 없습니다");
    fireEvent.click(logoutButton);
    await waitFor(() => expect(readTrustedDeviceHint()).toBeNull());
  });
});

describe("운영 콘솔 메뉴의 내 보안", () => {
  it("신뢰 기기 기능이 켜져 있으면 보인다", () => {
    renderShell({ trustedDeviceEnabled: true });
    expect(screen.getAllByRole("link", { name: "내 보안" }).length).toBeGreaterThan(0);
  });

  it("꺼져 있거나 표시가 없으면 숨긴다", () => {
    renderShell({ trustedDeviceEnabled: false });
    expect(screen.queryAllByRole("link", { name: "내 보안" })).toHaveLength(0);
    cleanup();
    renderShell({});
    expect(screen.queryAllByRole("link", { name: "내 보안" })).toHaveLength(0);
    expect(screen.getAllByRole("link", { name: "원문 접근" }).length).toBeGreaterThan(0);
  });
});

// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/shared/api/query-client";
import { OpsSessionProvider } from "../model/ops-session";
import type { OpsSession } from "../model/ops-session";
import { OpsConsoleShell } from "./ops-console-shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/ops",
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(cleanup);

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

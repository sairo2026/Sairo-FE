// @vitest-environment jsdom
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import { forgetConfirmedSessionPrincipalInTab } from "@/shared/session/session-principal";
import { trackHistoryReplace, visitTestUrl } from "@/shared/testing/navigation-search";
import { renderOffice } from "@/shared/testing/office-render";
import { CustomerListRoute } from "./customer-list-route";

vi.mock("next/navigation", async () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/customers",
  useSearchParams: (await import("@/shared/testing/navigation-search")).useTestSearchParams,
}));

type Body = { criteria: { keyword?: string; role?: string }; page?: number; cursor?: string };
let bodies: Body[] = [];
let stopServer: () => void;
let stopTracking: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});
beforeEach(() => {
  bodies = [];
  visitTestUrl("/customers");
  stopTracking = trackHistoryReplace();
  server.use(
    http.post("/api/customers/slice", async ({ request }) => {
      const body = (await request.json()) as Body;
      bodies.push(body);
      const item = {
        customerId: 1,
        name: "합성고객",
        phone: null,
        isCorporation: false,
        roles: [],
        createdAt: "2026-11-10T09:00:00+09:00",
        updatedAt: "2026-11-10T09:00:00+09:00",
        version: 1,
        officeId: 12,
      };
      return HttpResponse.json({
        items: [item],
        page: body.page ?? 0,
        size: 25,
        hasNext: true,
        hasPrevious: (body.page ?? 0) > 0,
        nextCursor: "next",
        prevCursor: null,
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  stopTracking();
  server.resetHandlers();
});
afterAll(() => stopServer());

describe("고객 목록 뒤로 가기", () => {
  it("자동 검색한 이름과 쪽을 되살리되 이름은 주소에 남기지 않고, 계정이 바뀌면 지운다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerListRoute />, { role: "AGENT" });
    await screen.findByRole("link", { name: "합성고객" });
    await user.selectOptions(screen.getByLabelText("역할"), "OWNER");
    await user.type(screen.getByRole("searchbox"), "김수");
    await waitFor(() =>
      expect(bodies.at(-1)).toMatchObject({
        criteria: { keyword: "김수", role: "OWNER" },
        page: 0,
      }),
    );
    await screen.findByRole("link", { name: "합성고객" });
    await user.click(screen.getByRole("button", { name: "다음" }));
    await waitFor(() => expect(bodies.at(-1)?.page).toBe(1));
    expect(new URLSearchParams(window.location.search).get("page")).toBe("2");
    expect(decodeURIComponent(window.location.href)).not.toContain("김수");

    // 상세로 갔다가 같은 주소로 돌아온 경우
    cleanup();
    bodies = [];
    renderOffice(<CustomerListRoute />, { role: "AGENT" });
    await waitFor(() =>
      expect(bodies[0]).toMatchObject({ criteria: { keyword: "김수", role: "OWNER" }, page: 1 }),
    );
    expect(screen.getByRole("searchbox")).toHaveProperty("value", "김수");

    act(() => forgetConfirmedSessionPrincipalInTab("member"));
    expect(screen.getByRole("searchbox")).toHaveProperty("value", "");
    await waitFor(() => expect(bodies.at(-1)?.criteria.keyword).toBeUndefined());
  });
});

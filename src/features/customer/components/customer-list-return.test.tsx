// @vitest-environment jsdom
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import {
  confirmSessionPrincipalInTab,
  forgetConfirmedSessionPrincipalInTab,
  resetConfirmedSessionPrincipalsForTest,
} from "@/shared/session/session-principal";
import {
  testUrlSearchText,
  trackHistoryReplace,
  visitTestUrl,
} from "@/shared/testing/navigation-search";
import { renderOffice } from "@/shared/testing/office-render";
import { CustomerListRoute } from "./customer-list-route";

vi.mock("next/navigation", async () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/customers",
  useSearchParams: (await import("@/shared/testing/navigation-search")).useTestSearchParams,
}));

type Body = {
  criteria: { keyword?: string; role?: string };
  page?: number;
  cursor?: string;
  edge?: string;
};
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
  confirmSessionPrincipalInTab("member", { userId: 7, officeId: 12 });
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
  resetConfirmedSessionPrincipalsForTest();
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
    expect(testUrlSearchText()).not.toContain("김수");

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

  it("다른 계정으로 로그인해 돌아오면 이전 계정의 역할 조건과 쪽으로 조회하지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerListRoute />, { role: "AGENT" });
    await screen.findByRole("link", { name: "합성고객" });
    await user.selectOptions(screen.getByLabelText("역할"), "OWNER");
    await waitFor(() => expect(bodies.at(-1)?.criteria.role).toBe("OWNER"));
    await screen.findByRole("link", { name: "합성고객" });
    await user.click(screen.getByRole("button", { name: "다음" }));
    await waitFor(() => expect(bodies.at(-1)?.page).toBe(1));

    cleanup();
    bodies = [];
    forgetConfirmedSessionPrincipalInTab("member");
    confirmSessionPrincipalInTab("member", { userId: 8, officeId: 12 });
    renderOffice(<CustomerListRoute />, { role: "AGENT" });
    await screen.findByRole("link", { name: "합성고객" });
    expect(bodies).toEqual([{ criteria: {}, size: 25, page: 0 }]);
    expect(screen.getByLabelText("역할")).toHaveProperty("value", "");
    expect(window.location.search).toBe("");
  });

  it("계정을 확인하지 못해도 조건과 쪽은 바꿀 수 있고, 상세에 갔다 오면 처음 상태로 연다", async () => {
    resetConfirmedSessionPrincipalsForTest();
    const user = userEvent.setup();
    renderOffice(<CustomerListRoute />, { role: "AGENT" });
    await screen.findByRole("link", { name: "합성고객" });
    await user.selectOptions(screen.getByLabelText("역할"), "OWNER");
    await waitFor(() => expect(bodies.at(-1)?.criteria.role).toBe("OWNER"));
    await user.type(screen.getByRole("searchbox"), "김수");
    await waitFor(() =>
      expect(bodies.at(-1)?.criteria).toMatchObject({ keyword: "김수", role: "OWNER" }),
    );
    await screen.findByRole("link", { name: "합성고객" });
    await user.click(screen.getByRole("button", { name: "다음" }));
    await waitFor(() =>
      expect(bodies.at(-1)).toMatchObject({
        criteria: { keyword: "김수", role: "OWNER" },
        page: 1,
      }),
    );
    expect(screen.getByRole("searchbox")).toHaveProperty("value", "김수");
    expect(new URLSearchParams(window.location.search).get("page")).toBe("2");

    cleanup();
    bodies = [];
    renderOffice(<CustomerListRoute />, { role: "AGENT" });
    await screen.findByRole("link", { name: "합성고객" });
    expect(bodies).toEqual([{ criteria: {}, size: 25, page: 0 }]);
    expect(window.location.search).toBe("");
  });

  it("cursor로 옮긴 쪽을 되살리되 cursor는 주소에 남기지 않고, 메뉴로 오면 첫 쪽부터 연다", async () => {
    // 1만 명이 넘는 사무소라야 쪽 번호 대신 끝으로 이동과 cursor를 쓴다.
    server.use(
      http.post("/api/customers/count", () =>
        HttpResponse.json({ totalElements: 10_000, capped: true, cappedAt: 10_000 }),
      ),
      http.post("/api/customers/slice", async ({ request }) => {
        const body = (await request.json()) as Body;
        bodies.push(body);
        const name = body.edge ? "끝쪽고객" : body.cursor ? "앞쪽고객" : "첫쪽고객";
        return HttpResponse.json({
          items: [
            {
              customerId: 1,
              name,
              phone: null,
              isCorporation: false,
              roles: [],
              createdAt: "2026-11-10T09:00:00+09:00",
              updatedAt: "2026-11-10T09:00:00+09:00",
              version: 1,
              officeId: 12,
            },
          ],
          page: body.page ?? 0,
          size: 25,
          hasNext: !body.edge,
          hasPrevious: Boolean(body.edge ?? body.cursor),
          nextCursor: body.edge ? null : "다음 위치",
          prevCursor: body.edge ? "이전 위치" : null,
        });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerListRoute />, { role: "AGENT" });
    await screen.findByRole("link", { name: "첫쪽고객" });
    await user.click(await screen.findByRole("button", { name: "끝으로" }));
    await screen.findByRole("link", { name: "끝쪽고객" });
    await user.click(screen.getByRole("button", { name: "이전" }));
    await screen.findByRole("link", { name: "앞쪽고객" });
    expect(bodies.at(-1)?.cursor).toBe("이전 위치");
    expect(testUrlSearchText()).not.toContain("위치");

    cleanup();
    bodies = [];
    renderOffice(<CustomerListRoute />, { role: "AGENT" });
    expect(await screen.findByRole("link", { name: "앞쪽고객" })).not.toBeNull();
    expect(bodies).toEqual([{ criteria: {}, size: 25, cursor: "이전 위치" }]);
    expect(screen.getByRole("button", { name: "끝에서 1쪽 앞 (현재 쪽)" })).not.toBeNull();

    act(() => visitTestUrl("/customers"));
    expect(await screen.findByRole("link", { name: "첫쪽고객" })).not.toBeNull();
    expect(bodies.at(-1)).toEqual({ criteria: {}, size: 25, page: 0 });
  });
});

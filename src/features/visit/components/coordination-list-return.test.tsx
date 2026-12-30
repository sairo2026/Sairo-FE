// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import { http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import {
  confirmSessionPrincipalInTab,
  forgetConfirmedSessionPrincipalInTab,
  resetConfirmedSessionPrincipalsForTest,
} from "@/shared/session/session-principal";
import { trackHistoryReplace, visitTestUrl } from "@/shared/testing/navigation-search";
import { renderOffice } from "@/shared/testing/office-render";
import { CoordinationListRoute } from "./coordination-list-route";

vi.mock("next/navigation", async () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/coordinations",
  useSearchParams: (await import("@/shared/testing/navigation-search")).useTestSearchParams,
}));

let searches: URLSearchParams[] = [];
let stopServer: () => void;
let stopTracking: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});
beforeEach(() => {
  searches = [];
  visitTestUrl("/coordinations?customerId=301&status=COORDINATABLE");
  stopTracking = trackHistoryReplace();
  server.use(
    http.get("/api/visit-coordinations", ({ request }) => {
      searches.push(new URL(request.url).searchParams);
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

async function openAs(userId: number) {
  cleanup();
  searches = [];
  forgetConfirmedSessionPrincipalInTab("member");
  confirmSessionPrincipalInTab("member", { userId, officeId: 12 });
  renderOffice(<CoordinationListRoute />, { role: "AGENT" });
  await screen.findByRole("heading", { level: 1 });
  await waitFor(() => expect(searches.length).toBeGreaterThan(0));
}

it("다른 계정이 남긴 주소로 돌아오면 고객 번호와 상태를 모두 버리고 조회한다", async () => {
  await openAs(7);
  expect(searches[0]?.get("customerId")).toBe("301");
  await openAs(7);
  expect(searches.map((search) => search.get("customerId"))).not.toContain(null);

  await openAs(8);
  for (const search of searches) {
    expect(search.get("customerId")).toBeNull();
    expect(search.get("status")).toBeNull();
  }
  expect(window.location.search).toBe("");
});

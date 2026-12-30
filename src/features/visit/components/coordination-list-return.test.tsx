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

/** userId가 null이면 내 정보 조회가 끝나지 않아 계정을 확인하지 못한 상태다. */
async function openAs(userId: number | null) {
  cleanup();
  searches = [];
  forgetConfirmedSessionPrincipalInTab("member");
  if (userId !== null) confirmSessionPrincipalInTab("member", { userId, officeId: 12 });
  renderOffice(<CoordinationListRoute />, { role: "AGENT" });
  await screen.findByRole("heading", { level: 1 });
  await waitFor(() => expect(searches.length).toBeGreaterThan(0));
}

it("같은 계정으로 돌아오면 고객 번호와 상태를 그대로 조회한다", async () => {
  await openAs(7);
  await openAs(7);
  expect(searches[0]?.get("customerId")).toBe("301");
  expect(searches[0]?.get("status")).toBe("COORDINATABLE");
});

it.each([
  ["다른 계정이", 7],
  ["계정을 확인하기 전에", null],
])("%s 남긴 주소로 돌아오면 고객 번호와 상태를 모두 버리고 조회한다", async (_, previous) => {
  await openAs(previous);
  expect(searches[0]?.get("customerId")).toBe("301");

  await openAs(8);
  for (const search of searches) {
    expect(search.get("customerId")).toBeNull();
    expect(search.get("status")).toBeNull();
  }
  expect(window.location.search).toBe("");
});

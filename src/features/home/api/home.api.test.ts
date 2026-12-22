import { afterEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "@/shared/api/client";
import type * as ApiClient from "@/shared/api/client";
import {
  HOME_CALENDAR_VISIT_PAGE,
  HOME_TODAY_VISIT_LIMIT,
  getHomeCalendar,
  getHomeSummary,
} from "./home.api";

vi.mock("@/shared/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiFetch: vi.fn(),
}));

function requestedPaths(): string[] {
  return vi.mocked(apiFetch).mock.calls.map(([path]) => path);
}

afterEach(() => vi.mocked(apiFetch).mockReset());

describe("홈 API 요청 경로", () => {
  it("홈 요약은 오늘 방문을 20건만 요청한다", async () => {
    vi.mocked(apiFetch).mockResolvedValue({});
    await getHomeSummary();
    expect(HOME_TODAY_VISIT_LIMIT).toBe(20);
    expect(requestedPaths()).toEqual(["/api/home?todayVisitLimit=20"]);
  });

  it("캘린더는 visitOffset을 visitLimit 없이 보내지 않고, 첫 쪽에는 visitOffset을 붙이지 않는다", async () => {
    vi.mocked(apiFetch).mockResolvedValue({});
    await getHomeCalendar("2026-12-17");
    await getHomeCalendar("2026-12-17", 0);
    await getHomeCalendar("2026-12-17", 19, 21);
    await getHomeCalendar("2026-12-17", 39, 21);

    expect(HOME_CALENDAR_VISIT_PAGE).toBe(20);
    expect(requestedPaths()).toEqual([
      "/api/home/calendar?date=2026-12-17&visitLimit=20",
      "/api/home/calendar?date=2026-12-17&visitLimit=20",
      "/api/home/calendar?date=2026-12-17&visitLimit=21&visitOffset=19",
      "/api/home/calendar?date=2026-12-17&visitLimit=21&visitOffset=39",
    ]);
    // 서버는 visitLimit 없는 visitOffset을 0이어도 400으로 거절하고, visitLimit은 1~100만 받는다.
    for (const path of requestedPaths()) {
      const params = new URL(path, "http://localhost").searchParams;
      const limit = Number(params.get("visitLimit"));
      expect(limit).toBeGreaterThanOrEqual(1);
      expect(limit).toBeLessThanOrEqual(100);
      if (params.has("visitOffset")) expect(Number(params.get("visitOffset"))).toBeGreaterThan(0);
    }
  });
});

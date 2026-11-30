import { expect, test } from "./support/test";
import { pageApi } from "./support/flows";
import { ensureWorld, loginAs } from "./support/journey-world";
import { dbConfigured } from "./support/tenancy-db";
import { shot, writeResult } from "./support/followup";

/**
 * 2nd real-stack item 6: list screen render time on the seeded isolated DB (office A: 5,000
 * properties, 3,000 customers, 1,000 contracts, 2,000 coordinations, 20,000 notifications).
 * Measures navigation start → first data row visible, five times per screen, in Playwright Chromium.
 */
test.skip(!dbConfigured(), "isolated DB is required");

const SCREENS: { path: string; row: string }[] = [
  { path: "/home", row: "text=/진행 중|오늘 방문|이번 달/" },
  { path: "/properties", row: "main a[href^='/properties/']:has-text('부하매물')" },
  { path: "/customers", row: "main a[href^='/customers/']:has-text('부하고객')" },
  { path: "/contracts", row: "main a[href^='/contracts/']:not([href$='/new']):not([href*='?'])" },
  {
    path: "/coordinations",
    row: "main a[href^='/coordinations/']:not([href$='/new']):not([href*='?'])",
  },
  { path: "/notifications", row: "main :text('부하 시험 알림')" },
  {
    path: "/properties?keyword=%EA%B0%95%EB%82%A8%EA%B5%AC",
    row: "main a[href^='/properties/']:has-text('부하매물')",
  },
];

test("6-FE 목록 화면 렌더 시간", async ({ browser, request }) => {
  test.setTimeout(900_000);
  const world = await ensureWorld(browser, request);
  const { context, page } = await loginAs(browser, world.a.owner.email);
  const results: Record<string, unknown>[] = [];
  for (const screen of SCREENS) {
    const ms: number[] = [];
    let rows = 0;
    for (let i = 0; i < 5; i++) {
      await page.goto("about:blank");
      const t0 = Date.now();
      await page.goto(screen.path);
      await expect(page.locator(screen.row).first()).toBeVisible({ timeout: 30_000 });
      ms.push(Date.now() - t0);
      rows = await page.locator(screen.row).count();
    }
    const nav = await page.evaluate(() => {
      const n = performance.getEntriesByType("navigation")[0] as
        PerformanceNavigationTiming | undefined;
      return n
        ? {
            domContentLoaded: Math.round(n.domContentLoadedEventEnd),
            load: Math.round(n.loadEventEnd),
          }
        : null;
    });
    const sorted = [...ms].sort((a, b) => a - b);
    results.push({
      path: screen.path,
      runsMs: ms,
      medianMs: sorted[2],
      maxMs: sorted[4],
      visibleRows: rows,
      lastNavigationTiming: nav,
    });
    await shot(page, `item6-render-${screen.path.replace(/[/?=%]/g, "_")}.png`, false);
  }
  const total = await pageApi<{ totalElements?: number }>(
    page,
    "GET",
    "/api/properties?page=0&size=20",
  );
  writeResult("item6-render.json", { propertiesTotal: total.body.totalElements ?? null, results });
  await context.close();
});

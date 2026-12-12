import type { Page } from "@playwright/test";
import { ensureWorld, loginAs } from "./support/journey-world";
import { DB_CONTAINER, DB_NAME, sqlExec } from "./support/tenancy-db";
import { expect, test } from "./support/test";

const rowsPerEntity = Number(process.env.E2E_FE_VOLUME_ROWS ?? 200_000);
const samples = 20;

function seedOffice(officeId: number) {
  expect(DB_CONTAINER).toBe("sairo-launch-postgres");
  expect(DB_NAME).toBe("sairo_launch_e2e");
  expect([200_000, 500_000, 1_000_000]).toContain(rowsPerEntity);
  expect(Number.isSafeInteger(officeId) && officeId > 0).toBe(true);
  sqlExec(`
    WITH owner AS (
      SELECT id FROM office_membership WHERE office_id = ${officeId} AND role = 'OWNER'
       AND status = 'APPROVED' LIMIT 1
    ), created AS (
      INSERT INTO property
          (office_id, category_id, name, address, exclusive_area_sqm, managing_membership_id,
           registration_stage)
      SELECT ${officeId}, (SELECT MIN(id) FROM property_category WHERE office_id IS NULL),
             '부하매물 ' || g, '가상시 가상구 가상로 ' || g, 20 + (g % 130), owner.id, 'ACTIVE'
        FROM owner CROSS JOIN generate_series(1, ${rowsPerEntity}) g
      RETURNING id
    )
    INSERT INTO property_offer (property_id, deal_type, status, sale_price)
    SELECT id, 'SALE', 'AVAILABLE', 200000000::bigint + (id % 1000) * 1000000 FROM created
  `);
  sqlExec(`
    INSERT INTO customer
        (office_id, name, managing_membership_id, phone, data_source, data_purpose, retention_until)
    SELECT ${officeId}, '부하고객 ' || g, m.id,
           '000-' || lpad((g / 10000)::text, 4, '0') || '-' || lpad((g % 10000)::text, 4, '0'),
           'PERF', 'PERF', current_date + 365
      FROM office_membership m CROSS JOIN generate_series(1, ${rowsPerEntity}) g
     WHERE m.office_id = ${officeId} AND m.role = 'OWNER' AND m.status = 'APPROVED'
  `);
  sqlExec("ANALYZE property; ANALYZE property_offer; ANALYZE customer");
}

function p95(measurements: number[]): number {
  const ordered = [...measurements].sort((a, b) => a - b);
  return Math.round(ordered[Math.ceil(ordered.length * 0.95) - 1] ?? 0);
}

async function measureList(page: Page, route: "/properties" | "/customers", fixtureLabel: string) {
  await page.evaluate(
    ({ route, fixtureLabel }) => {
      const target = [...document.querySelectorAll(`nav a[href="${route}"]`)].find(
        (link) => link.getClientRects().length > 0,
      );
      if (!target) throw new Error("The office route link is unavailable");
      target.addEventListener(
        "click",
        () => {
          performance.mark("sairo-list-click");
          let found = false;
          const record = () => {
            if (found) return;
            const rows = document.querySelectorAll<HTMLAnchorElement>(`main a[href^="${route}/"]`);
            const visible = [...rows].some(
              (row) => row.textContent?.includes(fixtureLabel) && row.getClientRects().length > 0,
            );
            if (!visible) return;
            found = true;
            observer.disconnect();
            requestAnimationFrame(() => {
              requestAnimationFrame(() => performance.mark("sairo-list-visible"));
            });
          };
          const observer = new MutationObserver(record);
          observer.observe(document.body, { childList: true, subtree: true, characterData: true });
          record();
        },
        { once: true },
      );
    },
    { route, fixtureLabel },
  );
  const visible = page.getByRole("link", { name: new RegExp(fixtureLabel) }).first();
  const response = page.waitForResponse((candidate) => {
    const url = new URL(candidate.url());
    return candidate.request().method() === "GET" && url.pathname === `/api${route}`;
  });
  const start = performance.now();
  await page.locator(`nav a[href="${route}"]:visible`).first().click();
  await expect(visible).toBeVisible({ timeout: 20_000 });
  const assertionMs = performance.now() - start;
  await page.waitForFunction(() => performance.getEntriesByName("sairo-list-visible").length === 1);
  const browserTiming = await page.evaluate(() => {
    const start = performance.getEntriesByName("sairo-list-click")[0]?.startTime;
    const end = performance.getEntriesByName("sairo-list-visible")[0]?.startTime;
    if (start === undefined || end === undefined) throw new Error("Missing browser list timings");
    return { renderMs: end - start, clickedAt: performance.timeOrigin + start };
  });
  const result = await response;
  expect(result.status()).toBe(200);
  const body = (await result.json()) as { items: unknown[]; totalElements: number };
  expect(body.totalElements).toBeGreaterThanOrEqual(rowsPerEntity);
  expect(body.items.length).toBeGreaterThan(0);
  expect(body.items.length).toBeLessThanOrEqual(100);
  const phases = result.request().timing();
  return {
    renderMs: browserTiming.renderMs,
    assertionMs,
    responseMs: phases.responseEnd - phases.requestStart,
    beforeRequestMs: phases.startTime + phases.requestStart - browserTiming.clickedAt,
    afterResponseMs: Math.max(
      0,
      browserTiming.renderMs - (phases.startTime + phases.responseEnd - browserTiming.clickedAt),
    ),
    returned: body.items.length,
  };
}

test("격리 대형 사무소에서 첫 목록 표시와 API 응답을 분리해 측정한다", async ({
  browser,
  request,
}) => {
  test.setTimeout(900_000);
  const world = await ensureWorld(browser, request);
  seedOffice(world.a.officeId);
  const { context, page } = await loginAs(browser, world.a.owner.email);
  try {
    for (const [path, label] of [
      ["/properties", "부하매물"],
      ["/customers", "부하고객"],
    ] as const) {
      const phases: Awaited<ReturnType<typeof measureList>>[] = [];
      for (let i = 0; i <= samples; i++) {
        await page.goto("/home");
        const result = await measureList(page, path, label);
        if (i > 0) phases.push(result);
      }
      const responseTimes = phases
        .map(({ responseMs }) => responseMs)
        .filter((value) => value >= 0);
      expect(responseTimes).toHaveLength(samples);
      console.log(
        `SAIRO-EVIDENCE isolated volume ${path} n=${samples} size=${rowsPerEntity / 1000}k renderP95ms=${p95(phases.map(({ renderMs }) => renderMs))} browserAssertionP95ms=${p95(phases.map(({ assertionMs }) => assertionMs))} beforeRequestP95ms=${p95(phases.map(({ beforeRequestMs }) => beforeRequestMs))} responseP95ms=${p95(responseTimes)} afterResponseP95ms=${p95(phases.map(({ afterResponseMs }) => afterResponseMs))} pageMaxRows=${Math.max(...phases.map(({ returned }) => returned))}`,
      );
    }
  } finally {
    await context.close();
  }
});

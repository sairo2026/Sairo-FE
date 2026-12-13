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
  const navigation = page.locator(`nav a[href="${route}"]:visible`).first();
  await navigation.waitFor({ state: "visible" });
  const visible = page.getByRole("link", { name: new RegExp(fixtureLabel) }).first();
  const response = page.waitForResponse((candidate) => {
    const url = new URL(candidate.url());
    return candidate.request().method() === "GET" && url.pathname === `/api${route}`;
  });
  const painted = page.waitForFunction(
    ({ route, fixtureLabel }) => {
      if (location.pathname !== route) return false;
      const rows = document.querySelectorAll<HTMLAnchorElement>(`a[href^="${route}/"]`);
      const item = [...rows].find((row) => {
        const label = row.getAttribute("aria-label") ?? row.textContent;
        return label?.includes(fixtureLabel) && row.getClientRects().length > 0;
      });
      if (!item) return false;
      return new Promise<number>((resolve) => {
        requestAnimationFrame(() => resolve(performance.timeOrigin + performance.now()));
      });
    },
    { route, fixtureLabel },
    { timeout: 25_000 },
  );
  const clickedAt = await navigation.evaluate(() => performance.timeOrigin + performance.now());
  const start = performance.now();
  const [paint, assertionMs, result] = await Promise.all([
    painted,
    navigation.click().then(async () => {
      await expect(visible).toBeVisible({ timeout: 20_000 });
      return performance.now() - start;
    }),
    response,
  ]);
  const paintedAt = await paint.jsonValue();
  await paint.dispose();
  if (typeof paintedAt !== "number") throw new Error("Missing browser list paint time");
  const renderMs = paintedAt - clickedAt;
  expect(result.status()).toBe(200);
  const body = (await result.json()) as { items: unknown[]; totalElements: number };
  expect(body.totalElements).toBeGreaterThanOrEqual(rowsPerEntity);
  expect(body.items.length).toBeGreaterThan(0);
  expect(body.items.length).toBeLessThanOrEqual(100);
  const phases = result.request().timing();
  return {
    renderMs,
    assertionMs,
    responseMs: phases.responseEnd - phases.requestStart,
    beforeRequestMs: phases.startTime + phases.requestStart - clickedAt,
    afterResponseMs: Math.max(0, paintedAt - (phases.startTime + phases.responseEnd)),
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

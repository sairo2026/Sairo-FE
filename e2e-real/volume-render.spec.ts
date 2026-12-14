import type { APIRequestContext, Page } from "@playwright/test";
import { FRONT_ORIGIN } from "./support/env";
import { ensureWorld, loginAs } from "./support/journey-world";
import { DB_CONTAINER, DB_NAME, sqlExec } from "./support/tenancy-db";
import { expect, test } from "./support/test";

const rowsPerEntity = Number(process.env.E2E_FE_VOLUME_ROWS ?? 200_000);
const samples = 20;
const searchSamples = 12;
const firstCustomerPage = { page: 0, size: 25, criteria: {} };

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

function listApiPath(route: "/properties" | "/customers") {
  return route === "/customers" ? "/api/customers/slice" : "/api/properties";
}

async function measureList(
  page: Page,
  route: "/properties" | "/customers",
  fixtureLabel: string,
  onClick?: () => void,
) {
  const navigation = page.locator(`nav a[href="${route}"]:visible`).first();
  await navigation.waitFor({ state: "visible" });
  const visible = page.getByRole("link", { name: new RegExp(fixtureLabel) }).first();
  const response = page.waitForResponse((candidate) => {
    const url = new URL(candidate.url());
    if (url.pathname !== listApiPath(route)) return false;
    if (route === "/customers") {
      const request = candidate.request();
      if (request.method() !== "POST" || url.search) return false;
      const body = request.postDataJSON();
      return body?.size === 25 && body.criteria?.keyword === undefined;
    }
    return (
      candidate.request().method() === "GET" &&
      url.searchParams.get("size") === "25" &&
      !url.searchParams.has("keyword")
    );
  });
  const painted = page.waitForFunction(
    ({ route, fixtureLabel }) => {
      if (location.pathname !== route) return false;
      const rows = document.querySelectorAll<HTMLAnchorElement>(`a[href^="${route}/"]`);
      const item = [...rows].find((row) => {
        const label = row.getAttribute("aria-label") ?? row.textContent;
        return label?.includes(fixtureLabel) && row.checkVisibility({ visibilityProperty: true });
      });
      return item ? performance.timeOrigin + performance.now() : false;
    },
    { route, fixtureLabel },
    { timeout: 25_000 },
  );
  const clickedAt = await navigation.evaluate(() => performance.timeOrigin + performance.now());
  const start = performance.now();
  onClick?.();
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
  if (!result.ok())
    console.log("SAIRO-EVIDENCE isolated list read " + route + " HTTP " + result.status());
  expect(result.status()).toBe(200);
  const body = (await result.json()) as {
    items: unknown[];
    totalElements?: number;
    hasNext?: boolean;
  };
  if (route === "/customers") {
    expect(body.totalElements).toBeUndefined();
    expect(body.hasNext).toBe(true);
  } else {
    expect(body.totalElements).toBeGreaterThanOrEqual(rowsPerEntity);
  }
  expect(body.items.length).toBeGreaterThan(0);
  expect(body.items.length).toBeLessThanOrEqual(25);
  const phases = result.request().timing();
  const requestAt = phases.startTime + phases.requestStart;
  const responseAt = phases.startTime + phases.responseEnd;
  const hasPhases =
    phases.requestStart >= 0 &&
    phases.responseEnd >= phases.requestStart &&
    requestAt >= clickedAt &&
    responseAt <= paintedAt;
  return {
    renderMs,
    assertionMs,
    responseMs: phases.responseEnd - phases.requestStart,
    browserPhases: hasPhases
      ? { before: requestAt - clickedAt, after: paintedAt - responseAt }
      : null,
    returned: body.items.length,
  };
}

async function measureSearch(page: Page, route: "/properties" | "/customers", keyword: string) {
  const search = page.getByRole("searchbox", {
    name: route === "/properties" ? "매물 검색" : "고객 검색",
  });
  await search.fill(keyword);
  const match = page.getByRole("link", { name: keyword, exact: true });
  const mark = "sairo-isolated-search-submit";
  await search.evaluate((input, markName) => {
    performance.clearMarks(markName);
    input.addEventListener(
      "keydown",
      (event) => {
        if ((event as KeyboardEvent).key === "Enter") performance.mark(markName);
      },
      { once: true, capture: true },
    );
  }, mark);
  const painted = page.waitForFunction(
    ({ route, keyword }) => {
      const link = Array.from(
        document.querySelectorAll<HTMLAnchorElement>(`a[href^="${route}/"]`),
      ).find((entry) => entry.textContent?.trim() === keyword && entry.checkVisibility());
      return link ? performance.now() : false;
    },
    { route, keyword },
    { timeout: 20_000 },
  );
  const response = page.waitForResponse(
    (candidate) => {
      const url = new URL(candidate.url());
      if (url.pathname !== listApiPath(route)) return false;
      const request = candidate.request();
      return route === "/customers"
        ? request.method() === "POST" &&
            !url.search &&
            request.postDataJSON()?.criteria?.keyword === keyword
        : request.method() === "GET" && url.searchParams.get("keyword") === keyword;
    },
    { timeout: 20_000 },
  );
  const start = performance.now();
  await search.press("Enter");
  const result = await response;
  expect(result.status()).toBe(200);
  const body = (await result.json()) as {
    items: { name: string }[];
    totalElements?: number;
    hasNext?: boolean;
  };
  if (route === "/customers") {
    expect(body.hasNext).toBe(false);
    expect(body.totalElements).toBeUndefined();
  } else {
    expect(body.totalElements).toBe(1);
  }
  expect(body.items.map((value) => value.name)).toEqual([keyword]);
  await expect(match).toBeVisible({ timeout: 20_000 });
  const assertionMs = performance.now() - start;
  const paintHandle = await painted;
  const paintedAt = await paintHandle.jsonValue();
  await paintHandle.dispose();
  const browserPhases = await page.evaluate(
    ({ mark, path, keyword, paintedAt, bodySearch }) => {
      const submitted = performance.getEntriesByName(mark, "mark").at(-1);
      const resource = (
        performance.getEntriesByType("resource") as PerformanceResourceTiming[]
      ).findLast((item) => {
        const url = new URL(item.name);
        return (
          url.pathname === path &&
          (bodySearch ? url.search === "" : url.searchParams.get("keyword") === keyword) &&
          submitted &&
          item.startTime >= submitted.startTime
        );
      });
      if (
        !submitted ||
        !resource ||
        typeof paintedAt !== "number" ||
        paintedAt < resource.responseEnd
      ) {
        return null;
      }
      return {
        before: resource.startTime - submitted.startTime,
        api: resource.responseEnd - resource.startTime,
        after: paintedAt - resource.responseEnd,
      };
    },
    { mark, path: listApiPath(route), keyword, paintedAt, bodySearch: route === "/customers" },
  );
  return { assertionMs, browserPhases };
}

async function measureRequestWave(request: APIRequestContext, useSlice: boolean, csrf: string) {
  const customerPath = useSlice ? "/api/customers/slice" : "/api/customers?size=25";
  const targets = ["/api/properties?size=25", customerPath, "/api/home"] as const;
  const started = performance.now();
  const results = await Promise.all(
    Array.from({ length: 100 }, async (_, index) => {
      const path = targets[index % targets.length] ?? targets[0];
      const requestStarted = performance.now();
      const url = new URL(path, FRONT_ORIGIN).href;
      const options = { maxRetries: 0, maxRedirects: 0, timeout: 30_000 };
      const response =
        path === "/api/customers/slice"
          ? await request.post(url, {
              ...options,
              data: firstCustomerPage,
              headers: { "X-XSRF-TOKEN": csrf },
            })
          : await request.get(url, options);
      try {
        const status = response.status();
        const body =
          status === 200 && path !== "/api/home"
            ? ((await response.json()) as { items: unknown[] })
            : null;
        return {
          path,
          status,
          rows: body?.items.length ?? null,
          completedAt: performance.now(),
          durationMs: performance.now() - requestStarted,
        };
      } finally {
        await response.dispose();
      }
    }),
  );
  for (const path of targets) {
    const matching = results.filter((result) => result.path === path);
    const counts = Object.fromEntries(
      [...new Set(matching.map(({ status }) => status))].map((status) => [
        status,
        matching.filter((result) => result.status === status).length,
      ]),
    );
    console.log(
      `SAIRO-EVIDENCE isolated overlapping requests ${path} n=${matching.length} p95Ms=${p95(matching.map(({ durationMs }) => durationMs))} statuses=${JSON.stringify(counts)} maxRows=${Math.max(...matching.map(({ rows }) => rows ?? 0))}`,
    );
  }
  return {
    finishedAt: Math.max(...results.map(({ completedAt }) => completedAt)),
    failed: results.filter(({ status }) => status !== 200).length,
    elapsedMs: Math.round(performance.now() - started),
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
    const csrf = (await context.cookies(FRONT_ORIGIN)).find(
      ({ name }) => name === "XSRF-TOKEN",
    )?.value;
    if (!csrf) throw new Error("Missing CSRF cookie for isolated request wave");
    const preflight = await context.request.post(
      new URL("/api/customers/slice", FRONT_ORIGIN).href,
      {
        data: firstCustomerPage,
        headers: { "X-XSRF-TOKEN": csrf },
      },
    );
    try {
      expect(preflight.status(), "customer slice preflight before traffic").toBe(200);
    } finally {
      await preflight.dispose();
    }
    for (const useSlice of [false, true]) {
      await page.goto("/contracts");
      let browserClickAt = 0;
      let startWave!: () => void;
      const waveReady = new Promise<void>((resolve) => {
        startWave = resolve;
      });
      const measuredNavigation = measureList(page, "/customers", "부하고객", startWave).then(
        (result) => {
          browserClickAt = performance.now() - result.assertionMs;
          return result;
        },
      );
      const [wave, navigation] = await Promise.all([
        waveReady.then(() => measureRequestWave(context.request, useSlice, csrf)),
        measuredNavigation,
      ]);
      console.log(
        `SAIRO-EVIDENCE isolated customer list during 100 reads sliceWave=${useSlice} workloadMs=${wave.elapsedMs} browserOverlap=${browserClickAt < wave.finishedAt} renderMs=${Math.round(navigation.renderMs)} assertionMs=${Math.round(navigation.assertionMs)} failures=${wave.failed}`,
      );
      expect(wave.failed).toBe(0);
      expect(browserClickAt < wave.finishedAt).toBe(true);
    }
    for (const [path, label] of [
      ["/properties", "부하매물"],
      ["/customers", "부하고객"],
    ] as const) {
      const phases: Awaited<ReturnType<typeof measureList>>[] = [];
      for (let i = 0; i <= samples; i++) {
        await page.goto("/contracts");
        const result = await measureList(page, path, label);
        if (i > 0) phases.push(result);
      }
      const responseTimes = phases
        .map(({ responseMs }) => responseMs)
        .filter((value) => value >= 0);
      expect(responseTimes).toHaveLength(samples);
      const browserPhases = phases.flatMap((phase) => phase.browserPhases ?? []);
      console.log(
        `SAIRO-EVIDENCE isolated volume ${path} n=${samples} size=${rowsPerEntity / 1000}k renderP95ms=${p95(phases.map(({ renderMs }) => renderMs))} browserAssertionP95ms=${p95(phases.map(({ assertionMs }) => assertionMs))} responseP95ms=${p95(responseTimes)} clockAlignedSamples=${browserPhases.length} beforeRequestP95ms=${browserPhases.length ? p95(browserPhases.map(({ before }) => before)) : "unavailable"} afterResponseP95ms=${browserPhases.length ? p95(browserPhases.map(({ after }) => after)) : "unavailable"} pageMaxRows=${Math.max(...phases.map(({ returned }) => returned))}`,
      );
      const searchTimes: Awaited<ReturnType<typeof measureSearch>>[] = [];
      const table = path === "/properties" ? "property" : "customer";
      for (let index = 0; index < searchSamples; index++) {
        const target = `${label} ${rowsPerEntity / 2 + 107 + index}`;
        expect(
          sqlExec(
            `SELECT count(*) FROM ${table} WHERE office_id = ${world.a.officeId} AND name = '${target}'`,
          ),
        ).toBe("1");
        searchTimes.push(await measureSearch(page, path, target));
      }
      const searchPhases = searchTimes.flatMap(({ browserPhases }) => browserPhases ?? []);
      console.log(
        `SAIRO-EVIDENCE isolated exact search ${path} n=${searchSamples} size=${rowsPerEntity / 1000}k browserAssertionP95ms=${p95(searchTimes.map(({ assertionMs }) => assertionMs))} matchedBrowserSamples=${searchPhases.length} beforeRequestP95ms=${searchPhases.length ? p95(searchPhases.map(({ before }) => before)) : "unavailable"} apiP95ms=${searchPhases.length ? p95(searchPhases.map(({ api }) => api)) : "unavailable"} afterResponseP95ms=${searchPhases.length ? p95(searchPhases.map(({ after }) => after)) : "unavailable"} rows=1`,
      );
    }
  } finally {
    await context.close();
  }
});

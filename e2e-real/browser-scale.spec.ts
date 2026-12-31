import type { Locator, Page, Request, Response } from "@playwright/test";
import { expect, test } from "./support/test";
import { ensureWorld, loginAs } from "./support/journey-world";
import { ensureSubprocessingConsent } from "./support/subprocessing-consent";
import { dbConfigured, sqlExec, sqlValue } from "./support/tenancy-db";
import { proveAccessBeyondLimit, requestExactCount, stats } from "./support/capped-count";

/**
 * 대규모 사무소의 실제 브라우저 표시 시간.
 * 격리 DB의 사무소 A에 고객·매물을 각각 E2E_BROWSER_SCALE_ROWS건(기본 20만) 넣고, 화면 진입·검색·필터·깊은 페이지에서
 * 사용자가 실제 자료 행(또는 건수 안내)을 보게 되는 시각까지 잰다. 로딩 화면이 뜬 시각이 아니라 자료가 보인 시각이다.
 * 각 동선은 한 번 데운 뒤 다섯 번 잰다. 결과는 SAIRO-EVIDENCE 줄로 남기고, 기능 단언(행·건수)만 실패로 삼는다.
 */
test.skip(
  process.env.E2E_BROWSER_SCALE !== "1" || !dbConfigured(),
  "E2E_BROWSER_SCALE=1 과 격리 DB가 필요하다",
);
test.describe.configure({ mode: "serial", timeout: 1_500_000 });
test.use({ actionTimeout: 60_000, navigationTimeout: 90_000 });

const ROWS = Number(process.env.E2E_BROWSER_SCALE_ROWS ?? "200000");
const REPEATS = 5;
// 좁은 검색어: 실제로 존재하는 번호여야 한다. 20만 건 이상이면 기존과 같은 199999, 그보다 작은 점검 규모에서는 마지막 번호 직전 값.
const NARROW = ROWS >= 199_999 ? "199999" : String(ROWS - 1);
const CUSTOMER_ROW = "main a[href^='/customers/']:has-text('규모고객')";
const PROPERTY_ROW = "main a[href^='/properties/']:has-text('규모매물')";

function evidence(name: string, detail: Record<string, unknown>) {
  const line = `BROWSER-SCALE ${name} ${JSON.stringify(detail)}`;
  console.log(`SAIRO-EVIDENCE ${line}`);
  test.info().annotations.push({ type: "browser scale", description: line });
}

const SEED_CHUNK = 20_000;

// 구간(1~SEED_CHUNK, ...)마다 따로 실행하고 단계 전체와 가장 오래 걸린 구간의 시간을 남긴다.
function seedStage(stage: string, run: (from: number, to: number) => unknown) {
  const started = Date.now();
  let slowest = 0;
  for (let from = 1; from <= ROWS; from += SEED_CHUNK) {
    const chunkStarted = Date.now();
    run(from, Math.min(from + SEED_CHUNK - 1, ROWS));
    slowest = Math.max(slowest, Date.now() - chunkStarted);
  }
  evidence("seed-stage", {
    stage,
    seconds: Math.round((Date.now() - started) / 1_000),
    slowestChunkSeconds: Math.round(slowest / 1_000),
  });
}

function seed(officeId: number) {
  const owner = Number(
    sqlValue(
      `select id from office_membership where office_id = ${officeId} and role = 'OWNER' and status = 'APPROVED' order by id limit 1`,
    ),
  );
  if (!Number.isSafeInteger(owner) || owner <= 0) throw new Error("Missing office owner");
  const started = Date.now();
  const customerRank = `(SELECT id, row_number() OVER (ORDER BY id) AS rn FROM customer
      WHERE office_id = ${officeId} AND data_source = 'PERF')`;
  const propertyRank = `(SELECT id, row_number() OVER (ORDER BY id) AS rn FROM property
      WHERE office_id = ${officeId} AND name LIKE '규모매물 %')`;
  // 한 문장·한 트랜잭션으로 넣으면 새 BE 스키마의 행 단위 트리거(요약·검색 투영·관계 표시)가 20만 건에서
  // 아주 느려질 수 있어(BE X에서 6,475초 관측) 구간마다 따로 커밋하고 단계별 시간을 남긴다.
  seedStage("customers", (from, to) =>
    sqlExec(`
      INSERT INTO customer (office_id, is_corporation, name, managing_membership_id, phone,
          data_source, data_purpose, retention_until, created_at, updated_at)
      SELECT ${officeId}, g % 25 = 0, '규모고객 ' || g, ${owner},
          '000-' || lpad(((g / 10000) % 10000)::text, 4, '0') || '-' || lpad((g % 10000)::text, 4, '0'),
          'PERF', 'PERF', current_date + 1825,
          now() - ((g::bigint * 7919) % 730) * interval '1 day',
          now() - ((g::bigint * 7919) % 730) * interval '1 day'
      FROM generate_series(${from}, ${to}) g`),
  );
  seedStage("properties", (from, to) =>
    sqlExec(`
      INSERT INTO property (office_id, category_id, name, address, address_detail, exclusive_area_sqm,
          supply_area_sqm, occupancy_status, managing_membership_id, registration_stage,
          created_at, updated_at)
      SELECT ${officeId},
          (SELECT (array_agg(c.id ORDER BY c.id))[1 + (g % count(*))::int]
             FROM property_category c WHERE c.office_id IS NULL),
          '규모매물 ' || g, '가상시 가상구 가상로 ' || ((g + 1) / 2) || '번지',
          ((g % 2) + 1) || '0' || ((g % 9) + 1) || '호',
          20 + ((g * 37) % 130), (20 + ((g * 37) % 130)) * 1.2,
          CASE g % 4 WHEN 0 THEN 'VACANT' WHEN 1 THEN 'OWNER_OCCUPIED'
              WHEN 2 THEN 'TENANT_OCCUPIED' ELSE 'UNKNOWN' END,
          ${owner}, 'ACTIVE',
          now() - ((g::bigint * 7919) % 730) * interval '1 day',
          now() - ((g::bigint * 7919) % 730) * interval '1 day'
      FROM generate_series(${from}, ${to}) g`),
  );
  seedStage("owners", (from, to) =>
    sqlExec(`
      INSERT INTO property_owner_occupant (office_id, property_id, customer_id, role, start_date)
      SELECT ${officeId}, p.id, c.id, 'OWNER', current_date - 365
      FROM ${propertyRank} p JOIN ${customerRank} c ON c.rn = p.rn
      WHERE p.rn BETWEEN ${from} AND ${to} AND p.rn % 2 = 0`),
  );
  seedStage("occupants", (from, to) =>
    sqlExec(`
      INSERT INTO property_owner_occupant (office_id, property_id, customer_id, role, start_date)
      SELECT ${officeId}, p.id, c.id, 'OCCUPANT', current_date - 100
      FROM ${propertyRank} p JOIN ${customerRank} c ON c.rn = p.rn
      WHERE p.rn BETWEEN ${from} AND ${to} AND p.rn % 5 = 1`),
  );
  seedStage("demands", (from, to) =>
    sqlExec(`
      INSERT INTO customer_demand_condition (customer_id, deal_type, price_min, price_max,
          deposit_min, deposit_max, rent_min, rent_max)
      SELECT c.id, CASE (c.rn / 3) % 3 WHEN 0 THEN 'SALE' WHEN 1 THEN 'JEONSE' ELSE 'MONTHLY' END,
          100000000, 900000000, 10000000, 300000000, 300000, 900000
      FROM ${customerRank} c WHERE c.rn BETWEEN ${from} AND ${to} AND c.rn % 3 = 0`),
  );
  const analyzed = Date.now();
  for (const table of [
    "customer",
    "property",
    "property_owner_occupant",
    "customer_demand_condition",
  ]) {
    sqlExec(`VACUUM ANALYZE ${table}`);
  }
  evidence("seed-stage", { stage: "vacuum", seconds: Math.round((Date.now() - analyzed) / 1_000) });
  return Date.now() - started;
}

async function measure(
  page: Page,
  name: string,
  act: () => Promise<unknown>,
  visible: () => Locator,
): Promise<void> {
  const runsMs: number[] = [];
  for (let i = 0; i <= REPEATS; i++) {
    await page.goto("about:blank");
    const started = Date.now();
    await act();
    await expect(visible().first()).toBeVisible({ timeout: 60_000 });
    if (i > 0) runsMs.push(Date.now() - started);
  }
  const sorted = [...runsMs].sort((a, b) => a - b);
  evidence(name, { runsMs, medianMs: sorted[Math.floor(REPEATS / 2)], maxMs: sorted.at(-1) });
}

/** 조작 직후 나가는 다음 목록 요청(건수 요청 제외)의 응답. 이전 화면에 남은 행으로 시간을 재지 않게 한다. */
function nextList(page: Page, base: "customers" | "properties", keyword?: string) {
  return page.waitForResponse(
    (response) => {
      const path = new URL(response.url()).pathname;
      return (
        (path === `/api/${base}` ||
          path === `/api/${base}/search` ||
          path === `/api/${base}/slice`) &&
        (keyword === undefined ||
          (response.request().method() === "POST" &&
            response.request().postDataJSON()?.criteria?.keyword === keyword)) &&
        response.status() === 200
      );
    },
    { timeout: 60_000 },
  );
}

/** Playwright의 일부 요청은 시작 시각으로 -1을 반환한다. 같은 문서의 실제 네트워크 항목을 사용한다. */
async function networkTiming(response: Response, since: number) {
  const failure = await response.finished();
  if (failure) throw failure;
  const frame = response.frame();
  const entries = await frame.evaluate(
    ({ url, since }) => {
      if (new URL(url).origin !== location.origin) return [];
      return (performance.getEntriesByName(url, "resource") as PerformanceResourceTiming[])
        .filter((e) => e.startTime >= since)
        .map((e) => ({
          startTime: performance.timeOrigin,
          requestStart: e.requestStart,
          responseStart: e.responseStart,
          responseEnd: e.responseEnd,
        }));
    },
    { url: response.url(), since },
  );
  expect(entries).toHaveLength(1);
  const timing = entries[0];
  if (!timing) throw new Error("리소스 측정값을 찾지 못했습니다.");
  expect(timing.requestStart).toBeGreaterThan(0);
  expect(timing.responseStart).toBeGreaterThanOrEqual(timing.requestStart);
  expect(timing.responseEnd).toBeGreaterThanOrEqual(timing.responseStart);
  return timing;
}

/** 응답 원문과 검색어는 남기지 않고, 동일 요청의 브라우저 네트워크 구간만 기록한다. */
async function searchTiming(response: Response, started: number, visibleAt: number, since: number) {
  const req = response.request();
  const timing = await networkTiming(response, since);
  const params = req.postDataJSON();
  const { criteria, size, page } = params;
  expect(page).toBe(0);
  expect(size).toBe(25);
  const { startTime, requestStart, responseStart, responseEnd } = timing;
  expect(requestStart).toBeGreaterThanOrEqual(0);
  expect(responseStart).toBeGreaterThanOrEqual(requestStart);
  expect(responseEnd).toBeGreaterThanOrEqual(responseStart);
  return {
    size,
    page,
    keywordLength: criteria.keyword.length,
    defaultSort: !criteria.sort,
    slice: new URL(req.url()).pathname.endsWith("/slice"),
    beforeSend: Math.round(startTime + requestStart - started),
    firstByte: Math.round(responseStart - requestStart),
    download: Math.round(responseEnd - responseStart),
    // Playwright의 표시 확인 대기와 브라우저 처리가 모두 들어간다.
    afterDownload: Math.round(visibleAt - startTime - responseEnd),
  };
}

async function search(page: Page, path: string, label: string, keyword: string) {
  await page.goto(path);
  await expect(
    page.locator(path === "/customers" ? CUSTOMER_ROW : PROPERTY_ROW).first(),
  ).toBeVisible({
    timeout: 60_000,
  });
  const field = page.getByLabel(label);
  const since = await page.evaluate(() => performance.now());
  await field.fill(keyword);
  const listed = nextList(page, path === "/customers" ? "customers" : "properties", keyword);
  const started = Date.now();
  await field.press("Enter");
  const response = await listed;
  return { started, response, since };
}

test("대규모 사무소에서 목록·검색·필터·깊은 페이지가 실제 자료를 보여주는 시간", async ({
  browser,
  request,
}) => {
  const world = await ensureWorld(browser, request);
  const seedMs = seed(world.a.officeId);
  // 증거 줄은 6자리 이상 숫자를 가리므로 건수는 천 단위, 시간은 초 단위로 남긴다.
  evidence("seed", {
    rowsEachThousands: Math.round(ROWS / 1_000),
    seedSeconds: Math.round(seedMs / 1_000),
  });
  const { context, page } = await loginAs(browser, world.a.owner.email);
  try {
    // 고객은 필터가 없어도 건수 계산에 상한(1만)이 있다. 화면은 "10,000명 이상"을 보여주고,
    // 정확한 건수는 사용자가 요청하는 작업(count-jobs)으로 센다.
    await measure(
      page,
      "고객 목록 진입(첫 행)",
      () => page.goto("/customers"),
      () => page.locator(CUSTOMER_ROW),
    );
    await measure(
      page,
      "고객 목록 진입(상한 안내)",
      () => page.goto("/customers"),
      () => page.getByText("10,000명 이상"),
    );
    // 작업 접수·조회 지연과 완료 시간. 규모 존재는 작업 결과(totalElements)로 증명한다(상한 없이 센 값).
    const customerExact = await requestExactCount(page, "customers");
    expect(customerExact.totalElements).toBeGreaterThanOrEqual(ROWS);
    evidence("고객 정확한 건수 작업", {
      totalThousands: Math.round(customerExact.totalElements / 1_000),
      acceptMs: customerExact.acceptMs,
      poll: stats(customerExact.pollMs),
      completeSec: customerExact.completeSec,
      reused: customerExact.reused,
    });
    const customerTotal = customerExact.totalElements;
    await measure(
      page,
      "매물 목록 진입(첫 행)",
      () => page.goto("/properties"),
      () => page.locator(PROPERTY_ROW),
    );
    // 매물은 검색·필터가 없고 보관 상태가 아니면 상한 없이 정확한 건수를 바로 보여준다(정확 경로). 통과 여부를 증거로 남긴다.
    await measure(
      page,
      "매물 목록 진입(정확한 전체 건수)",
      () => page.goto("/properties"),
      () => page.getByText(/^총 \d{1,3}(,\d{3})+건$/),
    );
    const propertyTotal = Number(
      (
        await page
          .getByText(/^총 \d{1,3}(,\d{3})+건$/)
          .first()
          .innerText()
      ).replace(/\D/g, ""),
    );
    expect(propertyTotal).toBeGreaterThanOrEqual(ROWS);
    evidence("매물 정확 경로", {
      exactPath: true,
      totalThousands: Math.round(propertyTotal / 1_000),
    });

    // 좁은 검색과 넓은 검색. 넓은 검색은 목록을 먼저 보여주고 건수는 상한(1만) 안내로 끝난다.
    for (const [name, path, label, keyword, row] of [
      ["고객 좁은 검색", "/customers", "고객 검색", `규모고객 ${NARROW}`, CUSTOMER_ROW],
      ["고객 넓은 검색", "/customers", "고객 검색", "규모고객", CUSTOMER_ROW],
      ["매물 좁은 검색", "/properties", "매물 검색", `규모매물 ${NARROW}`, PROPERTY_ROW],
      ["매물 넓은 검색", "/properties", "매물 검색", "규모매물", PROPERTY_ROW],
    ] as const) {
      const runsMs: number[] = [];
      const timings = [];
      for (let i = 0; i <= REPEATS; i++) {
        const counted = page
          .waitForResponse(
            (r) => {
              const req = r.request();
              return (
                new URL(r.url()).pathname === "/api" + path + "/count" &&
                req.method() === "POST" &&
                req.postDataJSON().criteria.keyword === keyword
              );
            },
            { timeout: 90000 },
          )
          .catch(() => null);
        const { started, response, since } = await search(page, path, label, keyword);
        // 검색 결과 행: 좁은 검색은 그 이름이 정확히 보여야 한다.
        const target = keyword.endsWith(` ${NARROW}`)
          ? page.locator(`${row}:has-text('${keyword}')`)
          : page.locator(row);
        await expect(target.first()).toBeVisible({ timeout: 60_000 });
        const visibleAt = Date.now();
        const body = await response.json();
        const firstId = body.items[0][path === "/customers" ? "customerId" : "propertyId"];
        expect(Number.isSafeInteger(firstId) && firstId > 0).toBe(true);
        await expect(
          page.locator(`main a[href="${path}/${firstId}"]:visible`).first(),
        ).toBeVisible();
        const checked = Date.now() - started;
        const count = await counted;
        if (!count) throw new Error("동일 검색 조건 건수 응답 없음");
        expect(count.status()).toBe(200);
        expect(count.request().postDataJSON().limit).toBe(10000);
        const c = await networkTiming(count, since);
        expect(c.responseEnd).toBeGreaterThanOrEqual(c.requestStart);
        if (i > 0) {
          runsMs.push(visibleAt - started);
          timings.push({
            ...(await searchTiming(response, started, visibleAt, since)),
            checked,
            countFirstByte: Math.round(c.responseStart - c.requestStart),
            countDone: Math.round(c.startTime + c.responseEnd - started),
          });
        }
      }
      evidence(name + " 요청 구간(ms)", { timings });
      const sorted = [...runsMs].sort((a, b) => a - b);
      evidence(name, { runsMs, medianMs: sorted[2], maxMs: sorted.at(-1) });
    }
    const { started: wide } = await search(page, "/customers", "고객 검색", "규모고객");
    await expect(page.getByText("10,000명 이상")).toBeVisible({ timeout: 60_000 });
    evidence("고객 넓은 검색 상한 건수 안내", { ms: Date.now() - wide });
    // 넓은 검색의 정확한 건수는 작업(count-jobs)으로 센다. 모든 행이 일치하므로 규모 이상이어야 한다.
    const wideExact = await requestExactCount(page, "customers", 120_000);
    expect(wideExact.totalElements).toBeGreaterThanOrEqual(ROWS);
    evidence("고객 넓은 검색 정확한 건수 작업", {
      acceptMs: wideExact.acceptMs,
      poll: stats(wideExact.pollMs),
      completeSec: wideExact.completeSec,
      reused: wideExact.reused,
    });

    // 역할 필터(기타: 소유·점유·수요 관계가 없는 고객)와 가장 깊은 페이지.
    const otherRuns: number[] = [];
    for (let i = 0; i <= REPEATS; i++) {
      await page.goto("/customers");
      await expect(page.locator(CUSTOMER_ROW).first()).toBeVisible({ timeout: 60_000 });
      const listed = nextList(page, "customers");
      const started = Date.now();
      await page.getByLabel("역할").selectOption("OTHER");
      await listed;
      await expect(page.locator(CUSTOMER_ROW).first()).toBeVisible({ timeout: 60_000 });
      if (i > 0) otherRuns.push(Date.now() - started);
    }
    evidence("고객 기타 역할 필터", {
      runsMs: otherRuns,
      medianMs: [...otherRuns].sort((a, b) => a - b)[2],
      maxMs: Math.max(...otherRuns),
    });

    // 끝으로: 정렬의 끝에서 쪽 크기만큼을 한 번에 보여준다(쪽 번호는 1만 건 너머로 갈 수 없다).
    for (const [name, path, row] of [
      ["고객 끝으로", "/customers", CUSTOMER_ROW],
      ["매물 끝으로", "/properties", PROPERTY_ROW],
    ] as const) {
      const runsMs: number[] = [];
      const base = path === "/customers" ? "customers" : "properties";
      for (let i = 0; i <= REPEATS; i++) {
        await page.goto(path);
        await expect(page.locator(row).first()).toBeVisible({ timeout: 60_000 });
        const toEnd = page.getByRole("button", { name: "끝으로" });
        await expect(toEnd).toBeVisible({ timeout: 60_000 });
        const listed = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === `/api/${base}/slice` &&
            response.request().postData()?.includes('"edge":"LAST"') === true &&
            response.status() === 200,
          { timeout: 60_000 },
        );
        const started = Date.now();
        await toEnd.click();
        await listed;
        await expect(
          page
            .getByRole("navigation", { name: /페이지 이동/ })
            .getByRole("button", { name: "끝 (현재 쪽)" }),
        ).toHaveAttribute("aria-current", "page");
        await expect(page.locator(row).first()).toBeVisible({ timeout: 60_000 });
        if (i > 0) runsMs.push(Date.now() - started);
      }
      evidence(name, {
        runsMs,
        medianMs: [...runsMs].sort((a, b) => a - b)[2],
        maxMs: Math.max(...runsMs),
      });
    }

    // 1만 건 너머 접근 증명(쪽 번호 한도 직전부터 cursor로 앞·뒤 이동, 끝으로와 작업 결과 건수의 정합)과 깊은 offset 지연.
    for (const [name, kind, total] of [
      ["고객", "customers", customerTotal],
      ["매물", "properties", propertyTotal],
    ] as const) {
      const proof = await proveAccessBeyondLimit(page, kind, total);
      evidence(`${name} 1만 건 너머 접근`, { ...proof });
    }
  } finally {
    await context.close();
  }
});

const IMPORT_ROWS = 10_000;
const IMPORT_SAMPLES = 3;
/** 업로드 전 검사(권한·동의·개방 여부)가 파일 전송을 막을 때 화면에 뜨는 안내. */
const UPLOAD_BLOCKED =
  /파일은 전송되지 않았습니다|권한을 확인하지 못했습니다|자료 가져오기를 받지 않습니다/;

/** 대규모 사무소 A의 기존 고객 이름과 겹치는 1만 행 CSV. 중복 후보 조회가 실제로 일어나게 한다. */
function importCsv(sample: number): Buffer {
  const lines = Array.from({ length: IMPORT_ROWS }, (_, i) => {
    const existing = ((i * 7919) % ROWS) + 1;
    return `S${sample}-${i},규모고객 ${existing},010-${5000 + sample}-${String(i).padStart(4, "0")}`;
  });
  return Buffer.from(["고객번호,고객명,연락처", ...lines].join("\r\n"), "utf-8");
}

test("대규모 사무소에서 1만 행 CSV 미리보기 첫 쪽·마지막 쪽이 실제 행을 보여주는 시간", async ({
  browser,
  request,
}) => {
  const world = await ensureWorld(browser, request);
  const { context, page } = await loginAs(browser, world.a.owner.email);
  // 미리보기 GET이 몇 번 나갔는지 센다. 1보다 크면 시간 초과 뒤 재시도가 있었다는 뜻이다.
  let previewRequests = 0;
  const countPreview = (req: Request) => {
    if (
      req.method() === "GET" &&
      /\/api\/import-batches\/\d+\/preview$/.test(new URL(req.url()).pathname)
    )
      previewRequests += 1;
  };
  page.on("request", countPreview);
  // 업로드가 응답하지 않을 때 원인을 남긴다: 요청이 나갔는지, 네트워크 실패인지, 화면 안내가 떴는지.
  let uploadSentAt = 0;
  let uploadFailure = "";
  const isUpload = (req: Request) =>
    req.method() === "POST" && new URL(req.url()).pathname === "/api/import-batches";
  const onUploadRequest = (req: Request) => {
    if (isUpload(req)) uploadSentAt = Date.now();
  };
  const onUploadFailed = (req: Request) => {
    if (isUpload(req)) uploadFailure = req.failure()?.errorText ?? "failed";
  };
  page.on("request", onUploadRequest);
  page.on("requestfailed", onUploadFailed);
  const uploadMs: number[] = [];
  const firstMs: number[] = [];
  const previewOnlyMs: number[] = [];
  const lastMs: number[] = [];
  const firstRequests: number[] = [];
  const lastRequests: number[] = [];
  try {
    // 격리 BE에서 재위탁 동의 기능이 켜져 있으면 동의 전 업로드는 화면에서 막힌다(실제 사용자와 같다).
    await ensureSubprocessingConsent(
      page,
      browser,
      request,
      `SCALE-${Date.now()}`,
      (step, status) => console.log(`SAIRO-EVIDENCE scale import consent ${step} HTTP ${status}`),
    );
    // 표본마다 새 배치를 올린다. 서버가 같은 배치의 미리보기 결과를 재사용할 수 있으므로 첫 계산(cold)을 매번 잰다.
    for (let sample = 1; sample <= IMPORT_SAMPLES; sample++) {
      await page.goto("/import");
      await page.getByLabel("가져올 자료").selectOption("CUSTOMER");
      await page.locator("#import-file").setInputFiles({
        name: `scale-import-${sample}.csv`,
        mimeType: "text/csv",
        buffer: importCsv(sample),
      });
      const uploaded = page.waitForResponse(
        (r) =>
          r.request().method() === "POST" && new URL(r.url()).pathname === "/api/import-batches",
        { timeout: 180_000 },
      );
      uploadSentAt = 0;
      uploadFailure = "";
      const uploadStarted = Date.now();
      await page.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
      // 업로드 전 검사가 파일 전송을 막으면 화면 안내가 바로 뜬다. 그때는 180초를 기다리지 않고 곧바로 실패한다.
      const blocked = page
        .getByRole("alert")
        .filter({ hasText: UPLOAD_BLOCKED })
        .first()
        .waitFor({ timeout: 180_000 })
        .then(() => "blocked" as const);
      uploaded.catch(() => undefined);
      blocked.catch(() => undefined);
      const diagnose = async () => {
        // 진단 실패가 원래 오류를 가리지 않게 한다.
        const alerts = await page
          .getByRole("alert")
          .allInnerTexts()
          .catch(() => ["(화면 안내를 읽지 못함)"]);
        evidence("CSV 업로드 무응답 진단", {
          sample,
          requestSent: uploadSentAt > 0,
          sentAfterMs: uploadSentAt > 0 ? uploadSentAt - uploadStarted : null,
          waitedSeconds: Math.round((Date.now() - uploadStarted) / 1_000),
          networkFailure: uploadFailure || null,
          alerts: alerts.map((text) => text.slice(0, 160)),
        });
      };
      const outcome = await Promise.race([uploaded, blocked]).catch(async (error: unknown) => {
        await diagnose();
        throw error;
      });
      if (outcome === "blocked") {
        await diagnose();
        throw new Error("업로드 전 검사가 파일 전송을 막았다(화면 안내는 진단 증거 참고)");
      }
      const upload = outcome;
      uploadMs.push(Date.now() - uploadStarted);
      expect(upload.status()).toBeLessThan(300);
      const { batchId } = (await upload.json()) as { batchId: number };
      await expect(page).toHaveURL(new RegExp(`/import/${batchId}$`), { timeout: 60_000 });
      await page.getByLabel("원본 시스템 이름").fill(`scale-import-${sample}`);

      previewRequests = 0;
      const mapped = page.waitForResponse(
        (r) =>
          r.request().method() === "PUT" &&
          new URL(r.url()).pathname === `/api/import-batches/${batchId}/mapping`,
        { timeout: 60_000 },
      );
      const firstStarted = Date.now();
      await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
      expect((await mapped).status()).toBe(200);
      // 매핑 저장 응답 이후부터는 미리보기 첫 쪽만의 시간이다(BE 미리보기 측정과 비교용).
      const previewStarted = Date.now();
      await expect(page.getByRole("cell", { name: "2행", exact: true })).toBeVisible({
        timeout: 120_000,
      });
      firstMs.push(Date.now() - firstStarted);
      previewOnlyMs.push(Date.now() - previewStarted);
      firstRequests.push(previewRequests);

      const pages = page
        .getByRole("navigation", { name: "미리보기 행 페이지 이동" })
        .getByRole("button", { name: /^\d+쪽$/ });
      const last = pages.last();
      const lastName = (await last.getAttribute("aria-label")) ?? (await last.innerText());
      expect(Number(lastName.replace(/\D/g, ""))).toBeGreaterThan(1);
      previewRequests = 0;
      const lastStarted = Date.now();
      await last.click();
      await expect(
        page.getByRole("cell", { name: `${IMPORT_ROWS + 1}행`, exact: true }),
      ).toBeVisible({
        timeout: 120_000,
      });
      lastMs.push(Date.now() - lastStarted);
      lastRequests.push(previewRequests);
    }
  } finally {
    page.off("request", countPreview);
    page.off("request", onUploadRequest);
    page.off("requestfailed", onUploadFailed);
    await context.close();
  }
  // 한 사용자·대규모 사무소(혼합 부하 아님)에서 매핑 확정 클릭부터 첫 행이 보일 때까지, 마지막 쪽 클릭부터 마지막 행까지.
  evidence("CSV 1만 행 업로드 응답", { runsMs: uploadMs, maxMs: Math.max(...uploadMs) });
  evidence("CSV 1만 행 미리보기 첫 쪽(매핑 확정부터)", {
    runsMs: firstMs,
    maxMs: Math.max(...firstMs),
    previewRequests: firstRequests,
  });
  evidence("CSV 1만 행 미리보기 첫 쪽(매핑 저장 응답부터)", {
    runsMs: previewOnlyMs,
    maxMs: Math.max(...previewOnlyMs),
  });
  evidence("CSV 1만 행 미리보기 마지막 쪽", {
    runsMs: lastMs,
    maxMs: Math.max(...lastMs),
    previewRequests: lastRequests,
  });
});

import type { Locator, Page, Request } from "@playwright/test";
import { expect, test } from "./support/test";
import { ensureWorld, loginAs } from "./support/journey-world";
import { ensureSubprocessingConsent } from "./support/subprocessing-consent";
import { dbConfigured, sqlExec, sqlValue } from "./support/tenancy-db";
import {
  percentile,
  proveAccessBeyondLimit,
  requestExactCount,
  stats,
} from "./support/capped-count";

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
function nextList(page: Page, base: "customers" | "properties") {
  return page.waitForResponse(
    (response) => {
      const path = new URL(response.url()).pathname;
      return (
        (path === `/api/${base}` ||
          path === `/api/${base}/search` ||
          path === `/api/${base}/slice`) &&
        response.status() === 200
      );
    },
    { timeout: 60_000 },
  );
}

async function search(page: Page, path: string, label: string, keyword: string) {
  await page.goto(path);
  await expect(
    page.locator(path === "/customers" ? CUSTOMER_ROW : PROPERTY_ROW).first(),
  ).toBeVisible({
    timeout: 60_000,
  });
  const field = page.getByLabel(label);
  await field.fill(keyword);
  const listed = nextList(page, path === "/customers" ? "customers" : "properties");
  const started = Date.now();
  await field.press("Enter");
  await listed;
  return started;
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
      for (let i = 0; i <= REPEATS; i++) {
        const started = await search(page, path, label, keyword);
        // 검색 결과 행: 좁은 검색은 그 이름이 정확히 보여야 한다.
        const target = keyword.endsWith(` ${NARROW}`)
          ? page.locator(`${row}:has-text('${keyword}')`)
          : page.locator(row);
        await expect(target.first()).toBeVisible({ timeout: 60_000 });
        if (i > 0) runsMs.push(Date.now() - started);
      }
      const sorted = [...runsMs].sort((a, b) => a - b);
      evidence(name, { runsMs, medianMs: sorted[2], maxMs: sorted.at(-1) });
    }
    const wide = await search(page, "/customers", "고객 검색", "규모고객");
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
      await page.getByLabel("이전할 자료").selectOption("CUSTOMER");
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

// 동시 사용자 단계(쉼표 목록, 예: "1,5,10,20,50,100"). 비어 있으면 이 시험은 건너뛴다(기존 시험은 그대로 실행된다).
const CONCURRENCY = (process.env.E2E_BROWSER_CONCURRENCY ?? "")
  .split(",")
  .map((value) => Number(value.trim()))
  .filter((value) => Number.isInteger(value) && value > 0 && value <= 200);
const CONCURRENCY_SECONDS = Number(process.env.E2E_BROWSER_CONCURRENCY_SECONDS ?? "15");

test("동시 사용자 단계별로 목록·검색 요청의 응답 시간과 오류를 남긴다", async ({
  browser,
  request,
}) => {
  test.skip(CONCURRENCY.length === 0, "E2E_BROWSER_CONCURRENCY 단계가 지정되지 않았다");
  const world = await ensureWorld(browser, request);
  const { context } = await loginAs(browser, world.a.owner.email);
  try {
    const xsrf = (await context.cookies()).find((cookie) => cookie.name === "XSRF-TOKEN")?.value;
    const headers = {
      "Content-Type": "application/json",
      ...(xsrf ? { "X-XSRF-TOKEN": xsrf } : {}),
    };
    // 사용자 한 명의 화면 동작을 흉내 낸다: 고객 목록, 고객 좁은 검색, 매물 목록, 매물 좁은 검색, 고객 끝으로.
    const calls: Array<{ name: string; path: string; body: unknown }> = [
      {
        name: "고객 목록",
        path: "/api/customers/slice",
        body: { criteria: {}, size: 25, page: 0 },
      },
      {
        name: "고객 좁은 검색",
        path: "/api/customers/slice",
        body: { criteria: { keyword: NARROW }, size: 25, page: 0 },
      },
      {
        name: "매물 목록",
        path: "/api/properties/slice",
        body: { criteria: {}, size: 25, page: 0 },
      },
      {
        name: "매물 좁은 검색",
        path: "/api/properties/slice",
        body: { criteria: { keyword: NARROW }, size: 25, page: 0 },
      },
      {
        name: "고객 끝으로",
        path: "/api/customers/slice",
        body: { criteria: {}, size: 25, edge: "LAST" },
      },
    ];
    for (const users of CONCURRENCY) {
      const byName = new Map<string, number[]>();
      const statuses = new Map<number, number>();
      let failures = 0;
      const deadline = Date.now() + CONCURRENCY_SECONDS * 1_000;
      const worker = async (index: number) => {
        let turn = index;
        while (Date.now() < deadline) {
          const call = calls[turn++ % calls.length];
          if (!call) break;
          const started = Date.now();
          try {
            const response = await context.request.post(call.path, {
              headers,
              data: call.body,
              timeout: 60_000,
            });
            const elapsed = Date.now() - started;
            statuses.set(response.status(), (statuses.get(response.status()) ?? 0) + 1);
            if (response.status() === 200) {
              const list = byName.get(call.name) ?? [];
              list.push(elapsed);
              byName.set(call.name, list);
            }
          } catch {
            failures += 1;
          }
        }
      };
      await Promise.all(Array.from({ length: users }, (_, index) => worker(index)));
      const all = [...byName.values()].flat();
      evidence("동시 사용자", {
        users,
        seconds: CONCURRENCY_SECONDS,
        okRequests: all.length,
        statuses: Object.fromEntries(statuses),
        transportFailures: failures,
        all: stats(all),
        byCall: Object.fromEntries([...byName].map(([name, values]) => [name, stats(values)])),
        note: "한 사용자 세션을 여러 동시 호출자가 공유한다. 러너·서버가 같은 기계라 운영 성능 근거가 아니라 기능 근거다.",
      });
      // 기능 단언: 성공 응답이 있어야 하고 전송 실패·5xx가 없어야 한다(응답 시간은 기준 판정 없이 증거로만 남긴다).
      expect(all.length, `동시 ${users}명 성공 응답`).toBeGreaterThan(0);
      expect(failures, `동시 ${users}명 전송 실패`).toBe(0);
      const serverErrors = [...statuses].filter(([status]) => status >= 500);
      expect(serverErrors, `동시 ${users}명 5xx`).toEqual([]);
    }
  } finally {
    await context.close();
  }
});

/**
 * 핵심 화면의 웹 바이탈(LCP·CLS·INP)과 처음 불러온 JS 전송 크기를 잰다. 대규모 사무소에서 새로 열 때(캐시 없는 새 컨텍스트)의 값이며
 * 러너와 서버가 같은 기계라 운영 성능 근거가 아니다. 증거 줄만 남기고, 화면이 떠 있는지(제목 보임)만 단언한다.
 * INP는 PerformanceObserver 'event' 항목 중 상호작용(interactionId)이 있는 것의 최대 지속시간으로 근사한다.
 */
test("핵심 화면의 LCP·CLS·INP와 JS 전송 크기를 증거로 남긴다", async ({ browser, request }) => {
  const world = await ensureWorld(browser, request);
  const screens: Array<{
    name: string;
    path: string;
    ready: string;
    interact?: (page: Page) => Promise<void>;
  }> = [
    { name: "홈", path: "/home", ready: "main" },
    {
      name: "고객 목록",
      path: "/customers",
      ready: CUSTOMER_ROW,
      interact: async (page) => {
        const field = page.getByLabel("고객 검색");
        if (await field.count()) {
          await field.fill(NARROW);
          await field.press("Enter");
          await page.waitForTimeout(1_500);
        }
      },
    },
    { name: "매물 목록", path: "/properties", ready: PROPERTY_ROW },
    { name: "자료 이전", path: "/import", ready: "main" },
  ];
  // 기본 조건과 느린 모바일 조건(느린 4G: 하향 1.6Mbps·지연 150ms, CPU 4배 감속)을 모두 잰다.
  const profiles = [
    { name: "기본", slow: false },
    { name: "느린 4G·CPU 4배", slow: true },
  ];
  for (const profile of profiles)
    for (const screen of screens) {
      const lcps: number[] = [];
      const clss: number[] = [];
      const inps: number[] = [];
      const jsKb: number[] = [];
      for (let run = 0; run < 3; run += 1) {
        const { context, page } = await loginAs(browser, world.a.owner.email);
        try {
          await context.addInitScript(() => {
            const w = window as unknown as {
              __vitals: { lcp: number; cls: number; inp: number; shifts: string[] };
            };
            w.__vitals = { lcp: 0, cls: 0, inp: 0, shifts: [] };
            const watch = (
              type: string,
              handle: (entry: PerformanceEntry & Record<string, number | boolean>) => void,
              extra: object = {},
            ) => {
              try {
                new PerformanceObserver((list) => {
                  for (const entry of list.getEntries()) handle(entry as never);
                }).observe({ type, buffered: true, ...extra } as PerformanceObserverInit);
              } catch {
                // 지원하지 않는 항목이면 그 지표는 0으로 남는다.
              }
            };
            watch("largest-contentful-paint", (entry) => {
              w.__vitals.lcp = entry.startTime as number;
            });
            watch("layout-shift", (entry) => {
              if (entry.hadRecentInput) return;
              w.__vitals.cls += entry.value as number;
              if ((entry.value as number) >= 0.02) {
                const sources =
                  (entry as unknown as { sources?: Array<{ node?: Element | null }> }).sources ??
                  [];
                const names = sources.map((source) => {
                  const node = source.node;
                  if (!node) return "?";
                  const label = (node.getAttribute("aria-label") ?? node.id ?? "").slice(0, 24);
                  return `${node.tagName.toLowerCase()}${label ? `#${label}` : ""}`;
                });
                w.__vitals.shifts.push(
                  `${(entry.value as number).toFixed(3)}:${names.slice(0, 4).join("|")}`,
                );
              }
            });
            watch(
              "event",
              (entry) => {
                if (entry.interactionId)
                  w.__vitals.inp = Math.max(w.__vitals.inp, entry.duration as number);
              },
              { durationThreshold: 16 },
            );
          });
          if (profile.slow) {
            const cdp = await context.newCDPSession(page);
            await cdp.send("Network.enable");
            await cdp.send("Network.emulateNetworkConditions", {
              offline: false,
              latency: 150,
              downloadThroughput: (1.6 * 1_024 * 1_024) / 8,
              uploadThroughput: (750 * 1_024) / 8,
            });
            await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
          }
          let scriptBytes = 0;
          const sized: Array<Promise<void>> = [];
          const scripts: Array<{
            file: string;
            kb: number;
            rawKb: number;
            encoding: string;
            markers: string[];
          }> = [];
          const MARKERS: Array<[string, string]> = [
            ["pdf-lib", "PDFDocument"],
            ["처리방침본문", "시행 버전 {버전} / 시행일 {시행일}"],
            ["이용약관본문", "이 약관은 사이로(SAIRO) 대표"],
            ["msw", "setupWorker"],
            ["react-dom", "react-dom.production"],
            ["zod", "ZodError"],
            ["tanstack", "QueryClient"],
          ];
          page.on("response", (response) => {
            if (response.request().resourceType() !== "script") return;
            sized.push(
              (async () => {
                const sizes = await response.request().sizes();
                scriptBytes += sizes.responseBodySize;
                const buffer = await response.body().catch(() => Buffer.alloc(0));
                const body = buffer.toString("utf8");
                scripts.push({
                  file: new URL(response.url()).pathname.split("/").pop() ?? "",
                  kb: Math.round(sizes.responseBodySize / 1_024),
                  rawKb: Math.round(buffer.length / 1_024),
                  encoding: (await response.allHeaders())["content-encoding"] ?? "none",
                  markers: MARKERS.filter(([, needle]) => body.includes(needle)).map(
                    ([name]) => name,
                  ),
                });
              })().catch(() => undefined),
            );
          });
          await page.goto(screen.path);
          await expect(page.locator(screen.ready).first()).toBeVisible({ timeout: 60_000 });
          await page.waitForTimeout(1_000);
          if (screen.interact) await screen.interact(page);
          await Promise.all(sized);
          const vitals = await page.evaluate(
            () =>
              (
                window as unknown as {
                  __vitals: { lcp: number; cls: number; inp: number; shifts: string[] };
                }
              ).__vitals,
          );
          lcps.push(Math.round(vitals.lcp));
          clss.push(Math.round(vitals.cls * 1_000) / 1_000);
          inps.push(Math.round(vitals.inp));
          jsKb.push(Math.round(scriptBytes / 1_024));
          if (run === 0 && !profile.slow) {
            evidence("웹 바이탈 상세", {
              screen: screen.name,
              scriptCount: scripts.length,
              topScripts: scripts.sort((a, b) => b.kb - a.kb).slice(0, 8),
              shifts: vitals.shifts,
            });
          }
        } finally {
          await context.close();
        }
      }
      evidence("웹 바이탈", {
        profile: profile.name,
        screen: screen.name,
        lcpMs: lcps,
        lcpP75Ms: percentile(lcps, 75),
        cls: clss,
        inpMs: inps,
        scriptTransferKb: jsKb,
        note: "캐시 없는 새 컨텍스트, 러너와 서버가 같은 기계, INP는 상호작용 이벤트 지속시간 근사. 운영 성능 근거 아님.",
      });
    }
});

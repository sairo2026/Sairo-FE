import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { FRONT_ORIGIN } from "./support/env";
import { type Browser } from "@playwright/test";
import { publishConsentDocuments } from "./support/consent-docs";
import { openPublicPage, pageApi, PASSWORD } from "./support/flows";
import { ensureWorld } from "./support/journey-world";
import { expect, test } from "./support/test";

const OFFICE_CONSENT_PATH = "/api/offices/current/subprocessing-consent";

type ScanOfficeConsent = {
  enabled: boolean;
  open: boolean;
  canManage: boolean;
  restricted: boolean;
  current: { noticeVersion: string; providerListVersion: string } | null;
  copy: { version: string };
  purposes: { requirement: string; purposeCode: string }[];
};

async function expectUploadSeed(page: Awaited<ReturnType<typeof openPublicPage>>["page"]) {
  const [availability, office] = await Promise.all([
    pageApi<{ customerIntake: boolean }>(page, "GET", "/api/public/launch-availability"),
    pageApi<ScanOfficeConsent>(page, "GET", OFFICE_CONSENT_PATH),
  ]);
  const flags = {
    customerIntake: availability.body?.customerIntake === true,
    canManage: office.body?.canManage === true,
    enabled: office.body?.enabled === true,
    open: office.body?.open === true,
    restricted: office.body?.restricted === true,
    restrictedPresent: typeof office.body?.restricted === "boolean",
  };
  console.log(
    `SAIRO-EVIDENCE local scan preflight seed availability HTTP ${availability.status} office HTTP ${office.status} ${JSON.stringify(flags)}`,
  );
  expect(availability.status).toBe(200);
  expect(office.status).toBe(200);
  expect(flags).toMatchObject({
    customerIntake: true,
    canManage: true,
    restricted: false,
    restrictedPresent: true,
  });
  if (flags.enabled) expect(flags.open).toBe(true);
}

async function openScanWorkspace(browser: Browser, owner: { email: string }, officeId: number) {
  const localOrigin = FRONT_ORIGIN.replace("localhost", "127.0.0.1");
  const { context, page } = await openPublicPage(browser, localOrigin);
  await page.goto(`${localOrigin}/coming-soon`);
  expect((await pageApi(page, "GET", "/api/terms?context=SIGNUP")).status).toBe(200);
  expect(
    (await pageApi(page, "POST", "/api/auth/login", { email: owner.email, password: PASSWORD }))
      .status,
  ).toBe(200);
  const office = await pageApi<{ officeId: number }>(page, "GET", "/api/offices/current");
  expect(office.status).toBe(200);
  expect(office.body.officeId).toBe(officeId);
  await page.goto(`${localOrigin}/import/scan`);
  const scanFiles = page.getByTestId("scan-files");
  await expect(scanFiles).toBeAttached({ timeout: 60_000 });
  const root = join(process.cwd(), "e2e", "fixtures", "scan");
  await scanFiles.setInputFiles(join(root, "source", "001.png"));
  await expect(page.getByText("1/1개 파일 확인 완료")).toBeVisible();
  return { context, page, fixture: join(root, "review-v2", "synthetic-review.jsonl") };
}

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(300_000);
  const { a } = await ensureWorld(browser, request);
  const { context, page } = await openScanWorkspace(browser, a.owner, a.officeId);
  const readConsent = () => pageApi<ScanOfficeConsent>(page, "GET", OFFICE_CONSENT_PATH);
  try {
    let consent = await readConsent();
    expect(consent.status).toBe(200);
    expect(consent.body.canManage).toBe(true);
    if (!consent.body.enabled) return;

    if (!consent.body.open) {
      await publishConsentDocuments(
        browser,
        request,
        {
          version: `SCAN-${randomUUID().slice(0, 8)}`,
          noticeFirstLine: "스캔 격리 검증용 처리위탁 안내",
          providerFirstLine: "스캔 격리 검증용 수탁사 목록",
        },
        (step, status) => console.log(`SAIRO-EVIDENCE scan consent seed ${step} HTTP ${status}`),
      );
      consent = await readConsent();
      expect(consent.status).toBe(200);
      expect(consent.body.open).toBe(true);
    }
    const { current, copy, purposes } = consent.body;
    if (!current) throw new Error("Synthetic consent documents are not active");
    const purposeCodes = purposes
      .filter((p) => p.requirement === "REQUIRED")
      .map((p) => p.purposeCode);
    expect(purposeCodes.length).toBeGreaterThan(0);
    const recorded = await pageApi(page, "POST", OFFICE_CONSENT_PATH, {
      noticeVersion: current.noticeVersion,
      providerListVersion: current.providerListVersion,
      copyVersion: copy.version,
      purposeCodes,
    });
    console.log(`SAIRO-EVIDENCE scan consent seed required POST HTTP ${recorded.status}`);
    expect(recorded.status).toBe(200);
    await expectUploadSeed(page);
  } finally {
    await context.close();
  }
});

test("로컬 장부에서 확인한 두 행을 격리 BE에 한 묶음으로 저장한다", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  const world = await ensureWorld(browser, request);
  const { context, page, fixture } = await openScanWorkspace(
    browser,
    world.a.owner,
    world.a.officeId,
  );
  const prefix = `합성장부-${randomUUID().slice(0, 8)}`;
  const importPath = "/api/import-batches";
  let uploads = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === importPath) uploads++;
  });
  try {
    const validLine = (await readFile(fixture, "utf8")).split("\n")[0];
    if (!validLine) throw new Error("Missing synthetic first OCR page");
    const beyondSource = JSON.stringify({ ...JSON.parse(validLine), number: 4 });
    const ocr = page.getByTestId("ocr-result");
    await ocr.setInputFiles({
      name: "inconsistent-synthetic.jsonl",
      mimeType: "application/x-ndjson",
      buffer: Buffer.from([validLine, validLine, beyondSource].join("\n")),
    });
    await expect(page.getByText(/원본과 대조할 수 있는 페이지가 없습니다/)).toBeVisible();
    await expect(page.getByRole("button", { name: "확인한 행 추가" })).toHaveCount(0);
    expect(uploads).toBe(0);
    await ocr.setInputFiles(fixture);
    await expect(page.getByText(/보증금 1200만원/)).toBeVisible();
    const original = await readFile(
      join(process.cwd(), "e2e", "fixtures", "scan", "source", "001.png"),
    );
    const width = original.readUInt32BE(16);
    const height = original.readUInt32BE(20);
    await page.getByLabel("영역 재인식 결과 (JSONL)").setInputFiles({
      name: "synthetic-regions.jsonl",
      mimeType: "application/x-ndjson",
      buffer: Buffer.from(
        JSON.stringify({
          ...JSON.parse(validLine),
          content: {
            engine: "handwriting-line",
            image_width: width,
            image_height: height,
            box: [1, 1, 2, 2],
            text: "합성 영역 대조값",
          },
        }),
      ),
    });
    await expect(page.getByText("합성 영역 대조값")).toBeVisible();
    await expect(page.getByText(/보증금 1200만원/)).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "원본 이미지 이동" })
        .locator('div[aria-hidden="true"][style]'),
    ).toBeVisible();
    await expect(page.getByRole("textbox", { name: "매물명 *" })).toHaveValue("");
    const upload = page.getByRole("button", { name: "확인한 묶음 업로드·매핑으로 이동" });
    for (const [index, detail] of ["101동 201호", "102동 202호"].entries()) {
      await page.getByRole("textbox", { name: "매물명 *" }).fill(`${prefix}-${index + 1}`);
      await page.getByRole("textbox", { name: "기본주소 *" }).fill("서울특별시 종로구 시험로 9");
      await page.getByRole("textbox", { name: "상세주소" }).fill(detail);
      await page.getByRole("checkbox", { name: /원본과 입력값을 직접 대조했습니다/ }).check();
      await page.getByRole("button", { name: "확인한 행 추가" }).click();
    }
    await expect(page.getByText("확인한 매물 2행")).toBeVisible();
    await expect(upload).toBeDisabled();
    expect(uploads).toBe(0);
    await page.getByRole("checkbox", { name: /확인한 매물만 한 CSV/ }).check();
    await expectUploadSeed(page);
    const uploaded = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" && new URL(response.url()).pathname === importPath,
      { timeout: 30_000 },
    );
    await upload.click();
    const response = await uploaded;
    expect(response.ok()).toBe(true);
    expect(uploads).toBe(1);
    const { batchId } = (await response.json()) as { batchId: number };
    await expect(page).toHaveURL(new RegExp(`/import/${batchId}$`));
    await page.getByLabel("원본 시스템 이름").fill(prefix);
    await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
    await expect(page.getByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.")).toBeVisible();
    const listPath = `/api/properties?keyword=${encodeURIComponent(prefix)}`;
    expect(
      (await pageApi<{ totalElements: number }>(page, "GET", listPath)).body.totalElements,
    ).toBe(0);
    await page.getByRole("button", { name: "이전 실행" }).click();
    await page
      .getByRole("dialog", { name: "이전을 실행하시겠습니까?" })
      .getByRole("button", { name: "실행", exact: true })
      .click();
    await expect(page.getByText("전체 2건 중 성공 2건, 실패 0건, 제외 0건입니다.")).toBeVisible({
      timeout: 90_000,
    });
    const stored = await pageApi<{ totalElements: number }>(page, "GET", listPath);
    expect(stored.status).toBe(200);
    expect(stored.body.totalElements).toBe(2);
    console.log("SAIRO-EVIDENCE two reviewed synthetic rows uploaded as one batch and saved");
  } finally {
    await context.close();
  }
});

test("확인한 합성 고객을 반입하고 응답을 잃었을 때 같은 접수를 되찾는다", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  const world = await ensureWorld(browser, request);
  const { context, page, fixture } = await openScanWorkspace(
    browser,
    world.a.owner,
    world.a.officeId,
  );
  const customerName = `합성고객 ${randomUUID().slice(0, 8)}`;
  const importPath = "/api/import-batches";
  const isUpload = (url: URL) => url.pathname === importPath;
  const catalogPath = `/api/customers?keyword=${encodeURIComponent(customerName)}`;
  type History = { items: { batchId: number }[]; remainingThisMonth: number };
  const readCustomers = () => pageApi<{ totalElements: number }>(page, "GET", catalogPath);

  try {
    await page.getByTestId("ocr-result").setInputFiles(fixture);
    await expect(page.getByText(/보증금 1200만원/)).toBeVisible();
    await page.getByRole("radio", { name: "고객", exact: true }).check();
    const name = page.getByRole("textbox", { name: "고객명 *" });
    await expect(name).toHaveValue("");
    await name.fill(customerName);
    await page.getByRole("textbox", { name: "기존 고객번호" }).fill("SCAN-C-1");
    await page.getByRole("checkbox", { name: /원본과 입력값을 직접 대조했습니다/ }).check();
    await page.getByRole("button", { name: "확인한 행 추가" }).click();
    await expect(page.getByText("확인한 고객 1행")).toBeVisible();
    await page.getByRole("checkbox", { name: /확인한 고객만 한 CSV/ }).check();
    const originalHistory = await pageApi<History>(page, "GET", importPath);
    expect(originalHistory.status).toBe(200);
    await expectUploadSeed(page);
    let originalBatchId: number | undefined;
    const keys: string[] = [];
    await page.route(isUpload, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      keys.push(route.request().headers()["idempotency-key"] ?? "");
      if (keys.length > 1) return route.continue();
      const response = await route.fetch({ maxRetries: 0 });
      try {
        if (response.status() === 200) {
          originalBatchId = ((await response.json()) as { batchId: number }).batchId;
        } else {
          console.log(`SAIRO-EVIDENCE local scan initial upload HTTP ${response.status()}`);
        }
      } finally {
        await response.dispose();
        await route.abort("failed");
      }
    });
    await page.getByRole("button", { name: "확인한 묶음 업로드·매핑으로 이동" }).click();
    const retry = page.getByRole("button", { name: "같은 접수 결과 다시 확인" });
    await expect(retry).toBeVisible();
    expect(originalBatchId).toBeGreaterThan(0);
    const repeated = page.waitForResponse(
      (response) => response.request().method() === "POST" && isUpload(new URL(response.url())),
    );
    await retry.click();
    const response = await repeated;
    await page.unroute(isUpload);
    expect(response.status()).toBe(200);
    const { batchId } = (await response.json()) as { batchId: number };
    expect(batchId).toBe(originalBatchId);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^[a-f0-9-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
    await expect(page).toHaveURL(new RegExp(`/import/${batchId}$`));
    await page.getByLabel("원본 시스템 이름").fill(customerName);
    await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
    await expect(page.getByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.")).toBeVisible();
    const beforeSave = await readCustomers();
    expect(beforeSave.status).toBe(200);
    expect(beforeSave.body.totalElements).toBe(0);
    await page.getByRole("button", { name: "이전 실행" }).click();
    await page
      .getByRole("dialog", { name: "이전을 실행하시겠습니까?" })
      .getByRole("button", { name: "실행", exact: true })
      .click();
    await expect(page.getByText("전체 1건 중 성공 1건, 실패 0건, 제외 0건입니다.")).toBeVisible({
      timeout: 90_000,
    });
    const afterSave = await readCustomers();
    expect(afterSave.status).toBe(200);
    expect(afterSave.body.totalElements).toBe(1);
    const history = await pageApi<History>(page, "GET", importPath);
    expect(history.status).toBe(200);
    expect(history.body.items.filter((item) => item.batchId === batchId)).toHaveLength(1);
    expect(history.body.remainingThisMonth).toBe(originalHistory.body.remainingThisMonth - 1);
    const other = await openPublicPage(browser, FRONT_ORIGIN.replace("localhost", "127.0.0.1"));
    try {
      await other.page.goto("/coming-soon");
      expect((await pageApi(other.page, "GET", "/api/terms?context=SIGNUP")).status).toBe(200);
      const login = await pageApi(other.page, "POST", "/api/auth/login", {
        email: world.b.owner.email,
        password: PASSWORD,
      });
      expect(login.status, "initial session of the other isolated office").toBe(200);
      expect((await pageApi(other.page, "GET", `/api/import-batches/${batchId}`)).status).toBe(404);
    } finally {
      await other.context.close();
    }
    console.log("SAIRO-EVIDENCE customer scan same receipt, one quota use and one isolated save");
  } finally {
    await context.close();
  }
});

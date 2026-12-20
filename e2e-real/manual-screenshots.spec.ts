import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Page, Response } from "@playwright/test";
import { expect, test } from "./support/test";
import { clockOffsetMs } from "./support/env";
import { ensureWorld, loginAs, type JourneyWorld } from "./support/journey-world";
import { ensureSubprocessingConsent } from "./support/subprocessing-consent";
import { openPublicPage } from "./support/flows";

/**
 * 현장 내부 매뉴얼 부록 A(스크린샷 촬영 목록 SS-01~SS-24)를 합성 격리 스택에서 촬영한다.
 * 합성 계정·합성 자료만 쓰고 실제 고객 값은 없다. 이메일·전화번호처럼 보이는 값은 촬영 직전에 합성 값으로 바꾼다.
 * 한 장이 실패해도 나머지를 계속 찍고, 찍은 것·못 찍은 것(사유)을 manifest.json과 SAIRO-EVIDENCE 줄에 남긴다.
 */
test.skip(process.env.E2E_MANUAL_SCREENSHOTS !== "1", "E2E_MANUAL_SCREENSHOTS=1 이 필요하다");
test.describe.configure({ mode: "serial", timeout: 1_200_000 });
test.use({
  actionTimeout: 60_000,
  navigationTimeout: 90_000,
  viewport: { width: 1280, height: 900 },
});

const RUN = Date.now().toString(36).slice(-4);
const SYNTHETIC_PHONE = (serial: number) => `010-0000-${String(serial).padStart(4, "0")}`;
const SYNTHETIC_EMAIL = "sample@example.com";

type Entry = { id: string; file: string; status: "captured" | "skipped"; reason?: string };
const manifest: Entry[] = [];
// 이번 장에서 실제로 저장한 파일 이름(한 장 번호에 이미지가 둘 이상일 수 있다).
let savedFiles: string[] = [];
let world: JourneyWorld;
let activePage: Page | undefined;

function evidenceDir(): string {
  const dir = process.env.E2E_EVIDENCE_DIR;
  if (!dir) throw new Error("E2E_EVIDENCE_DIR is required");
  return dir;
}

/**
 * 화면에 보이는 시험 계정의 이메일(e2e+숫자@example.com)과 합성 사무소 구성원의 전화번호만 합성 값으로 바꾼다.
 * 제품 화면의 안내 예시 문구(010-1234-5678 등)는 그대로 둔다.
 */
async function maskIdentifiers(page: Page) {
  const phones = [world.a.owner.phone, world.deputy.phone, world.agent?.phone].filter(
    (phone): phone is string => Boolean(phone),
  );
  await page.evaluate(
    ({ email, listed }) => {
      const emailPattern = /e2e\+\d+@example\.com/g;
      const clean = (text: string) => {
        let next = text.replace(emailPattern, email);
        for (const phone of listed) next = next.split(phone).join("010-0000-0000");
        return next;
      };
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? "";
        const next = clean(text);
        if (next !== text) node.textContent = next;
      }
      for (const field of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
        "input, textarea",
      )) {
        if (field.type === "password") continue;
        const next = clean(field.value);
        if (next !== field.value) field.value = next;
      }
    },
    { email: SYNTHETIC_EMAIL, listed: phones },
  );
}

async function snap(page: Page, id: string, slug: string, fullPage = true) {
  await maskIdentifiers(page);
  const file = `${id}_${slug}.png`;
  const path = join(evidenceDir(), file);
  mkdirSync(dirname(path), { recursive: true });
  savedFiles.push(file);
  if (fullPage) {
    // 화면 높이를 문서 높이에 맞춰 왼쪽 메뉴·"아래로 스크롤" 안내 같은 화면 고정 요소가 잘려 보이지 않게 한다.
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: 1280, height: Math.min(Math.max(height, 800), 3200) });
    await page.waitForTimeout(400);
    await page.screenshot({ path });
    await page.setViewportSize({ width: 1280, height: 900 });
  } else {
    await page.screenshot({ path });
  }
  return file;
}

/** 한 장 촬영. 실패하면 사유(한 줄)만 남기고 계속한다. */
async function shot(id: string, slug: string, run: () => Promise<void>) {
  const file = `${id}_${slug}.png`;
  savedFiles = [];
  try {
    await run();
    manifest.push({
      id,
      file: savedFiles.length > 0 ? savedFiles.join(", ") : file,
      status: "captured",
    });
    console.log(`SAIRO-EVIDENCE MANUAL-SCREENSHOT ${id} captured`);
  } catch (caught) {
    const reason = (caught instanceof Error ? caught.message : String(caught))
      .split("\n")[0]
      ?.replace(/https?:\/\/\S+/g, "[url]")
      .slice(0, 160);
    let where = "";
    if (activePage) {
      try {
        where = ` @${new URL(activePage.url()).pathname.replace(/\/\d+(?=\/|$)/g, "/:id")}`;
        const alerts = (await activePage.getByRole("alert").allInnerTexts())
          .slice(0, 2)
          .join(" | ");
        if (alerts) where += ` alert=${alerts.replace(/\s+/g, " ").slice(0, 100)}`;
        await maskIdentifiers(activePage);
        await activePage.screenshot({ path: join(evidenceDir(), `FAILED_${id}.png`) });
      } catch {
        /* 진단 수집 실패는 촬영 결과에 영향이 없다. */
      }
    }
    manifest.push({ id, file, status: "skipped", reason: `${reason}${where}` });
    console.log(`SAIRO-EVIDENCE MANUAL-SCREENSHOT ${id} skipped`);
  }
}

function responseFor(page: Page, method: string, path: RegExp | string) {
  return page.waitForResponse(
    (r: Response) => {
      const url = new URL(r.url());
      return (
        r.request().method() === method &&
        (typeof path === "string" ? url.pathname === path : path.test(url.pathname))
      );
    },
    { timeout: 120_000 },
  );
}

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  world = await ensureWorld(browser, request);
});

test.afterAll(() => {
  const path = join(evidenceDir(), "manifest.json");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(manifest, null, 2));
  const captured = manifest.filter((entry) => entry.status === "captured").length;
  console.log(
    `SAIRO-EVIDENCE MANUAL-SCREENSHOT total ${JSON.stringify({ captured, skipped: manifest.length - captured })}`,
  );
});

test("합성 격리 스택에서 현장 매뉴얼 화면을 촬영한다", async ({ browser, request }) => {
  // 로그인 전 화면
  await shot("SS-01", "login", async () => {
    const opened = await openPublicPage(browser);
    try {
      await opened.page.goto("/login");
      await expect(opened.page.getByRole("link", { name: "이메일로 로그인하기" })).toBeVisible();
      await snap(opened.page, "SS-01", "login");
    } finally {
      await opened.context.close();
    }
  });

  const { context, page } = await loginAs(browser, world.a.owner.email);
  activePage = page;
  // 격리 BE에서 재위탁 동의 기능이 켜져 있으면 동의 전 업로드는 화면에서 막힌다(실제 사용자와 같다). 먼저 동의한다.
  await ensureSubprocessingConsent(page, browser, request, `MANUAL-${RUN}`, (step, status) =>
    console.log(`SAIRO-EVIDENCE manual consent ${step} HTTP ${status}`),
  );
  // 격리 BE의 업무 시계는 고정 날짜라 체결일 같은 날짜 입력은 그 시계를 기준으로 계산한다.
  const bizDay = (offsetMs: number) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(
      new Date(Date.now() + clockOffsetMs() + offsetMs),
    );
  const ids = { customer: 0, property: 0, contract: 0 };
  try {
    // 데이터 이전: 시작 화면·열 구성표(고객·매물)·매핑·미리보기(오류 포함)·결과·실패 줄 수정
    await shot("SS-07", "import-start", async () => {
      await page.goto("/import");
      await expect(page.getByLabel("이전할 자료")).toBeVisible();
      await snap(page, "SS-07", "import-start");
    });
    await shot("SS-08", "import-columns-customer", async () => {
      await page.getByLabel("이전할 자료").selectOption("CUSTOMER");
      await expect(page.getByText("고객명").first()).toBeVisible();
      await snap(page, "SS-08", "import-columns-customer");
    });
    await shot("SS-09", "import-columns-property", async () => {
      await page.getByLabel("이전할 자료").selectOption("PROPERTY");
      await expect(page.getByText("매물명").first()).toBeVisible();
      await snap(page, "SS-09", "import-columns-property");
    });

    const source = `sample-${RUN}`;
    const lines = [
      "고객번호,고객명,연락처,이메일",
      `EX-001,예시고객001,${SYNTHETIC_PHONE(1)},`,
      `EX-002,예시고객002,${SYNTHETIC_PHONE(2)},`,
      `EX-003,예시고객003,${SYNTHETIC_PHONE(3)},`,
      `EX-004,예시고객004,${SYNTHETIC_PHONE(4)},형식오류`,
      `EX-005,예시고객005,${SYNTHETIC_PHONE(5)},형식오류`,
    ];
    let batchId = 0;
    await shot("SS-10", "import-mapping", async () => {
      await page.goto("/import");
      await page.getByLabel("이전할 자료").selectOption("CUSTOMER");
      await page.locator("#import-file").setInputFiles({
        name: `${source}.csv`,
        mimeType: "text/csv",
        buffer: Buffer.from(lines.join("\r\n"), "utf-8"),
      });
      const uploaded = responseFor(page, "POST", "/api/import-batches");
      await page.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
      const upload = await uploaded;
      expect(upload.status()).toBeLessThan(300);
      batchId = ((await upload.json()) as { batchId: number }).batchId;
      await expect(page).toHaveURL(new RegExp(`/import/${batchId}$`));
      await page.getByLabel("원본 시스템 이름").fill(source);
      await snap(page, "SS-10", "import-mapping");
    });
    await shot("SS-11", "import-preview-errors", async () => {
      expect(batchId).toBeGreaterThan(0);
      await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
      await expect(page.getByText("매핑을 저장했습니다. 미리보기를 확인해 주세요.")).toBeVisible();
      await expect(page.getByRole("table", { name: "미리보기 행" })).toBeVisible();
      await snap(page, "SS-11", "import-preview-errors");
    });
    await shot("SS-12", "import-result", async () => {
      await page.getByRole("button", { name: "이전 실행" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "실행", exact: true }).click();
      await expect(page.getByText(/전체 \d+건 중 성공/)).toBeVisible({ timeout: 60_000 });
      await snap(page, "SS-12", "import-result");
    });
    await shot("SS-13", "import-failed-rows", async () => {
      const failed = page.getByRole("list", { name: "실패한 줄" }).getByRole("listitem").first();
      await expect(failed).toBeVisible();
      await snap(page, "SS-13", "import-failed-rows");
    });

    // 고객 목록·상세(관계 패널)
    await shot("SS-14", "customers-list", async () => {
      await page.goto("/customers");
      const first = page.locator("main a[href^='/customers/']:has-text('예시고객')").first();
      await expect(first).toBeVisible();
      const href = (await first.getAttribute("href")) ?? "";
      ids.customer = Number(href.split("/").at(-1));
      await snap(page, "SS-14", "customers-list");
    });
    await shot("SS-15", "customer-detail-relations", async () => {
      expect(ids.customer).toBeGreaterThan(0);
      await page.goto(`/customers/${ids.customer}`);
      await expect(page.locator("main").first()).toBeVisible();
      await snap(page, "SS-15", "customer-detail-relations");
    });

    // 매물 등록 → 목록·상세(제안 패널)
    await shot("SS-16", "properties-list-detail", async () => {
      await page.goto("/properties/new");
      await page.getByLabel(/^매물명/).fill(`예시매물${RUN}`);
      await page.getByRole("combobox", { name: "건물 카테고리" }).selectOption({ label: "아파트" });
      await page.getByLabel("매물 주소").fill("서울특별시 종로구 예시로 1");
      await page.getByLabel("담당 공인중개사").selectOption({ label: world.a.owner.name });
      const created = responseFor(page, "POST", "/api/properties");
      await page.getByRole("button", { name: "활성 등록" }).click();
      expect((await created).status()).toBe(201);
      await expect(page).toHaveURL(/\/properties\/\d+$/, { timeout: 20_000 });
      ids.property = Number(new URL(page.url()).pathname.split("/").at(-1));
      await snap(page, "SS-16", "property-detail");
      await page.goto("/properties");
      await expect(page.locator("main a[href^='/properties/']").first()).toBeVisible();
      await snap(page, "SS-16", "properties-list");
    });

    // 계약 등록 화면 → 초안·체결 → 문건 첨부 화면
    await shot("SS-17", "contract-new", async () => {
      expect(ids.property).toBeGreaterThan(0);
      await page.goto(`/contracts/new?propertyId=${ids.property}`);
      await expect(page.getByRole("heading", { name: "계약 등록" })).toBeVisible();
      await snap(page, "SS-17", "contract-new");
    });
    await shot("SS-18", "contract-documents", async () => {
      await page.getByLabel(/거래 유형/).selectOption("SALE");
      await page.getByLabel(/담당 공인중개사/).selectOption({ label: world.a.owner.name });
      const draft = responseFor(page, "POST", `/api/properties/${ids.property}/contracts/drafts`);
      await page.getByRole("button", { name: "초안 저장" }).click();
      const draftResponse = await draft;
      expect(draftResponse.status()).toBe(201);
      ids.contract = ((await draftResponse.json()) as { contractId: number }).contractId;
      await page.getByRole("link", { name: "초안 수정" }).click();
      const day = bizDay(-86_400_000);
      const due = bizDay(30 * 86_400_000);
      await page.getByLabel("체결일", { exact: true }).fill(day);
      await page.getByLabel("매도·임대인 1 이름").fill("예시매도인");
      await page.getByLabel("매수·임차인 1 이름").fill("예시매수인");
      await page.getByLabel("매매가 (원)", { exact: true }).fill("450000000");
      await page.getByLabel("잔금 예정일", { exact: true }).fill(due);
      const signed = responseFor(page, "POST", `/api/contracts/${ids.contract}/sign`);
      await page.getByRole("button", { name: "체결 등록" }).click();
      expect((await signed).status()).toBe(200);
      await page.goto(`/contracts/${ids.contract}/documents`);
      await expect(page.locator("main").first()).toBeVisible();
      await snap(page, "SS-18", "contract-documents");
    });

    // 홈·메뉴(데이터 관리 펼침)
    await shot("SS-02", "home", async () => {
      await page.goto("/home");
      await expect(page.locator("main").first()).toBeVisible();
      await snap(page, "SS-02", "home");
    });
    await shot("SS-03", "menu", async () => {
      await page.goto("/home");
      const group = page.getByRole("button", { name: /데이터 관리/ }).first();
      if (await group.isVisible().catch(() => false)) {
        if ((await group.getAttribute("aria-expanded")) === "false") await group.click();
      }
      const nav = page.getByRole("navigation").first();
      await expect(nav).toBeVisible();
      await maskIdentifiers(page);
      await nav.screenshot({ path: join(evidenceDir(), "SS-03_menu.png") });
    });

    // 요금·결제 안내
    for (const [id, slug, path] of [
      ["SS-04", "billing-plans", "/billing/plans"],
      ["SS-05", "billing-card-guide", "/billing/card-guide"],
      ["SS-06", "billing-subscription", "/billing"],
    ] as const) {
      await shot(id, slug, async () => {
        await page.goto(path);
        await expect(page.locator("main").first()).toBeVisible();
        await snap(page, id, slug);
      });
    }

    // 업무·방문 조율·내보내기·도움말·설치·문의
    for (const [id, slug, path] of [
      ["SS-19", "tasks", "/tasks"],
      ["SS-20", "coordination-new", "/coordinations/new"],
      ["SS-21", "exports", "/exports"],
      ["SS-22", "help", "/help"],
      ["SS-23", "install", "/install"],
      ["SS-24", "support-new", "/support/new"],
    ] as const) {
      await shot(id, slug, async () => {
        await page.goto(path);
        await expect(page.locator("main").first()).toBeVisible();
        await snap(page, id, slug);
      });
    }
  } finally {
    await context.close();
  }
});

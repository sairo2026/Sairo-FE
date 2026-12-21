import { randomBytes } from "node:crypto";
import type { Page, Response } from "@playwright/test";
import { expect, test } from "./support/test";
import { ensureWorld, loginAs, type JourneyWorld } from "./support/journey-world";
import { openPublicPage } from "./support/flows";

/**
 * 신 FE가 이전 운영 BE 앞에서 보이는 두 화면(매물 등록, 잘못된 공개 링크)의 실제 동작을 기록하는 진단 시험이다.
 * 합성 사무소·합성 값만 쓰고 단언은 하지 않는다. 응답 상태·오류 코드·화면 문구·이동 여부만 SAIRO-EVIDENCE 줄로 남긴다.
 * (본문 값·토큰·이메일은 남기지 않는다.)
 */
test.skip(process.env.E2E_MANUAL_SCREENSHOTS !== "1", "E2E_MANUAL_SCREENSHOTS=1 이 필요하다");
test.describe.configure({ mode: "serial", timeout: 600_000 });
test.use({
  actionTimeout: 30_000,
  navigationTimeout: 60_000,
  viewport: { width: 1280, height: 900 },
});

const RUN = Date.now().toString(36).slice(-4);
let world: JourneyWorld;

function evidence(label: string, value: unknown) {
  console.log(`SAIRO-EVIDENCE OLD-BE-DIAG ${label} ${JSON.stringify(value)}`);
}

function route(url: string): string {
  return new URL(url).pathname
    .replace(/\/\d+(?=\/|$)/g, "/:id")
    .replace(/\/[A-Za-z0-9_-]{24,}/g, "/:token");
}

/** 같은 출처 /api 응답의 메서드·경로·상태만 모은다(오류 응답은 code 필드의 짧은 문자열만 읽는다). */
function watch(page: Page) {
  const seen: { method: string; path: string; status: number; code?: string }[] = [];
  const failed: { method: string; path: string; reason: string }[] = [];
  page.on("response", (response: Response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith("/api/")) return;
    const entry: { method: string; path: string; status: number; code?: string } = {
      method: response.request().method(),
      path: route(response.url()),
      status: response.status(),
    };
    seen.push(entry);
    if (response.status() >= 400) {
      void response
        .json()
        .then((body: unknown) => {
          const code = (body as { code?: unknown; errorCode?: unknown } | null)?.code;
          if (typeof code === "string" && code.length <= 60) entry.code = code;
        })
        .catch(() => undefined);
    }
  });
  page.on("requestfailed", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) {
      failed.push({
        method: request.method(),
        path: route(request.url()),
        reason: (request.failure()?.errorText ?? "").slice(0, 60),
      });
    }
  });
  return { seen, failed };
}

test.beforeAll(async ({ browser, request }) => {
  world = await ensureWorld(browser, request);
});

test("구 BE 앞에서 매물 등록 화면의 동작을 기록한다", async ({ browser }) => {
  const { context, page } = await loginAs(browser, world.a.owner.email);
  const trace = watch(page);
  try {
    await page.goto("/properties/new");
    await page.getByLabel(/^매물명/).fill(`진단매물${RUN}`);
    await page.getByRole("combobox", { name: "건물 카테고리" }).selectOption({ label: "아파트" });
    await page
      .getByLabel("매물 주소")
      .fill(`서울특별시 종로구 진단로 ${RUN.length}${Date.now() % 90}`);
    await page.getByLabel("담당 공인중개사").selectOption({ label: world.a.owner.name });
    await page.waitForTimeout(1_500);
    const before = trace.seen.length;
    const posted = page
      .waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname === "/api/properties",
        { timeout: 30_000 },
      )
      .then((response) => response.status())
      .catch(() => "no-response");
    await page.getByRole("button", { name: "활성 등록" }).click();
    const status = await posted;
    await page.waitForTimeout(3_000);
    const alerts = (await page.getByRole("alert").allInnerTexts()).map((text) =>
      text.replace(/\s+/g, " ").slice(0, 120),
    );
    const buttonDisabled = await page
      .getByRole("button", { name: "활성 등록" })
      .isDisabled()
      .catch(() => null);
    evidence("property-create", {
      postStatus: status,
      path: route(page.url()),
      alerts: alerts.slice(0, 3),
      submitDisabled: buttonDisabled,
      apiBeforeClick: trace.seen.slice(0, before),
      apiAfterClick: trace.seen.slice(before),
      requestFailed: trace.failed,
    });
  } finally {
    await context.close();
  }
});

test("구 BE 앞에서 소유 고객 검색이 실패해도 매물 등록이 되는지 기록한다", async ({ browser }) => {
  const { context, page } = await loginAs(browser, world.a.owner.email);
  const trace = watch(page);
  try {
    await page.goto("/properties/new");
    await page.getByLabel(/^매물명/).fill(`진단매물B${RUN}`);
    await page.getByRole("combobox", { name: "건물 카테고리" }).selectOption({ label: "아파트" });
    await page.getByLabel("매물 주소").fill(`서울특별시 종로구 진단로 ${Date.now() % 900}`);
    await page.getByLabel("담당 공인중개사").selectOption({ label: world.a.owner.name });
    const search = page.getByPlaceholder("이름으로 검색").first();
    const visible = await search.isVisible().catch(() => false);
    let searchInfo: Record<string, unknown> = { fieldVisible: visible };
    if (visible) {
      await search.fill("진단");
      const before = trace.seen.length;
      await page.getByRole("button", { name: "검색", exact: true }).first().click();
      await page.waitForTimeout(4_000);
      const alerts = (await page.getByRole("alert").allInnerTexts()).map((text) =>
        text.replace(/\s+/g, " ").slice(0, 120),
      );
      searchInfo = {
        fieldVisible: true,
        api: trace.seen.slice(before),
        alerts: alerts.slice(0, 3),
      };
    }
    const posted = page
      .waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname === "/api/properties",
        { timeout: 30_000 },
      )
      .then((response) => response.status())
      .catch(() => "no-response");
    await page.getByRole("button", { name: "활성 등록" }).click();
    const status = await posted;
    await page.waitForTimeout(3_000);
    const alerts = (await page.getByRole("alert").allInnerTexts()).map((text) =>
      text.replace(/\s+/g, " ").slice(0, 120),
    );
    evidence("property-create-after-owner-search", {
      ownerSearch: searchInfo,
      postStatus: status,
      path: route(page.url()),
      alerts: alerts.slice(0, 3),
      requestFailed: trace.failed,
    });
  } finally {
    await context.close();
  }
});

test("구 BE 앞에서 고객·매물 목록 화면의 동작을 기록한다", async ({ browser }) => {
  const { context, page } = await loginAs(browser, world.a.owner.email);
  const trace = watch(page);
  try {
    for (const path of ["/customers", "/properties"]) {
      trace.seen.length = 0;
      await page.goto(path);
      await page.waitForTimeout(12_000);
      const headings = (await page.getByRole("heading").allInnerTexts()).map((text) =>
        text.replace(/\s+/g, " ").slice(0, 80),
      );
      const alerts = (await page.getByRole("alert").allInnerTexts()).map((text) =>
        text.replace(/\s+/g, " ").slice(0, 160),
      );
      const status = (await page.getByRole("status").allInnerTexts()).map((text) =>
        text.replace(/\s+/g, " ").slice(0, 80),
      );
      const rows = await page.locator(`main a[href^='${path}/']`).count();
      const main = (
        await page
          .locator("main")
          .first()
          .innerText()
          .catch(() => "")
      ).replace(/\s+/g, " ");
      const totals = main.match(/총 [0-9,]+[건명]|[0-9,]+[건명] 이상/g) ?? [];
      evidence(`list ${path}`, {
        api: trace.seen.filter((entry) => entry.path !== "/api/notifications").slice(0, 14),
        headings: headings.slice(0, 4),
        alerts: alerts.slice(0, 3),
        statusTexts: status.slice(0, 3),
        rowLinks: rows,
        totalTexts: totals.slice(0, 3),
        mainText: main.slice(0, 200),
        requestFailed: trace.failed,
      });
    }
  } finally {
    await context.close();
  }
});

test("구 BE 앞에서 잘못된 공개 링크 화면의 동작을 기록한다", async ({ browser }) => {
  const { context, page } = await openPublicPage(browser);
  const trace = watch(page);
  try {
    for (const path of ["visit-responses", "approver"]) {
      trace.seen.length = 0;
      const token = randomBytes(32).toString("base64url");
      await page.goto(`/${path}/${token}`);
      await page.waitForTimeout(6_000);
      const headings = (await page.getByRole("heading").allInnerTexts()).map((text) =>
        text.replace(/\s+/g, " ").slice(0, 80),
      );
      const alerts = (await page.getByRole("alert").allInnerTexts()).map((text) =>
        text.replace(/\s+/g, " ").slice(0, 120),
      );
      const body = (
        await page
          .locator("main")
          .first()
          .innerText()
          .catch(() => "")
      )
        .replace(/\s+/g, " ")
        .slice(0, 160);
      evidence(`public-link ${path}`, {
        api: trace.seen,
        headings: headings.slice(0, 4),
        alerts: alerts.slice(0, 3),
        mainText: body.replace(token, "[token]"),
        requestFailed: trace.failed,
      });
    }
    expect(true).toBe(true);
  } finally {
    await context.close();
  }
});

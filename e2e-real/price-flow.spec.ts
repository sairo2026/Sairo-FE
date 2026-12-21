import type { Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { loginViaUi, pageApi, PASSWORD } from "./support/flows";
import { approveRegistration, registerOffice } from "./support/office-setup";
import { prepareOperator } from "./support/operator-setup";
import { capture, say, writeManifest, type ScreenEntry } from "./support/walk-evidence";

/**
 * 삼성 방문 가격 흐름: 가입→사무소 승인→/billing→출시 유료 프로모션 신청→카드 등록→결제 조건 동의→첫 결제→
 * 무료 3개월→정상가 안내가 화면에서 끊김 없이 이어지는지 합성으로 따라가며, 가격이 나오는 화면마다
 * 값(원)과 출처 API 응답을 표로 남긴다. 카드는 격리 스택의 결제 스텁만 쓴다(실카드·실청구 없음).
 * 기대 금액: 프로 첫 달 29,500원, 이후 정상 월 59,000원(부가세 포함 여부는 화면 문구대로 기록).
 */
test.skip(process.env.E2E_PRICE_FLOW !== "1", "E2E_PRICE_FLOW=1 이 필요하다");
test.describe.configure({ mode: "serial", timeout: 1_800_000 });
test.use({
  actionTimeout: 45_000,
  navigationTimeout: 90_000,
  viewport: { width: 1280, height: 900 },
});

type Row = { step: string; screen: string; amounts: string[]; note?: string };
const screens: ScreenEntry[] = [];
const rows: Row[] = [];
const problems: { id: string; message: string }[] = [];
const apis: Record<string, unknown> = {};
const RUN = Date.now().toString(36).slice(-4);

function flush() {
  writeManifest("price-flow-manifest.json", {
    run: RUN,
    expected: { proFirstMonth: 29500, proMonthly: 59000, freeMonthsAfterFirst: 3 },
    note: "결제는 격리 스택 결제 스텁만 사용. 실카드·실청구 없음.",
    rows,
    apis,
    screens,
    problems,
  });
}

async function guarded(id: string, body: () => Promise<void>) {
  try {
    await body();
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
    problems.push({ id, message: message.slice(0, 240) });
    say("price", `${id} ERROR ${message.slice(0, 200)}`);
  } finally {
    flush();
  }
}

async function settle(page: Page) {
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
}

/** 화면 본문에서 '원'이 들어간 줄만 모아 가격이 어디에 어떻게 보이는지 남긴다. */
async function amountLines(page: Page): Promise<string[]> {
  const text =
    (await page
      .locator("main")
      .innerText()
      .catch(() => "")) ?? "";
  return text
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => /\d[\d,]*\s*원/.test(line))
    .slice(0, 40);
}

async function record(page: Page, step: string, screen: string, note?: string) {
  const amounts = await amountLines(page);
  rows.push({ step, screen, amounts, note });
  say("price", `${step} ${screen} amounts=${JSON.stringify(amounts).slice(0, 600)}`);
}

async function snapshotApi(page: Page, key: string, path: string) {
  const result = await pageApi(page, "GET", path);
  apis[key] = { status: result.status, body: result.body };
  say("price", `api ${key} HTTP ${result.status} ${JSON.stringify(result.body).slice(0, 700)}`);
  return result;
}

test("삼성 가격 흐름: 신청→카드→동의→첫 결제와 모든 가격 화면의 값", async ({
  browser,
  request,
}) => {
  const officeName = `가격시험공인중개사${RUN}`;
  const { context, page } = await (async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    return { context, page: await context.newPage() };
  })();
  let ownerEmail = "";
  try {
    await guarded("P01-register-approve", async () => {
      // 기준 시험을 돌리지 않는 구성이라 심사 담당 운영자를 먼저 만든다.
      await prepareOperator(browser, request, "reviewer", ["심사담당", "운영담당"]);
      const office = await registerOffice(page, request, "가격대표", officeName);
      ownerEmail = office.owner.email;
      await approveRegistration(browser, office.registrationId);
      await page.context().clearCookies();
      await loginViaUi(page, office.owner.email, /\/(home|billing|access)$/);
      await settle(page);
      await capture(page, screens, {
        id: "P01",
        title: "승인 직후 첫 화면",
        role: "대표",
        subdir: "customer",
      });
      await record(page, "승인 직후", new URL(page.url()).pathname);
    });
    expect(ownerEmail, "대표 가입·승인").not.toBe("");

    for (const [id, path, title] of [
      ["P02", "/billing", "구독·결제(신청 전)"],
      ["P03", "/billing/plans", "요금제 안내(신청 전)"],
      ["P04", "/billing/card-guide", "카드 등록 안내(신청 전)"],
    ] as const) {
      await guarded(id, async () => {
        await page.goto(path);
        await settle(page);
        await capture(page, screens, { id, title, role: "대표", subdir: "customer" });
        await record(page, "신청 전", path);
      });
    }
    await guarded("P05-apis-before", async () => {
      await snapshotApi(
        page,
        "launchPaidPromotionBefore",
        "/api/subscriptions/launch-paid-promotion",
      );
      await snapshotApi(page, "subscriptionBefore", "/api/subscriptions/current");
      await snapshotApi(page, "seatPlanPreview", "/api/billing/seat-plan-preview");
      await snapshotApi(page, "publicLaunchOffer", "/api/public/launch-offer");
      await snapshotApi(page, "publicPricing", "/api/public/pricing");
    });

    // 1) 출시 프로모션 신청 확정(요금제 선택)
    await guarded("P06-select-plan-confirm", async () => {
      await page.goto("/billing");
      await settle(page);
      const group = page.getByRole("radiogroup", { name: "출시 프로모션 요금제" });
      await expect(group).toBeVisible({ timeout: 30_000 });
      await capture(page, screens, {
        id: "P06a",
        title: "출시 프로모션 요금제 선택 전",
        role: "대표",
        subdir: "customer",
      });
      await record(page, "요금제 선택 전", "/billing 프로모션 카드");
      // 선택 직후의 서버 응답과 화면을 성공 여부와 관계없이 남긴다(요금제별 신청 조건 조회).
      const offerResponse = page
        .waitForResponse(
          (r) =>
            new URL(r.url()).pathname.startsWith("/api/subscriptions/launch-paid-promotion") &&
            r.request().method() === "GET" &&
            r.url().includes("PRO"),
          { timeout: 30_000 },
        )
        .then(async (r) => ({ url: r.url(), status: r.status(), body: await r.text() }))
        .catch((error: unknown) => ({ url: "", status: 0, body: String(error).slice(0, 200) }));
      await group.getByRole("radio", { name: /프로/ }).click();
      const offerResult = await offerResponse;
      apis.offerAfterSelectPro = {
        status: offerResult.status,
        body: offerResult.body.slice(0, 6000),
        url: offerResult.url.replace(/token=[^&]*/g, "token=***"),
      };
      say(
        "price",
        `P06 선택 직후 offer HTTP ${offerResult.status} ${offerResult.body.slice(0, 500)}`,
      );
      await settle(page);
      await capture(page, screens, {
        id: "P06b0",
        title: "프로 선택 직후",
        role: "대표",
        subdir: "customer",
      });
      await expect(page.getByText("신청 확정 문구", { exact: true })).toBeVisible({ timeout: 30_000 });
      await settle(page);
      await capture(page, screens, {
        id: "P06b",
        title: "프로 선택 후 신청 조건",
        role: "대표",
        subdir: "customer",
      });
      await record(page, "프로 선택 후 신청 조건", "/billing 프로모션 카드");
      const boxes = page.getByRole("checkbox");
      const count = await boxes.count();
      for (let i = 0; i < count; i += 1) await boxes.nth(i).check({ force: true });
      const confirm = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === "/api/subscriptions/launch-paid-promotion/contract" &&
          r.request().method() === "POST",
        { timeout: 60_000 },
      );
      await page.getByRole("button", { name: "이 요금제로 신청 확정" }).click();
      const response = await confirm;
      say("price", `P06 contract HTTP ${response.status()}`);
      expect(response.status()).toBeLessThan(300);
      await settle(page);
      await capture(page, screens, {
        id: "P06c",
        title: "신청 확정 후(카드 등록 필요)",
        role: "대표",
        subdir: "customer",
      });
      await record(page, "신청 확정 후", "/billing 프로모션 카드");
    });

    // 2) 카드 등록(격리 스텁)
    await guarded("P07-card", async () => {
      await page.goto("/billing/card");
      await settle(page);
      await capture(page, screens, {
        id: "P07a",
        title: "카드 등록 화면",
        role: "대표",
        subdir: "customer",
      });
      await record(page, "카드 등록 화면", "/billing/card");
      const stepUp = await pageApi(page, "POST", "/api/auth/step-up/password", {
        password: PASSWORD,
      });
      expect(stepUp.status).toBeLessThan(300);
      const session = await pageApi<{ customerKey: string }>(
        page,
        "POST",
        "/api/subscriptions/billing-key/session",
      );
      expect(session.status, JSON.stringify(session.body)).toBeLessThan(300);
      const notice = await pageApi<{ items: { version: string }[] }>(
        page,
        "GET",
        "/api/terms?context=CARD_REGISTRATION",
      );
      const version = notice.body.items[0]?.version ?? "";
      await page.goto(
        `/billing/card/result?authKey=local-e2e-auth&customerKey=${encodeURIComponent(session.body.customerKey)}&v=${encodeURIComponent(version)}`,
      );
      await expect(page.getByText(/결제수단이 등록됐습니다/).first()).toBeVisible();
      await capture(page, screens, {
        id: "P07b",
        title: "카드 등록 결과",
        role: "대표",
        subdir: "customer",
      });
    });

    // 3) 결제 조건 동의
    await guarded("P08-consent", async () => {
      await page.goto("/billing");
      await settle(page);
      await capture(page, screens, {
        id: "P08a",
        title: "카드 등록 뒤 결제 조건 동의 단계",
        role: "대표",
        subdir: "customer",
      });
      await record(page, "결제 조건 동의 전", "/billing 프로모션 카드");
      const boxes = page.getByRole("checkbox");
      await expect(boxes.first()).toBeVisible({ timeout: 30_000 });
      const count = await boxes.count();
      for (let i = 0; i < count; i += 1) await boxes.nth(i).check({ force: true });
      const consent = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === "/api/subscriptions/launch-paid-promotion/consent" &&
          r.request().method() === "POST",
        { timeout: 60_000 },
      );
      await page.getByRole("button", { name: "결제 조건 동의 기록" }).click();
      const response = await consent;
      say("price", `P08 consent HTTP ${response.status()}`);
      expect(response.status()).toBeLessThan(300);
      await settle(page);
      await capture(page, screens, {
        id: "P08b",
        title: "동의 기록 뒤 첫 결제 대기",
        role: "대표",
        subdir: "customer",
      });
      await record(page, "첫 결제 대기", "/billing 프로모션 카드");
    });

    // 4) 첫 결제(결제 스텁)
    await guarded("P09-first-payment", async () => {
      await snapshotApi(
        page,
        "launchPaidPromotionBeforePay",
        "/api/subscriptions/launch-paid-promotion",
      );
      const pay = page.getByRole("button", { name: /^첫 결제 .*결제하기$/ });
      await expect(pay).toBeVisible({ timeout: 30_000 });
      say("price", `P09 첫 결제 버튼 문구=${(await pay.textContent())?.trim()}`);
      await pay.click();
      const dialog = page.getByRole("dialog", { name: "첫 결제를 진행할까요?" });
      await expect(dialog).toBeVisible();
      await capture(page, screens, {
        id: "P09a",
        title: "첫 결제 확인 창",
        role: "대표",
        subdir: "customer",
      });
      rows.push({
        step: "첫 결제 확인 창",
        screen: "dialog",
        amounts: (await dialog.innerText())
          .split("\n")
          .filter((l) => /원/.test(l))
          .slice(0, 12),
      });
      const paid = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === "/api/subscriptions/first-payment" &&
          r.request().method() === "POST",
        { timeout: 90_000 },
      );
      await dialog.getByRole("button", { name: "결제하기", exact: true }).click();
      const response = await paid;
      say("price", `P09 first-payment HTTP ${response.status()}`);
      expect(response.status()).toBeLessThan(300);
      await expect(dialog).toBeHidden({ timeout: 60_000 });
      await settle(page);
      await capture(page, screens, {
        id: "P09b",
        title: "첫 결제 뒤 구독·결제",
        role: "대표",
        subdir: "customer",
      });
      await record(page, "첫 결제 뒤", "/billing");
    });

    // 5) 결제 뒤 모든 가격 화면
    for (const [id, path, title] of [
      ["P10", "/billing", "구독·결제(첫 결제 뒤)"],
      ["P11", "/billing/plans", "요금제 안내(첫 결제 뒤)"],
      ["P12", "/billing/invoices", "결제 내역"],
      ["P13", "/billing/promotion-periods", "프로모션 이용 내역"],
    ] as const) {
      await guarded(id, async () => {
        await page.goto(path);
        await settle(page);
        await capture(page, screens, { id, title, role: "대표", subdir: "customer" });
        await record(page, "첫 결제 뒤", path);
      });
    }
    await guarded("P14-apis-after", async () => {
      await snapshotApi(
        page,
        "launchPaidPromotionAfter",
        "/api/subscriptions/launch-paid-promotion",
      );
      await snapshotApi(page, "subscriptionAfter", "/api/subscriptions/current");
      await snapshotApi(page, "invoices", "/api/billing/invoices");
    });
  } finally {
    await context.close();
    flush();
  }
  say("price", `summary rows=${rows.length} problems=${problems.length}`);
  expect(problems, "가격 흐름 단계 오류").toEqual([]);
});

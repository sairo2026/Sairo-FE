import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { API_ORIGIN, FRONT_ORIGIN } from "./support/env";
import { loginViaUi, openPublicPage, pageApi } from "./support/flows";
import { approveRegistration, registerOffice, registerStubCard } from "./support/office-setup";
import { prepareOperator } from "./support/operator-setup";
import { operatorStepUp, storedOperatorLogin, xsrfHeaders } from "./support/ops";
import { DB_CONTAINER, DB_NAME, sqlValue } from "./support/tenancy-db";

const plans = {
  PERSONAL: { name: "개인", monthly: 39000, first: 19500, seats: 1 },
  PRO: { name: "프로", monthly: 59000, first: 29500, seats: 3 },
  BUSINESS: { name: "비즈니스", monthly: 79000, first: 39500, seats: 5 },
} as const;
function testPlan() {
  const code = process.env.E2E_PAID_PLAN;
  if (code !== "PERSONAL" && code !== "PRO" && code !== "BUSINESS")
    throw new Error("격리 결제 검증 요금제 누락");
  const item = plans[code];
  return {
    code,
    ...item,
    regularText: item.monthly.toLocaleString("ko-KR") + "원",
    firstText: item.first.toLocaleString("ko-KR") + "원",
  };
}

async function checkPaidSeats(page: Page, stage: "confirmed" | "approved" = "approved") {
  const plan = testPlan();
  const result = await pageApi<Record<string, unknown>>(
    page,
    "GET",
    "/api/subscriptions/seat-capacity",
  );
  expect(result.status).toBe(200);
  const expected = {
    contractStatus: "ACTIVE",
    planCode: plan.code,
    occupiedSeats: 1,
    memberLimit: plan.seats,
    remainingSeats: plan.seats - 1,
    monthlyAmountWon: plan.monthly,
  };
  const mismatch = Object.entries(expected)
    .filter(([key, value]) => result.body?.[key] !== value)
    .map(([key]) => key);
  const legacy = result.body?.contractStatus === "LEGACY";
  const contractSeats =
    sqlValue(
      "SELECT count(*) FROM billing_flat_rate_contract WHERE member_limit=" +
        plan.seats +
        " AND plan_code='" +
        plan.code +
        "'",
    ) === "1";
  const seatTerm = sqlValue("SELECT count(*) FROM billing_office_seat_term") === "1";
  console.log(
    `SAIRO-EVIDENCE synthetic seats stage=${stage} legacy=${legacy} term=${seatTerm} matchingContract=${contractSeats} mismatch=${mismatch.join(",") || "none"}`,
  );
  expect(result.body).toMatchObject(expected);
  expect(contractSeats).toBe(true);
}

const policyPath = "/api/ops/launch-paid-promotion-policies";
const promotion = "/api/subscriptions/launch-paid-promotion";

async function schedule(browser: Browser, months: number) {
  const start = new Date(Date.now() - 60_000).toISOString();
  const data = {
    programCode: "SYNTHETIC_PURCHASE",
    action: "SCHEDULE",
    effectiveAt: start,
    applicationStartsAt: start,
    applicationEndsAt: new Date(Date.now() + 86_400_000).toISOString(),
    firstPaymentDiscountPercent: 50,
    freeMonthsAfterFirstPayment: months,
    eligiblePlanCodes: ["PERSONAL", "PRO", "BUSINESS"],
    capacity: null,
    firstPaymentDeadlineAt: null,
    excludeSpecialTargets: true,
    publicVisible: true,
    publicTitle: "격리 프로모션",
    publicDescription: `첫 결제 50% 할인, 이어서 ${months}개월 무료`,
    internalDescription: "일회용 시험 사무소",
    evidenceReference: "SYNTHETIC-PURCHASE",
  };
  let id: number;
  const reviewer = await storedOperatorLogin(browser, "reviewer");
  try {
    await operatorStepUp(reviewer);
    const resp = await reviewer.context.request.post(policyPath, {
      data,
      headers: await xsrfHeaders(reviewer.context),
      maxRedirects: 0,
    });
    expect(resp.status()).toBe(201);
    id = (await resp.json()).id;
    expect(Number.isSafeInteger(id)).toBe(true);
  } finally {
    await reviewer.context.close();
  }
  const billing = await storedOperatorLogin(browser, "billing");
  try {
    await operatorStepUp(billing);
    const resp = await billing.context.request.post(`${policyPath}/${id}/approve`, {
      data,
      headers: await xsrfHeaders(billing.context),
      maxRedirects: 0,
    });
    expect(resp.status()).toBe(200);
  } finally {
    await billing.context.close();
  }
  return id;
}

async function confirmV2(card: Locator, label: string) {
  const button = card.getByRole("button", { name: label, exact: true });
  const checks = card.getByRole("checkbox");
  await expect(checks).toHaveCount(2);
  for (const check of await checks.all()) {
    await expect(button).toBeDisabled();
    await expect(check).not.toBeChecked();
    await check.press("Space");
    await expect(check).toBeChecked();
  }
  await expect(button).toBeEnabled();
  await button.click();
}

async function checkRegularPurchase(browser: Browser, page: Page) {
  const office = await pageApi<{ officeId: number }>(page, "GET", "/api/offices/current");
  expect(office.status).toBe(200);
  const officeId = office.body.officeId;
  expect(Number.isSafeInteger(officeId) && officeId > 0).toBe(true);
  const steps = async () => {
    const response = await pageApi(page, "GET", "/api/subscriptions/flat-rate-contract");
    expect(response.status).toBe(200);
    return response.body;
  };
  expect(await steps()).toMatchObject({
    generalFirstPaid: { available: false, firstPaymentReady: false, reason: "OFFICE_NOT_OPENED" },
  });
  await expect(page.getByText("아직 결제를 시작할 수 없습니다", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "지금 결제", exact: true })).toBeDisabled();
  console.log("SAIRO-EVIDENCE regular purchase unavailable before individual opening");
  const billing = await storedOperatorLogin(browser, "billing");
  try {
    await operatorStepUp(billing);
    const open = await billing.context.request.post(
      "/api/ops/billing/live-billing-offices/" + officeId + "/open",
      {
        data: { reason: "격리 합성 사무소의 정상가 첫 결제 시험" },
        headers: await xsrfHeaders(billing.context),
        maxRedirects: 0,
      },
    );
    expect(open.status()).toBe(200);
    const body = await open.json();
    expect(body.open && body.officeId === officeId && body.firstPaymentCompleted === false).toBe(
      true,
    );
  } finally {
    await billing.context.close();
  }
  expect(await steps()).toMatchObject({
    generalFirstPaid: { available: true, reason: "QUOTE_REQUIRED" },
  });
  console.log("SAIRO-EVIDENCE regular quote available in one synthetic office");
  const plan = testPlan();
  const quotePath = "/api/subscriptions/flat-rate-quotes";
  const posted = (path: string) =>
    page.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === path,
    );
  await page.goto("/billing/plans");
  const response = posted(quotePath);
  await page.getByRole("button", { name: plan.name + " 견적 보기", exact: true }).click();
  const quote = await (await response).json();
  expect(quote).toMatchObject({
    acceptanceEnabled: true,
    chargeEnabled: false,
    planCode: plan.code,
    memberLimit: plan.seats,
    occupiedSeats: 1,
    vatIncluded: true,
    totalAmountWon: plan.monthly,
  });
  const accept = page.getByRole("button", { name: "견적 수락 기록" });
  await expect(accept).toBeDisabled();
  await page.getByRole("checkbox", { name: /견적 금액과 약관을 확인했고/ }).press("Space");
  const accepted = posted(quotePath + "/" + quote.quoteId + "/accept");
  await accept.click();
  expect((await accepted).ok()).toBe(true);
  await expect(page).toHaveURL(/\/billing\/plans(?:[?#]|$)/);
  const card = (name: string) =>
    page.getByRole("heading", { name, exact: true }).locator("xpath=ancestor::section[1]");
  const contract = card("유료 정액 계약 확정");
  await expect(contract).toContainText(plan.regularText);
  await confirmV2(contract, "계약 내용 확정 기록");
  await expect.poll(steps).toMatchObject({ generalFirstPaid: { reason: "CARD_REQUIRED" } });
  await checkPaidSeats(page, "confirmed");
  console.log("SAIRO-EVIDENCE regular contract recorded before card");
  await registerStubCard(page);
  await page.goto("/billing");
  const conversion = card("유료로 이어가기");
  await expect(conversion).toContainText(plan.regularText);
  await confirmV2(conversion, "유료 이어가기 동의 기록");
  await expect.poll(steps).toMatchObject({ generalFirstPaid: { firstPaymentReady: true } });
  await page.getByRole("button", { name: "지금 결제", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "지금 결제" });
  await expect(dialog).toContainText(plan.regularText);
  expect(sqlValue("SELECT count(*) FROM billing_invoice")).toBe("0");
  expect(sqlValue("SELECT count(*) FROM billing_charge_attempt")).toBe("0");
  console.log("SAIRO-EVIDENCE quote, contract and consent alone produced no charges");
  const paid = posted("/api/subscriptions/first-payment");
  await dialog.getByRole("button", { name: "결제하기", exact: true }).click();
  expect((await paid).ok()).toBe(true);
  await expect(dialog).toBeHidden();
  await page.reload();
  const current = await pageApi(page, "GET", "/api/subscriptions/current");
  expect(current.status).toBe(200);
  expect(current.body).toMatchObject({ status: "ACTIVE" });
  await checkPaidSeats(page);
  await expect(page.getByText("구독 중", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "지금 결제", exact: true })).toHaveCount(0);
  console.log("SAIRO-EVIDENCE regular subscription active after stub approval");
}

async function checkServiceInvoice(page: Page, state: "missing" | "waiting" | "paid" | "renewed") {
  const label = "첫 승인 기준 유료 이용 기간";
  const path = "/api/billing/invoices";
  const id = Number(sqlValue("SELECT max(id) FROM billing_invoice"));
  expect(Number.isSafeInteger(id) && id > 0).toBe(true);
  type Item = {
    invoiceId: number;
    status: string;
    periodStart: string;
    periodEnd: string;
    firstPaidServiceStart?: string | null;
    firstPaidServiceEnd?: string | null;
  };
  const list = await pageApi<{ items: Item[] }>(page, "GET", path + "?page=0&size=25");
  expect(list.status).toBe(200);
  const item = list.body.items.find((i) => i.invoiceId === id);
  const detail = await pageApi<Item>(page, "GET", path + "/" + id);
  expect(detail.status).toBe(200);
  const field = (column: string, pattern = "YYYY-MM-DD HH24:MI") =>
    sqlValue(
      "SELECT to_char(" +
        column +
        " AT TIME ZONE 'Asia/Seoul','" +
        pattern +
        "') FROM billing_invoice WHERE id=" +
        id,
    );
  const invoice =
    field("billing_period_start", "YYYY-MM-DD") + " ~ " + field("billing_period_end", "YYYY-MM-DD");
  const actual =
    state === "paid"
      ? field("paid_at") + " ~ " + field("service_period_end") + " (한국시간)"
      : null;
  for (const record of [item, detail.body]) {
    expect(record).toMatchObject({
      invoiceId: id,
      status: state === "waiting" ? "VERIFYING" : "PAID",
    });
    if (!record) throw new Error("합성 청구서 누락");
    const match = (time: string, column: string) => {
      expect(Date.parse(time)).toBe(
        Number(
          sqlValue(
            "SELECT floor(extract(epoch from " +
              column +
              ")*1000)::bigint FROM billing_invoice WHERE id=" +
              id,
          ),
        ),
      );
    };
    match(record.periodStart, "billing_period_start");
    match(record.periodEnd, "billing_period_end");
    if (state === "paid") {
      expect(field("paid_at", "YYYY-MM-DD")).not.toBe(field("billing_period_start", "YYYY-MM-DD"));
      match(record.firstPaidServiceStart!, "paid_at");
      match(record.firstPaidServiceEnd!, "service_period_end");
    } else if (state === "missing") {
      expect(record).not.toHaveProperty("firstPaidServiceStart");
      expect(record).not.toHaveProperty("firstPaidServiceEnd");
    } else {
      expect(record).toMatchObject({ firstPaidServiceStart: null, firstPaidServiceEnd: null });
    }
  }
  const previous = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/billing/invoices");

  const receipt = page
    .locator('a[href="/billing/invoices/' + id + '"]:visible')
    .filter({ hasText: invoice })
    .first();
  await expect(receipt).toBeVisible();
  const cell = receipt.locator("..");
  if (actual) {
    await expect(cell.getByText(label, { exact: true })).toBeVisible();
    await expect(cell.getByText(actual, { exact: true })).toBeVisible();
  } else await expect(cell.getByText(label, { exact: true })).toHaveCount(0);
  await receipt.click();
  await expect(page).toHaveURL(new RegExp("/billing/invoices/" + id + "$"));
  await expect(page.getByText(invoice, { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByText(invoice, { exact: true }).first()).toBeVisible();
  if (actual) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
    await expect(page.getByText(actual, { exact: true })).toBeVisible();
  } else await expect(page.getByText(label, { exact: true })).toHaveCount(0);
  if (previous) await page.setViewportSize(previous);
  console.log("SAIRO-EVIDENCE invoice list/detail, refresh and ledger at 320px: " + state);
}

async function verifyRenewal(browser: Browser, email: string) {
  const dir = process.env.E2E_CYCLE_DIR;
  if (
    !dir ||
    !process.env.RUNNER_TEMP ||
    !dir.startsWith(process.env.RUNNER_TEMP + "/sairo-launch.") ||
    testPlan().code !== "PERSONAL"
  )
    throw new Error("격리 갱신 전용 설정 누락");
  const advance = async (
    command: "before" | "renew" | "settle",
    phase: "window" | "declined" | "settled",
  ) => {
    writeFileSync(join(dir, command), "", { flag: "wx" });
    await expect
      .poll(
        () =>
          existsSync(join(dir, "failed"))
            ? "failed"
            : existsSync(join(dir, phase))
              ? "ready"
              : "pending",
        { timeout: 25000 },
      )
      .toBe("ready");
    const offset = Number(readFileSync(join(dir, phase), "utf8"));
    if (!Number.isSafeInteger(offset) || offset <= 0) throw new Error("격리 시각 누락");
    const { page, context } = await openPublicPage(browser);
    await context.clock.install({ time: Date.now() + offset });
    try {
      await loginViaUi(page, email, /\/(home|billing|access)$/);
      await page.goto("/billing");
      return { page, context };
    } catch (error) {
      await context.close();
      throw error;
    }
  };
  const counts = () => [
    sqlValue("SELECT count(*) FROM billing_invoice"),
    sqlValue("SELECT count(*) FROM billing_charge_attempt"),
  ];
  expect(counts()).toEqual(["1", "1"]);
  const paid = await advance("settle", "settled");
  try {
    const promo = await pageApi(paid.page, "GET", promotion);
    expect(promo.status).toBe(200);
    expect(promo.body).toMatchObject({
      state: "PAID_PERIOD",
      schedule: { confirmed: true, renewalConsentRecorded: false },
    });
    await expect(paid.page.getByLabel("확정 일정", { exact: true })).toBeVisible();
    await expect(paid.page.getByRole("button", { name: /첫 결제 .*결제하기/ })).toHaveCount(0);
    await checkPaidSeats(paid.page);
    await checkServiceInvoice(paid.page, "paid");
    expect(counts()).toEqual(["1", "1"]);
  } finally {
    await paid.context.close();
  }
  const early = await advance("before", "window");
  try {
    const card = early.page
      .getByRole("heading", { name: "출시 프로모션", exact: true })
      .locator("xpath=ancestor::section[1]");
    await expect(card.getByLabel("동의할 문구", { exact: true })).toBeVisible();
    await expect(card).toContainText(testPlan().regularText);
    await confirmV2(card, "정상 요금 전환 동의 기록");
    await expect
      .poll(async () => (await pageApi(early.page, "GET", promotion)).body)
      .toMatchObject({
        state: "FREE_PERIOD",
        schedule: { confirmed: true, renewalConsentRecorded: true },
      });
    expect(counts()).toEqual(["1", "1"]);
    console.log("SAIRO-EVIDENCE synthetic renewal consent at D-7 without charge");
  } finally {
    await early.context.close();
  }
  const late = await advance("renew", "declined");
  try {
    const { page } = late;
    const amount = testPlan().monthly;
    const current = async () =>
      await pageApi<{ latestInvoice: { invoiceId: number } }>(
        page,
        "GET",
        "/api/subscriptions/current",
      );
    expect(counts()).toEqual(["2", "2"]);
    const before = await current();
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({
      status: "PAST_DUE_GRACE",
      outstandingAmount: amount,
      canRetryPayment: true,
      latestInvoice: { status: "FAILED" },
    });
    const invoiceId = before.body.latestInvoice.invoiceId;
    expect(Number.isSafeInteger(invoiceId) && invoiceId > 0).toBe(true);
    const endpoint = "/api/subscriptions/retry-payment/confirmed";
    const wrong = await pageApi(page, "POST", endpoint, { invoiceId, amount: amount + 1 });
    expect(wrong.status).toBe(409);
    expect(counts()).toEqual(["2", "2"]);
    console.log("SAIRO-EVIDENCE synthetic decline, mismatched amount rejected without attempt");
    const button = page.getByRole("button", { name: "지금 재결제", exact: true });
    await expect(button).toBeEnabled();
    const debt = page
      .locator("dt")
      .filter({ hasText: /^밀린 금액$/ })
      .locator("xpath=following-sibling::dd[1]");
    await expect(debt).toBeVisible();
    await expect(debt).toHaveText(testPlan().regularText);
    const sent = page.waitForResponse(
      (r) => new URL(r.url()).pathname === endpoint && r.request().method() === "POST",
    );
    await button.click();
    const response = await sent;
    expect(response.request().postDataJSON()).toEqual({ invoiceId, amount });
    expect(response.status()).toBe(200);
    await expect(button).toHaveCount(0);
    const after = await current();
    expect(after.status).toBe(200);
    expect(after.body).toMatchObject({
      status: "ACTIVE",
      canRetryPayment: false,
      outstandingAmount: 0,
      latestInvoice: { invoiceId, status: "PAID" },
    });
    const replay = await pageApi(page, "POST", endpoint, { invoiceId, amount });
    expect(replay.status).toBe(409);
    await page.reload();
    await expect(page.getByText("구독 중", { exact: true }).first()).toBeVisible();
    await expect(button).toHaveCount(0);
    expect(counts()).toEqual(["2", "3"]);
    await checkServiceInvoice(page, "renewed");
    writeFileSync(join(dir, "replayed"), "", { flag: "wx" });
    await expect
      .poll(
        () =>
          existsSync(join(dir, "failed"))
            ? "failed"
            : existsSync(join(dir, "verified"))
              ? "ready"
              : "pending",
        { timeout: 15000 },
      )
      .toBe("ready");
    console.log(
      "SAIRO-EVIDENCE all three synthetic gateway requests matched unique ledger attempts and amounts",
    );
    console.log("SAIRO-EVIDENCE synthetic confirmed retry 200 and duplicate 409 on same invoice");
  } finally {
    await late.context.close();
  }
}

if (process.env.E2E_PAID_MONTHS) {
  test("격리 유료 계약과 두 동의, 첫 승인 후 원장과 확정 일정 재조회", async ({
    browser,
    request,
  }) => {
    test.setTimeout(360_000);
    expect(process.env.GITHUB_ACTIONS).toBe("true");
    expect(process.env.RUNNER_ENVIRONMENT).toBe("github-hosted");
    expect(process.env.GITHUB_EVENT_NAME).toBe("workflow_dispatch");
    expect(API_ORIGIN).toBe("http://127.0.0.1:8080");
    expect(FRONT_ORIGIN).toBe("http://localhost:3000");
    expect(DB_CONTAINER).toBe("sairo-launch-postgres");
    expect(DB_NAME).toBe("sairo_launch_e2e");
    const plan = testPlan();
    console.log("SAIRO-EVIDENCE synthetic plan " + plan.code);
    const months = Number(process.env.E2E_PAID_MONTHS);
    const regular = process.env.E2E_PAID_MONTHS === "regular";
    if (!regular) expect([1, 3]).toContain(months);

    await prepareOperator(browser, request, "reviewer", ["심사담당", "운영담당"]);
    await prepareOperator(browser, request, "billing", ["결제담당"]);
    const policyRevisionId = regular ? null : await schedule(browser, months);
    if (!regular) console.log("SAIRO-EVIDENCE synthetic policy scheduled by two operators");

    const { context, page } = await openPublicPage(browser);
    try {
      const office = await registerOffice(page, request, "합성 시험 대표", "합성 유료 시험 사무소");
      await approveRegistration(browser, office.registrationId);
      await context.clearCookies();
      await loginViaUi(page, office.owner.email, /\/(home|billing|access)$/);
      await page.goto("/billing");
      if (regular) {
        await checkRegularPurchase(browser, page);
        return;
      }
      const card = page
        .getByRole("heading", { name: "출시 프로모션", exact: true })
        .locator("xpath=ancestor::section[1]");
      const readPromotion = async () => {
        const result = await pageApi(page, "GET", promotion);
        expect(result.status).toBe(200);
        return result.body;
      };
      expect(await readPromotion()).toMatchObject({
        state: "ELIGIBLE",
        policy: {
          programCode: "SYNTHETIC_PURCHASE",
          policyRevisionId,
          freeMonths: months,
          discountPercent: 50,
        },
      });
      await expect(card).toContainText(`첫 결제 50% 할인, 이어서 ${months}개월 무료`);
      await card.getByRole("radio", { name: new RegExp("^" + plan.name) }).click();
      await expect(card.getByLabel("신청 확정 문구", { exact: true })).toBeVisible();
      await expect(card).toContainText(plan.firstText);
      const confirmed = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === promotion + "/contract" && r.request().method() === "POST",
      );
      await confirmV2(card, "이 요금제로 신청 확정");
      const status = (await confirmed).status();
      console.log("SAIRO-EVIDENCE promotion contract response " + status);
      expect([200, 201]).toContain(status);
      const contract = {
        planCode: plan.code,
        monthlyAmountWon: plan.monthly,
        memberLimit: plan.seats,
        vatIncluded: true,
        discountPercent: 50,
        discountAmountWon: plan.monthly - plan.first,
        firstPaymentAmountWon: plan.first,
        freeMonths: months,
      };
      expect(await readPromotion()).toMatchObject({ state: "CARD_REQUIRED", contract });
      await checkPaidSeats(page, "confirmed");
      const before = await pageApi(page, "GET", "/api/subscriptions/current");
      expect(before.status).toBe(200);
      expect(before.body).toMatchObject({
        readiness: { cardRegistrationAvailable: true, hasBillingKey: false },
      });
      console.log("SAIRO-EVIDENCE synthetic card registration available");
      await expect(card.getByRole("link", { name: "카드 등록", exact: true })).toBeVisible();
      await registerStubCard(page);
      await page.goto("/billing");
      await expect(card.getByLabel("동의할 문구", { exact: true })).toBeVisible();
      await confirmV2(card, "결제 조건 동의 기록");
      await card
        .getByRole("button", { name: "첫 결제 " + plan.firstText + " 결제하기", exact: true })
        .click();
      const dialog = page.getByRole("dialog", { name: "첫 결제를 진행할까요?" });
      await expect(dialog).toBeVisible();
      expect(sqlValue("SELECT count(*) FROM billing_invoice")).toBe("0");
      expect(sqlValue("SELECT count(*) FROM billing_charge_attempt")).toBe("0");
      console.log("SAIRO-EVIDENCE contract and V2 consent alone produced no charges");
      const paid = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === "/api/subscriptions/first-payment" &&
          r.request().method() === "POST",
      );
      await dialog.getByRole("button", { name: "결제하기", exact: true }).click();
      const response = await paid;
      if (process.env.E2E_VERIFY_RENEWAL === "1") {
        console.log("SAIRO-EVIDENCE synthetic payment in progress HTTP " + response.status());
        expect(response.ok()).toBe(true);
        await expect(dialog).toBeHidden();
        await page.reload();
        await expect(card).toContainText("결제사에 첫 결제 결과를 확인하고 있습니다");
        await expect(card.getByRole("button", { name: /첫 결제 .*결제하기/ })).toHaveCount(0);
        expect(await readPromotion()).toMatchObject({ state: "PAYMENT_VERIFYING", contract });
        await checkServiceInvoice(page, "waiting");
        await page.close();
        await verifyRenewal(browser, office.owner.email);
        return;
      }
      expect(response.ok()).toBe(true);
      await expect(dialog).toBeHidden();
      await page.reload();
      await expect(card).toContainText(`할인 결제 기간이 끝나면 ${months}개월 무료`);
      await expect(card.getByLabel("확정 일정", { exact: true })).toBeVisible();
      await expect(card.getByRole("button", { name: /첫 결제 .*결제하기/ })).toHaveCount(0);
      expect(await readPromotion()).toMatchObject({
        state: "PAID_PERIOD",
        contract,
        schedule: { confirmed: true, renewalConsentRecorded: false },
      });
      const current = await pageApi(page, "GET", "/api/subscriptions/current");
      expect(current.status).toBe(200);
      expect(current.body).toMatchObject({ status: "ACTIVE" });
      await checkPaidSeats(page);
      if (process.env.E2E_LEGACY_INVOICE === "1") await checkServiceInvoice(page, "missing");
      console.log(
        `SAIRO-EVIDENCE one stub approval, confirmed ${months}-month benefit, no renewal consent`,
      );
    } finally {
      await context.close();
    }
  });
}

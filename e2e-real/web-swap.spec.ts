import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { API_ORIGIN, FRONT_ORIGIN } from "./support/env";
import { loginViaUi, openPublicPage, pageApi } from "./support/flows";
import { approveRegistration, registerOffice, registerStubCard } from "./support/office-setup";
import { prepareOperator } from "./support/operator-setup";
import { operatorStepUp, storedOperatorLogin, xsrfHeaders } from "./support/ops";
import { DB_CONTAINER, DB_NAME, sqlExec, sqlValue } from "./support/tenancy-db";

/**
 * 지금 운영 중인 웹과 새 결제 웹을 같은 서버와 DB 앞에서 번갈아 띄운다.
 * 웹만 먼저 바꾸거나 되돌려도 결제, 동의, 원장이 그대로인지 본다. 가짜 결제대행만 쓴다.
 */
const plans = {
  PERSONAL: { name: "개인", first: "19,500원", monthly: "39,000원" },
  PRO: { name: "프로", first: "29,500원", monthly: "59,000원" },
  BUSINESS: { name: "비즈니스", first: "39,500원", monthly: "79,000원" },
} as const;
type Plan = keyof typeof plans;
type Web = "live" | "next";
type Office = { label: string; email: string; id: number; plan: Plan };

const promotion = "/api/subscriptions/launch-paid-promotion";
const firstPayment = "/api/subscriptions/first-payment";
const policyPath = "/api/ops/launch-paid-promotion-policies";

/** 지금 운영 중인 서버. 무료 3개월 조건만 팔고 카드 등록 시각을 주지 않는다. */
const PRODUCTION_SERVER = "c5d3b4d84199eb1ed2e3afc37f32a50d40fecb22";
const webOnProductionServer =
  process.env.E2E_VERIFY_WEB_SWAP === "1" && process.env.LAUNCH_BE_REF === PRODUCTION_SERVER;
/** 카드 등록 시각은 새 웹과 새 서버가 만났을 때만 동의 요청에 실린다. */
function sendsCardVersion(side: Web): boolean {
  if (webOnProductionServer) return false;
  const returnsToNewer =
    process.env.E2E_VERIFY_SERVER_SWAP === "1" && process.env.LIVE_BE_REF !== PRODUCTION_SERVER;
  return side === "next" || returnsToNewer;
}

function note(text: string) {
  console.log("SAIRO-EVIDENCE " + text);
}

function swapDir(): string {
  const dir = process.env.E2E_SWAP_DIR;
  if (!dir || !dir.startsWith(process.env.RUNNER_TEMP + "/sairo-launch."))
    throw new Error("격리 교체 전용 설정 누락");
  return dir;
}

let swaps = 0;
async function serve(web: Web) {
  const dir = swapDir();
  swaps += 1;
  const order = join(dir, String(swaps));
  writeFileSync(order + ".want", web, { flag: "wx" });
  await expect
    .poll(
      () =>
        existsSync(order + ".failed") ? "failed" : existsSync(order + ".done") ? "ready" : "wait",
      { timeout: 90_000 },
    )
    .toBe("ready");
  const served = readFileSync(order + ".done", "utf8").trim();
  expect(served).toBe(web === "live" ? process.env.LIVE_WEB_REF : process.env.NEXT_WEB_REF);
  note(`web swap ${swaps} ${web} ${served}`);
}

/** 웹은 그대로 두고 서버만 바꾼다. 새 연결로 화면 서버를 거친 응답까지 확인한 뒤 이어 간다. */
async function serveServer(server: Web) {
  swaps += 1;
  const order = join(swapDir(), String(swaps));
  writeFileSync(order + ".want", server, { flag: "wx" });
  await expect
    .poll(
      () =>
        existsSync(order + ".failed") ? "failed" : existsSync(order + ".done") ? "ready" : "wait",
      { timeout: 360_000 },
    )
    .toBe("ready");
  await expect
    .poll(
      async () =>
        fetch(FRONT_ORIGIN + "/api/public/launch-offer")
          .then((response) => response.status)
          .catch(() => 0),
      { timeout: 30_000 },
    )
    .toBe(200);
  note(`server swap ${swaps} ${server} ${readFileSync(order + ".done", "utf8").trim()}`);
}

/**
 * 결제 기록 전체의 지문. 화면을 열어 보기만 했을 때 어떤 줄도 바뀌지 않았는지 비교한다.
 * 새 서버의 DB 확장이 더한 빈 열은 변경이 아니므로, 줄마다 값이 있는 항목을 이름과 함께 모두 비교한다.
 */
function ledger(): string {
  const tables = [
    "billing_invoice",
    "billing_charge_attempt",
    "billing_flat_rate_contract",
    "billing_flat_rate_paid_consent",
    "billing_launch_paid_promotion_claim",
    "billing_launch_paid_promotion_benefit",
    "subscription_purchase_consent",
  ];
  return tables
    .map((table) => {
      const value = sqlValue(
        `SELECT count(*) || ':' || coalesce(md5(string_agg(r, '|' ORDER BY r)), '-') FROM (SELECT jsonb_strip_nulls(to_jsonb(t))::text AS r FROM ${table} t) rows`,
      );
      return `${table}=${value}`;
    })
    .join("\n");
}

const attempts = (office?: Office) =>
  Number(
    sqlValue(
      "SELECT count(*) FROM billing_charge_attempt a JOIN billing_invoice i ON i.id=a.invoice_id" +
        (office ? ` WHERE i.office_id=${office.id}` : ""),
    ),
  );
const invoices = (office: Office) =>
  Number(sqlValue(`SELECT count(*) FROM billing_invoice WHERE office_id=${office.id}`));

const windowStart = new Date(Date.now() - 60_000).toISOString();
const windowEnd = new Date(Date.now() + 86_400_000).toISOString();

async function applyPolicy(
  browser: Browser,
  action: "SCHEDULE" | "REVISE" | "PAUSE",
  months: number,
) {
  const data = {
    programCode: "SYNTHETIC_PURCHASE",
    action,
    effectiveAt: action === "SCHEDULE" ? windowStart : new Date().toISOString(),
    applicationStartsAt: windowStart,
    applicationEndsAt: windowEnd,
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
    evidenceReference: "SYNTHETIC-SWAP-" + action,
  };
  const reviewer = await storedOperatorLogin(browser, "reviewer");
  let id: number;
  try {
    await operatorStepUp(reviewer);
    const proposed = await reviewer.context.request.post(policyPath, {
      data,
      headers: await xsrfHeaders(reviewer.context),
      maxRedirects: 0,
    });
    expect(proposed.status()).toBe(201);
    id = (await proposed.json()).id;
    expect(Number.isSafeInteger(id)).toBe(true);
  } finally {
    await reviewer.context.close();
  }
  const billing = await storedOperatorLogin(browser, "billing");
  try {
    await operatorStepUp(billing);
    const approved = await billing.context.request.post(`${policyPath}/${id}/approve`, {
      data,
      headers: await xsrfHeaders(billing.context),
      maxRedirects: 0,
    });
    expect(approved.status()).toBe(200);
  } finally {
    await billing.context.close();
  }
  note(`policy ${action} freeMonths=${months} approved by another operator`);
}

async function newOffice(
  browser: Browser,
  request: Parameters<typeof registerOffice>[1],
  label: string,
  plan: Plan,
): Promise<Office> {
  const { context, page } = await openPublicPage(browser);
  try {
    const office = await registerOffice(
      page,
      request,
      `합성 대표 ${label}`,
      `합성 사무소 ${label}`,
    );
    await approveRegistration(browser, office.registrationId);
    await context.clearCookies();
    await loginViaUi(page, office.owner.email, /\/(home|billing|access)$/);
    const current = await pageApi<{ officeId: number }>(page, "GET", "/api/offices/current");
    expect(current.status).toBe(200);
    expect(Number.isSafeInteger(current.body.officeId)).toBe(true);
    return { label, email: office.owner.email, id: current.body.officeId, plan };
  } finally {
    await context.close();
  }
}

/** 대표로 다시 로그인해 결제 화면을 연다. 바뀐 웹을 새로 받은 상태와 같다. */
async function atBilling<T>(browser: Browser, office: Office, run: (page: Page) => Promise<T>) {
  const { context, page } = await openPublicPage(browser);
  try {
    await loginViaUi(page, office.email, /\/(home|billing|access)$/);
    await page.goto("/billing");
    return await run(page);
  } finally {
    await context.close();
  }
}

const promotionCard = (page: Page) => cardNamed(page, "출시 프로모션");
const cardNamed = (page: Page, name: string) =>
  page.getByRole("heading", { name, exact: true }).locator("xpath=ancestor::section[1]");

async function readPromotion(page: Page) {
  const result = await pageApi<Record<string, unknown>>(page, "GET", promotion);
  expect(result.status).toBe(200);
  return result.body;
}

async function confirmBoth(card: Locator, label: string) {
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

const posted = (page: Page, path: string) =>
  page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname === path,
  );

async function confirmContract(page: Page, office: Office, months: number) {
  const plan = plans[office.plan];
  const card = promotionCard(page);
  await expect(card).toContainText(`이어서 ${months}개월 무료`);
  await card.getByRole("radio", { name: new RegExp("^" + plan.name) }).click();
  await expect(card.getByLabel("신청 확정 문구", { exact: true })).toBeVisible();
  await expect(card).toContainText(plan.first);
  const confirmed = posted(page, promotion + "/contract");
  await confirmBoth(card, "이 요금제로 신청 확정");
  expect([200, 201]).toContain((await confirmed).status());
  expect(await readPromotion(page)).toMatchObject({
    state: "CARD_REQUIRED",
    contract: { planCode: office.plan, freeMonths: months },
  });
}

/** 카드를 등록한다. hidden이면 카드사가 끝자리를 알려 주지 않은 상태로 만든다. */
async function addCard(page: Page, office: Office, hidden = false) {
  await registerStubCard(page);
  if (hidden)
    expect(
      sqlExec(
        `UPDATE billing_customer SET card_last4=NULL WHERE office_id=${office.id} AND billing_key_registered_at IS NOT NULL`,
      ),
    ).toBe("UPDATE 1");
  await page.goto("/billing");
}

async function consent(page: Page, web: Web) {
  const card = promotionCard(page);
  await expect(card.getByLabel("동의할 문구", { exact: true })).toBeVisible();
  const sent = posted(page, promotion + "/consent");
  await confirmBoth(card, "결제 조건 동의 기록");
  const response = await sent;
  const body = response.request().postDataJSON() as Record<string, unknown>;
  // 지금 웹은 카드 등록 시각을 모르고, 새 웹만 서버가 준 값을 되돌려 보낸다. 실제로 어느 웹이 떴는지도 여기서 드러난다.
  expect("expectedCardRegisteredAt" in body).toBe(sendsCardVersion(web));
  return response;
}

async function pressFirstPayment(page: Page, office: Office, earlier = 0) {
  const card = promotionCard(page);
  await card
    .getByRole("button", { name: `첫 결제 ${plans[office.plan].first} 결제하기`, exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "첫 결제를 진행할까요?" });
  await expect(dialog).toBeVisible();
  expect(attempts(office)).toBe(earlier);
  const sent = posted(page, firstPayment);
  await dialog.getByRole("button", { name: "결제하기", exact: true }).click();
  return sent;
}

async function payPromotion(page: Page, office: Office, months: number) {
  const response = await pressFirstPayment(page, office);
  expect(response.ok()).toBe(true);
  await expect
    .poll(() => readPromotion(page))
    .toMatchObject({
      state: "PAID_PERIOD",
      contract: { planCode: office.plan, freeMonths: months },
      schedule: { confirmed: true },
    });
  expect([invoices(office), attempts(office)]).toEqual([1, 1]);
  return response.request().postDataJSON() as unknown;
}

/** 결제를 마친 사무소의 화면이 정상으로 열리고 다시 결제할 단추가 없는지 본다. */
async function expectPaid(browser: Browser, office: Office, web: Web) {
  await atBilling(browser, office, async (page) => {
    await expect(page.getByText("구독 중", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /첫 결제 .*결제하기/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "지금 결제", exact: true })).toHaveCount(0);
    const current = await pageApi<Record<string, unknown>>(
      page,
      "GET",
      "/api/subscriptions/current",
    );
    expect(current.status).toBe(200);
    expect(current.body).toMatchObject({ status: "ACTIVE" });
  });
  note(`${web} web shows paid office ${office.label} without another charge button`);
}

/** 승인 결과를 아직 모르는 사무소. 어느 웹에서도 다시 청구할 수 없어야 한다. */
async function expectUnresolved(browser: Browser, office: Office, web: Web) {
  await atBilling(browser, office, async (page) => {
    expect(await readPromotion(page)).toMatchObject({ state: "PAYMENT_VERIFYING" });
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
    for (const button of await page
      .getByRole("button", { name: /첫 결제 .*결제하기|^지금 결제$/ })
      .all())
      await expect(button).toBeDisabled();
  });
  expect([invoices(office), attempts(office)]).toEqual([1, 1]);
  note(`${web} web keeps unresolved office ${office.label} from charging twice`);
}

/** 결제 결과를 다시 묻는 정기 작업이 마지막으로 시작한 때. 끝나지 않은 작업은 잠금이 30분으로 남아 있다. */
const lastBillingJob = () =>
  String(sqlValue("SELECT locked_at::text FROM shedlock WHERE name='billing-cycle'") ?? "");

/** seen 뒤에 시작한 정기 작업이 한 번 이상 끝날 때까지 기다린다. 작업은 5분마다 돈다. */
async function billingJobAfter(seen: string) {
  await expect
    .poll(
      () =>
        sqlValue(
          `SELECT count(*) FROM shedlock WHERE name='billing-cycle' AND locked_at::text > '${seen}' AND lock_until < locked_at + interval '29 minutes'`,
        ),
      { timeout: 420_000, intervals: [5_000] },
    )
    .toBe("1");
}

/** 단추 없이 앞서 보낸 것과 같은 첫 결제 요청을 새 키로 보내도 서버가 막는지 본다. */
async function expectSecondChargeRefused(
  browser: Browser,
  office: Office,
  body: unknown,
  server: Web,
) {
  await atBilling(browser, office, async (page) => {
    const again = await pageApi<{ code?: string }>(page, "POST", firstPayment, body, {
      "Idempotency-Key": crypto.randomUUID(),
    });
    expect(again.status).toBe(409);
    expect([invoices(office), attempts(office)]).toEqual([1, 1]);
    note(`${server} server refused another charge for ${office.label} ${again.status}`);
  });
}

async function payRegular(browser: Browser, office: Office) {
  const plan = plans[office.plan];
  await atBilling(browser, office, async (page) => {
    const state = await readPromotion(page);
    expect(state.state).not.toBe("ELIGIBLE");
    await expect(page.getByRole("button", { name: "이 요금제로 신청 확정" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "지금 결제", exact: true })).toBeDisabled();
    expect([invoices(office), attempts(office)]).toEqual([0, 0]);
  });
  note("paused applications refuse a new office without charge");
  const operator = await storedOperatorLogin(browser, "billing");
  try {
    await operatorStepUp(operator);
    const open = await operator.context.request.post(
      `/api/ops/billing/live-billing-offices/${office.id}/open`,
      {
        data: { reason: "격리 합성 사무소의 정상가 첫 결제 시험" },
        headers: await xsrfHeaders(operator.context),
        maxRedirects: 0,
      },
    );
    expect(open.status()).toBe(200);
  } finally {
    await operator.context.close();
  }
  await atBilling(browser, office, async (page) => {
    const quotePath = "/api/subscriptions/flat-rate-quotes";
    await page.goto("/billing/plans");
    const quoted = posted(page, quotePath);
    await page.getByRole("button", { name: plan.name + " 견적 보기", exact: true }).click();
    const quote = await (await quoted).json();
    await page.getByRole("checkbox", { name: /견적 금액과 약관을 확인했고/ }).press("Space");
    const accepted = posted(page, `${quotePath}/${quote.quoteId}/accept`);
    await page.getByRole("button", { name: "견적 수락 기록" }).click();
    expect((await accepted).ok()).toBe(true);
    const contract = cardNamed(page, "유료 정액 계약 확정");
    await expect(contract).toContainText(plan.monthly);
    await confirmBoth(contract, "계약 내용 확정 기록");
    const steps = async () =>
      (await pageApi(page, "GET", "/api/subscriptions/flat-rate-contract")).body;
    await expect.poll(steps).toMatchObject({ generalFirstPaid: { reason: "CARD_REQUIRED" } });
    await addCard(page, office);
    const conversion = cardNamed(page, "유료로 이어가기");
    await expect(conversion).toContainText(plan.monthly);
    await confirmBoth(conversion, "유료 이어가기 동의 기록");
    await expect.poll(steps).toMatchObject({ generalFirstPaid: { firstPaymentReady: true } });
    await page.getByRole("button", { name: "지금 결제", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "지금 결제" });
    await expect(dialog).toContainText(plan.monthly);
    expect(attempts(office)).toBe(0);
    const paid = posted(page, firstPayment);
    await dialog.getByRole("button", { name: "결제하기", exact: true }).click();
    expect((await paid).ok()).toBe(true);
  });
  expect([invoices(office), attempts(office)]).toEqual([1, 1]);
  note("regular first payment completed on the next web");
}

if (webOnProductionServer) {
  test("지금 운영 서버 위에서 새 웹으로 바꿨다가 되돌려도 3개월 계약, 결제, 원장이 유지된다", async ({
    browser,
    request,
  }) => {
    test.setTimeout(1_800_000);
    expect(process.env.GITHUB_ACTIONS).toBe("true");
    expect(process.env.RUNNER_ENVIRONMENT).toBe("github-hosted");
    expect(process.env.GITHUB_EVENT_NAME).toBe("workflow_dispatch");
    expect(API_ORIGIN).toBe("http://127.0.0.1:8080");
    expect(FRONT_ORIGIN).toBe("http://localhost:3000");
    expect(DB_CONTAINER).toBe("sairo-launch-postgres");
    expect(DB_NAME).toBe("sairo_launch_e2e");

    await prepareOperator(browser, request, "reviewer", ["심사담당", "운영담당"]);
    await prepareOperator(browser, request, "billing", ["결제담당"]);

    const agree = async (office: Office, web: Web) =>
      atBilling(browser, office, async (page) => {
        await confirmContract(page, office, 3);
        await addCard(page, office);
        expect((await consent(page, web)).ok()).toBe(true);
      });

    // 1. 지금 웹에서 결제한 사무소, 동의까지만 한 사무소, 승인 결과를 모르는 사무소를 만든다.
    await serve("live");
    await applyPolicy(browser, "SCHEDULE", 3);
    const early = await newOffice(browser, request, "먼저결제", "PRO");
    await agree(early, "live");
    const earlyBody = await atBilling(browser, early, (page) => payPromotion(page, early, 3));
    const agreed = await newOffice(browser, request, "먼저동의", "BUSINESS");
    await agree(agreed, "live");
    const unresolved = await newOffice(browser, request, "승인확인", "PERSONAL");
    await agree(unresolved, "live");
    const hold = join(swapDir(), "gateway-hold");
    writeFileSync(hold, "", { flag: "wx" });
    await expect.poll(() => existsSync(hold + "ing"), { timeout: 10_000 }).toBe(true);
    const unresolvedBody = await atBilling(browser, unresolved, async (page) => {
      const response = await pressFirstPayment(page, unresolved);
      await expect.poll(() => attempts(unresolved)).toBe(1);
      return response.request().postDataJSON() as unknown;
    });
    rmSync(hold);
    await expect.poll(() => existsSync(hold + "ing"), { timeout: 10_000 }).toBe(false);

    // 2. 새 웹으로 바꾼다. 앞서 한 동의로 이어서 결제하고, 새 사무소도 같은 조건으로 결제한다.
    let before = ledger();
    await serve("next");
    await expectPaid(browser, early, "next");
    await expectUnresolved(browser, unresolved, "next");
    expect(ledger()).toBe(before);
    await atBilling(browser, agreed, (page) => payPromotion(page, agreed, 3));
    note("next web charged a consent recorded on the live web once");
    const three = await newOffice(browser, request, "삼개월", "PERSONAL");
    await agree(three, "next");
    await atBilling(browser, three, (page) => payPromotion(page, three, 3));
    const waiting = await newOffice(browser, request, "결제전", "PRO");
    await agree(waiting, "next");

    // 3. 새 신청을 멈추고 웹을 되돌린다. 정기 결제 작업이 한 번 더 돌아도 기록은 그대로다.
    await applyPolicy(browser, "PAUSE", 3);
    before = ledger();
    await serve("live");
    for (const office of [early, agreed, three]) await expectPaid(browser, office, "live");
    await expectUnresolved(browser, unresolved, "live");
    await expectSecondChargeRefused(browser, early, earlyBody, "live");
    await expectSecondChargeRefused(browser, unresolved, unresolvedBody, "live");
    await billingJobAfter(lastBillingJob());
    expect(ledger()).toBe(before);
    note("returning to the live web left every billing record unchanged on the production server");
    await atBilling(browser, waiting, (page) => payPromotion(page, waiting, 3));
    note("live web charged a consent recorded on the next web once while applications are paused");

    // 4. 다시 새 웹으로 올린다.
    before = ledger();
    await serve("next");
    for (const office of [early, agreed, three, waiting]) await expectPaid(browser, office, "next");
    await expectUnresolved(browser, unresolved, "next");
    expect(ledger()).toBe(before);
    expect(attempts()).toBe(5);
    note("four web swaps on the production server finished with five invoices and five attempts");
  });
}

if (process.env.E2E_VERIFY_WEB_SWAP === "1" && !webOnProductionServer) {
  test("운영 웹과 새 웹을 번갈아 띄워도 동의, 결제, 원장이 유지된다", async ({
    browser,
    request,
  }) => {
    test.setTimeout(1_800_000);
    expect(process.env.GITHUB_ACTIONS).toBe("true");
    expect(process.env.RUNNER_ENVIRONMENT).toBe("github-hosted");
    expect(process.env.GITHUB_EVENT_NAME).toBe("workflow_dispatch");
    expect(API_ORIGIN).toBe("http://127.0.0.1:8080");
    expect(FRONT_ORIGIN).toBe("http://localhost:3000");
    expect(DB_CONTAINER).toBe("sairo-launch-postgres");
    expect(DB_NAME).toBe("sairo_launch_e2e");

    await prepareOperator(browser, request, "reviewer", ["심사담당", "운영담당"]);
    await prepareOperator(browser, request, "billing", ["결제담당"]);

    // 1. 서버만 새 판이고 웹은 지금 운영 중인 판이다.
    await serve("live");
    await applyPolicy(browser, "SCHEDULE", 3);
    const three = await newOffice(browser, request, "삼개월", "PRO");
    await atBilling(browser, three, async (page) => {
      await confirmContract(page, three, 3);
      await addCard(page, three);
      expect((await consent(page, "live")).ok()).toBe(true);
      await payPromotion(page, three, 3);
    });
    note("live web completed three free months on the next server");

    const hidden = await newOffice(browser, request, "끝자리", "PERSONAL");
    await atBilling(browser, hidden, async (page) => {
      await confirmContract(page, hidden, 3);
      await addCard(page, hidden, true);
      const refused = await consent(page, "live");
      expect(refused.status()).toBeGreaterThanOrEqual(400);
      expect(refused.status()).toBeLessThan(500);
      await expect(page.getByRole("button", { name: /첫 결제 .*결제하기/ })).toHaveCount(0);
      expect([invoices(hidden), attempts(hidden)]).toEqual([0, 0]);
      note(`live web consent without card digits refused ${refused.status()} and not charged`);
    });

    await applyPolicy(browser, "REVISE", 1);
    const one = await newOffice(browser, request, "일개월", "PRO");
    await atBilling(browser, one, async (page) => {
      await confirmContract(page, one, 1);
      await addCard(page, one);
      expect((await consent(page, "live")).ok()).toBe(true);
      await payPromotion(page, one, 1);
    });
    note("live web completed one free month on the next server");

    // 2. 새 웹으로 바꾼다. 거절됐던 사무소는 새로고침만으로 이어 간다.
    let before = ledger();
    await serve("next");
    for (const office of [three, one]) await expectPaid(browser, office, "next");
    expect(ledger()).toBe(before);
    await atBilling(browser, hidden, async (page) => {
      expect((await consent(page, "next")).ok()).toBe(true);
      await payPromotion(page, hidden, 3);
    });
    note("next web recovered the refused office and kept its three free months");

    const waiting = await newOffice(browser, request, "결제전", "BUSINESS");
    await atBilling(browser, waiting, async (page) => {
      await confirmContract(page, waiting, 1);
      await addCard(page, waiting);
      expect((await consent(page, "next")).ok()).toBe(true);
    });
    const unresolved = await newOffice(browser, request, "승인확인", "PERSONAL");
    const hold = join(swapDir(), "gateway-hold");
    await atBilling(browser, unresolved, async (page) => {
      await confirmContract(page, unresolved, 1);
      await addCard(page, unresolved);
      expect((await consent(page, "next")).ok()).toBe(true);
      writeFileSync(hold, "", { flag: "wx" });
      await expect.poll(() => existsSync(hold + "ing"), { timeout: 10_000 }).toBe(true);
      await pressFirstPayment(page, unresolved);
      await expect.poll(() => attempts(unresolved)).toBe(1);
    });
    rmSync(hold);
    await expect.poll(() => existsSync(hold + "ing"), { timeout: 10_000 }).toBe(false);
    await expectUnresolved(browser, unresolved, "next");

    // 3. 새 신청을 멈춘 상태에서도 정상가 첫 결제와 기존 계약은 그대로다.
    await applyPolicy(browser, "PAUSE", 1);
    const regular = await newOffice(browser, request, "정상가", "PRO");
    await payRegular(browser, regular);

    // 4. 웹을 지금 운영 판으로 되돌린다.
    const paid = [three, one, hidden, regular];
    before = ledger();
    await serve("live");
    for (const office of paid) await expectPaid(browser, office, "live");
    await expectUnresolved(browser, unresolved, "live");
    expect(ledger()).toBe(before);
    note("returning to the live web left every billing record unchanged");
    await atBilling(browser, waiting, (page) => payPromotion(page, waiting, 1));
    note("live web paid a contract confirmed on the next web while applications are paused");

    // 5. 다시 새 웹으로 올린다.
    before = ledger();
    await serve("next");
    for (const office of [...paid, waiting]) await expectPaid(browser, office, "next");
    await expectUnresolved(browser, unresolved, "next");
    expect(ledger()).toBe(before);
    expect(attempts()).toBe(6);
    note("four web swaps finished with six offices, six invoices and six attempts");
  });
}

if (process.env.E2E_VERIFY_SERVER_SWAP === "1") {
  // 웹은 새 판이다. 등록 시각은 새 서버만 주므로, 지금 서버에서는 동의 요청에 실리지 않아야 한다(consent의 live).
  test("서버를 올렸다가 되돌려도 3개월 계약, 결제, 원장이 유지된다", async ({
    browser,
    request,
  }) => {
    test.setTimeout(2_400_000);
    expect(process.env.GITHUB_ACTIONS).toBe("true");
    expect(process.env.RUNNER_ENVIRONMENT).toBe("github-hosted");
    expect(process.env.GITHUB_EVENT_NAME).toBe("workflow_dispatch");
    expect(API_ORIGIN).toBe("http://127.0.0.1:8080");
    expect(FRONT_ORIGIN).toBe("http://localhost:3000");
    expect(DB_CONTAINER).toBe("sairo-launch-postgres");
    expect(DB_NAME).toBe("sairo_launch_e2e");

    await prepareOperator(browser, request, "reviewer", ["심사담당", "운영담당"]);
    await prepareOperator(browser, request, "billing", ["결제담당"]);

    // 1. 지금 운영 중인 서버에서 결제한 사무소와 동의까지만 한 사무소를 만든다.
    await applyPolicy(browser, "SCHEDULE", 3);
    const early = await newOffice(browser, request, "먼저결제", "PRO");
    const earlyBody = await atBilling(browser, early, async (page) => {
      await confirmContract(page, early, 3);
      await addCard(page, early);
      expect((await consent(page, "live")).ok()).toBe(true);
      return payPromotion(page, early, 3);
    });
    const agreed = await newOffice(browser, request, "먼저동의", "BUSINESS");
    await atBilling(browser, agreed, async (page) => {
      await confirmContract(page, agreed, 3);
      await addCard(page, agreed);
      expect((await consent(page, "live")).ok()).toBe(true);
    });

    // 2. 서버를 올린다.
    let before = ledger();
    await serveServer("next");
    await expectPaid(browser, early, "next");
    expect(ledger()).toBe(before);
    await atBilling(browser, agreed, (page) => payPromotion(page, agreed, 3));
    note("next server charged a consent recorded on the live server once");

    const three = await newOffice(browser, request, "삼개월", "PRO");
    const threeBody = await atBilling(browser, three, async (page) => {
      await confirmContract(page, three, 3);
      await addCard(page, three, true);
      expect((await consent(page, "next")).ok()).toBe(true);
      return payPromotion(page, three, 3);
    });
    const waiting = await newOffice(browser, request, "결제전", "BUSINESS");
    await atBilling(browser, waiting, async (page) => {
      await confirmContract(page, waiting, 3);
      await addCard(page, waiting);
      expect((await consent(page, "next")).ok()).toBe(true);
    });
    const unresolved = await newOffice(browser, request, "승인확인", "PERSONAL");
    const hold = join(swapDir(), "gateway-hold");
    const unresolvedBody = await atBilling(browser, unresolved, async (page) => {
      await confirmContract(page, unresolved, 3);
      await addCard(page, unresolved);
      expect((await consent(page, "next")).ok()).toBe(true);
      writeFileSync(hold, "", { flag: "wx" });
      await expect.poll(() => existsSync(hold + "ing"), { timeout: 10_000 }).toBe(true);
      const response = await pressFirstPayment(page, unresolved);
      await expect.poll(() => attempts(unresolved)).toBe(1);
      return response.request().postDataJSON() as unknown;
    });
    rmSync(hold);
    await expect.poll(() => existsSync(hold + "ing"), { timeout: 10_000 }).toBe(false);
    await expectUnresolved(browser, unresolved, "next");

    // 승인 결과를 모르던 결제가 주문 조회로 실패 확정된 사무소. 대표가 다시 누르기 전에는 청구되지 않아야 한다.
    const ended = await newOffice(browser, request, "실패확정", "PERSONAL");
    await atBilling(browser, ended, async (page) => {
      await confirmContract(page, ended, 3);
      await addCard(page, ended);
      expect((await consent(page, "next")).ok()).toBe(true);
      writeFileSync(hold, "", { flag: "wx" });
      await expect.poll(() => existsSync(hold + "ing"), { timeout: 10_000 }).toBe(true);
      await pressFirstPayment(page, ended);
      await expect.poll(() => attempts(ended)).toBe(1);
    });
    rmSync(hold);
    await expect.poll(() => existsSync(hold + "ing"), { timeout: 10_000 }).toBe(false);
    const lastAttempt = (column: string) =>
      sqlValue(
        `SELECT coalesce(a.${column}::text, '') FROM billing_charge_attempt a JOIN billing_invoice i ON i.id=a.invoice_id WHERE i.office_id=${ended.id} ORDER BY a.id DESC LIMIT 1`,
      );
    writeFileSync(join(swapDir(), "order-ended"), String(lastAttempt("pg_order_id")), {
      flag: "wx",
    });
    const endedJob = lastBillingJob();
    // 정기 작업은 5분마다 돌고, 보낸 지 3분이 지나야 닫는다.
    await billingJobAfter(endedJob);
    await expect
      .poll(() => lastAttempt("failure_reason"), { timeout: 600_000, intervals: [5_000] })
      .toBe("CLOSED_BY_ORDER_INQUIRY");
    expect([invoices(ended), attempts(ended)]).toEqual([1, 1]);
    note("next server closed an unanswered order after the provider reported no approval");

    // 3. 새 신청을 멈추고 서버를 되돌린다. 1개월 계약은 아직 없다.
    await applyPolicy(browser, "PAUSE", 3);
    before = ledger();
    await serveServer("live");
    // 되돌린 서버가 스스로 돌린 작업만 센다. 올라오며 이미 돌렸으면 그다음 작업을 기다린다.
    const returnedJob = lastBillingJob();
    for (const office of [early, agreed, three]) await expectPaid(browser, office, "live");
    await expectUnresolved(browser, unresolved, "live");
    await expectSecondChargeRefused(browser, early, earlyBody, "live");
    await expectSecondChargeRefused(browser, three, threeBody, "live");
    await expectSecondChargeRefused(browser, unresolved, unresolvedBody, "live");
    expect([invoices(ended), attempts(ended)]).toEqual([1, 1]);
    await billingJobAfter(returnedJob);
    await expectUnresolved(browser, unresolved, "live");
    expect(ledger()).toBe(before);
    note("returning to the live server and its payment job left every billing record unchanged");
    await atBilling(browser, ended, async (page) => {
      await pressFirstPayment(page, ended, 1);
      await expect.poll(() => readPromotion(page)).toMatchObject({ state: "PAID_PERIOD" });
    });
    expect([invoices(ended), attempts(ended)]).toEqual([1, 2]);
    note("live server sent one new order only after the owner pressed the button again");
    await atBilling(browser, waiting, (page) => payPromotion(page, waiting, 3));
    note("live server charged a consent recorded on the next server once while paused");

    // 4. 다시 서버를 올린다.
    before = ledger();
    await serveServer("next");
    for (const office of [early, agreed, three, waiting, ended])
      await expectPaid(browser, office, "next");
    await expectUnresolved(browser, unresolved, "next");
    await expectSecondChargeRefused(browser, unresolved, unresolvedBody, "next");
    expect(ledger()).toBe(before);
    expect(attempts()).toBe(7);
    note("three server swaps finished with six offices, six invoices and seven attempts");
  });
}

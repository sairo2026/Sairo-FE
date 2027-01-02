import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
  type Response,
  type Request as PageRequest,
} from "@playwright/test";
import { API_ORIGIN, FRONT_ORIGIN } from "./support/env";
import { loginViaUi, openPublicPage, pageApi, passStepUpIfAsked } from "./support/flows";
import { approveRegistration, registerOffice, registerStubCard } from "./support/office-setup";
import { prepareOperator } from "./support/operator-setup";
import { operatorStepUp, storedOperatorLogin, xsrfHeaders } from "./support/ops";
import { DB_CONTAINER, DB_NAME, sqlExec, sqlValue } from "./support/tenancy-db";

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

/**
 * 지금 운영 중인 서버 판. 결제 웹이 서버보다 먼저 나가는 동안의 조합을 확인할 때만 쓴다.
 * 이 판은 결제 전후의 정원 조회와 정상가 첫 결제 단계를 아직 알려 주지 않는다.
 */
const PRODUCTION_SERVER = "c5d3b4d84199eb1ed2e3afc37f32a50d40fecb22";
const onProductionServer = process.env.LAUNCH_BE_REF === PRODUCTION_SERVER;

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
  if (onProductionServer) {
    expect(result.body).toMatchObject({ contractStatus: "LEGACY", occupiedSeats: 1 });
  } else {
    expect(result.body).toMatchObject(expected);
  }
  expect(contractSeats).toBe(true);
}

/**
 * 카드사가 끝자리를 가려 준 카드를 재현한다. 운영에 등록된 카드 대부분이 이렇다.
 * 비즈니스는 끝자리가 없고 개인은 일부가 가려져 있으며, 프로는 네 자리를 모두 안다.
 */
async function registerPlanCard(page: Page, code: string) {
  await registerStubCard(page);
  // 지금 운영 서버는 끝자리가 아예 없는 카드의 프로모션 동의를 받지 않으므로 가려진 카드로 확인한다.
  const digits =
    code === "PRO" ? null : code === "BUSINESS" && !onProductionServer ? "NULL" : "'12*4'";
  if (digits === null) return;
  expect(
    sqlExec(
      `UPDATE billing_customer SET card_last4=${digits} WHERE billing_key_registered_at IS NOT NULL`,
    ),
  ).toBe("UPDATE 1");
  const current = await pageApi<{ paymentMethod?: { cardLast4?: string | null } | null }>(
    page,
    "GET",
    "/api/subscriptions/current",
  );
  expect(current.status).toBe(200);
  // 새 서버는 네 자리를 모두 알 때만 끝자리를 알려 주고, 지금 운영 서버는 가려진 값을 그대로 준다.
  expect(current.body.paymentMethod?.cardLast4 ?? null).toBe(onProductionServer ? "12*4" : null);
  console.log("SAIRO-EVIDENCE synthetic card without trusted last digits " + code);
}

/** 서버가 카드 등록 시각을 주면 동의 요청이 그 값을 그대로 보내고, 주지 않으면 새 항목을 보내지 않는다. */
function expectCardVersion(request: PageRequest, registeredAt: unknown) {
  const body = request.postDataJSON() as Record<string, unknown>;
  if (registeredAt) expect(body.expectedCardRegisteredAt).toBe(registeredAt);
  else expect(body).not.toHaveProperty("expectedCardRegisteredAt");
  console.log("SAIRO-EVIDENCE consent card version " + (registeredAt ? "echoed" : "omitted"));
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
  if (onProductionServer) {
    // 이 판은 정상가 첫 결제를 열지 않는다. 새 웹이 단추를 열거나 청구를 만들지 않는 것만 확인한다.
    expect(await steps()).not.toHaveProperty("generalFirstPaid");
    await expect(page.getByText(/지금은 새 요금제를 신청하거나 결제할 수 없습니다/)).toBeVisible();
    await expect(page.getByRole("button", { name: "지금 결제", exact: true })).toBeDisabled();
    expect(sqlValue("SELECT count(*) FROM billing_invoice")).toBe("0");
    expect(sqlValue("SELECT count(*) FROM billing_charge_attempt")).toBe("0");
    console.log("SAIRO-EVIDENCE production server keeps regular purchase closed");
    return;
  }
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
  await registerPlanCard(page, plan.code);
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

/** 결제 결과를 모르는 채 해지한 뒤 승인이 확인되는 순서. 구독은 되살아나지 않고 전액 환불이 한 번만 접수돼야 한다. */
async function checkLateApproval(page: Page, dir: string) {
  const current = async () => {
    const result = await pageApi<{ status: string }>(page, "GET", "/api/subscriptions/current");
    expect(result.status).toBe(200);
    return result.body;
  };
  const state = () =>
    sqlValue(
      "SELECT i.id || ':' || i.status || ':' || a.result FROM billing_invoice i JOIN billing_charge_attempt a ON a.invoice_id = i.id ORDER BY i.id DESC LIMIT 1",
    ) ?? "";
  const [invoiceId = "", invoiceStatus, attempt] = state().split(":");
  console.log(
    `SAIRO-EVIDENCE renewal without an answer: ${(await current()).status} ${invoiceStatus} ${attempt}`,
  );
  expect(attempt).toBe("VERIFYING");
  await expect(page.getByRole("button", { name: "지금 재결제", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "구독 해지", exact: true }).click();
  // 이용 기간이 지난 것처럼 보이면 바로 끝날지 예약될지는 서버가 정하므로 단추는 "해지"다.
  const cancelDialog = page.getByRole("dialog", { name: "구독을 해지하시겠습니까?" });
  await expect(cancelDialog.getByRole("button", { name: "지금 해지", exact: true })).toHaveCount(0);
  await cancelDialog.getByRole("button", { name: "해지", exact: true }).click({ timeout: 15_000 });
  await passStepUpIfAsked(page);
  await expect.poll(async () => (await current()).status).toBe("ENDED");
  console.log(
    `SAIRO-EVIDENCE cancelled while the answer is missing: ${state().slice(invoiceId.length + 1)}`,
  );

  writeFileSync(join(dir, "cancelled"), "", { flag: "wx" });
  await expect
    .poll(
      () =>
        existsSync(join(dir, "failed"))
          ? "failed"
          : existsSync(join(dir, "verified"))
            ? "ready"
            : "pending",
      { timeout: 25_000 },
    )
    .toBe("ready");
  expect(state()).toBe(`${invoiceId}:PAID:SUCCESS`);
  await page.goto("/billing");
  await expect(page.getByRole("link", { name: "환불 신청 내역" })).toBeVisible();
  expect((await current()).status).toBe("ENDED");
  await expect(page.getByText("구독 중", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "지금 재결제", exact: true })).toHaveCount(0);

  await page.goto(`/billing/invoices/${invoiceId}`);
  await expect(page.getByText("성공", { exact: true }).first()).toBeVisible();
  await page.goto("/billing/refunds");
  // 위쪽 환불 안내표에도 "승인 지연"이 든 행이 있어 접수 목록의 표에서만 찾는다.
  const row = page
    .getByRole("table", { name: "환불 신청 내역", exact: true })
    .getByRole("row")
    .filter({ hasText: "승인 지연" });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("접수");
  await expect(row).toContainText(testPlan().regularText);
  console.log("SAIRO-EVIDENCE late approval: ended subscription kept, one full refund received");
}

async function verifyRenewal(browser: Browser, email: string) {
  const dir = process.env.E2E_CYCLE_DIR;
  if (
    !dir ||
    !process.env.RUNNER_TEMP ||
    !dir.startsWith(process.env.RUNNER_TEMP + "/sairo-launch.")
  )
    throw new Error("격리 갱신 전용 설정 누락");
  const advance = async (command: "before" | "renew", phase: "window" | "declined") => {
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
  if (process.env.E2E_LATE_APPROVAL === "1") {
    try {
      await checkLateApproval(late.page, dir);
    } finally {
      await late.context.close();
    }
    return;
  }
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

/**
 * 첫 결제 뒤의 해지 예약과 예약 취소, 환불 신청 접수. 승인 취소는 운영자 검토 뒤의 일이라 여기서는 일으키지 않는다.
 * 결제한 기간과 혜택, 청구서는 그대로여야 한다.
 */
async function checkCancelAndRefundRequest(page: Page) {
  const subscription = async () => {
    const result = await pageApi<Record<string, unknown>>(
      page,
      "GET",
      "/api/subscriptions/current",
    );
    expect(result.status).toBe(200);
    return result.body;
  };
  const ledger = () =>
    sqlValue(
      "SELECT (SELECT string_agg(status || ':' || amount, ',' ORDER BY id) FROM billing_invoice) || '|' || (SELECT count(*) FROM billing_charge_attempt) || '|' || (SELECT string_agg(to_jsonb(b)::text, ',') FROM billing_launch_paid_promotion_benefit b)",
    );
  const before = await subscription();
  const ledgerBefore = ledger();
  expect(before.cancellationEffectiveAt ?? null).toBeNull();

  await page.goto("/billing");
  await page.getByRole("button", { name: "해지 예약", exact: true }).click();
  const cancelDialog = page.getByRole("dialog", { name: "구독 해지를 예약하시겠습니까?" });
  await expect(cancelDialog).toContainText("그 전까지는 지금처럼 이용하실 수 있고");
  // 안내가 보이지 않으면 요청이 거절된 것, 다시 로그인하게 된 것, 안내만 사라진 것을 구별해 남긴다.
  const answers: number[] = [];
  const onCancel = (r: Response) => {
    if (new URL(r.url()).pathname === "/api/subscriptions/cancel") answers.push(r.status());
  };
  page.on("response", onCancel);
  await cancelDialog.getByRole("button", { name: "해지 예약", exact: true }).click();
  const asked = await passStepUpIfAsked(page);
  try {
    await expect(page.getByText(/해지가 예약됐습니다\.\s+종료 예정/)).toBeVisible();
  } catch (error) {
    const shown = {
      answers,
      asked,
      path: new URL(page.url()).pathname,
      dialogs: await page.getByRole("dialog").count(),
      alerts: (await page.getByRole("alert").allInnerTexts()).map((text) => text.slice(0, 120)),
      notes: (await page.getByRole("status").allInnerTexts()).map((text) => text.slice(0, 120)),
      reserved: await page.getByText(/해지가 예약되어/).count(),
    };
    console.log("SAIRO-EVIDENCE cancellation notice missing " + JSON.stringify(shown));
    throw error;
  } finally {
    page.off("response", onCancel);
  }
  const reserved = await subscription();
  expect(reserved).toMatchObject({ status: "ACTIVE", currentPeriodEnd: before.currentPeriodEnd });
  expect(new Date(String(reserved.cancellationEffectiveAt)).getTime()).toBe(
    new Date(String(before.currentPeriodEnd)).getTime(),
  );
  await page.reload();
  await expect(page.getByText(/다음 결제는 진행되지 않습니다/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "해지 예약", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "해지 예약 취소", exact: true }).click();
  await page
    .getByRole("dialog", { name: "해지 예약을 취소하시겠습니까?" })
    .getByRole("button", { name: "예약 취소", exact: true })
    .click();
  await passStepUpIfAsked(page);
  await expect(page.getByText("해지 예약이 취소됐습니다.")).toBeVisible();
  const kept = await subscription();
  expect(kept).toMatchObject({ status: "ACTIVE", currentPeriodEnd: before.currentPeriodEnd });
  expect(kept.cancellationEffectiveAt ?? null).toBeNull();
  expect(
    sqlValue("SELECT count(*) || '/' || count(revoked_at) FROM subscription_cancellation"),
  ).toBe("1/1");
  expect(ledger()).toBe(ledgerBefore);
  console.log("SAIRO-EVIDENCE cancellation reserved and withdrawn, period and ledger unchanged");

  const invoiceId = sqlValue("SELECT id FROM billing_invoice");
  const submitRefund = async () => {
    await page.goto(`/billing/invoices/${invoiceId}`);
    await page.getByRole("button", { name: "환불 신청", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "환불 신청" });
    await dialog.getByLabel("환불 사유").selectOption("LEGAL_WITHDRAWAL");
    const answer = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/refund-requests" && r.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "환불 신청", exact: true }).click();
    const response = await answer;
    expect(response.ok(), `refund request ${response.status()}`).toBe(true);
    await expect(dialog).toContainText("환불 요청을 접수했습니다");
    return ((await response.json()) as { refundId: number }).refundId;
  };
  const refundId = await submitRefund();
  expect(await submitRefund()).toBe(refundId);
  expect(
    sqlValue(
      "SELECT count(*) || ':' || min(status) || ':' || count(pg_refund_id) FROM refund_request",
    ),
  ).toBe("1:RECEIVED:0");
  expect(ledger()).toBe(ledgerBefore);
  await page.goto("/billing/refunds");
  const row = page.getByRole("row").filter({
    has: page.getByRole("link", { name: `환불 ${refundId}`, exact: true }),
  });
  await expect(row).toContainText("접수");
  console.log("SAIRO-EVIDENCE refund request received once, no cancellation sent to the gateway");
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
      const radio = card.getByRole("radio", { name: new RegExp("^" + plan.name) });
      // 결제 전 화면은 접근 상태를 15초마다 다시 읽는다. 열어 두기만 한 화면이 가려지거나 초점이 풀리면 안 된다.
      const reread = () =>
        page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/context", {
          timeout: 25_000,
        });
      // 처음 열 때의 조회들이 끝난 뒤부터 본다.
      await reread();
      await page.waitForTimeout(1_000);
      await radio.focus();
      await page.evaluate(() => {
        const seen = { covered: 0, lost: [] as string[] };
        Object.assign(window, { __screenHold: seen });
        const focused = document.activeElement;
        new MutationObserver(() => {
          if (document.querySelector('dialog[aria-label="계정 확인 중"]')) seen.covered += 1;
          const now = document.activeElement;
          if (now !== focused) seen.lost.push(focused?.isConnected ? "disabled" : "removed");
        }).observe(document.body, { childList: true, subtree: true, attributes: true });
      });
      await reread();
      await reread();
      await page.waitForTimeout(1_000);
      const held = await page.evaluate(
        () =>
          (window as unknown as { __screenHold: { covered: number; lost: string[] } }).__screenHold,
      );
      console.log(
        "SAIRO-EVIDENCE unpaid screen covered " + held.covered + ", focus lost " + held.lost.length,
        held.lost.slice(0, 3).join(),
      );
      expect(held.covered).toBe(0);
      expect(held.lost).toHaveLength(0);
      await expect(radio).toBeFocused();
      console.log("SAIRO-EVIDENCE unpaid screen stays open while access is reread");
      // 고른 뒤 조건이 보이지 않으면 클릭이 먹지 않은 것, 카드가 새로 그려진 것, 조건 조회 실패를 구별해 남긴다.
      const reads: string[] = [];
      const onRead = (r: Response) => {
        const url = new URL(r.url());
        if (url.pathname !== promotion) return;
        reads.push((url.searchParams.has("planCode") ? "plan" : "base") + r.status());
      };
      page.on("response", onRead);
      await card.evaluate((element) => element.setAttribute("data-probe", "before"));
      await radio.click();
      if (onProductionServer && months === 1) {
        // 운영 서버 c5d3b4d8은 새 동의 문구로 무료 3개월만 받는다. 1개월 정책은 새 서버를 적용한 뒤에 승인하므로,
        // 그 전에 열려도 신청과 결제로 이어지지 않고 이유를 보이는지만 확인한다.
        await expect(card).toContainText("지금은 이 요금제로 신청할 수 없습니다.");
        await expect(card.getByLabel("신청 확정 문구", { exact: true })).toHaveCount(0);
        await expect(card.getByRole("button", { name: "이 요금제로 신청 확정" })).toHaveCount(0);
        const answer = await pageApi(page, "GET", promotion + "?planCode=" + plan.code);
        expect(answer.status).toBe(200);
        expect(answer.body).toMatchObject({
          state: "ELIGIBLE",
          offer: null,
          offerUnavailableReason: "FEATURE_NOT_OPEN",
          contract: null,
        });
        console.log("SAIRO-EVIDENCE old server refuses one free month before any contract");
        return;
      }
      try {
        await expect(card.getByLabel("신청 확정 문구", { exact: true })).toBeVisible();
      } catch (error) {
        const state = {
          chosen: await radio.getAttribute("aria-checked", { timeout: 2_000 }).catch(() => "gone"),
          disabled: await radio.isDisabled({ timeout: 2_000 }).catch(() => "gone"),
          sameCard: await card
            .evaluate((element) => element.getAttribute("data-probe") === "before", undefined, {
              timeout: 2_000,
            })
            .catch(() => "gone"),
          path: new URL(page.url()).pathname,
          reads,
        };
        console.log("SAIRO-EVIDENCE plan selection missing " + JSON.stringify(state));
        throw error;
      } finally {
        page.off("response", onRead);
      }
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
      await registerPlanCard(page, plan.code);
      await page.goto("/billing");
      await expect(card.getByLabel("동의할 문구", { exact: true })).toBeVisible();
      const cardVersion = (
        (await readPromotion()) as { consent?: { cardRegisteredAt?: string | null } | null }
      ).consent?.cardRegisteredAt;
      const consented = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === promotion + "/consent" && r.request().method() === "POST",
      );
      await confirmV2(card, "결제 조건 동의 기록");
      const consentResponse = await consented;
      expect(consentResponse.ok()).toBe(true);
      expectCardVersion(consentResponse.request(), cardVersion);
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
      expect((await paid).ok()).toBe(true);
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
      if (process.env.E2E_VERIFY_RENEWAL === "1") {
        await page.close();
        await verifyRenewal(browser, office.owner.email);
      } else {
        await checkCancelAndRefundRequest(page);
      }
      console.log(
        `SAIRO-EVIDENCE one stub approval, confirmed ${months}-month benefit, no renewal consent`,
      );
    } finally {
      await context.close();
    }
  });
}

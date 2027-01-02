import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { DB_CONTAINER, DB_NAME, sqlExec, sqlValue } from "./support/tenancy-db";
import { publishConsentDocuments } from "./support/consent-docs";
import { forceCheck, loginViaUi, openPublicPage, pageApi } from "./support/flows";
import {
  addMember,
  approveRegistration,
  registerOffice,
  registerStubCard,
} from "./support/office-setup";
import { webRestart } from "./support/isolation";
import { prepareOperator } from "./support/operator-setup";
import { operatorStepUp, storedOperatorLogin, xsrfHeaders } from "./support/ops";
import type { APIRequestContext, Browser } from "@playwright/test";

/**
 * 시험 전용. 화면을 연 채로 웹만 바뀌었을 때 입력하던 내용을 저장할 수 있는지, 다른 화면으로 갈 수 있는지 본다.
 * 옛 화면 파일을 남겨 두지 않는 가장 나쁜 조건이다. 가짜 결제대행과 합성 자료만 쓴다.
 */
type Web = "live" | "next";
const note = (text: string) => console.log("SAIRO-EVIDENCE " + text);
const promotion = "/api/subscriptions/launch-paid-promotion";
const policyPath = "/api/ops/launch-paid-promotion-policies";
const MANAGER = "합성 대표 열린화면";
const STAFF = "합성 직원 열린화면";
const SOLO = "합성 대표 혼자";
const SOLO_PROPERTY = "합성 첫매물 대표혼자";
const SOLO_CUSTOMER = "합성 첫고객 대표혼자";

/** 결제한 사무소의 계약, 이용 기간, 청구서, 결제 시도, 동의, 카드. 웹만 바꿨으면 한 글자도 달라지지 않아야 한다. */
function paidOffice(): string {
  return [
    "subscription",
    "billing_customer",
    "billing_invoice",
    "billing_charge_attempt",
    "billing_flat_rate_contract",
    "billing_flat_rate_paid_consent",
    "billing_launch_paid_promotion_claim",
    "billing_launch_paid_promotion_benefit",
    "subscription_purchase_consent",
  ]
    .map(
      (table) =>
        `${table}=` +
        sqlValue(
          `SELECT count(*) || ':' || coalesce(md5(string_agg(r, '|' ORDER BY r)), '-') FROM (SELECT jsonb_strip_nulls(to_jsonb(t))::text AS r FROM ${table} t) rows`,
        ),
    )
    .join("\n");
}

/** 바뀐 웹에 새로 로그인해 첫 화면, 구독, 결제 내역, 구성원을 본다. */
async function freshLogin(browser: Browser, owner: string, staff: string, when: string) {
  const opened = await openPublicPage(browser);
  const page = opened.page;
  try {
    await loginViaUi(page, owner, /\/home$/);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await page.goto("/billing");
    await expect(page.getByText("구독 중", { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/프로 · 전체 사용자 최대 3명/).first()).toBeVisible();
    await expect(page.getByText("확정 일정", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "해지 예약", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /결제하기|^지금 결제$/ })).toHaveCount(0);
    await page.goto("/billing/invoices");
    await expect(page.getByText("29,500원").first()).toBeVisible();
    await page.goto("/members");
    await expect(page.getByText(STAFF).first()).toBeVisible();
    await page.goto("/members/requests");
    await expect(page.getByLabel("초대할 이메일")).toBeVisible();
  } finally {
    await opened.context.close();
  }
  const member = await openPublicPage(browser);
  try {
    await loginViaUi(member.page, staff, /\/home$/);
    await expect(member.page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await member.page.goto("/properties");
    await expect(member.page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  } finally {
    await member.context.close();
  }
  note(`owner and staff of the paid office logged in and saw their screens ${when}`);
}

let swaps = 0;
async function serve(web: Web) {
  swaps += 1;
  const order = join(process.env.E2E_SWAP_DIR!, String(swaps));
  webRestart.isOpen = true;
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
  // 이전 웹과 맺은 연결이 모두 끊길 때까지 잠깐 더 기다린 뒤 닫는다.
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  webRestart.isOpen = false;
  note(`web swap ${swaps} ${web} ${served}`);
}

async function openPolicy(browser: Browser) {
  const data = {
    programCode: "SYNTHETIC_PURCHASE",
    action: "SCHEDULE",
    effectiveAt: new Date(Date.now() - 60_000).toISOString(),
    applicationStartsAt: new Date(Date.now() - 60_000).toISOString(),
    applicationEndsAt: new Date(Date.now() + 86_400_000).toISOString(),
    firstPaymentDiscountPercent: 50,
    freeMonthsAfterFirstPayment: 3,
    eligiblePlanCodes: ["PERSONAL", "PRO", "BUSINESS"],
    capacity: null,
    firstPaymentDeadlineAt: null,
    excludeSpecialTargets: true,
    publicVisible: true,
    publicTitle: "격리 프로모션",
    publicDescription: "첫 결제 50% 할인, 이어서 3개월 무료",
    internalDescription: "일회용 시험 사무소",
    evidenceReference: "SYNTHETIC-OPEN-TAB",
  };
  let id = 0;
  for (const who of ["reviewer", "billing"] as const) {
    const operator = await storedOperatorLogin(browser, who);
    try {
      await operatorStepUp(operator);
      const response = await operator.context.request.post(
        who === "reviewer" ? policyPath : `${policyPath}/${id}/approve`,
        { data, headers: await xsrfHeaders(operator.context), maxRedirects: 0 },
      );
      expect(response.status()).toBe(who === "reviewer" ? 201 : 200);
      if (who === "reviewer") id = (await response.json()).id;
    } finally {
      await operator.context.close();
    }
  }
}

const card = (page: Page) =>
  page
    .getByRole("heading", { name: "출시 프로모션", exact: true })
    .locator("xpath=ancestor::section[1]");
async function confirmBoth(page: Page, label: string) {
  for (const check of await card(page).getByRole("checkbox").all()) await check.press("Space");
  await card(page).getByRole("button", { name: label, exact: true }).click();
}
const state = (page: Page) => pageApi<Record<string, unknown>>(page, "GET", promotion);

async function pay(page: Page) {
  await page.goto("/billing");
  await card(page).getByRole("radio", { name: /^프로/ }).click();
  await expect(card(page).getByLabel("신청 확정 문구", { exact: true })).toBeVisible();
  await expect(card(page).getByRole("checkbox")).toHaveCount(2);
  await confirmBoth(page, "이 요금제로 신청 확정");
  await expect.poll(async () => (await state(page)).body.state).toBe("CARD_REQUIRED");
  await registerStubCard(page);
  await page.goto("/billing");
  await expect(card(page).getByLabel("동의할 문구", { exact: true })).toBeVisible();
  await expect(card(page).getByRole("checkbox")).toHaveCount(2);
  await confirmBoth(page, "결제 조건 동의 기록");
  await card(page).getByRole("button", { name: "첫 결제 29,500원 결제하기", exact: true }).click();
  await page
    .getByRole("dialog", { name: "첫 결제를 진행할까요?" })
    .getByRole("button", { name: "결제하기", exact: true })
    .click();
  await expect.poll(async () => (await state(page)).body.state).toBe("PAID_PERIOD");
}

async function fillCustomer(page: Page, name: string, phone: string, manager = MANAGER) {
  await page.goto("/customers/new");
  await page.getByLabel(/^이름/).fill(name);
  await page.getByLabel("연락처", { exact: true }).fill(phone);
  await page.getByLabel(/^담당자/).selectOption({ label: manager });
  await page.getByLabel(/^수집 경로/).fill("전화 문의");
  await page.getByLabel(/^처리 근거/).selectOption("CONSENT");
  await page.getByLabel(/^수집 목적/).fill("매물 상담");
  await page.getByLabel(/^보유 기한/).fill("2029-11-10");
}
let lot = 70;
async function fillProperty(page: Page, name: string, manager = MANAGER) {
  await page.goto("/properties/new");
  await page.getByLabel(/^매물명/).fill(name);
  await page.getByRole("combobox", { name: "건물 카테고리" }).selectOption({ label: "아파트" });
  await page.getByLabel("매물 주소").fill(`서울특별시 종로구 검증로 ${++lot}`);
  await page.getByLabel("담당자").selectOption({ label: manager });
}

/** 저장 단추를 누른 뒤 서버에 한 번만 저장됐는지, 이어진 화면이 정상인지 기록한다. */
async function save(
  page: Page,
  kind: "customers" | "properties",
  name: string,
  button: string,
  when: string,
) {
  await expect(page.getByLabel(kind === "customers" ? /^이름/ : /^매물명/)).toHaveValue(name);
  const sent = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname === `/api/${kind}`,
  );
  await page.getByRole("button", { name: button, exact: true }).click();
  expect((await sent).status()).toBeLessThan(300);
  await expect(page).toHaveURL(new RegExp(`/${kind}/\\d+$`), { timeout: 30_000 });
  await expect(page.getByText(name).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("화면 파일을 불러오지 못했습니다")).toHaveCount(0);
  const list = await pageApi<{ items: { name: string }[] }>(
    page,
    "GET",
    `/api/${kind}?keyword=${encodeURIComponent(name)}`,
  );
  expect(list.status).toBe(200);
  expect(list.body.items.filter((item) => item.name === name)).toHaveLength(1);
  note(`open ${kind} form kept its input and saved once ${when}`);
}

/** 필수 재위탁 동의가 없는 결제 사무소에서 고객을 등록하면 까닭과 할 일을 알려 주고 입력은 그대로 두는지 본다. */
async function blockedWithoutConsent(
  page: Page,
  role: "owner" | "staff",
  when: string,
  { manager = role === "owner" ? MANAGER : STAFF, isFilled = false } = {},
) {
  const name = `합성 동의전 고객 ${role}`;
  if (!isFilled) await fillCustomer(page, name, "01077736699", manager);
  const sent = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/customers",
  );
  await page.getByRole("button", { name: "등록", exact: true }).click();
  const answer = await sent;
  expect(answer.status()).toBe(403);
  expect((await answer.json()).code).toBe("SUBPROCESSING_CONSENT_REQUIRED");
  const dialog = page.getByRole("dialog", { name: "재위탁 동의가 필요합니다" });
  await expect(dialog).toBeVisible();
  const link = dialog.getByRole("link", { name: "동의 화면으로" });
  if (role === "owner") {
    await expect(link).toBeVisible();
    await expect(dialog.getByText(/새 고객 정보를 저장하거나 수정하는 작업이 제한/)).toBeVisible();
  } else {
    await expect(dialog.getByText("대표가 동의해야 합니다", { exact: true })).toBeVisible();
    await expect(link).toHaveCount(0);
  }
  await dialog.getByRole("button", { name: "닫기" }).last().click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel(/^이름/)).toHaveValue(name);
  note(`without consent the ${role} saw why the customer was not saved and kept the input ${when}`);
}

/** 홈의 안내를 따라가 대표가 필수 동의를 기록한다. */
async function consent(owner: Page) {
  await owner.goto("/home");
  await expect(owner.getByRole("heading", { name: "재위탁 동의가 필요합니다" })).toBeVisible();
  await owner.getByRole("link", { name: "동의 화면으로" }).first().click();
  await expect(owner).toHaveURL(/\/privacy\/subprocessing$/);
  const status = await pageApi<{ purposes: { requirement: string; label: string }[] }>(
    owner,
    "GET",
    "/api/offices/current/subprocessing-consent",
  );
  const required = status.body.purposes.find((purpose) => purpose.requirement === "REQUIRED");
  await forceCheck(owner.getByRole("checkbox", { name: required!.label }));
  await owner.getByRole("button", { name: "선택한 항목에 동의" }).click();
  await expect(owner.getByText("동의를 기록했습니다.")).toBeVisible();
}

/** 대표가 동의한 뒤 다시 로그인하지 않고 고객을 등록한다. 직원도 이어서 등록한다. */
async function consentAndSave(owner: Page, staff: Page, when: string) {
  await consent(owner);
  await fillCustomer(owner, "합성 동의후 대표고객", "01077736691");
  await save(owner, "customers", "합성 동의후 대표고객", "등록", `right after consent ${when}`);
  await fillCustomer(staff, "합성 동의후 직원고객", "01077736692", STAFF);
  await save(staff, "customers", "합성 동의후 직원고객", "등록", `by staff after consent ${when}`);
}

/** 열어 둔 화면에서 메뉴를 눌러 옮긴다. 문서를 새로 받았는지와 결과 화면을 기록한다. */
async function move(page: Page, href: string, when: string) {
  await page.evaluate(() => Object.assign(window, { __OPEN_TAB__: true }));
  await page.locator(`a[href="${href}"]:visible`).first().click();
  await expect(page).toHaveURL(new RegExp(href + "$"), { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("화면 파일을 불러오지 못했습니다")).toHaveCount(0);
  const kept = await page.evaluate(() => "__OPEN_TAB__" in window);
  note(`open page moved to ${href} ${when} ${kept ? "without" : "with"} a new document`);
}

let isPrepared = false;
/** 운영자, 프로모션 정책, 동의 기준 문서를 한 번만 만든다. 어느 시험이 먼저 돌아도 된다. */
async function prepare(browser: Browser, request: APIRequestContext) {
  expect(process.env.GITHUB_ACTIONS).toBe("true");
  expect(process.env.RUNNER_ENVIRONMENT).toBe("github-hosted");
  expect(process.env.GITHUB_EVENT_NAME).toBe("workflow_dispatch");
  expect(DB_CONTAINER).toBe("sairo-launch-postgres");
  expect(DB_NAME).toBe("sairo_launch_e2e");
  if (isPrepared) {
    await serve("live");
    return;
  }
  await prepareOperator(browser, request, "reviewer", ["심사담당", "운영담당"]);
  await prepareOperator(browser, request, "billing", ["결제담당"]);
  await serve("live");
  await openPolicy(browser);
  await publishConsentDocuments(
    browser,
    request,
    {
      version: "OPEN-TAB-1",
      noticeFirstLine: "격리 시험용 처리위탁 안내",
      providerFirstLine: "격리 시험용 수탁사 목록",
    },
    () => undefined,
  );
  isPrepared = true;
}

test("화면을 연 채 웹이 바뀌어도 입력을 저장하고 이어서 쓴다", async ({ browser, request }) => {
  test.setTimeout(1_800_000);
  await prepare(browser, request);

  const signup = await openPublicPage(browser);
  const office = await registerOffice(signup.page, request, MANAGER, "합성 사무소 열린화면");
  await approveRegistration(browser, office.registrationId);
  await signup.context.close();

  const { context, page } = await openPublicPage(browser);
  const tab = async (owner: BrowserContext) => owner.newPage();
  try {
    await loginViaUi(page, office.owner.email, /\/(home|billing|access)$/);
    await pay(page);
    const charged = () =>
      sqlValue(
        "SELECT (SELECT count(*) FROM billing_invoice) || '/' || (SELECT count(*) FROM billing_charge_attempt)",
      );
    const chargedOnce = charged();
    const member = await addMember(page, browser, request, "AGENT", STAFF);
    const staff = member.member.email;
    const staffContext = member.page.context();
    const contract = paidOffice();
    await freshLogin(browser, office.owner.email, staff, "before the change");
    await blockedWithoutConsent(page, "owner", "on the live web");
    await blockedWithoutConsent(member.page, "staff", "on the live web");
    await serve("next");
    await blockedWithoutConsent(page, "owner", "on the next web");
    await blockedWithoutConsent(member.page, "staff", "on the next web");
    await consentAndSave(page, member.page, "on the next web");
    expect(paidOffice()).toBe(contract);
    await serve("live");

    for (const [from, to, no] of [
      ["live", "next", "1"],
      ["next", "live", "2"],
    ] as const) {
      const when = `after ${from} became ${to}`;
      const customer = await tab(context);
      const property = await tab(context);
      const home = await tab(context);
      const billing = await tab(context);
      const staffProperty = await tab(staffContext);
      await fillCustomer(customer, `합성 고객 열린화면${no}`, `0107773660${no}`);
      await fillProperty(property, `합성 매물 열린화면${no}`);
      await fillProperty(staffProperty, `합성 직원매물 열린화면${no}`, STAFF);
      await home.goto("/home");
      await expect(home.locator('a[href="/customers"]:visible').first()).toBeVisible();
      await billing.goto("/billing");
      await expect(billing.getByText("구독 중", { exact: true }).first()).toBeVisible();

      await serve(to);
      await save(customer, "customers", `합성 고객 열린화면${no}`, "등록", when);
      await save(property, "properties", `합성 매물 열린화면${no}`, "활성 등록", when);
      await save(
        staffProperty,
        "properties",
        `합성 직원매물 열린화면${no}`,
        "활성 등록",
        `by staff ${when}`,
      );
      await move(home, "/customers", when);
      await move(billing, "/billing/invoices", when);
      expect(charged()).toBe(chargedOnce);
      for (const opened of [customer, property, home, billing, staffProperty]) await opened.close();
      await freshLogin(browser, office.owner.email, staff, when);
      expect(paidOffice()).toBe(contract);
      note(`contract, period, invoice, attempt, consent and card are unchanged ${when}`);
    }
    await member.close();
    note("open pages survived the web change and the return without another charge");
  } finally {
    await context.close();
  }
});

/** 저장된 카드 끝자리가 숫자 세 개와 *인 사무소. 새 서버는 이 값을 null로 보낸다. 카드가 없는 것처럼 보이면 안 된다. */
async function showsCard(page: Page, web: Web, when: string) {
  const section = page
    .getByRole("heading", { name: "결제수단", exact: true })
    .locator("xpath=ancestor::section[1]");
  await expect(section.getByRole("link", { name: "카드 관리" })).toBeVisible();
  await expect(section.getByText(/등록된 카드가 없습니다/)).toHaveCount(0);
  const label = (await section.getByRole("paragraph").first().innerText()).trim();
  expect(label).not.toMatch(/null|undefined|\(\s*\)/);
  // 지금 운영 웹은 번호를 모르면 "끝자리 ----"라고 적는다. 바뀐 웹은 적지 않는다.
  if (web === "next") expect(label).not.toContain("----");
  await page.goto("/billing/card");
  await expect(page.getByRole("heading", { name: "다른 카드로 교체" })).toBeVisible();
  await expect(page.getByRole("button", { name: "카드 해제" })).toBeVisible();
  await expect(page.getByText(/등록된 카드가 없습니다/)).toHaveCount(0);
  note(`the saved card with a masked last digit is shown as "${label}" ${when}`);
}

/** 대표 혼자이고 고객과 매물이 하나도 없는 결제 사무소가 새로 로그인해 보는 화면. */
async function soloLogin(
  browser: Browser,
  owner: string,
  when: string,
  { isEmpty, web }: { isEmpty: boolean; web: Web },
) {
  const { context, page } = await openPublicPage(browser);
  try {
    await loginViaUi(page, owner, /\/home$/);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "재위탁 동의가 필요합니다" })).toHaveCount(
      isEmpty ? 1 : 0,
    );
    await page.goto("/billing");
    await expect(page.getByText("구독 중", { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/프로 · 전체 사용자 최대 3명/).first()).toBeVisible();
    await expect(page.getByText("확정 일정", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /결제하기|^지금 결제$/ })).toHaveCount(0);
    await showsCard(page, web, when);
    await page.goto("/billing/invoices");
    await expect(page.getByText("29,500원").first()).toBeVisible();
    await page.goto("/customers");
    if (isEmpty) await expect(page.getByText(/^등록된 고객이 없습니다/).first()).toBeVisible();
    else
      await expect(page.getByText(SOLO_CUSTOMER).filter({ visible: true }).first()).toBeVisible();
    await page.goto("/properties");
    if (isEmpty) await expect(page.getByText(/^등록된 매물이 없습니다/).first()).toBeVisible();
    else
      await expect(page.getByText(SOLO_PROPERTY).filter({ visible: true }).first()).toBeVisible();
    await page.goto("/members");
    await expect(page.getByText(SOLO).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText(/불러오지 못했습니다|일시적으로 응답하지/)).toHaveCount(0);
  } finally {
    await context.close();
  }
  note(`the owner working alone logged in and saw home, billing, invoices and lists ${when}`);
}

test("대표 혼자이고 동의도 자료도 없는 결제 사무소가 웹이 바뀐 뒤 첫 매물과 첫 고객을 등록한다", async ({
  browser,
  request,
}) => {
  test.setTimeout(1_500_000);
  await prepare(browser, request);
  const signup = await openPublicPage(browser);
  const office = await registerOffice(signup.page, request, SOLO, "합성 사무소 대표혼자");
  await approveRegistration(browser, office.registrationId);
  await signup.context.close();

  const { context, page } = await openPublicPage(browser);
  try {
    await loginViaUi(page, office.owner.email, /\/(home|billing|access)$/);
    await pay(page);
    sqlExec("UPDATE billing_customer SET card_last4 = '123*'");
    const contract = paidOffice();
    await soloLogin(browser, office.owner.email, "on the live web", {
      isEmpty: true,
      web: "live",
    });
    await blockedWithoutConsent(page, "owner", "on the live web, working alone", { manager: SOLO });

    // 웹이 바뀌기 전에 첫 매물과 첫 고객을 적어 둔 채로 바꾼다.
    const property = await context.newPage();
    await fillProperty(property, SOLO_PROPERTY, SOLO);
    await fillCustomer(page, "합성 동의전 고객 owner", "01077736699", SOLO);
    await serve("next");
    await save(
      property,
      "properties",
      SOLO_PROPERTY,
      "활성 등록",
      "as the first one, working alone",
    );
    await property.close();
    await blockedWithoutConsent(page, "owner", "after the web changed, working alone", {
      manager: SOLO,
      isFilled: true,
    });
    await consent(page);
    await fillCustomer(page, SOLO_CUSTOMER, "01077736681", SOLO);
    await save(page, "customers", SOLO_CUSTOMER, "등록", "right after consent, working alone");
    await soloLogin(browser, office.owner.email, "after live became next", {
      isEmpty: false,
      web: "next",
    });
    expect(paidOffice()).toBe(contract);

    await serve("live");
    await soloLogin(browser, office.owner.email, "after next became live", {
      isEmpty: false,
      web: "live",
    });
    expect(paidOffice()).toBe(contract);
    note("the paid office working alone kept its contract and saved its first records");
  } finally {
    await context.close();
  }
});

import { writeFileSync } from "node:fs";
import { randomInt } from "node:crypto";
import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { forceCheck, loginViaUi, openPublicPage, pageApi } from "./support/flows";
import { capturedMessage } from "./support/messages";
import type { JourneyWorld } from "./support/journey-world";
import { addMember, approveRegistration, registerOffice } from "./support/office-setup";
import {
  adminSession,
  enrollOperator,
  hasStoredOperator,
  operatorStepUp,
  operatorStepUpViaDialog,
  storedOperatorLogin,
  xsrfHeaders,
} from "./support/ops";
import { sqlRows } from "./support/tenancy-db";

const offerPath = "/api/public/launch-offer";
const quotePath = "/api/subscriptions/flat-rate-quotes";
const promotionPath = "/api/subscriptions/launch-promotion";
const applyPath = `${promotionPath}/apply`;
const routineOpsWithoutStepUp = process.env.E2E_ROUTINE_OPS_WITHOUT_STEP_UP === "1";
const specialIssuancePaused = process.env.E2E_SPECIAL_ISSUANCE_PAUSED === "1";
const journeyWorldPath = process.env.E2E_JOURNEY_WORLD;
const journeyWorld: Partial<JourneyWorld> = {};

type Trial = {
  planCode: string;
  memberLimit: number;
  monthlyAmountWon: number;
  endsAt: string;
};

function responseFor(page: Page, method: string, path: string, status?: number) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === method &&
      new URL(response.url()).pathname === path &&
      (status === undefined || response.status() === status),
    { timeout: 60_000 },
  );
}

function watchOperatorAction(page: Page, action: string, method: string, endpoint: RegExp) {
  const started = Date.now();
  console.log(`SAIRO-EVIDENCE ${action} 시작`);
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (
      path !== "/api/ops/me" &&
      !(response.request().method() === method && endpoint.test(path))
    ) {
      return;
    }
    const phase = path === "/api/ops/me" ? "운영자 확인" : "업무 요청";
    console.log(
      `SAIRO-EVIDENCE ${action} ${phase} HTTP ${response.status()} ${Date.now() - started}ms`,
    );
  });
}

async function prepareOperator(
  browser: Browser,
  request: APIRequestContext,
  name: string,
  roles: string[],
) {
  if (hasStoredOperator(name)) return;
  const recipient = `launch-${name}@example.com`;
  const admin = await adminSession(browser);
  try {
    await operatorStepUp(admin);
    await admin.page.goto("/ops/operators/invitations");
    await admin.page.getByLabel("이름", { exact: true }).fill(`출시 시험 ${roles.join(" ")}`);
    await admin.page.getByLabel("이메일", { exact: true }).fill(recipient);
    for (const role of roles) await forceCheck(admin.page.getByLabel(role, { exact: true }));
    await admin.page.getByRole("button", { name: "초대 보내기" }).click();
    const mail = await capturedMessage(request, "mail", recipient, {
      match: /ops\/invitations\/accept\?token=/,
    });
    const link = mail.body.match(/https?:\/\/\S+\/ops\/invitations\/accept\?token=\S+/)?.[0];
    if (!link) throw new Error("Operator invitation is missing from the local mail capture");
    const invitation = new URL(link);
    const operator = await enrollOperator(browser, name, invitation.pathname + invitation.search);
    await operator.context.close();
  } finally {
    await admin.context.close();
  }
}

const issuancePath = "/api/ops/special-promotion-issuance";

/**
 * 운영은 대표 지시로 특별 무료 혜택의 신규 대상 제안을 일시 중지해 두었고 DB 시드가 같은 상태로 시작한다.
 * 이 시험은 격리 DB라서 심사담당이 재개를 제안하고 결제담당이 독립 승인한 뒤에만 특별 대상 제안을 시험한다.
 * 이미 재개된 DB에서는 아무것도 하지 않는다.
 */
async function resumeSpecialIssuance(browser: Browser) {
  const reviewer = await storedOperatorLogin(browser, "reviewer");
  let revisionId: number;
  const body = {
    action: "RESUME",
    // 승인 시각은 고정 시계로 기록돼 DB 시각의 시드 중지보다 앞서 보일 수 있다. 효력 시각을 실제 지금으로 맞춰 재개가 가장 나중이 되게 한다.
    effectiveAt: new Date(Date.now() - 5_000).toISOString(),
    evidenceReference: "SYNTHETIC-LAUNCH-RESUME",
    internalDescription: "격리 시험 DB에서 특별 대상 제안을 시험하기 위한 재개",
  };
  try {
    const state = await reviewer.context.request.get(issuancePath);
    // 발급 중지 기능이 없는 옛 BE에서는 재개할 것이 없다.
    if (state.status() === 404) return;
    expect(state.status()).toBe(200);
    // 고정 시계에서는 paused 값이 실제 DB 판정과 다르다. 마지막 개정이 중지일 때만 재개한다.
    const { revisions } = (await state.json()) as { revisions: { id: number; action: string }[] };
    const newest = revisions.reduce<{ id: number; action: string } | undefined>(
      (a, b) => (a === undefined || b.id > a.id ? b : a),
      undefined,
    );
    if (newest?.action !== "PAUSE") return;
    const proposed = await reviewer.context.request.post(issuancePath, {
      data: body,
      headers: await xsrfHeaders(reviewer.context),
      maxRedirects: 0,
    });
    expect(proposed.status(), await proposed.text()).toBe(201);
    revisionId = ((await proposed.json()) as { id: number }).id;
  } finally {
    await reviewer.context.close();
  }
  const approver = await storedOperatorLogin(browser, "billing");
  try {
    await operatorStepUp(approver);
    const approved = await approver.context.request.post(`${issuancePath}/${revisionId}/approve`, {
      data: body,
      headers: await xsrfHeaders(approver.context),
      maxRedirects: 0,
    });
    expect(approved.status(), await approved.text()).toBe(200);
    const after = await approver.context.request.get(issuancePath);
    const { revisions: latest } = (await after.json()) as {
      revisions: { id: number; action: string }[];
    };
    const newestAfter = latest.reduce((a, b) => (b.id > a.id ? b : a));
    expect(newestAfter.action).toBe("RESUME");
  } finally {
    await approver.context.close();
  }
}

async function approveSpecialTarget(
  browser: Browser,
  offer: "OUTREACH" | "INTERVIEW",
  licenseNumber: string,
) {
  const path = "/api/ops/launch-promotion-targets";
  await resumeSpecialIssuance(browser);
  const fillIdentity = async (page: Page) => {
    await page.getByLabel("등록 관청").fill("서울특별시 종로구");
    await page.getByLabel("개설등록번호").fill(licenseNumber);
    await page.getByLabel("혜택 유형").selectOption(offer);
    await page.getByLabel("내부 근거 코드").fill(`SYNTHETIC-LAUNCH-${offer}`);
  };

  const proposer = await storedOperatorLogin(browser, "reviewer");
  watchOperatorAction(
    proposer.page,
    "특별 대상 제안",
    "POST",
    /^\/api\/ops\/launch-promotion-targets$/,
  );
  let targetId: number;
  try {
    await proposer.page.goto("/ops/launch-promotion-targets");
    await fillIdentity(proposer.page);
    const proposed = responseFor(
      proposer.page,
      "POST",
      path,
      routineOpsWithoutStepUp ? undefined : 201,
    );
    await proposer.page.getByRole("button", { name: "특별 대상 제안" }).click();
    if (!routineOpsWithoutStepUp) {
      await operatorStepUpViaDialog(proposer, "출시 시험 심사담당 운영담당");
    }
    const result = await proposed;
    if (!result.ok()) {
      const body = await result.json().catch(() => ({}));
      const code =
        typeof body.code === "string" && /^[A-Z_]{3,50}$/.test(body.code) ? body.code : "UNKNOWN";
      throw new Error(`특별 대상 제안 응답 HTTP ${result.status()} ${code}`);
    }
    expect(result.status()).toBe(201);
    await expect(proposer.page.getByRole("dialog", { name: "운영자 재인증" })).toHaveCount(0);
    const target: { id: number; status: string } = await result.json();
    expect(target.status).toBe("PROPOSED");
    targetId = target.id;
    await expect(proposer.page.getByRole("button", { name: "별도 승인" })).toHaveCount(0);
  } finally {
    await proposer.context.close();
  }

  const approver = await storedOperatorLogin(browser, "billing");
  watchOperatorAction(
    approver.page,
    "특별 대상 승인",
    "POST",
    /^\/api\/ops\/launch-promotion-targets\/\d+\/approve$/,
  );
  try {
    await approver.page.goto("/ops/launch-promotion-targets");
    await approver.page.getByLabel("제안 번호").fill(String(targetId));
    await approver.page.getByRole("button", { name: "조회", exact: true }).click();
    await expect(approver.page.getByText("독립 승인 대기", { exact: true })).toBeVisible();
    await fillIdentity(approver.page);
    await approver.page.getByRole("button", { name: "별도 승인" }).click();
    const approved = responseFor(approver.page, "POST", `${path}/${targetId}/approve`, 200);
    await approver.page.getByRole("dialog").getByRole("button", { name: "특별 대상 승인" }).click();
    await operatorStepUpViaDialog(approver, "출시 시험 결제담당");
    expect((await approved).ok()).toBe(true);
    await expect(approver.page.getByText("승인 완료", { exact: true })).toBeVisible();
  } finally {
    await approver.context.close();
  }
}

async function confirmSpecialIssuancePause(page: Page) {
  const status = await page.request.get("/api/ops/special-promotion-issuance");
  expect(status.status()).toBe(200);
  const payload = (await status.json()) as { programCode?: string; paused?: boolean };
  expect(payload.programCode).toBe("SPECIAL_FREE");
  expect(payload.paused).toBe(true);
  await page.goto("/ops/launch-promotion-targets");
  await expect(page.getByText(/특별 무료 혜택의 신규 제안이 일시 중지되었습니다/)).toBeVisible();
  await expect(page.getByRole("button", { name: "특별 대상 제안" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "제안 번호" })).toBeVisible();
}

async function verifyOwnOperatorDisplayName(browser: Browser) {
  const path = "/api/ops/operators/me/display-name";
  const admin = await storedOperatorLogin(browser, "admin");
  watchOperatorAction(
    admin.page,
    "내 표시 이름 변경",
    "POST",
    /^\/api\/ops\/operators\/me\/display-name$/,
  );
  try {
    const initial = await admin.context.request.get("/api/ops/me");
    expect(initial.status()).toBe(200);
    const before: { operatorId: number; name: string; roles: string[] } = await initial.json();
    expect(before.roles).toContain("SECURITY_ADMIN");

    await admin.page.goto("/ops/operators");
    const ownRow = admin.page.getByRole("row").filter({ hasText: "본인 계정" });
    await expect(ownRow.getByRole("button", { name: /역할 지정|비활성화/ })).toHaveCount(0);
    await ownRow.getByRole("button", { name: "표시 이름 변경" }).click();
    const edit = admin.page.getByRole("dialog", { name: "내 표시 이름 변경" });
    await expect(edit.getByLabel("표시 이름")).toHaveValue("");
    const name = "출시 검증 운영자";
    await edit.getByLabel("표시 이름").fill(name);
    const updated = responseFor(
      admin.page,
      "POST",
      path,
      routineOpsWithoutStepUp ? undefined : 200,
    );
    await edit.getByRole("button", { name: "저장", exact: true }).click();
    if (!routineOpsWithoutStepUp) await operatorStepUpViaDialog(admin, before.name);
    const response = await updated;
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({ operatorId: before.operatorId, name });
    await expect(admin.page.getByRole("dialog", { name: "운영자 재인증" })).toHaveCount(0);
    await expect(admin.page.getByText("표시 이름을 변경했습니다.")).toBeVisible();
    const repeated = await admin.context.request.post(path, {
      data: { name },
      headers: await xsrfHeaders(admin.context),
      maxRedirects: 0,
    });
    expect(repeated.status()).toBe(200);
    expect(await repeated.json()).toMatchObject({ operatorId: before.operatorId, name });
    await admin.page.reload();
    await expect(ownRow).toContainText(name);
    const readback = await admin.context.request.get("/api/ops/me");
    expect(readback.status()).toBe(200);
    expect(await readback.json()).toMatchObject({
      operatorId: before.operatorId,
      name,
      roles: before.roles,
    });
  } finally {
    await admin.context.close();
  }
}

const scenarios = [
  { offer: "GENERAL", freeMonths: 3, endsOn: "2027-03-07" },
  { offer: "OUTREACH", freeMonths: 3, endsOn: "2027-03-07" },
  { offer: "INTERVIEW", freeMonths: 6, endsOn: "2027-06-07" },
] as const;

async function acceptProQuote(page: Page) {
  await page.goto("/billing/plans");
  const [response] = await Promise.all([
    responseFor(page, "POST", quotePath),
    page.getByRole("button", { name: "프로 견적 보기", exact: true }).click(),
  ]);
  expect(response.ok()).toBe(true);
  const quote = (await response.json()) as { quoteId: string };
  expect(quote).toMatchObject({ acceptanceEnabled: true, chargeEnabled: false });
  const accept = page.getByRole("button", { name: "견적 수락 기록" });
  await expect(accept).toBeDisabled();
  const terms = page.getByRole("checkbox", { name: /견적 금액과 약관을 확인했고/ });
  await terms.press("Space");
  await expect(terms).toBeChecked();
  const [accepted] = await Promise.all([
    responseFor(page, "POST", `${quotePath}/${quote.quoteId}/accept`),
    accept.click(),
  ]);
  expect(accepted.ok()).toBe(true);
  return quote.quoteId;
}

if (specialIssuancePaused) {
  test("신규 무료 혜택이 중지되면 사무소 승인과 견적 수락 후에도 신청이 열리지 않는다", async ({
    browser,
    request,
  }) => {
    test.setTimeout(360_000);
    const { context, page } = await openPublicPage(browser);
    try {
      await prepareOperator(browser, request, "reviewer", ["심사담당", "운영담당"]);
      const office = await registerOffice(
        page,
        request,
        "출시 시험 대표",
        "출시 시험 사무소 신규 혜택 중지",
        `11110-2026-${String(Date.now()).slice(-5)}`,
      );
      await approveRegistration(browser, office.registrationId, confirmSpecialIssuancePause);
      await context.clearCookies();
      await loginViaUi(page, office.owner.email, /\/(home|billing)$/);
      await verifyOwnOperatorDisplayName(browser);
      const subscription = await pageApi(page, "GET", "/api/subscriptions/current");
      expect(subscription.status).toBe(200);
      expect(subscription.body).toMatchObject({
        readiness: { legacyPurchaseConsentAvailable: false },
      });
      const legacyRequests: string[] = [];
      page.on("request", (request) => {
        if (new URL(request.url()).pathname === "/api/billing/plans") {
          legacyRequests.push(request.method());
        }
      });
      const quoteId = await acceptProQuote(page);
      expect(legacyRequests).toEqual([]);
      await expect(page.getByText(/39,900원|기존 계약 예상 금액/)).toHaveCount(0);
      await expect(page.getByText(/일반 신규 유료 구매는 아직 열리지 않았습니다/)).toBeVisible();

      const promotion = await pageApi(page, "GET", `${promotionPath}?quoteId=${quoteId}`);
      expect(promotion.status).toBe(200);
      expect(promotion.body).toMatchObject({
        application: { canApply: false, issuedTrial: null },
      });
      await expect(page.getByRole("button", { name: "0원 무료 이용 신청" })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
}

for (const scenario of specialIssuancePaused ? [] : scenarios) {
  test(`${scenario.offer}: 승인된 사무소에서 0원 이용권을 신청하고 실제 원장과 정원을 확인한다`, async ({
    browser,
    request,
  }) => {
    test.setTimeout(360_000);
    const { context, page } = await openPublicPage(browser);
    const paymentPosts: string[] = [];
    page.on("request", (req) => {
      if (req.method() !== "POST") return;
      const path = new URL(req.url()).pathname;
      if (
        /^\/api\/subscriptions\/(?:launch-promotion\/apply|first-payment|billing-key|purchase-consent)/.test(
          path,
        )
      ) {
        paymentPosts.push(path);
      }
    });

    try {
      if (scenario.offer === "GENERAL")
        await test.step("공개 가격표가 실제 서버의 요금·정원과 무료 정책을 보여준다", async () => {
          await page.goto("/");
          await expect(page.locator("main")).toBeVisible();
          // The pricing route can render the live offer on the server without a client fetch.
          const response = await request.get(offerPath);
          expect(response.status()).toBe(200);
          const offer = await response.json();
          expect(offer).toMatchObject({
            published: true,
            purchaseEnabled: false,
            plannedGeneralPromotion: { freeCalendarMonths: 3 },
          });
          expect(offer.plans).toEqual(
            expect.arrayContaining([expect.objectContaining({ planCode: "PRO", memberLimit: 3 })]),
          );
          await page.goto("/pricing");
          const plans = page.getByRole("list", { name: "정액 요금제" });
          await expect(plans).toContainText("전체 사용자 3명까지");
          await expect(plans).toContainText(/월 59,000원/);
          // 서버가 옛 가입일 기준 3개월 무료를 아직 내려 줘도 공개 화면은 그 약속을 하지 않고 출시 혜택 안내만 보인다.
          await expect(page.getByRole("region", { name: "출시 프로모션 안내" })).toBeVisible();
          await expect(page.getByText(/가입일.*3개월/)).toHaveCount(0);
        });

      const office =
        await test.step("이메일·휴대폰 인증, 사무소 접수와 별도 심사담당 승인", async () => {
          await prepareOperator(browser, request, "reviewer", ["심사담당", "운영담당"]);
          const licenseNumber = `11110-2026-${randomInt(10_000, 100_000)}`;
          const office = await registerOffice(
            page,
            request,
            "출시 시험 대표",
            `출시 시험 사무소 ${scenario.offer}`,
            licenseNumber,
          );
          if (scenario.offer !== "GENERAL") {
            await prepareOperator(browser, request, "billing", ["결제담당"]);
            await approveSpecialTarget(browser, scenario.offer, licenseNumber);
          }
          await approveRegistration(browser, office.registrationId);
          await context.clearCookies();
          await loginViaUi(page, office.owner.email, /\/(home|billing)$/);
          return office;
        });

      if (scenario.offer === "GENERAL")
        await test.step("운영자 본인 이름 변경 후 서버에서 재조회한다", () =>
          verifyOwnOperatorDisplayName(browser));

      const quoteId =
        await test.step("서버 견적과 실제 문서 확인 후 0원 신청 자격을 조회한다", async () => {
          const quoteId = await acceptProQuote(page);
          await expect(page.getByRole("button", { name: "0원 무료 이용 신청" })).toBeVisible();
          expect(paymentPosts).toEqual([]);
          return quoteId;
        });

      const receipt =
        await test.step("명시적으로 확인했을 때만 0원이 발급되고 재조회한다", async () => {
          await page.getByRole("button", { name: "0원 무료 이용 신청" }).click();
          const dialog = page.getByRole("dialog", { name: "무료 이용 신청" });
          await expect(dialog).toContainText("0원");
          expect(paymentPosts).toEqual([]);
          const applied = responseFor(page, "POST", applyPath);
          await dialog.getByRole("button", { name: "무료 이용 시작" }).click();
          const result = await applied;
          expect(result.status()).toBe(200);
          const trial: Trial & { chargedAmountWon: number } = await result.json();
          expect(trial).toMatchObject({
            chargedAmountWon: 0,
            planCode: "PRO",
            memberLimit: 3,
            monthlyAmountWon: 59_000,
          });

          await expect(page.getByText(/무료 이용권 발급 내역이 있습니다/)).toBeVisible();
          await page.goto("/billing");
          const card = page
            .getByRole("heading", { name: "출시 무료 이용권", exact: true })
            .locator("..");
          await expect(card.getByText("이용 중", { exact: true })).toBeVisible();
          await expect(card.getByText("3명", { exact: true })).toBeVisible();
          await page.reload();
          await expect(card.getByText("이용 중", { exact: true })).toBeVisible();
          const persisted = await pageApi<{
            eligibility: { offer: string; freeMonths: number };
            application: { canApply: boolean; issuedTrial: Trial };
          }>(page, "GET", promotionPath);
          expect(persisted.status).toBe(200);
          expect(persisted.body).toMatchObject({
            eligibility: { offer: scenario.offer, freeMonths: scenario.freeMonths },
            application: { canApply: false, issuedTrial: { endsAt: trial.endsAt, memberLimit: 3 } },
          });
          expect(
            new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(
              new Date(trial.endsAt),
            ),
          ).toBe(scenario.endsOn);
          expect(paymentPosts).toEqual([applyPath]);
          return trial;
        });

      if (scenario.offer === "GENERAL")
        await test.step("사무소 대표와 승인된 직원이 실제 업무 화면에 진입한다", async () => {
          await page.goto("/home");
          await expect(page).toHaveURL(/\/home$/);
          const tasks = page.getByRole("link", { name: "업무 전체 보기" });
          for (const width of [2_560, 1_920, 1_440, 1_280, 1_024, 768, 390, 320]) {
            await page.setViewportSize({ width, height: 900 });
            await expect(tasks).toBeVisible();
            const layout = await tasks.evaluate((link) => ({
              viewport: window.innerWidth,
              scrollWidth: document.documentElement.scrollWidth,
              height: link.getBoundingClientRect().height,
            }));
            expect(layout).toMatchObject({ viewport: width, height: 40 });
            expect(layout.scrollWidth).toBeLessThanOrEqual(width);
          }
          await page.setViewportSize({ width: 1_440, height: 900 });
          await tasks.focus();
          await page.keyboard.press("Enter");
          await expect(page).toHaveURL(/\/tasks$/);
          const staff = await addMember(page, browser, request, "DEPUTY", "출시 시험 중개보조원");
          try {
            await staff.page.goto("/home");
            await expect(staff.page).toHaveURL(/\/home$/);
            await expect(staff.page.locator("main")).toBeVisible();
            journeyWorld.deputy = staff.member;
          } finally {
            await staff.close();
          }
          const agent = await addMember(page, browser, request, "AGENT", "출시 시험 공인중개사");
          journeyWorld.agent = agent.member;
          await agent.close();
          await page.goto("/members/requests");
          const capacity = await pageApi(page, "GET", "/api/subscriptions/seat-capacity");
          expect(capacity.status).toBe(200);
          expect(capacity.body).toMatchObject({
            contractStatus: "ACTIVE",
            planCode: "PRO",
            memberLimit: 3,
            occupiedSeats: 3,
            remainingSeats: 0,
          });
          await expect(page.getByText(/남은 정원이 없어 새 사용자를 승인/)).toBeVisible();
        });

      await test.step("실제 DB에 발급·좌석 약정·0원 기간 각 1건과 청구 0건을 확인한다", () => {
        expect(quoteId).toMatch(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i);
        expect(office.registrationId).toMatch(/^\d+$/);
        const rows = sqlRows(`
        SELECT e.ends_at::text AS ends_at, s.member_limit,
          (SELECT count(*) FROM promotion_period p WHERE p.grant_id = e.grant_id AND p.charged_amount = 0) AS zero_periods,
          (SELECT count(*) FROM billing_invoice i WHERE i.office_id = e.office_id) AS invoices,
          (SELECT count(*) FROM billing_charge_attempt a JOIN billing_invoice i ON i.id = a.invoice_id WHERE i.office_id = e.office_id) AS attempts
        FROM billing_launch_trial_entitlement e
        JOIN billing_office_seat_term s ON s.office_id = e.office_id AND s.revision = e.seat_revision
        JOIN office_registration r ON r.resulting_office_id = e.office_id
        WHERE e.quote_id = '${quoteId}' AND r.id = ${office.registrationId}
      `);
        expect(rows).toHaveLength(1);
        const [row] = rows;
        expect(row).toMatchObject({ member_limit: 3, zero_periods: 1, invoices: 0, attempts: 0 });
        expect(Date.parse(String(row?.ends_at))).toBe(Date.parse(receipt.endsAt));
      });
      if (
        journeyWorldPath &&
        (scenario.offer !== "INTERVIEW" || process.env.E2E_EXTENDED_RETURN === "1")
      ) {
        const response = await pageApi<{ officeId: number }>(page, "GET", "/api/offices/current");
        expect(response.status).toBe(200);
        expect(response.body.officeId).toBeGreaterThan(0);
        const key =
          scenario.offer === "GENERAL" ? "a" : scenario.offer === "OUTREACH" ? "b" : "returnOffice";
        if (process.env.E2E_EXTENDED_RETURN === "1" && key !== "a") {
          // 같은 이름으로 합성 직원을 각각 가입시켜, 두 사무소의 담당자 고유 번호는 서로 다르게 둔다.
          const manager = await addMember(page, browser, request, "AGENT", "회수 시험 담당");
          await manager.close();
        }
        journeyWorld[key] = {
          owner: office.owner,
          officeName: office.officeName,
          officeId: response.body.officeId,
        };
        if (journeyWorld.a && journeyWorld.b && journeyWorld.deputy && journeyWorld.agent) {
          writeFileSync(journeyWorldPath, JSON.stringify(journeyWorld), { mode: 0o600 });
        }
      }
    } finally {
      await context.close();
    }
  });
}

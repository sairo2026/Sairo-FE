import { randomInt } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { loginViaUi, openPublicPage, pageApi } from "./support/flows";
import { approveRegistration, registerOffice } from "./support/office-setup";
import { prepareOperator } from "./support/operator-setup";
import { storedOperatorLogin, xsrfHeaders } from "./support/ops";
import { approveSpecialTarget, responseFor } from "./support/special-target";
import { sqlRows } from "./support/tenancy-db";

// 특별 대상으로 미리 승인된 사무소의 대표가 가입부터 출시 유료 프로모션 신청 확정, 카드 등록 화면까지 가는 길이다.
// 카드 등록 단추는 누르지 않는다. 결제사 호출, 카드 등록, 결제 승인은 이 시험의 범위가 아니다.
//
// 준비 방법
// - 격리 DB에 직접 넣는 것은 실행 스크립트의 정액 가격 3건뿐이다. BE에 가격 등록 API가 없다.
// - 정책 개정, 특별 대상, 사무소 승인은 운영 콘솔 화면으로 만든다. 특별 대상 신규 제안 재개는 정식 API로 한다.
// - 사무소 개방은 정식 API로 한다. 운영 콘솔의 '개방 검토' 단추는 결제사 LIVE 비밀 키가 있는 서버에서만 나오는데,
//   격리 BE(E2EIntegrationIsolation)는 결제사 비밀 키가 있으면 기동을 거부한다. 단추를 누르는 단계는 여기서 확인하지 못한다.
//
// 실제 시각으로 돌린다. 시드된 정책의 신청 기간(2026-12-31까지)이 지나면 개정에서 마감을 늘려야 한다.

const promotionPath = "/api/subscriptions/launch-paid-promotion";
const policyPath = "/api/ops/launch-paid-promotion-policies";
const LICENSE_NUMBER = `11110-2026-${randomInt(10_000, 100_000)}`;
const FIRST_PAYMENT = "29,500원";
const MONTHLY = "59,000원";

type PromotionStatus = {
  enabled: boolean;
  state: string;
  unavailableReason?: string | null;
};

function evidence(text: string) {
  console.log(`SAIRO-EVIDENCE PAY-PATH ${text}`);
}

function promotionCard(page: Page) {
  return page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "출시 프로모션", exact: true }) });
}

async function promotionStatus(page: Page) {
  const status = await pageApi<PromotionStatus>(page, "GET", promotionPath);
  expect(status.status).toBe(200);
  return status.body;
}

/** 운영 콘솔 [청구] 탭의 상태 조회를 화면에서 확인하고, 개방은 같은 운영자 세션으로 정식 API를 부른다. */
async function openOfficeBilling(browser: Browser, officeId: number, officeName: string) {
  const operator = await storedOperatorLogin(browser, "billing");
  const { page, context } = operator;
  const path = `/api/ops/billing/live-billing-offices/${officeId}`;
  try {
    await page.goto(`/ops/offices/${officeId}`);
    await page.getByRole("tab", { name: "청구", exact: true }).click();
    await page.getByRole("button", { name: "실결제 상태 조회" }).click();
    await expect(page.getByText(/개별 개방 닫힘 · 환경 설정/)).toBeVisible();

    const before = await context.request.get(path);
    expect(before.status()).toBe(200);
    // 결제사 비밀 키가 없는 서버라 환경이 이미 허용으로 나오고, 그래서 화면에는 개방 단추가 없다.
    expect(await before.json()).toMatchObject({
      officeId,
      officeName,
      open: false,
      allowedByEnvironment: true,
    });
    await expect(page.getByRole("button", { name: "개방 검토" })).toHaveCount(0);

    const opened = await context.request.post(`${path}/open`, {
      data: { reason: "격리 시험 사무소의 결제 신청 경로 확인" },
      headers: await xsrfHeaders(context),
      maxRedirects: 0,
    });
    expect(opened.status(), await opened.text()).toBe(200);
    expect(await opened.json()).toMatchObject({ officeId, open: true, lastAction: "OPEN" });

    await page.getByRole("button", { name: "실결제 상태 조회" }).click();
    await expect(page.getByText(/개별 개방 열림 · 환경 설정/)).toBeVisible();
  } finally {
    await context.close();
  }
}

/** 시드된 정책은 특별 대상을 제외한다. 운영담당이 '포함'으로 개정을 제안하고 결제담당이 승인한다. */
async function includeSpecialTargets(browser: Browser) {
  const proposer = await storedOperatorLogin(browser, "reviewer");
  let revisionId: number;
  try {
    const { page } = proposer;
    await page.goto("/ops/launch-paid-promotion-policies");
    await expect(page.getByText(/지금 기준이 되는 개정/)).toBeVisible();
    await page.getByLabel("조치").selectOption("REVISE");
    await expect(page.getByLabel("첫 결제 할인율(%)")).toHaveValue("50");
    await expect(page.getByLabel("첫 결제 뒤 무료 개월 수")).toHaveValue("3");
    // 효력은 적용 시작과 승인 시각 중 늦은 때부터라 지금 시각(분 단위)을 넣으면 승인 즉시 적용된다.
    const [date = "", time = ""] = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Seoul",
      dateStyle: "short",
      timeStyle: "short",
    })
      .format(new Date())
      .split(" ");
    await page.getByLabel("적용 시작 날짜").fill(date);
    await page.getByLabel("적용 시작 시각").fill(time);
    const exclude = page.getByRole("checkbox", {
      name: "특별 무료 혜택 대상 사무소는 신청할 수 없게 합니다",
    });
    await expect(exclude).toBeChecked();
    await exclude.press("Space");
    await expect(exclude).not.toBeChecked();
    await page.getByLabel("내부 근거 코드").fill("SYNTHETIC-PAY-PATH-REVISE");
    const [proposed] = await Promise.all([
      responseFor(page, "POST", policyPath),
      page.getByRole("button", { name: "정책 변경 제안" }).click(),
    ]);
    expect(proposed.ok(), `정책 제안 HTTP ${proposed.status()}`).toBe(true);
    const policy = (await proposed.json()) as { id: number };
    expect(policy).toMatchObject({
      action: "REVISE",
      status: "PROPOSED",
      firstPaymentDiscountPercent: 50,
      freeMonthsAfterFirstPayment: 3,
      excludeSpecialTargets: false,
    });
    revisionId = policy.id;
  } finally {
    await proposer.context.close();
  }

  const approver = await storedOperatorLogin(browser, "billing");
  try {
    const { page } = approver;
    await page.goto("/ops/launch-paid-promotion-policies");
    await page.getByRole("button", { name: `${revisionId}번 제안 승인` }).click();
    const dialog = page.getByRole("dialog", { name: "정책 변경 승인 확인" });
    const [approved] = await Promise.all([
      responseFor(page, "POST", `${policyPath}/${revisionId}/approve`),
      dialog.getByRole("button", { name: "정책 승인" }).click(),
    ]);
    expect(approved.status()).toBe(200);
    await expect(page.getByText(`${revisionId}번 제안을 승인했습니다.`)).toBeVisible();
  } finally {
    await approver.context.close();
  }
}

test("특별 대상 사무소 대표가 가입부터 프로 29,500원 신청 확정과 카드 등록 화면까지 간다", async ({
  browser,
  request,
}) => {
  test.setTimeout(900_000);
  const { context, page } = await openPublicPage(browser);
  const forbidden: string[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (
      url.hostname.endsWith("tosspayments.com") ||
      (req.method() === "POST" &&
        /^\/api\/subscriptions\/(?:billing-key|first-payment|purchase-consent|launch-paid-promotion\/consent)/.test(
          url.pathname,
        ))
    ) {
      forbidden.push(`${req.method()} ${url.hostname}${url.pathname}`);
    }
  });

  try {
    await test.step("특별 대상 등록번호를 가입 전에 제안하고 다른 운영자가 승인한다", async () => {
      await prepareOperator(browser, request, "reviewer", ["심사담당", "운영담당"]);
      await prepareOperator(browser, request, "billing", ["결제담당"]);
      await approveSpecialTarget(browser, "OUTREACH", LICENSE_NUMBER);
      evidence("특별 대상 사전 승인 완료");
    });

    const office =
      await test.step("이메일 가입과 사무소 등록 신청, 운영 콘솔 심사 승인", async () => {
        const registered = await registerOffice(
          page,
          request,
          "결제 경로 시험 대표",
          "결제 경로 시험 사무소",
          LICENSE_NUMBER,
        );
        evidence("이메일 가입과 사무소 등록 신청 완료");
        await approveRegistration(browser, registered.registrationId);
        await context.clearCookies();
        await loginViaUi(page, registered.owner.email, /\/(home|billing)$/);
        evidence("심사 승인 뒤 대표 로그인 완료");
        return registered;
      });
    const current = await pageApi<{ officeId: number }>(page, "GET", "/api/offices/current");
    expect(current.status).toBe(200);
    const { officeId } = current.body;

    await test.step("개방 전에는 대표 화면에 출시 프로모션이 없다", async () => {
      await page.goto("/billing");
      await expect(page.getByRole("heading", { name: "구독 현황", exact: true })).toBeVisible();
      expect(await promotionStatus(page)).toMatchObject({
        enabled: false,
        state: "NOT_AVAILABLE",
        unavailableReason: "FEATURE_OFF",
      });
      await expect(promotionCard(page)).toHaveCount(0);
    });

    await test.step("결제담당이 이 사무소만 개별 개방한다", async () => {
      await openOfficeBilling(browser, officeId, office.officeName);
      evidence("사무소 개별 개방 완료(정식 API)");
    });

    await test.step("시드된 정책 그대로면 개방해도 특별 대상이라 신청할 수 없다", async () => {
      await page.goto("/billing");
      await expect(promotionCard(page).getByText("이용 불가", { exact: true })).toBeVisible();
      await expect(promotionCard(page)).toContainText("이번 출시 프로모션 대상이 아닙니다");
      const status = await promotionStatus(page);
      expect(status).toMatchObject({ state: "NOT_AVAILABLE", unavailableReason: "SPECIAL_TARGET" });
      evidence(`기본 정책에서 신청 불가 사유 ${status.unavailableReason}`);
    });

    await test.step("정책을 특별 대상 포함으로 개정하고 다른 운영자가 승인한다", async () => {
      await includeSpecialTargets(browser);
      evidence("특별 대상 포함 정책 개정 승인 완료");
    });

    const card = promotionCard(page);
    await test.step("구독·결제 화면에 프로 29,500원이 보인다", async () => {
      await page.goto("/billing");
      await expect(card.getByText("신청 가능", { exact: true })).toBeVisible();
      const pro = card
        .getByRole("radiogroup", { name: "출시 프로모션 요금제" })
        .getByRole("radio", { name: /^프로/ });
      await expect(pro).toContainText(FIRST_PAYMENT);
      await expect(pro).toContainText(MONTHLY);
      await pro.click();
      await expect(pro).toBeChecked();
      const firstPayment = card
        .locator("div")
        .filter({ hasText: /^첫 결제 금액/ })
        .last();
      await expect(firstPayment).toContainText(FIRST_PAYMENT);
      await expect(card).toContainText("3개월 · 이 기간에는 청구되지 않습니다");
      evidence(`요금제 단추 표시 ${(await pro.innerText()).replace(/\s+/g, " ")}`);
      evidence(`신청 조건 표시 ${(await firstPayment.innerText()).replace(/\s+/g, " ")}`);
    });

    await test.step("약관과 금액을 확인한 뒤에만 신청이 확정된다", async () => {
      const confirm = card.getByRole("button", { name: "이 요금제로 신청 확정" });
      await expect(confirm).toBeDisabled();
      const checks = card.getByRole("checkbox");
      const count = await checks.count();
      expect(count).toBeGreaterThan(0);
      for (let index = 0; index < count; index += 1) {
        await checks.nth(index).press("Space");
        await expect(checks.nth(index)).toBeChecked();
      }
      const [confirmed] = await Promise.all([
        responseFor(page, "POST", `${promotionPath}/contract`),
        confirm.click(),
      ]);
      expect(confirmed.status()).toBe(200);
      expect(await confirmed.json()).toMatchObject({
        state: "CARD_REQUIRED",
        contract: {
          planCode: "PRO",
          memberLimit: 3,
          firstPaymentAmountWon: 29_500,
          monthlyAmountWon: 59_000,
          freeMonths: 3,
        },
      });
      await expect(card.getByText("카드 등록 필요", { exact: true })).toBeVisible();
      await expect(card.getByText("2. 카드 등록", { exact: true })).toHaveAttribute(
        "aria-current",
        "step",
      );
      // 새로고침해도 신청 내용과 할인된 첫 결제 금액이 남아 있다.
      await page.reload();
      await expect(card.getByText("카드 등록 필요", { exact: true })).toBeVisible();
      await expect(card).toContainText(FIRST_PAYMENT);
      evidence(`신청 확정 완료, 확인란 ${count}개`);
    });

    await test.step("카드 등록 화면에 들어가 등록 직전에서 멈춘다", async () => {
      await card.getByRole("link", { name: "카드 등록", exact: true }).click();
      await expect(page).toHaveURL(/\/billing\/card$/);
      await expect(page.getByRole("heading", { name: "카드 등록", level: 1 })).toBeVisible();
      await expect(page.getByText("등록된 카드가 없습니다.")).toBeVisible();
      const agree = page.getByRole("checkbox");
      await expect(agree).toHaveCount(1);
      await expect(agree).toBeEnabled();
      await agree.press("Space");
      await expect(agree).toBeChecked();
      await expect(page.getByRole("button", { name: "카드 등록", exact: true })).toBeEnabled();
      await expect(page.getByText(/카드 등록이 열려 있지 않습니다/)).toHaveCount(0);
      expect(forbidden).toEqual([]);
      evidence("카드 등록 화면 진입 완료, 결제사 요청 0건");
    });

    await test.step("실제 DB에 신청 계약 1건만 있고 카드·청구·결제 시도가 없다", () => {
      const rows = sqlRows(`
        SELECT c.plan_code, c.promotion_first_amount_won, c.monthly_amount_won,
          c.promotion_free_months, p.exclude_special_targets,
          billing_live_office_open(c.office_id) AS live_open,
          (SELECT count(*) FROM billing_launch_promotion_target t JOIN office o ON o.id = c.office_id
            WHERE t.approved_at IS NOT NULL
              AND (t.registration_authority, t.real_estate_license_number)
                = (o.registration_authority, o.real_estate_license_number)) AS special_targets,
          (SELECT count(*) FROM billing_customer b
            WHERE b.office_id = c.office_id AND b.billing_key_encrypted IS NOT NULL) AS cards,
          (SELECT count(*) FROM billing_invoice i WHERE i.office_id = c.office_id) AS invoices,
          (SELECT count(*) FROM billing_charge_attempt) AS attempts
        FROM billing_flat_rate_contract c
        JOIN billing_launch_paid_promotion_policy_revision p ON p.id = c.promotion_policy_revision_id
        WHERE c.office_id = ${officeId} AND c.kind = 'LAUNCH_PAID_PROMOTION'
      `);
      expect(rows).toEqual([
        {
          plan_code: "PRO",
          promotion_first_amount_won: 29_500,
          monthly_amount_won: 59_000,
          promotion_free_months: 3,
          exclude_special_targets: false,
          live_open: true,
          special_targets: 1,
          cards: 0,
          invoices: 0,
          attempts: 0,
        },
      ]);
    });
  } finally {
    await context.close();
  }
});

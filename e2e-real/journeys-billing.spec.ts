import { clockOffsetMs } from "./support/env";
import type { Page, Response } from "@playwright/test";
import { expect, test } from "./support/test";
import { capturedMessage } from "./support/messages";
import { forceCheck, loginViaUi, openPublicPage, pageApi } from "./support/flows";
import { approveRegistration, registerOffice } from "./support/office-setup";
import {
  adminSession,
  enrollOperator,
  hasStoredOperator,
  operatorStepUp,
  storedOperatorLogin,
} from "./support/ops";
import { captureEvidence } from "./support/journey-world";

// 여정 26·23: 결제수단 없이 첫 결제를 누른 실패 화면 상태와, 운영자 두 명이 만든 무료 프로모션 코드를
// 사무소 대표가 적용해 무료 이용으로 넘어가는 흐름. 실제 카드사 거절(토스)은 격리 환경에서 만들 수 없다.

test.describe.configure({ mode: "serial", timeout: 240_000 });
test.use({ actionTimeout: 45_000, navigationTimeout: 60_000 });

const RUN = Date.now().toString(36).toUpperCase();
const CAMPAIGN = `여정 무료 이용 ${RUN}`;
const CODE = `JOURNEYFREE${RUN}`.slice(0, 40);
let ownerEmail = "";

function responseFor(page: Page, method: string, path: string) {
  return page.waitForResponse(
    (r: Response) => r.request().method() === method && new URL(r.url()).pathname === path,
  );
}

test("여정 26 결제 준비 전에는 지금 결제가 막히고 우회 호출도 402로 거절되며 청구가 생기지 않는다", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  const { context, page } = await openPublicPage(browser);
  try {
    const office = await registerOffice(page, request, "여정프로모션대표", `여정프로모션${RUN}`);
    ownerEmail = office.owner.email;
    await approveRegistration(browser, office.registrationId);
    await context.clearCookies();
    await loginViaUi(page, ownerEmail, /\/(home|billing)$/);
    await page.goto("/billing");
    // Without a card and purchase consent the screen keeps "지금 결제" disabled.
    await expect(page.getByRole("button", { name: "지금 결제" })).toBeDisabled();
    const readiness = await pageApi<{
      status: string;
      readiness: { hasBillingKey: boolean; hasValidConsent: boolean };
    }>(page, "GET", "/api/subscriptions/current");
    expect(readiness.body).toMatchObject({
      status: "PRE_PAYMENT",
      readiness: { hasBillingKey: false, hasValidConsent: false },
    });
    // The backend refuses the same payment when the disabled button is bypassed.
    const bypass = await pageApi<{ code: string }>(
      page,
      "POST",
      "/api/subscriptions/first-payment",
    );
    expect(bypass.status).toBe(402);
    expect(bypass.body.code).toBe("PAYMENT_METHOD_REQUIRED");
    await captureEvidence(page, "j26-payment-method-required.png");
    const subscription = await pageApi<{ status: string }>(
      page,
      "GET",
      "/api/subscriptions/current",
    );
    expect(subscription.body.status).toBe("PRE_PAYMENT");
    const invoices = await pageApi<{ items: unknown[] }>(page, "GET", "/api/billing/invoices");
    expect(invoices.status).toBe(200);
    expect(invoices.body.items).toHaveLength(0);
    console.log(`J26 owner=${ownerEmail}`);
  } finally {
    await context.close();
  }
});

test("여정 23 운영자가 무료 프로모션을 만들고 다른 운영자가 승인하면 대표가 코드로 적용한다", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  test.skip(!ownerEmail, "여정 26의 사무소가 필요하다");

  await test.step("결제담당 작성 운영자를 준비한다", async () => {
    if (hasStoredOperator("promoauthor")) return;
    const admin = await adminSession(browser);
    try {
      await operatorStepUp(admin);
      await admin.page.goto("/ops/operators/invitations");
      const recipient = `e2e-promo-author-${Date.now()}@example.com`;
      await admin.page.getByLabel("이름", { exact: true }).fill("여정프로모션작성담당");
      await admin.page.getByLabel("이메일", { exact: true }).fill(recipient);
      await forceCheck(admin.page.getByLabel("결제담당", { exact: true }));
      await admin.page.getByRole("button", { name: "초대 보내기" }).click();
      const mail = await capturedMessage(request, "mail", recipient, {
        match: /ops\/invitations\/accept\?token=/,
      });
      const link = mail.body.match(/https?:\/\/\S+\/ops\/invitations\/accept\?token=\S+/)?.[0];
      if (!link) throw new Error("operator invitation link is missing");
      const url = new URL(link);
      const enrolled = await enrollOperator(browser, "promoauthor", url.pathname + url.search);
      await enrolled.context.close();
    } finally {
      await admin.context.close();
    }
  });

  let campaignId = 0;
  await test.step("작성 운영자가 대표 직접 적용 캠페인 초안을 만든다", async () => {
    const author = await storedOperatorLogin(browser, "promoauthor");
    try {
      const page = author.page;
      await page.goto("/ops/billing/promotions");
      await page.getByLabel("캠페인 이름").fill(CAMPAIGN);
      await page.getByLabel(/코드 \(대문자/).fill(CODE);
      const local = (days: number) =>
        new Date(Date.now() + clockOffsetMs() + 9 * 3_600_000 + days * 86_400_000)
          .toISOString()
          .slice(0, 16);
      await page.getByLabel(/적용 시작/).fill(local(-2));
      await page.getByLabel(/적용 종료/).fill(local(10));
      await page.getByLabel(/최대 사무소 수/).fill("3");
      await forceCheck(page.getByLabel("사무소 대표가 코드로 직접 적용하도록 허용"));
      const created = responseFor(page, "POST", "/api/ops/promotions/campaigns");
      await page.getByRole("button", { name: "초안 생성" }).click();
      const response = await created;
      expect(response.status()).toBe(201);
      campaignId = ((await response.json()) as { id: number }).id;
      await expect(page.getByText(/직접 적용 초안이 생성되었습니다/)).toBeVisible();
      // Step up first so that the refusal below is the creator rule, not a missing re-auth.
      await operatorStepUp(author);
      const selfActivate = await author.context.request.post(
        `${new URL(page.url()).origin}/api/ops/promotions/campaigns/${campaignId}/activate`,
        {
          headers: {
            "X-XSRF-TOKEN":
              (await author.context.cookies()).find((c) => c.name === "XSRF-TOKEN")?.value ?? "",
          },
        },
      );
      const selfBody = (await selfActivate.json().catch(() => ({}))) as { code?: string };
      console.log(`J23 self-activate status=${selfActivate.status()} code=${selfBody.code}`);
      expect(selfActivate.status(), "작성자 본인은 승인할 수 없다").toBeGreaterThanOrEqual(400);
      expect(selfBody.code).not.toBe("STEP_UP_REQUIRED");
    } finally {
      await author.context.close();
    }
  });

  await test.step("다른 결제담당 운영자가 재인증 후 승인·활성화한다", async () => {
    const reviewer = await storedOperatorLogin(browser, "billing");
    try {
      await operatorStepUp(reviewer);
      const page = reviewer.page;
      await page.goto("/ops/billing/promotions");
      const campaign = page.getByRole("listitem").filter({ hasText: CAMPAIGN });
      await expect(campaign).toContainText("DRAFT");
      page.once("dialog", (dialog) => void dialog.accept());
      const activated = responseFor(
        page,
        "POST",
        `/api/ops/promotions/campaigns/${campaignId}/activate`,
      );
      await campaign.getByRole("button", { name: "승인·활성화" }).click();
      expect((await activated).status()).toBe(200);
      await expect(page.getByText("캠페인이 활성화되었습니다.")).toBeVisible();
      await expect(campaign).toContainText("ACTIVE");
      await captureEvidence(page, "j23-ops-campaign-active.png");
    } finally {
      await reviewer.context.close();
    }
  });

  await test.step("대표가 코드를 적용하면 무료 이용으로 바뀌고 청구가 없다", async () => {
    const { context, page } = await openPublicPage(browser);
    try {
      await loginViaUi(page, ownerEmail, /\/(home|billing)$/);
      await page.goto("/billing/promotion-periods");
      await page.getByLabel("프로모션 코드").fill(CODE);
      const redeemed = responseFor(page, "POST", "/api/billing/promotion-periods/redeem");
      await page.getByRole("button", { name: "무료 프로모션 적용하기" }).click();
      const redeemResponse = await redeemed;
      const redeemResult = (await redeemResponse.json().catch(() => ({}))) as { code?: string };
      expect(
        redeemResponse.status(),
        `promotion redemption code=${redeemResult.code ?? "none"}`,
      ).toBe(201);
      await expect(page.getByText("현재 프로모션", { exact: true })).toBeVisible();
      await captureEvidence(page, "j23-owner-promotion-current.png");
      const current = await pageApi<{ campaignCode: string; conversionStatus: string }>(
        page,
        "GET",
        "/api/billing/promotion-periods/current",
      );
      expect(current.body).toMatchObject({ conversionStatus: "CONFIRMATION_REQUIRED" });
      const periods = await pageApi<
        { chargedAmount: number; discountAmount: number; listAmount: number }[]
      >(page, "GET", "/api/billing/promotion-periods");
      expect(periods.body).toHaveLength(1);
      expect(periods.body[0]?.chargedAmount).toBe(0);
      expect(periods.body[0]?.discountAmount).toBe(periods.body[0]?.listAmount);
      const subscription = await pageApi<{ status: string }>(
        page,
        "GET",
        "/api/subscriptions/current",
      );
      expect(subscription.body.status).toBe("TRIAL");
      const invoices = await pageApi<{ items: unknown[] }>(page, "GET", "/api/billing/invoices");
      expect(invoices.body.items).toHaveLength(0);
      const again = await pageApi<{ code: string }>(
        page,
        "POST",
        "/api/billing/promotion-periods/redeem",
        { code: CODE },
      );
      expect(again.status).toBe(409);
      await page.goto("/billing");
      await expect(page.getByText("무료 이용 중").first()).toBeVisible();
      await captureEvidence(page, "j26-recovered-free-trial-billing.png");
      await page.goto("/properties/new");
      await expect(page.getByLabel(/^매물명/)).toBeVisible();
      console.log(`J23 campaignId=${campaignId} code=${CODE}`);
    } finally {
      await context.close();
    }
  });
});

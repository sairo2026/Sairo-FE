import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { forceCheck, loginViaUi, openPublicPage, pageApi } from "./support/flows";
import { capturedMessage } from "./support/messages";
import { addMember, approveRegistration, registerOffice } from "./support/office-setup";
import { adminSession, enrollOperator, operatorStepUp } from "./support/ops";
import { sqlRows } from "./support/tenancy-db";

const offerPath = "/api/public/launch-offer";
const quotePath = "/api/subscriptions/flat-rate-quotes";
const promotionPath = "/api/subscriptions/launch-promotion";
const applyPath = `${promotionPath}/apply`;

type Trial = {
  planCode: string;
  memberLimit: number;
  monthlyAmountWon: number;
  endsAt: string;
};

function responseFor(page: Page, method: string, path: string) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === method && new URL(response.url()).pathname === path,
  );
}

async function prepareReviewer(browser: Browser, request: APIRequestContext) {
  const recipient = "launch-reviewer@example.com";
  const admin = await adminSession(browser);
  try {
    await operatorStepUp(admin);
    await admin.page.goto("/ops/operators/invitations");
    await admin.page.getByLabel("이름", { exact: true }).fill("출시 시험 심사담당");
    await admin.page.getByLabel("이메일", { exact: true }).fill(recipient);
    await forceCheck(admin.page.getByLabel("심사담당", { exact: true }));
    await admin.page.getByRole("button", { name: "초대 보내기" }).click();
    const mail = await capturedMessage(request, "mail", recipient, {
      match: /ops\/invitations\/accept\?token=/,
    });
    const link = mail.body.match(/https?:\/\/\S+\/ops\/invitations\/accept\?token=\S+/)?.[0];
    if (!link) throw new Error("Reviewer invitation is missing from the local mail capture");
    const invitation = new URL(link);
    const reviewer = await enrollOperator(
      browser,
      "reviewer",
      invitation.pathname + invitation.search,
    );
    await reviewer.context.close();
  } finally {
    await admin.context.close();
  }
}

test("신규 대표가 승인된 사무소에서 0원 이용권을 신청하고 실제 원장과 정원을 확인한다", async ({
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
      await expect(page.getByText(/59,000/).first()).toBeVisible();
      await expect(page.getByText(/가입일.*3개월/).first()).toBeVisible();
    });

    const office =
      await test.step("이메일·휴대폰 인증, 사무소 접수와 별도 심사담당 승인", async () => {
        await prepareReviewer(browser, request);
        const office = await registerOffice(page, request, "출시 시험 대표", "출시 시험 사무소");
        await approveRegistration(browser, office.registrationId);
        await context.clearCookies();
        await loginViaUi(page, office.owner.email, /\/(home|billing)$/);
        return office;
      });

    const quoteId =
      await test.step("서버 견적과 실제 문서 확인 후 0원 신청 자격을 조회한다", async () => {
        await page.goto("/billing/plans");
        const quoteResponse = responseFor(page, "POST", quotePath);
        await page.getByRole("button", { name: "프로 견적 보기", exact: true }).click();
        const quoted = await quoteResponse;
        expect(quoted.ok()).toBe(true);
        const quote: { quoteId: string; acceptanceEnabled: boolean; chargeEnabled: boolean } =
          await quoted.json();
        expect(quote).toMatchObject({ acceptanceEnabled: true, chargeEnabled: false });

        const accept = page.getByRole("button", { name: "견적 수락 기록" });
        await expect(accept).toBeDisabled();
        const terms = page.getByRole("checkbox", { name: /견적 금액과 약관을 확인했고/ });
        await terms.press("Space");
        await expect(terms).toBeChecked();
        const accepted = responseFor(page, "POST", `${quotePath}/${quote.quoteId}/accept`);
        await accept.click();
        expect((await accepted).ok()).toBe(true);
        await expect(page.getByRole("button", { name: "0원 무료 이용 신청" })).toBeVisible();
        expect(paymentPosts).toEqual([]);
        return quote.quoteId;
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
          eligibility: { offer: "GENERAL", freeMonths: 3 },
          application: { canApply: false, issuedTrial: { endsAt: trial.endsAt, memberLimit: 3 } },
        });
        expect(paymentPosts).toEqual([applyPath]);
        return trial;
      });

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
      } finally {
        await staff.close();
      }
    });

    await test.step("실제 V52 DB에 발급·좌석 약정·0원 기간 각 1건과 청구 0건을 확인한다", () => {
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
  } finally {
    await context.close();
  }
});

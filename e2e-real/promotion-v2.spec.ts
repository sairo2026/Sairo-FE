import type { Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { loginViaUi, openPublicPage, pageApi, PASSWORD } from "./support/flows";
import { approveRegistration, prepareOperator, registerOffice } from "./support/office-setup";

const promotion = "/api/subscriptions/launch-paid-promotion";
type Statement = {
  statementVersion: string;
  statementHash: string | null;
  checkItems: { code: string; text: string }[];
};

async function confirmTwoChecks(
  page: Page,
  statement: Statement,
  label: string,
  action: "contract" | "consent",
) {
  expect(statement.statementVersion).toMatch(/_V2$/);
  expect(statement.checkItems.map((item) => item.code)).toEqual([
    "CHECK_FIRST_PAYMENT_V2",
    "CHECK_REFUND_TERMS_V2",
  ]);
  const submit = page.getByRole("button", { name: label, exact: true });
  await expect(submit).toBeDisabled();
  for (const [index, item] of statement.checkItems.entries()) {
    const input = page.getByRole("checkbox", { name: item.text, exact: true });
    await expect(input).not.toBeChecked();
    await input.press("Space");
    await expect(input).toBeChecked();
    if (index === 0) await expect(submit).toBeDisabled();
  }
  const accepted = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `${promotion}/${action}` &&
      response.request().method() === "POST",
  );
  await submit.click();
  const response = await accepted;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON()).toMatchObject({
    confirmed: true,
    refundTermsAcknowledged: true,
    statementHash: statement.statementHash,
  });
  return response.json();
}

test("V2 서버가 준 두 항목을 각각 확인해 청구 없이 신청과 첫 결제 동의를 기록한다", async ({
  browser,
  request,
}) => {
  test.setTimeout(240_000);
  const { context, page } = await openPublicPage(browser);
  try {
    await prepareOperator(browser, request, "reviewer", ["????", "????"]);
    const office = await registerOffice(page, request, "V2검증대표", "격리V2동의공인중개사");
    await approveRegistration(browser, office.registrationId);
    await context.clearCookies();
    await loginViaUi(page, office.owner.email, /\/(home|billing)$/);
    await page.goto("/billing");
    const current = await pageApi<{ state: string; unavailableReason: string | null }>(
      page,
      "GET",
      promotion,
    );
    expect(current.status).toBe(200);
    const state = current.body.state;
    const reason = current.body.unavailableReason;
    console.log(
      `SAIRO-EVIDENCE promotion-v2 initial ${/^[A-Z_]+$/.test(state) ? state : "UNKNOWN"} ${reason && /^[A-Z_]+$/.test(reason) ? reason : "NO_REASON"}`,
    );
    expect(current.body).toMatchObject({ state: "ELIGIBLE", unavailableReason: null });

    const personal = page
      .getByRole("radiogroup", { name: "출시 프로모션 요금제" })
      .getByRole("radio", { name: /개인|personal|퍼스널/i });
    await expect(personal).toBeVisible();
    const offerRead = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === promotion && url.searchParams.get("planCode") === "PERSONAL";
    });
    await personal.click();
    const offerResponse = await offerRead;
    expect(offerResponse.status()).toBe(200);
    const { offer } = await offerResponse.json();
    expect(offer.firstPaymentAmountWon).toBe(19_500);
    expect(offer.freeMonths).toBe(3);
    const contract = await confirmTwoChecks(page, offer, "이 요금제로 신청 확정", "contract");
    expect(contract.state).toBe("CARD_REQUIRED");
    expect(contract.consent.statementHash).toBeNull();

    await page.goto("/billing/card");
    const stepUp = await pageApi(page, "POST", "/api/auth/step-up/password", {
      password: PASSWORD,
    });
    expect(stepUp.status).toBeLessThan(300);
    const cardSession = await pageApi<{ customerKey: string }>(
      page,
      "POST",
      "/api/subscriptions/billing-key/session",
    );
    expect(cardSession.status).toBeLessThan(300);
    const notice = await pageApi<{ items: { version: string }[] }>(
      page,
      "GET",
      "/api/terms?context=CARD_REGISTRATION",
    );
    const version = notice.body.items[0]?.version;
    if (!version) throw new Error("격리 카드 등록 약관을 받지 못했습니다.");
    const params = new URLSearchParams({
      authKey: "local-e2e-auth",
      customerKey: cardSession.body.customerKey,
      v: version,
    });
    await page.goto(`/billing/card/result?${params}`);
    await expect(page.getByText(/결제수단이 등록됐습니다/).first()).toBeVisible();

    await page.goto("/billing");
    const consent = await pageApi<{ state: string; consent: Statement }>(page, "GET", promotion);
    expect(consent.status).toBe(200);
    expect(consent.body.state).toBe("READY_FOR_CONSENT");
    expect(consent.body.consent.statementHash).toMatch(/^[a-f0-9]{64}$/);
    const accepted = await confirmTwoChecks(
      page,
      consent.body.consent,
      "결제 조건 동의 기록",
      "consent",
    );
    expect(accepted.state).toBe("READY_FOR_FIRST_PAYMENT");
    const invoices = await pageApi<{ items: unknown[] }>(page, "GET", "/api/billing/invoices");
    expect(invoices.status).toBe(200);
    expect(invoices.body.items).toHaveLength(0);
  } finally {
    await context.close();
  }
});

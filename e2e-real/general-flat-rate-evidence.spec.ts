import type { Page } from "@playwright/test";
import { loginViaUi, openPublicPage, pageApi, PASSWORD } from "./support/flows";
import { approveRegistration, registerOffice } from "./support/office-setup";
import { prepareOperator } from "./support/operator-setup";
import { DB_CONTAINER, DB_NAME, sqlRows } from "./support/tenancy-db";
import { expect, test } from "./support/test";

const contractPath = "/api/subscriptions/flat-rate-contract";
const conversionPath = "/api/subscriptions/flat-rate-paid-conversion";

type Consent = {
  statementVersion: string;
  statementHash: string;
  termsContentHash: string;
  cardRegisteredAt?: string;
  checkItems: { code: string; text: string; sha256: string }[];
};

async function submitDisplayedChecks(page: Page, path: string, consent: Consent, label: string) {
  expect(consent.checkItems).toHaveLength(2);
  const [firstItem, secondItem] = consent.checkItems;
  if (!firstItem || !secondItem) throw new Error("Two server check items required");
  const first = page.getByRole("checkbox", { name: firstItem.text, exact: true });
  const second = page.getByRole("checkbox", { name: secondItem.text, exact: true });
  await expect(first).not.toBeChecked();
  await expect(second).not.toBeChecked();
  await first.check();
  const submit = page.getByRole("button", { name: label, exact: true });
  await expect(submit).toBeDisabled();
  await second.check();
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname === path,
  );
  await submit.click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  expect(response.request().postDataJSON()).toMatchObject({
    confirmed: true,
    statementHash: consent.statementHash,
    termsContentHash: consent.termsContentHash,
    acknowledgedCheckItems: consent.checkItems.map(({ code, sha256 }) => ({ code, sha256 })),
    ...(consent.cardRegisteredAt ? { expectedCardRegisteredAt: consent.cardRegisteredAt } : {}),
  });
}

test("일반 정액제는 서버 문구 두 개를 계약과 전환에 각각 저장하고 청구하지 않는다", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  expect(DB_CONTAINER).toBe("sairo-launch-postgres");
  expect(DB_NAME).toBe("sairo_launch_e2e");
  const { context, page } = await openPublicPage(browser);
  page.setDefaultTimeout(30_000);
  page.setDefaultNavigationTimeout(45_000);
  try {
    console.log("SAIRO-EVIDENCE general staging operator invitation");
    await test.step("Prepare the isolated approval operator", () =>
      prepareOperator(browser, request, "reviewer", ["심사담당", "운영담당"]));
    console.log("SAIRO-EVIDENCE general staging office registration");
    const office = await registerOffice(
      page,
      request,
      "합성 일반 정액제 대표",
      `합성 일반 정액제 ${Date.now().toString(36)}`,
    );
    await approveRegistration(browser, office.registrationId);
    console.log("SAIRO-EVIDENCE general staging operator approval completed");
    await context.clearCookies();
    await loginViaUi(page, office.owner.email, /\/(home|billing)$/);
    const current = await pageApi<{ officeId: number }>(page, "GET", "/api/offices/current");
    expect(current.status).toBe(200);
    const { officeId } = current.body;
    expect(Number.isSafeInteger(officeId) && officeId > 0).toBe(true);
    const enrollment = sqlRows<{ status: string; offer: string }>(`
      SELECT status, offer
      FROM billing_launch_promotion_enrollment WHERE office_id = ${officeId}
    `);
    expect(enrollment).toEqual([{ status: "INELIGIBLE", offer: "NONE" }]);
    console.log("SAIRO-EVIDENCE general staging non-promotion office authorized");
    await page.goto("/billing/plans");
    await page
      .getByRole("button", { name: /견적 보기$/ })
      .first()
      .click();
    await page.getByRole("checkbox", { name: /견적 금액과 약관을 확인/ }).check();
    const afterAcceptance = page.waitForResponse(
      (response) =>
        response.request().method() === "GET" &&
        new URL(response.url()).pathname === contractPath &&
        new URL(response.url()).searchParams.has("quoteId"),
    );
    await page.getByRole("button", { name: "견적 수락 기록" }).click();
    console.log("SAIRO-EVIDENCE general staging quote accepted");
    const offer = (await (await afterAcceptance).json()) as { offer: Consent | null };
    expect(offer.offer?.statementVersion).toBe("FLAT_RATE_CONTRACT_V2");
    if (!offer.offer) throw new Error("General contract offer missing");
    await submitDisplayedChecks(page, contractPath, offer.offer, "계약 내용 확정 기록");
    console.log("SAIRO-EVIDENCE general staging contract evidence saved");

    await page.goto("/billing");
    await expect(page.getByText(/유료로 이어가려면 사용할 수 있는 결제수단이 필요/)).toBeVisible();
    const stepUp = await pageApi(page, "POST", "/api/auth/step-up/password", {
      password: PASSWORD,
    });
    expect(stepUp.status).toBeLessThan(300);
    const card = await pageApi<{ customerKey: string }>(
      page,
      "POST",
      "/api/subscriptions/billing-key/session",
    );
    expect(card.status).toBeLessThan(300);
    const terms = await pageApi<{ items: { version: string }[] }>(
      page,
      "GET",
      "/api/terms?context=CARD_REGISTRATION",
    );
    const version = terms.body.items[0]?.version;
    if (!version) throw new Error("Card terms missing");
    const callback = new URLSearchParams({
      authKey: "local-e2e-auth",
      customerKey: card.body.customerKey,
      v: version,
    });
    await page.goto(`/billing/card/result?${callback}`);
    await expect(page.getByText(/결제수단이 등록됐습니다/).first()).toBeVisible();
    console.log("SAIRO-EVIDENCE general staging synthetic card registered");
    await page.goto("/billing");
    const conversion = await pageApi<Consent>(page, "GET", conversionPath);
    expect(conversion.status).toBe(200);
    expect(conversion.body.statementVersion).toBe("FLAT_RATE_PAID_CONVERSION_V2");
    expect(conversion.body.cardRegisteredAt).toEqual(expect.any(String));
    for (const item of conversion.body.checkItems) {
      await page.getByRole("checkbox", { name: item.text, exact: true }).check();
    }
    const replacementStepUp = await pageApi(page, "POST", "/api/auth/step-up/password", {
      password: PASSWORD,
    });
    expect(replacementStepUp.status).toBeLessThan(300);
    const replacementSession = await pageApi<{ customerKey: string }>(
      page,
      "POST",
      "/api/subscriptions/billing-key/session",
    );
    expect(replacementSession.status, "Replacement card session status").toBeLessThan(300);
    const replacementCard = await pageApi(page, "POST", "/api/subscriptions/billing-key", {
      authKey: "local-e2e-replacement",
      customerKey: replacementSession.body.customerKey,
      cardNoticeVersion: version,
    });
    expect(replacementCard.status, "Replacement card result status").toBeLessThan(300);
    const staleAttempt = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === conversionPath,
    );
    await page.getByRole("button", { name: "유료 이어가기 동의 기록" }).click();
    const rejected = await staleAttempt;
    expect(rejected.status()).toBe(409);
    expect(await rejected.json()).toMatchObject({ code: "CONSENT_TERMS_MISMATCH" });
    await expect(page.getByText(/최신 내용과 달라/)).toBeVisible();
    const refreshed = await pageApi<Consent>(page, "GET", conversionPath);
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.cardRegisteredAt).toEqual(expect.any(String));
    expect(refreshed.body.cardRegisteredAt).not.toBe(conversion.body.cardRegisteredAt);
    await submitDisplayedChecks(page, conversionPath, refreshed.body, "유료 이어가기 동의 기록");
    await expect(page.getByText(/동의만으로는 결제되지 않습니다/)).toBeVisible();

    const proof = sqlRows<{ version: string; size: number }>(`
      SELECT statement_version AS version, jsonb_array_length(check_items) AS size
      FROM billing_general_flat_rate_evidence WHERE office_id = ${officeId}
      ORDER BY statement_version
    `);
    expect(proof).toEqual([
      { version: "FLAT_RATE_CONTRACT_V2", size: 2 },
      { version: "FLAT_RATE_PAID_CONVERSION_V2", size: 2 },
    ]);
    console.log(
      "SAIRO-EVIDENCE general contract and conversion stored two independent checks each",
    );
  } finally {
    await context.close();
  }
});

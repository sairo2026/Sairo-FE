import { expect, test } from "@playwright/test";
import { clockOffsetMs } from "./support/env";
import { adminSession, operatorStepUp, storedOperatorLogin, xsrfHeaders } from "./support/ops";
import { DB_CONTAINER, DB_NAME, sqlExec, sqlRows } from "./support/tenancy-db";

test("서버 고지를 확인한 뒤 응답이 끊긴 합성 도입 문의를 같은 접수로 확인한다", async ({
  page,
  browser,
}) => {
  const noticeResponse = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/enterprise-leads/notice",
  );
  await page.goto("/pricing");
  const notice = await noticeResponse;
  expect(notice.status()).toBe(200);
  const { text, version, sha256, intakeOpen } = await notice.json();
  expect(intakeOpen).toBe(true);
  expect(sha256).toMatch(/^[a-f0-9]{64}$/);
  await expect(page.getByText(text, { exact: true })).toBeVisible();

  await page.getByLabel(/회사 또는 사무소 이름/).fill("격리 도입 시험 사무소");
  await page.getByLabel(/담당자 이름/).fill("합성 담당자");
  await page.getByLabel(/담당자 이메일/).fill("test@launch-e2e.example.invalid");
  await page.getByLabel(/연락처/).fill("01012345678");
  await page.getByLabel(/사무소 또는 지점 수/).fill("2");
  await page.getByLabel(/예상 사용자 수/).fill("15");
  await page.getByLabel(/문의 내용/).fill("격리 환경에서 기존 자료 이전 절차를 확인합니다.");
  await page.getByRole("checkbox", { name: /자료 이전이 필요/ }).check();
  const submit = page.getByRole("button", { name: "도입 문의 접수" });
  await submit.click();
  await expect(page.getByText(/개인정보 처리 안내를 확인해 주세요/)).toBeVisible();

  const observed: { firstResult?: { leadId: number; trackingKey: string } } = {};
  const sent: { key: string | undefined; body: unknown }[] = [];
  const isIntake = (url: URL) => url.pathname === "/api/enterprise-leads";
  await page.route(isIntake, async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    sent.push({
      key: request.headers()["idempotency-key"],
      body: request.postDataJSON(),
    });
    if (sent.length === 1) {
      const response = await route.fetch({ maxRetries: 0 });
      expect(response.status()).toBe(201);
      observed.firstResult = await response.json();
      await route.abort("failed");
      return;
    }
    await route.continue();
  });

  await page.getByRole("checkbox", { name: /개인정보 처리 안내를 확인했습니다/ }).check();
  await submit.click();
  const retry = page.getByRole("button", { name: "접수 결과 다시 확인" });
  await expect(retry).toBeVisible();
  expect(sent).toHaveLength(1);
  const firstRequest = sent[0];
  if (!firstRequest) throw new Error("격리 문의 요청을 관측하지 못했습니다.");
  expect(firstRequest.body).toMatchObject({
    acknowledgedNoticeVersion: version,
    acknowledgedNoticeHash: sha256,
  });
  expect(firstRequest.key).toBeTruthy();

  const retried = page.waitForResponse(
    (response) => isIntake(new URL(response.url())) && response.request().method() === "POST",
  );
  await retry.click();
  const retryResponse = await retried;
  expect(retryResponse.status()).toBe(201);
  const result = await retryResponse.json();
  expect(sent).toEqual([firstRequest, firstRequest]);
  expect(observed.firstResult?.leadId).toBe(result.leadId);
  expect(observed.firstResult?.trackingKey === result.trackingKey).toBe(true);
  await expect(
    page.getByText(`접수 번호는 ${result.leadId}입니다`, { exact: false }),
  ).toBeVisible();
  await expect(page.getByText(result.trackingKey, { exact: true })).toBeVisible();

  expect(process.env.E2E_ENTERPRISE_QUOTE_ROLE_SPLIT).toBe("1");
  expect(DB_CONTAINER).toMatch(/^[a-f0-9]{64}$/);
  expect(DB_NAME).toBe("boundary_test");
  const leadId: number = result.leadId;
  const opsPath = `/api/ops/enterprise-leads/${leadId}`;
  const bootstrap = await adminSession(browser);
  try {
    const response = await bootstrap.context.request.get(opsPath);
    expect(response.status()).toBe(403);
  } finally {
    await bootstrap.context.close();
  }
  const actors = sqlRows<{ id: number }>(
    "SELECT id FROM operator_account WHERE name = 'Isolated quote operator' AND status = 'ACTIVE'",
  );
  expect(actors).toHaveLength(1);
  const [actor] = actors;
  if (!actor) throw new Error("Missing isolated operator account");
  // Provision the SUPPORT-only role for this synthetic account. Login and step-up still use the BE.
  const updated = sqlExec(`WITH changed AS (
    UPDATE operator_role_assignment
    SET role = 'SUPPORT'
    WHERE operator_account_id = ${actor.id} AND role = 'SECURITY_ADMIN'
    RETURNING id
  ) SELECT count(*) FROM changed`);
  expect(updated).toBe("1");
  const operator = await storedOperatorLogin(browser, "admin");
  const serviceScope = "격리 고객·매물 검수와 이전";
  const refundTerms = "검수 시작 전 전액 환불";
  let quoteId = 0;
  try {
    await operatorStepUp(operator);
    const lead = await operator.context.request.get(opsPath);
    expect(lead.status()).toBe(200);
    let leadVersion = ((await lead.json()) as { version: number }).version;
    async function update(action: string, expected: number, body?: object) {
      const response = await operator.context.request.post(`${opsPath}/${action}`, {
        headers: { "If-Match": String(leadVersion), ...(await xsrfHeaders(operator.context)) },
        data: body,
        maxRetries: 0,
      });
      expect(response.status()).toBe(expected);
      const payload = (await response.json()) as { version: number; quoteId?: number };
      leadVersion = payload.version;
      return payload;
    }
    await update("assign", 200, { assignedOperatorId: actor.id });
    await update("consultation-start", 200);
    const due = new Date(Date.now() + clockOffsetMs() + 14 * 86_400_000).toISOString().slice(0, 10);
    quoteId =
      (
        await update("quote", 201, {
          officeCount: 2,
          seatCount: 15,
          quoteAmount: 165000,
          taxAmount: 15000,
          deliveryDueAt: due,
          paymentMethod: "계좌이체",
          serviceScope,
          refundTerms,
        })
      ).quoteId ?? 0;
    expect(quoteId).toBeGreaterThan(0);
  } finally {
    await operator.context.close();
  }

  await page.reload();
  await page.getByText("접수한 도입 문의 확인").click();
  await page.getByRole("textbox", { name: /접수 번호/ }).fill(String(leadId));
  await page.getByRole("textbox", { name: /접수 확인 코드/ }).fill(result.trackingKey);
  await page.getByRole("button", { name: "처리 상태 조회", exact: true }).click();
  await expect(page.getByText(serviceScope, { exact: true })).toBeVisible();
  await expect(page.getByText(refundTerms, { exact: true })).toBeVisible();
  const quotePanel = page.locator("details").filter({ hasText: "접수한 도입 문의 확인" });
  const checks = quotePanel.getByRole("checkbox");
  await expect(checks).toHaveCount(2);
  const acceptQuote = quotePanel.getByRole("button", { name: "견적 수락 기록" });
  await expect(acceptQuote).toBeDisabled();
  await checks.nth(0).check();
  await expect(acceptQuote).toBeDisabled();
  await checks.nth(1).check();
  let postCount = 0;
  await page.route(
    (url) => url.pathname === `/api/enterprise-leads/${leadId}/quotes/${quoteId}/accept`,
    async (route) => {
      const req = route.request();
      expect(req.headers()["x-tracking-key"] === result.trackingKey).toBe(true);
      expect(req.postDataJSON()).toMatchObject({
        acknowledgedQuoteVersion: 1,
        acknowledgedQuoteTermsHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        confirmed: true,
        refundTermsAcknowledged: true,
      });
      postCount++;
      const response = await route.fetch({ maxRetries: 0 });
      expect(response.status()).toBe(200);
      await route.abort("failed");
    },
  );
  await acceptQuote.click();
  await expect(quotePanel.getByText("견적 수락이 기록되었습니다.")).toBeVisible();
  expect(postCount).toBe(1);
  expect(
    sqlRows(`SELECT count(*)::integer AS count FROM enterprise_quote_acceptance_evidence
      WHERE quote_id = ${quoteId} AND service_scope_confirmed AND refund_terms_acknowledged`),
  ).toEqual([{ count: 1 }]);
  expect(sqlRows("SELECT count(*)::integer AS count FROM billing_invoice")).toEqual([{ count: 0 }]);
  expect(sqlRows("SELECT count(*)::integer AS count FROM billing_charge_attempt")).toEqual([
    { count: 0 },
  ]);
  console.log(
    "SAIRO-EVIDENCE enterprise quote contains confirmed server terms and recovers via GET",
  );
});

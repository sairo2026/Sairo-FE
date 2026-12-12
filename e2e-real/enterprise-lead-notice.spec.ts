import { expect, test } from "@playwright/test";

test("서버 고지를 확인한 뒤 응답이 끊긴 합성 도입 문의를 같은 접수로 확인한다", async ({
  page,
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
});

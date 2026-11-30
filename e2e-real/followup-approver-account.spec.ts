import { expect, test } from "./support/test";
import { openPublicPage, pageApi } from "./support/flows";
import { ensureWorld, loginAs } from "./support/journey-world";
import { capturedMessage } from "./support/messages";
import {
  createProperty,
  dashed,
  issueApproval,
  phoneOf,
  shot,
  writeResult,
} from "./support/followup";
import { dbConfigured, sqlRows } from "./support/tenancy-db";

/**
 * 2nd real-stack item 8: approver account (phone OTP) login end to end with the local SMS capture.
 * Production has SMS provider "none" (OTP 503), so this is the only place the whole path can run.
 */
test.skip(!dbConfigured(), "isolated DB is required");

test("승인자 계정: 링크 → 번호 인증 계정 만들기 → 로그아웃 → 번호 인증 로그인 → 출입승인 상세", async ({
  browser,
  request,
}) => {
  test.setTimeout(600_000);
  const world = await ensureWorld(browser, request);
  const owner = await loginAs(browser, world.a.owner.email);
  const propertyName = `승인자계정 매물 ${Date.now().toString(36).slice(-4)}`;
  const propertyPath = await createProperty(owner.page, propertyName, world.a.owner.name);
  const phone = phoneOf("8");
  const token = await issueApproval(owner.page, propertyPath, "승인자계정검증", phone);
  await owner.context.close();

  const result: Record<string, unknown> = {
    phoneMasked: `${phone.slice(0, 3)}****${phone.slice(-4)}`,
  };
  const { context, page } = await openPublicPage(browser);
  await page.goto(`/approver/${token}`);
  await expect(page.getByRole("heading", { name: "방문 조건과 신청" })).toBeVisible({
    timeout: 20_000,
  });
  await shot(page, "item8-01-approver-link.png");
  await page.getByRole("link", { name: /번호 인증 계정 만들기·로그인/ }).click();
  await expect(page).toHaveURL(/\/approver\/account\/login\?token=/);
  await expect(page.getByRole("heading", { name: "번호 인증으로 계정 만들기" })).toBeVisible();

  // Wrong phone (not the approval's number) is refused for CLAIM.
  await page.getByLabel("휴대폰 번호").fill("01099990000");
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  await page.waitForTimeout(1500);
  result.wrongPhoneClaimScreen = (await page.locator("main").innerText()).slice(0, 400);
  await shot(page, "item8-02-claim-wrong-phone.png");
  await page.reload();

  await page.getByLabel("휴대폰 번호").fill(phone);
  const otpResponse = page.waitForResponse((r) =>
    r.url().includes("/api/public/approver-auth/otp"),
  );
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  result.claimOtpStatus = (await otpResponse).status();
  const claimOtpAt = Date.now();
  const sms = await capturedMessage(request, "sms", dashed(phone));
  const code = sms.body.match(/\b\d{6}\b/)?.[0] ?? "";
  result.claimSmsBodyShape = sms.body.replace(/\d{6}/, "######");
  expect(code).toMatch(/^\d{6}$/);

  // One wrong code first: attempts counter decreases, no session yet.
  const wrong = code === "000000" ? "111111" : "000000";
  await page.getByLabel("인증번호 6자리").fill(wrong);
  const wrongVerify = page.waitForResponse((r) =>
    r.url().includes("/api/public/approver-auth/verify"),
  );
  await page.getByRole("button", { name: "인증하고 계정 만들기" }).click();
  result.wrongCodeStatus = (await wrongVerify).status();
  await page.waitForTimeout(800);
  result.wrongCodeScreen = (await page.locator("form").first().innerText()).slice(0, 300);
  await shot(page, "item8-03-claim-wrong-code.png");

  await page.getByLabel("인증번호 6자리").fill(code);
  const verify = page.waitForResponse((r) => r.url().includes("/api/public/approver-auth/verify"));
  await page.getByRole("button", { name: "인증하고 계정 만들기" }).click();
  result.claimVerifyStatus = (await verify).status();
  await expect(page).toHaveURL(/\/approver\/account$/, { timeout: 20_000 });
  await page.waitForLoadState("networkidle");
  result.accountScreenAfterClaim = (await page.locator("main").innerText()).slice(0, 600);
  await shot(page, "item8-04-account-after-claim.png");
  result.accountAfterClaim = await pageApi(page, "GET", "/api/approver-portal/approvals").catch(
    () => null,
  );

  // Log out from the account screen, then the old cookie is no longer an approver session.
  await page.getByRole("button", { name: "로그아웃" }).click();
  await expect(page).toHaveURL(/\/approver\/account\/login/, { timeout: 15_000 });
  await page.goto("/approver/account");
  await page.waitForTimeout(1500);
  result.afterLogoutScreen = (await page.locator("main").innerText()).slice(0, 300);
  await shot(page, "item8-05-after-logout.png");

  // LOGIN purpose (no link token) on a fresh page, wait for the resend window first.
  await page.goto("/approver/account/login");
  await expect(page.getByRole("heading", { name: "번호 인증 로그인" })).toBeVisible();
  await page.getByLabel("휴대폰 번호").fill(phone);
  // The same number may ask for a new code only after the 60 s resend window (429 before that).
  const early = page.waitForResponse((r) => r.url().includes("/api/public/approver-auth/otp"));
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  result.loginOtpWithinResendWindowStatus = (await early).status();
  result.loginOtpWithinResendWindowScreen = (
    await page
      .getByRole("alert")
      .first()
      .innerText()
      .catch(() => "")
  ).slice(0, 120);
  await page.waitForTimeout(Math.max(0, claimOtpAt + 63_000 - Date.now()));
  await page.reload();
  await page.getByLabel("휴대폰 번호").fill(phone);
  const loginOtp = page.waitForResponse((r) => r.url().includes("/api/public/approver-auth/otp"));
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  result.loginOtpStatus = (await loginOtp).status();
  const loginSms = await capturedMessage(request, "sms", dashed(phone), { excludeBody: sms.body });
  const loginCode = loginSms.body.match(/\b\d{6}\b/)?.[0] ?? "";
  await page.getByLabel("인증번호 6자리").fill(loginCode);
  const loginVerify = page.waitForResponse((r) =>
    r.url().includes("/api/public/approver-auth/verify"),
  );
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  result.loginVerifyStatus = (await loginVerify).status();
  await expect(page).toHaveURL(/\/approver\/account$/, { timeout: 20_000 });
  await page.waitForLoadState("networkidle");
  result.accountScreenAfterLogin = (await page.locator("main").innerText()).slice(0, 600);
  await shot(page, "item8-06-account-after-login.png");

  const detailLink = page.locator('a[href*="/approver/account/approvals/"]').first();
  if (await detailLink.count()) {
    await detailLink.click();
    await page.waitForLoadState("networkidle");
    result.detailPath = new URL(page.url()).pathname.replace(/\d+/g, "{id}");
    await shot(page, "item8-07-approval-detail.png");
  }

  result.authEvents = sqlRows(
    `select event_type, reason, count(*) n from approver_auth_event group by 1, 2 order by 1, 2`,
  );
  result.db = sqlRows(
    `select id, phone_last4, status, last_login_at is not null logged_in from approver_profile order by id desc limit 3`,
  );
  writeResult("item8-approver-account.json", result);
  await context.close();
});

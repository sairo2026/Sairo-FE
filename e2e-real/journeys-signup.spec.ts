import type { Page, Response } from "@playwright/test";
import { expect, test } from "./support/test";
import { capturedMessage } from "./support/messages";
import {
  confirmLegalNotice,
  enterSignupPhone,
  loginViaUi,
  newMember,
  openPublicPage,
  pageApi,
  PASSWORD,
} from "./support/flows";
import { captureEvidence } from "./support/journey-world";

// 여정 1·2: 공개 첫 화면에서 가입으로 들어가 이메일 인증 링크 재발송, 대체된 링크·이미 쓴 링크·위조 링크를
// 거절하는지 실제 백엔드로 확인하고 가입을 끝낸다.

test.describe.configure({ mode: "serial", timeout: 240_000 });
test.use({ actionTimeout: 45_000, navigationTimeout: 60_000 });

const member = newMember("여정가입자");

function isVerify(response: Response) {
  return (
    new URL(response.url()).pathname === "/api/auth/signup/email/verify" &&
    response.request().method() === "POST"
  );
}

function linkPath(body: string): string {
  const link = body.match(/https?:\/\/\S+\/signup\/verify-email\?token=[^\s]+/)?.[0];
  if (!link) throw new Error("verification link is missing from the captured mail");
  const url = new URL(link);
  return url.pathname + url.search;
}

async function openLink(page: Page, path: string) {
  const verified = page.waitForResponse(isVerify);
  await page.goto(path);
  return verified;
}

const LINK_PROBLEM = {
  REPLACED: "더 최근에 보낸 인증 메일이 있습니다. 가장 최근에 받은 메일의 링크를 눌러 주세요.",
  ALREADY_USED: /^이미 인증에 쓴 링크입니다\./,
};

/** 새 서버는 링크를 쓸 수 없는 이유까지 주고 화면도 그 이유를 안내한다. 이전 서버에서는 하나로 안내한다. */
async function expectLinkProblem(
  page: Page,
  response: Response,
  reason: keyof typeof LINK_PROBLEM,
) {
  expect(response.status()).toBe(422);
  const body = (await response.json()) as { code: string; reason?: string | null };
  expect(body.code).toBe("TOKEN_INVALID");
  if (process.env.E2E_WORK_FEATURES === "1") {
    expect(body.reason).toBe(reason);
    await expect(page.getByText(LINK_PROBLEM[reason])).toBeVisible();
  } else {
    await expect(page.getByText(/더 이상 쓸 수 없는 인증 링크입니다/)).toBeVisible();
  }
}

test("여정 1·2 첫 화면에서 가입으로 들어가 재발송·만료 링크 오류를 거쳐 이메일 가입을 마친다", async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(300_000);

  await test.step("여정 1 공개 첫 화면의 가입하기로 이메일 가입 화면에 들어간다", async () => {
    await page.goto("/");
    await page.getByRole("link", { name: "가입하기" }).first().click();
    await expect(page).toHaveURL(/\/signup$/);
    await page.getByRole("link", { name: "이메일로 회원가입하기" }).click();
    await expect(page).toHaveURL(/\/signup\/email/);
  });

  let firstLink = "";
  let firstMailBody = "";
  await test.step("인증 링크를 받는다", async () => {
    await page.getByLabel(/^이메일 인증/).fill(member.email);
    await expect(page.getByLabel(/^이름/)).toHaveCount(0);
    await expect(page.getByLabel(/^휴대폰 번호/)).toHaveCount(0);
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    const sent = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/auth/signup/email/verification" &&
        r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "인증 링크 받기" }).click();
    const response = await sent;
    expect(response.status()).toBe(202);
    expect(await response.json()).toMatchObject({ resendAfterSeconds: 60 });
    await expect(page.getByText(/인증 링크 요청을 접수했습니다/)).toBeVisible();
    firstMailBody = (
      await capturedMessage(request, "mail", member.email, { match: /verify-email\?token=/ })
    ).body;
    firstLink = linkPath(firstMailBody);
  });

  let secondLink = "";
  await test.step("여정 2 60초 대기 뒤 재발송하면 새 링크가 오고 이전 링크는 무효가 된다", async () => {
    const resend = page.getByRole("button", { name: "재발송" });
    await expect(resend).toBeDisabled();
    await expect(resend).toBeEnabled({ timeout: 75_000 });
    const sent = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/auth/signup/email/verification" &&
        r.request().method() === "POST",
    );
    await resend.click();
    expect((await sent).status()).toBe(202);
    secondLink = linkPath(
      (
        await capturedMessage(request, "mail", member.email, {
          match: /verify-email\?token=/,
          excludeBody: firstMailBody,
        })
      ).body,
    );
    expect(secondLink).not.toBe(firstLink);

    const superseded = await openLink(page, firstLink);
    await expectLinkProblem(page, superseded, "REPLACED");
    await expect(page.getByLabel(/^이름/)).toHaveCount(0);
    await expect(page.getByLabel(/^휴대폰 번호/)).toHaveCount(0);
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    await captureEvidence(page, "j02-superseded-link.png");
  });

  await test.step("새 링크는 한 번만 통과하고 다시 열거나 위조하면 거절된다", async () => {
    const ok = await openLink(page, secondLink);
    expect(ok.status()).toBe(200);
    expect(await ok.json()).toHaveProperty("verifiedEmailTicket");
    await expect(page.getByText("인증이 완료되었습니다.").first()).toBeVisible();
    // 가입 입력은 저장소에 남기지 않으므로 링크를 새로 연 화면에서는 이름이 비어 있다. 이름을 처음 입력한다.
    await expect(page.getByLabel(/^이름/)).toHaveValue("");
    await page.getByLabel(/^이름/).fill(member.name);

    const { context, page: other } = await openPublicPage(browser);
    try {
      const reused = await openLink(other, secondLink);
      await expectLinkProblem(other, reused, "ALREADY_USED");
      await expect(other.getByLabel(/^이름/)).toHaveCount(0);
      await expect(other.getByLabel(/^휴대폰 번호/)).toHaveCount(0);
      await expect(other.getByRole("checkbox")).toHaveCount(0);
      await captureEvidence(other, "j02-reused-link.png");
      const forged = await openLink(other, "/signup/verify-email?token=forged-token-value-0000");
      expect(forged.status()).toBe(422);
      expect(await forged.json()).toMatchObject({ code: "TOKEN_INVALID" });
      await expect(other.getByText(/더 이상 쓸 수 없는 인증 링크입니다/)).toBeVisible();
    } finally {
      await context.close();
    }
  });

  await test.step("현재 가입 설정에 따라 휴대폰을 입력하고 약관·비밀번호로 가입을 마친다", async () => {
    await enterSignupPhone(page, request, member.phone);
    await page.getByLabel(/이용약관에 동의합니다/).check({ force: true });
    await confirmLegalNotice(page);
    await page.getByRole("button", { name: "다음" }).click();
    await page.getByLabel(/^비밀번호 설정/).fill(PASSWORD);
    await page.getByLabel(/^비밀번호 확인/).fill(PASSWORD);
    const created = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/auth/signup/email" && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "회원가입하기" }).click();
    const response = await created;
    expect(response.status()).toBeLessThan(300);
    await expect(page).toHaveURL(/\/office\/start$/, { timeout: 20_000 });
    const me = await pageApi<{ email: string; displayName: string }>(page, "GET", "/api/me");
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ email: member.email, displayName: member.name });
    await captureEvidence(page, "j01-signup-done.png");
  });

  await test.step("로그아웃 뒤 같은 계정으로 다시 로그인된다", async () => {
    await page.goto("/account");
    await page.getByRole("button", { name: "로그아웃" }).click();
    await expect(page).toHaveURL(/\/login/);
    expect((await pageApi(page, "GET", "/api/auth/context")).status).toBe(401);
    await loginViaUi(page, member.email, /\/office\/start$/);
    console.log(`J1 email=${member.email}`);
  });

  await test.step("비밀번호를 다시 만들면 기존 비밀번호와 로그인해 둔 기기는 쓸 수 없고 링크는 한 번만 통한다", async () => {
    const renewed = "Renewed123!";
    const { context, page: recovery } = await openPublicPage(browser);
    try {
      await recovery.goto("/password/forgot");
      await recovery.getByLabel("가입한 이메일 주소").fill(member.email);
      await recovery.getByRole("button", { name: "재설정 링크 받기" }).click();
      await expect(recovery.getByText(/재설정 링크를 보냈습니다/)).toBeVisible();
      const { body } = await capturedMessage(request, "mail", member.email, {
        match: /\/password\/reset\?token=/,
      });
      const found = body.match(/https?:\/\/\S+\/password\/reset\?token=[^\s]+/)?.[0];
      if (!found) throw new Error("reset link is missing from the captured mail");
      const link = new URL(found);
      // 재설정하기 전에는 먼저 로그인한 기기를 그대로 쓸 수 있다.
      expect((await pageApi(page, "GET", "/api/auth/context")).status).toBe(200);
      await recovery.goto(link.pathname + link.search);
      await recovery.getByLabel("새 비밀번호", { exact: true }).fill(renewed);
      await recovery.getByLabel("새 비밀번호 확인", { exact: true }).fill(renewed);
      await recovery.getByRole("button", { name: "비밀번호 변경" }).click();
      await expect(recovery.getByText(/모든 기기에서 로그아웃되었습니다/)).toBeVisible();
      expect((await pageApi(page, "GET", "/api/auth/context")).status).toBe(401);

      await recovery.goto("/login/email");
      await recovery.getByLabel(/^이메일/).fill(member.email);
      await recovery.getByLabel(/^비밀번호/).fill(PASSWORD);
      const refused = recovery.waitForResponse(
        (r) => r.request().method() === "POST" && /\/api\/auth\/login/.test(r.url()),
      );
      await recovery.getByRole("button", { name: "로그인하기", exact: true }).click();
      expect((await refused).status()).toBe(401);
      await expect(recovery).toHaveURL(/\/login/);
      await loginViaUi(recovery, member.email, /\/office\/start$/, renewed);

      await recovery.goto(link.pathname + link.search);
      await recovery.getByLabel("새 비밀번호", { exact: true }).fill("Another123!");
      await recovery.getByLabel("새 비밀번호 확인", { exact: true }).fill("Another123!");
      await recovery.getByRole("button", { name: "비밀번호 변경" }).click();
      await expect(
        recovery.getByRole("heading", { name: "링크를 사용할 수 없습니다" }),
      ).toBeVisible();
    } finally {
      await context.close();
    }
  });
});

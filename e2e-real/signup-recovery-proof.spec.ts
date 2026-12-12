import type { Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { openPublicPage } from "./support/flows";
import { ensureWorld } from "./support/journey-world";
import { capturedMessage } from "./support/messages";

const sendPath = "/api/auth/signup/email/verification";
const verifyPath = "/api/auth/signup/email/verify";
const recoveryPath = "/api/auth/recovery-options";

function apiResponse(page: Page, path: string) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname === path,
  );
}

async function requestLink(page: Page, email: string) {
  await page.goto("/signup/email");
  await page.getByLabel(/^이메일 인증/).fill(email);
  const sent = apiResponse(page, sendPath);
  await page.getByRole("button", { name: "인증 링크 받기", exact: true }).click();
  const response = await sent;
  expect(response.status()).toBe(202);
  await expect(page.getByText(/인증 링크를 보냈습니다/)).toBeVisible();
  await expect(page.getByText("이미 가입된 계정이 있습니다.")).toHaveCount(0);
  return response.json();
}

test("공개 가입 응답은 같고 주소를 증명한 사용자만 기존 계정을 확인한다", async ({
  browser,
  request,
}) => {
  test.setTimeout(180_000);
  const world = await ensureWorld(browser, request);
  const existing = await openPublicPage(browser);
  const unknown = await openPublicPage(browser);
  try {
    let recoveryCalls = 0;
    existing.page.on("request", (incoming) => {
      if (new URL(incoming.url()).pathname === recoveryPath) recoveryCalls += 1;
    });
    const knownResult = await requestLink(existing.page, world.a.owner.email);
    const newResult = await requestLink(unknown.page, "recovery-check@launch-e2e.example.invalid");
    expect(knownResult).toEqual({ accepted: true, resendAfterSeconds: 60 });
    expect(newResult).toEqual(knownResult);
    expect(recoveryCalls).toBe(0);
    console.log("SAIRO-EVIDENCE signup-recovery public acknowledgements agree");

    const mail = await capturedMessage(request, "mail", world.a.owner.email, {
      match: /signup\/verify-email/,
    });
    const link = mail.body.match(/https?:\/\/[^\s<>"']+\/signup\/verify-email[^\s<>"']*/)?.[0];
    if (!link) throw new Error("격리 이메일에서 가입 확인 링크를 받지 못했습니다.");
    const url = new URL(link);
    const verified = apiResponse(existing.page, verifyPath);
    const recovered = apiResponse(existing.page, recoveryPath);
    await existing.page.goto(url.pathname + url.search + url.hash);
    const verification = await verified;
    expect(verification.status()).toBe(200);
    const proof = await verification.json();
    expect(proof.existingAccountFound).toBe(true);
    expect(typeof proof.verifiedEmailTicket).toBe("string");

    const response = await recovered;
    expect(response.status()).toBe(200);
    expect(new URL(response.request().url()).search).toBe("");
    expect(response.request().postDataJSON()).toEqual({
      verifiedEmailTicket: proof.verifiedEmailTicket,
    });
    expect(recoveryCalls).toBe(1);
    await expect(existing.page.getByText("이미 가입된 계정이 있습니다.")).toBeVisible();
    await expect(existing.page.getByRole("link", { name: "이메일로 로그인" })).toBeVisible();
    console.log("SAIRO-EVIDENCE signup-recovery verified proof used only in POST body");
  } finally {
    await existing.context.close();
    await unknown.context.close();
  }
});

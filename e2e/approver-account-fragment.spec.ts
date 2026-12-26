import { expect, test } from "@playwright/test";
import { APPROVER_TOKEN, enableApproverPhoneAccount } from "./support/visit-flow";

test.beforeEach(async ({ page }) => {
  await enableApproverPhoneAccount(page);
});

test("승인자 링크의 계정 생성은 토큰을 URL 요청과 로그에 남기지 않는다", async ({ page }) => {
  const requestUrls: string[] = [];
  const consoleMessages: string[] = [];
  page.on("request", (request) => requestUrls.push(request.url()));
  page.on("console", (message) => consoleMessages.push(message.text()));

  await page.goto(`/approver#${APPROVER_TOKEN}`);
  const accountLink = page.getByRole("link", { name: "번호 인증 계정 만들기·로그인" });
  await expect(accountLink).toBeVisible();
  const href = await accountLink.getAttribute("href");
  const target = new URL(href ?? "", page.url());
  expect(target.pathname).toBe("/approver/account/login");
  expect(target.search).toBe("");
  expect(target.hash).toBe(`#${APPROVER_TOKEN}`);

  await accountLink.click();
  await expect(page.getByText("번호 인증으로 계정 만들기")).toBeVisible();
  await expect(page).toHaveURL(/\/approver\/account\/login$/);
  await page.getByLabel("휴대폰 번호").fill("01012345678");
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  await page.getByLabel("인증번호 6자리").fill("123456");
  await expect(page.getByText("개인정보 수집 안내")).toBeVisible();
  await page.getByRole("button", { name: "인증하고 계정 만들기" }).click();
  await expect(page).toHaveURL(/\/approver\/account$/);

  // 같은 문서에서 로그인 화면으로 돌아와도 이미 쓴 링크 토큰으로 계정 만들기를 다시 열지 않는다.
  await page.getByRole("button", { name: "로그아웃", exact: true }).click();
  await expect(page.getByRole("heading", { name: "번호 인증 로그인" })).toBeVisible();
  await expect(page).toHaveURL(/\/approver\/account\/login$/);
  await expect(page.getByText("번호 인증으로 계정 만들기")).toHaveCount(0);

  expect(requestUrls.every((url) => !url.includes(APPROVER_TOKEN))).toBe(true);
  expect(consoleMessages.every((message) => !message.includes(APPROVER_TOKEN))).toBe(true);
  const browserStores = await page.evaluate(() => ({
    local: Object.values(localStorage),
    session: Object.values(sessionStorage),
    cookie: document.cookie,
  }));
  expect(JSON.stringify(browserStores)).not.toContain(APPROVER_TOKEN);
});

test("토큰 없는 계정 로그인은 로그인 입력을 유지한다", async ({ page }) => {
  await page.goto("/approver/account/login");
  await expect(page.getByText("번호 인증 로그인")).toBeVisible();
  await page.getByLabel("휴대폰 번호").fill("01012345678");
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  await page.getByLabel("인증번호 6자리").fill("123456");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await expect(page).toHaveURL(/\/approver\/account$/);
});

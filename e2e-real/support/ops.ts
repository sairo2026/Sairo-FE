import { randomInt } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  expect,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { routeKakaoStub } from "./kakao-stub";
import { clockOffsetMs, requireEnv } from "./env";
import { totpCode } from "./totp";

import { FRONT_ORIGIN } from "./env";
import { protectLocalContext } from "./isolation";

export type OperatorSession = {
  context: BrowserContext;
  page: Page;
  kakaoUserId: number;
  secret: string;
};

// 서버는 같은 30초 코드를 두 번 받지 않는다. 시험이 실패하면 작업 프로세스가 새로 뜨므로 마지막 사용 단계를
// 운영자 상태 파일 옆의 비공개 위치에 남긴다. 비밀값 자체는 쓰지 않고 해시만 키로 쓴다.
const TOTP_STEP_FILE = process.env.E2E_OPERATOR_STATE
  ? `${process.env.E2E_OPERATOR_STATE}.totp-steps`
  : null;
const lastTotpStep = new Map<string, number>(
  TOTP_STEP_FILE && existsSync(TOTP_STEP_FILE)
    ? Object.entries(JSON.parse(readFileSync(TOTP_STEP_FILE, "utf8")) as Record<string, number>)
    : [],
);

function totpStepKey(secret: string): string {
  // 비밀값을 파일에 쓰지 않도록 기준 시각 0의 코드를 구분 값으로 쓴다.
  return totpCode(secret, 0, 0);
}

function rememberTotpStep(secret: string, step: number) {
  lastTotpStep.set(totpStepKey(secret), step);
  if (TOTP_STEP_FILE) {
    writeFileSync(TOTP_STEP_FILE, JSON.stringify(Object.fromEntries(lastTotpStep)), {
      mode: 0o600,
    });
  }
}

async function freshTotpCode(secret: string): Promise<string> {
  const offsetMs = clockOffsetMs();
  while (true) {
    const now = Date.now() + offsetMs;
    const step = Math.floor(now / 30_000);
    const remainingMs = 30_000 - (now % 30_000);
    if (remainingMs >= 10_000 && lastTotpStep.get(totpStepKey(secret)) !== step) {
      rememberTotpStep(secret, step);
      return totpCode(secret, 0, now);
    }
    await new Promise((resolve) => setTimeout(resolve, remainingMs + 1_000));
  }
}

async function enterFreshOperatorCode(scope: Page | Locator, secret: string) {
  const codeInput = scope.getByLabel(/^확인 코드/);
  await codeInput.pressSequentially(await freshTotpCode(secret), { delay: 20 });
  try {
    await expect(codeInput).toHaveValue(/^\d{6}$/);
  } catch (error) {
    // 실패 원인을 CI 요약에서 알 수 있게 입력값은 남기지 않고 길이와 화면 상태만 알린다.
    const page = codeInput.page();
    const value = await codeInput.inputValue({ timeout: 2_000 }).catch(() => null);
    const enabled = await codeInput.isEnabled({ timeout: 2_000 }).catch(() => "읽지 못함");
    const title = await page
      .locator("h1")
      .first()
      .innerText({ timeout: 2_000 })
      .catch(() => "읽지 못함");
    const alert = await page
      .getByRole("alert")
      .first()
      .innerText({ timeout: 2_000 })
      .catch(() => "없음");
    const brief = (text: string) => text.replace(/\s+/g, " ").slice(0, 60);
    throw new Error(
      `확인 코드 입력 검증 실패: 길이=${value?.length ?? "읽지 못함"} 숫자만=${value === null ? "?" : /^\d*$/.test(value)} 활성=${enabled} 경로=${new URL(page.url()).pathname} 제목=${brief(title)} 알림=${brief(alert)}`,
      { cause: error },
    );
  }
  await codeInput.blur();
}

export function bootstrapInvitationPath(): string {
  const file = readFileSync(requireEnv("E2E_BOOTSTRAP_INVITATION_FILE"), "utf-8");
  const link = file.match(/http:\/\/\S+\/ops\/invitations\/accept\?token=\S+/)?.[0];
  if (!link) throw new Error("bootstrap invitation link is missing");
  const url = new URL(link);
  return url.pathname + url.search;
}

async function newOperatorContext(browser: Browser, kakaoUserId: number) {
  const context = await browser.newContext({
    baseURL: FRONT_ORIGIN,
    serviceWorkers: "block",
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
  });
  await protectLocalContext(context);
  await routeKakaoStub(context, kakaoUserId, FRONT_ORIGIN);
  return context;
}

export async function acceptInvitation(
  browser: Browser,
  invitationPath: string,
  kakaoUserId: number,
): Promise<OperatorSession> {
  const context = await newOperatorContext(browser, kakaoUserId);
  const page = await context.newPage();
  await page.goto(invitationPath);
  await expect(page.getByRole("heading", { name: "운영자 초대" })).toBeVisible();
  await page.getByRole("button", { name: "카카오로 인증하고 계속" }).click();
  await expect(page).toHaveURL(/\/ops\/invitations\/enroll/, { timeout: 30_000 });
  const secretText = await page.getByLabel("수동 입력 비밀값").textContent();
  const secret = (secretText ?? "").replace(/\s/g, "");
  expect(secret).toMatch(/^[A-Z2-7]{16,}$/);
  await enterFreshOperatorCode(page, secret);
  await page.getByRole("button", { name: "등록 완료" }).click();
  await expect(page).toHaveURL(/\/ops$/, { timeout: 15_000 });
  return { context, page, kakaoUserId, secret };
}

export async function loginOperator(
  browser: Browser,
  kakaoUserId: number,
  secret: string,
): Promise<OperatorSession> {
  const context = await newOperatorContext(browser, kakaoUserId);
  const page = await context.newPage();
  await page.goto("/ops/login");
  await page.getByRole("link", { name: "카카오로 시작" }).click();
  await expect(page).toHaveURL(/\/ops\/mfa/);
  await enterFreshOperatorCode(page, secret);
  const [verification] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/api/ops/auth/mfa/verify",
      { timeout: 15_000 },
    ),
    page.getByRole("button", { name: "확인", exact: true }).click(),
  ]);
  expect(verification.status(), "격리 운영자 MFA 검증 HTTP 상태").toBeLessThan(300);
  await expect(page).toHaveURL(/\/ops$/, { timeout: 15_000 });
  return { context, page, kakaoUserId, secret };
}

type StoredOperators = Record<string, { kakaoUserId: number; secret: string }>;

function readStored(): StoredOperators {
  const stateFile = process.env.E2E_OPERATOR_STATE;
  if (stateFile && existsSync(stateFile)) {
    return JSON.parse(readFileSync(stateFile, "utf-8")) as StoredOperators;
  }
  return {};
}

function writeStored(name: string, value: StoredOperators[string]) {
  const stateFile = process.env.E2E_OPERATOR_STATE;
  if (stateFile) writeFileSync(stateFile, JSON.stringify({ ...readStored(), [name]: value }));
}

export function hasStoredOperator(name: string): boolean {
  return name in readStored();
}

export async function storedOperatorLogin(browser: Browser, name: string) {
  const stored = readStored()[name];
  if (!stored) throw new Error(`operator ${name} is not enrolled`);
  return loginOperator(browser, stored.kakaoUserId, stored.secret);
}

export async function enrollOperator(browser: Browser, name: string, invitationPath: string) {
  const kakaoUserId = randomInt(710_000_000, 711_000_000);
  const session = await acceptInvitation(browser, invitationPath, kakaoUserId);
  writeStored(name, { kakaoUserId, secret: session.secret });
  return session;
}

export async function adminSession(browser: Browser): Promise<OperatorSession> {
  if (hasStoredOperator("admin")) return storedOperatorLogin(browser, "admin");
  return enrollOperator(browser, "admin", bootstrapInvitationPath());
}

export async function xsrfHeaders(context: BrowserContext): Promise<Record<string, string>> {
  const cookies = await context.cookies(FRONT_ORIGIN);
  const token = cookies.find((cookie) => cookie.name === "XSRF-TOKEN")?.value;
  return token ? { "X-XSRF-TOKEN": token } : {};
}

export async function operatorStepUp(session: OperatorSession) {
  const response = await session.context.request.post(`${FRONT_ORIGIN}/api/ops/auth/step-up`, {
    maxRedirects: 0,
    data: { otpCode: await freshTotpCode(session.secret) },
    headers: await xsrfHeaders(session.context),
  });
  expect(response.status()).toBeLessThan(300);
}

/**
 * 서버는 방금 2차 인증으로 로그인한 운영자의 민감 작업을 5분 동안 재인증 없이 받아 준다.
 * 그래서 재인증 창은 그 시간이 지났을 때만 뜬다. 창이 뜨면 안내와 확인을 끝까지 검증하고,
 * 뜨지 않으면 호출한 쪽이 이어서 작업 응답의 성공을 확인한다.
 */
export async function operatorStepUpViaDialog(session: OperatorSession, expectedName: string) {
  const dialog = session.page.getByRole("dialog", { name: "운영자 재인증" });
  const shown = await dialog
    .waitFor({ state: "visible", timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  if (!shown) return false;
  await expect(dialog.getByText(expectedName, { exact: true })).toBeVisible();
  await expect(dialog.getByText(/재인증은 5분 동안 유효/)).toBeVisible();
  await enterFreshOperatorCode(dialog, session.secret);
  await dialog.getByRole("button", { name: "확인", exact: true }).click();
  await expect(dialog).toBeHidden();
  return true;
}

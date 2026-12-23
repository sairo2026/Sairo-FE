import { protectLocalContext } from "./isolation";
import { FRONT_ORIGIN } from "./env";
import {
  expect,
  type APIRequestContext,
  type Browser,
  type Locator,
  type Page,
} from "@playwright/test";
import { capturedMessage } from "./messages";

export const PASSWORD = "RealApi1234!";

export type Member = { name: string; email: string; phone: string };

export function newMember(label: string): Member {
  const suffix = `${Date.now()}${Math.floor(Math.random() * 90 + 10)}`;
  return {
    name: label,
    email: `e2e+${suffix}@example.com`,
    phone: `010-${suffix.slice(-8, -4)}-${suffix.slice(-4)}`,
  };
}

/** 매뉴얼 촬영처럼 가입 도중 화면을 확인해야 할 때 쓰는 선택 훅. 시험 흐름에는 영향이 없다. */
export type SignupSteps = {
  /** /signup 화면이 열린 직후. */
  onSignupPage?: (page: Page) => Promise<void>;
  /** 이메일 인증 링크 요청을 접수했다는 안내가 보인 직후. */
  onEmailRequested?: (page: Page) => Promise<void>;
};

export async function signupViaUi(
  page: Page,
  request: APIRequestContext,
  member: Member,
  steps: SignupSteps = {},
) {
  await page.goto("/signup");
  await steps.onSignupPage?.(page);
  await page.getByRole("link", { name: "이메일로 회원가입하기" }).click();
  await page.getByLabel(/^이름/).fill(member.name);
  await page.getByLabel(/^이메일 인증/).fill(member.email);
  await page.getByRole("button", { name: "인증 링크 받기" }).click();
  await expect(page.getByText(/인증 링크 요청을 접수했습니다/)).toBeVisible();
  await steps.onEmailRequested?.(page);

  const mail = await capturedMessage(request, "mail", member.email, {
    match: /signup\/verify-email\?token=/,
  });
  const link = mail.body.match(/https?:\/\/\S+\/signup\/verify-email\?token=[^\s]+/)?.[0];
  if (!link) throw new Error("issued email link is missing");
  const verification = new URL(link);
  await page.goto(verification.pathname + verification.search);
  await expect(page.getByText("인증이 완료되었습니다.").first()).toBeVisible();

  await page.getByLabel(/^휴대폰 번호 인증/).fill(member.phone);
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  const sms = await capturedMessage(request, "sms", member.phone);
  const code = sms.body.match(/\b\d{6}\b/)?.[0];
  if (!code) throw new Error("issued phone code is missing");
  await page.getByLabel(/^인증번호/).fill(code);
  await page.getByRole("button", { name: "확인", exact: true }).click();
  await expect(page.getByText("인증이 완료되었습니다.")).toHaveCount(2);
  await page.getByLabel(/이용약관에 동의합니다/).check({ force: true });
  await page.getByRole("button", { name: "다음" }).click();
  await page.getByLabel(/^비밀번호 설정/).fill(PASSWORD);
  await page.getByLabel(/^비밀번호 확인/).fill(PASSWORD);
  await page.getByRole("button", { name: "회원가입하기" }).click();
  await expect(page).toHaveURL(/\/office\/start$/, { timeout: 20_000 });
}

/**
 * 참여 요청·초대 수락 화면의 "공인중개사 자격증을 가지고 계신가요?" 질문에 답하고 이어지는 확인 항목을 채운다.
 * 있음은 자격증 번호와 필요한 교육, 없음은 번호 없이 직무교육을 확인한다. 사무소 역할은 대표와 직원 둘뿐이고
 * 서버가 이 답으로 내부 자격 구분(AGENT·DEPUTY)을 정한다.
 */
export async function answerLicenseQuestion(
  scope: Pick<Page, "getByRole" | "getByLabel">,
  license: "AGENT" | "DEPUTY",
  qualificationNumber = `E2E-AGENT-${Date.now().toString().slice(-6)}`,
) {
  await scope
    .getByRole("radio", { name: license === "AGENT" ? "있음" : "없음", exact: true })
    .click();
  if (license === "AGENT") await scope.getByLabel("자격증 번호").fill(qualificationNumber);
  await forceCheck(scope.getByLabel("고용신고를 확인했습니다"));
  await forceCheck(
    scope.getByLabel(
      license === "AGENT" ? "필요한 교육을 이수했습니다" : "직무교육을 이수했습니다",
    ),
  );
}

export async function loginViaUi(page: Page, email: string, expectedPath: RegExp = /\/home$/) {
  await page.goto("/login");
  await page.getByRole("link", { name: "이메일로 로그인하기" }).click();
  await page.getByLabel(/^이메일/).fill(email);
  await page.getByLabel(/^비밀번호/).fill(PASSWORD);
  await page.getByRole("button", { name: "로그인하기", exact: true }).click();
  await expect(page).toHaveURL(expectedPath);
}

export type ApiResult<T> = { status: number; body: T };

export async function pageApi<T = unknown>(
  page: Page,
  method: string,
  path: string,
  body?: unknown,
): Promise<ApiResult<T>> {
  return page.evaluate(
    async ({ method, path, body }) => {
      const xsrf = document.cookie
        .split("; ")
        .find((entry) => entry.startsWith("XSRF-TOKEN="))
        ?.split("=")[1];
      const response = await fetch(path, {
        method,
        credentials: "same-origin",
        headers: {
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(xsrf ? { "X-XSRF-TOKEN": xsrf } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      let parsed: unknown = text;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = text;
      }
      return { status: response.status, body: parsed };
    },
    { method, path, body },
  ) as Promise<ApiResult<T>>;
}

export async function forceCheck(locator: Locator) {
  await expect(async () => {
    if (!(await locator.isChecked())) await locator.click({ force: true });
    await expect(locator).toBeChecked({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
}

export async function openPublicPage(browser: Browser) {
  const context = await browser.newContext({
    baseURL: FRONT_ORIGIN,
    serviceWorkers: "block",
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
  });
  await protectLocalContext(context);
  const page = await context.newPage();
  return { context, page };
}

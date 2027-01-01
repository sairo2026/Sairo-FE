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
  await page.getByLabel(/^이메일 인증/).fill(member.email);
  await expect(page.getByLabel(/^이름/)).toHaveCount(0);
  await expect(page.getByLabel(/^휴대폰 번호/)).toHaveCount(0);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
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
  // 가입 입력은 저장소에 남기지 않으므로 링크를 새로 연 화면에서는 이름이 비어 있다. 이름을 처음 입력한다.
  await expect(page.getByLabel(/^이름/)).toHaveValue("");
  await page.getByLabel(/^이름/).fill(member.name);

  await enterSignupPhone(page, request, member.phone);
  await page.getByLabel(/이용약관에 동의합니다/).check({ force: true });
  await confirmLegalNotice(page);
  await page.getByRole("button", { name: "다음" }).click();
  await page.getByLabel(/^비밀번호 설정/).fill(PASSWORD);
  await page.getByLabel(/^비밀번호 확인/).fill(PASSWORD);
  await page.getByRole("button", { name: "회원가입하기" }).click();
  await expect(page).toHaveURL(/\/office\/start$/, { timeout: 20_000 });
}

/** 일회용 백엔드가 공개한 이메일 가입의 휴대폰 인증 설정대로 입력한다. */
export async function enterSignupPhone(page: Page, request: APIRequestContext, phone: string) {
  const terms = await pageApi<{ phoneVerificationRequired: boolean }>(
    page,
    "GET",
    "/api/terms?context=SIGNUP",
  );
  expect(terms.status).toBe(200);
  expect(typeof terms.body.phoneVerificationRequired).toBe("boolean");
  if (process.env.E2E_EXPECT_EMAIL_ONLY_SIGNUP === "1") {
    expect(terms.body.phoneVerificationRequired).toBe(false);
  }
  if (!terms.body.phoneVerificationRequired) {
    const field = page.getByRole("textbox", { name: /^휴대폰 번호/ });
    await expect(field).toBeVisible({ timeout: 12_000 });
    await field.fill(phone, { timeout: 12_000 });
    await expect(page.getByRole("button", { name: "인증번호 받기" })).toHaveCount(0);
    await expect(page.getByText("인증이 완료되었습니다.")).toHaveCount(1);
    return;
  }
  await page.getByLabel(/^휴대폰 번호 인증/).fill(phone);
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  const sms = await capturedMessage(request, "sms", phone);
  const code = sms.body.match(/\b\d{6}\b/)?.[0];
  if (!code) throw new Error("issued phone code is missing");
  await page.getByLabel(/^인증번호/).fill(code);
  await page.getByRole("button", { name: "확인", exact: true }).click();
  await expect(page.getByText("인증이 완료되었습니다.")).toHaveCount(2);
}

/** 법적 고지 확인 체크박스(기본 해제)를 눌러 확인한다. 확인 전에는 다음 단계 버튼이 비활성이다. */
export const LEGAL_NOTICE_CHECK = "위 내용을 확인했습니다.";
export const OFFICE_OWNER_NOTICE_CHECK = "사무소 대표로서 위 내용을 확인했습니다.";

export async function confirmLegalNotice(
  scope: Pick<Page, "getByRole">,
  label: string = LEGAL_NOTICE_CHECK,
) {
  const checkbox = scope.getByRole("checkbox", { name: label });
  // 체크박스는 서버 카탈로그를 받은 뒤에야 활성화된다.
  await expect(checkbox).toBeEnabled();
  await checkbox.check({ force: true });
}

/** 대표가 대기 목록에서 직원 한 명을 승인한다. 직원 승인 안내를 확인해야 승인 버튼이 열린다. */
export async function approveMemberViaDialog(ownerPage: Page, memberName: string) {
  await ownerPage.getByRole("button", { name: `${memberName} 승인` }).click();
  const dialog = ownerPage.getByRole("dialog");
  await confirmLegalNotice(dialog);
  await dialog.getByRole("button", { name: "승인", exact: true }).click();
}

/**
 * 참여 요청·초대 수락 화면에는 자격 질문이 없다. 사무소 역할은 대표와 직원 둘뿐이므로
 * 이 함수는 화면에 자격 입력이 남아 있지 않은지만 확인한다. 직원 계정 안내 확인은 confirmLegalNotice로 따로 한다.
 */
export async function answerLicenseQuestion(scope: Pick<Page, "getByRole" | "getByLabel">) {
  await expect(scope.getByRole("radio")).toHaveCount(0);
  await expect(scope.getByLabel("자격증 번호")).toHaveCount(0);
}

export async function loginViaUi(
  page: Page,
  email: string,
  expectedPath: RegExp = /\/home$/,
  password: string = PASSWORD,
) {
  await page.goto("/login");
  await page.getByRole("link", { name: "이메일로 로그인하기" }).click();
  await page.getByLabel(/^이메일/).fill(email);
  await page.getByLabel(/^비밀번호/).fill(password);
  await page.getByRole("button", { name: "로그인하기", exact: true }).click();
  await expect(page).toHaveURL(expectedPath);
}

/** 서버가 401 STEP_UP_REQUIRED로 본인 확인 창을 띄우면 비밀번호로 통과한다. 뜨지 않으면 그대로 지나간다. */
export async function passStepUpIfAsked(page: Page) {
  const dialog = page.getByRole("dialog", { name: "본인 확인이 필요합니다" });
  const asked = await dialog
    .waitFor({ state: "visible", timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (!asked) return false;
  await dialog.getByLabel("비밀번호", { exact: true }).fill(PASSWORD);
  await dialog.getByRole("button", { name: "확인", exact: true }).click();
  return true;
}

export type ApiResult<T> = { status: number; body: T };

export async function pageApi<T = unknown>(
  page: Page,
  method: string,
  path: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<ApiResult<T>> {
  return page.evaluate(
    async ({ method, path, body, extraHeaders }) => {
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
          ...extraHeaders,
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
    { method, path, body, extraHeaders },
  ) as Promise<ApiResult<T>>;
}

function escapeForRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 방문 조율 만들기의 고객 검색칸에 입력해 후보 가운데 이름이 맞는 첫 고객을 고른다.
 * 검색어는 두 글자 이상이어야 서버에 묻는다(기본은 이름 전체).
 */
export async function pickVisitCustomer(page: Page, name: string, keyword: string = name) {
  await page.getByRole("combobox", { name: "고객 검색" }).fill(keyword);
  await page
    .getByRole("option", { name: new RegExp(escapeForRegExp(name)) })
    .first()
    .click();
}

/** 방문 조율 만들기의 매물 검색칸에 입력해 이름이 맞는 매물을 후보로 담는다. 목록은 열려 있어 이어서 더 담을 수 있다. */
export async function pickVisitCandidate(page: Page, name: string, keyword: string = name) {
  await page.getByRole("combobox", { name: "매물 검색" }).fill(keyword);
  await page
    .getByRole("option", { name: new RegExp(escapeForRegExp(name)) })
    .first()
    .click();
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

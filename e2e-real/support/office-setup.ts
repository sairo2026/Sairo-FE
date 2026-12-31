import { expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { PNG_BYTES } from "./files";
import {
  answerLicenseQuestion,
  approveMemberViaDialog,
  confirmLegalNotice,
  loginViaUi,
  newMember,
  openPublicPage,
  pageApi,
  OFFICE_OWNER_NOTICE_CHECK,
  PASSWORD,
  signupViaUi,
  type Member,
  type SignupSteps,
} from "./flows";
import { storedOperatorLogin } from "./ops";

export type ReadyOffice = {
  owner: Member;
  officeName: string;
  registrationId: string;
  /** 숫자 10자리. 다른 가입자가 사업자등록번호로 이 사무소를 찾을 때 쓴다. */
  businessNumber: string;
};

/** 매뉴얼 촬영처럼 등록 도중 화면을 확인해야 할 때 쓰는 선택 훅. 시험 흐름에는 영향이 없다. */
export type RegisterSteps = {
  signup?: SignupSteps;
  /** 가입 직후 사무소 생성/참여 선택 화면(/office/start). */
  onStart?: (page: Page) => Promise<void>;
  /** 사무소 등록 첫 화면(사업자등록번호·등록관청·개설등록번호)을 채운 뒤 다음으로 넘어가기 전. */
  onRegisterForm?: (page: Page) => Promise<void>;
  /** 사무소명·대표자명·연락처·주소·신청자의 등록관계를 채운 뒤 증빙 단계로 넘어가기 전. */
  onOfficeInfo?: (page: Page) => Promise<void>;
  /** 증빙 3종을 올린 뒤 등록하기 전. */
  onEvidence?: (page: Page) => Promise<void>;
  /** 심사 진행 중 화면(/office/review). */
  onReview?: (page: Page) => Promise<void>;
};

function uniqueDigits(length: number): string {
  return `${Date.now()}${Math.floor(Math.random() * 1_000_000)}`.slice(-length);
}

/** Owner signs up, submits an office registration with evidence and lands on the review screen. */
export async function registerOffice(
  page: Page,
  request: APIRequestContext,
  label: string,
  officeName: string,
  licenseNumber = `11110-2026-${uniqueDigits(5)}`,
  steps: RegisterSteps = {},
): Promise<ReadyOffice> {
  const owner = newMember(label);
  const businessNumber = uniqueDigits(10);
  await signupViaUi(page, request, owner, steps.signup);
  await steps.onStart?.(page);
  await page.getByRole("radio", { name: /새 사무소 생성/ }).click();
  await page.getByRole("button", { name: "다음" }).click();
  await expect(page).toHaveURL(/\/office\/register/);
  await page.getByLabel("중개사무소 사업자등록번호").fill(businessNumber);
  await page.getByLabel("등록관청").fill("서울특별시 종로구");
  await page.getByLabel("개설등록번호").fill(licenseNumber);
  await steps.onRegisterForm?.(page);
  await page.getByRole("button", { name: "다음" }).click();
  await page.getByLabel("사무소명").fill(officeName);
  await page.getByLabel("사무소 대표자명").fill(owner.name);
  await page.getByLabel("사무소 대표 연락처").fill(owner.phone.replaceAll("-", ""));
  await page.getByLabel("중개사무소 주소").fill("서울특별시 종로구 시험로 9");
  await page.getByLabel("신청자의 등록관계").selectOption({ label: "대표 본인" });
  await steps.onOfficeInfo?.(page);
  await confirmLegalNotice(page, OFFICE_OWNER_NOTICE_CHECK);
  await page.getByRole("button", { name: "다음" }).click();
  await expect(page).toHaveURL(/\/office\/register\/evidence\?registrationId=\d+/);
  const registrationId = new URL(page.url()).searchParams.get("registrationId") ?? "";
  for (const type of [
    "BROKERAGE_LICENSE",
    "BUSINESS_CERTIFICATE",
    "REPRESENTATIVE_QUALIFICATION",
  ]) {
    await page.locator(`input[data-evidence-type="${type}"]`).setInputFiles({
      name: `${type.toLowerCase()}.png`,
      mimeType: "image/png",
      buffer: PNG_BYTES,
    });
  }
  // 증빙 제출도 사무소 대표 안내를 확인해야 열린다.
  await confirmLegalNotice(page, OFFICE_OWNER_NOTICE_CHECK);
  await steps.onEvidence?.(page);
  await page.getByRole("button", { name: "등록", exact: true }).click();
  await expect(page).toHaveURL(/\/office\/review/);
  await steps.onReview?.(page);
  return { owner, officeName, registrationId, businessNumber };
}

/** The stored reviewer operator approves the registration through the ops console. */
export async function approveRegistration(
  browser: Browser,
  registrationId: string,
  beforeReview?: (page: Page) => Promise<void>,
) {
  const session = await storedOperatorLogin(browser, "reviewer");
  try {
    const page = session.page;
    await beforeReview?.(page);
    await page.goto(`/ops/registrations/${registrationId}`);
    for (const item of [
      "제출 버전 확인",
      "확인 출처 조회",
      "등록관계 확인",
      "자격·교육 확인",
      "고용명부 대조",
    ]) {
      await page.getByLabel(item).click({ force: true });
      await expect(page.getByLabel(item)).toBeChecked();
    }
    await page.getByRole("button", { name: "승인", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "승인", exact: true }).click();
    await expect(page.getByText("인증 신청을 승인했습니다.")).toBeVisible();
  } finally {
    await session.context.close();
  }
}

/** Registers only the synthetic card on the local-e2e billing stub. */
export async function registerStubCard(page: Page) {
  await page.goto("/billing/card");
  // Let the screen's own queries finish so the step-up and card session are not racing them.
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
  const stepUp = await pageApi(page, "POST", "/api/auth/step-up/password", { password: PASSWORD });
  expect(stepUp.status, JSON.stringify(stepUp.body)).toBeLessThan(300);
  const session = await pageApi<{ customerKey: string }>(
    page,
    "POST",
    "/api/subscriptions/billing-key/session",
  );
  if (session.status === 401) {
    // Seen once under a slow backend: the session was gone right after a successful step-up.
    // Report it instead of retrying silently, so the run shows the lost session.
    const context = await pageApi(page, "GET", "/api/auth/context");
    throw new Error(
      `card session answered 401 right after a successful step-up (auth/context=${context.status}): ${JSON.stringify(session.body)}`,
    );
  }
  expect(session.status, JSON.stringify(session.body)).toBeLessThan(300);
  const notice = await pageApi<{ items: { version: string }[] }>(
    page,
    "GET",
    "/api/terms?context=CARD_REGISTRATION",
  );
  const version = notice.body.items[0]?.version ?? "";
  await page.goto(
    `/billing/card/result?authKey=local-e2e-auth&customerKey=${encodeURIComponent(session.body.customerKey)}&v=${encodeURIComponent(version)}`,
  );
  await expect(page.getByText(/결제수단이 등록됐습니다/).first()).toBeVisible();
}

/** Registers the card through the local-e2e billing stub, agrees and pays the first invoice. */
export async function activateSubscription(page: Page) {
  await registerStubCard(page);
  await page.goto("/billing/consent");
  for (const name of [/월 선불 자동결제에 동의/, /해지와 환불 조건을 확인/]) {
    const checkbox = page.getByRole("checkbox", { name });
    await checkbox.press("Space");
    await expect(checkbox).toBeChecked();
  }
  const consent = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/api/subscriptions/purchase-consent" &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: /동의/ }).last().click();
  expect((await consent).ok()).toBe(true);
  await page.goto("/billing");
  await page.getByRole("button", { name: "지금 결제" }).click();
  const payment = page.getByRole("dialog", { name: "지금 결제" });
  const paid = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/api/subscriptions/first-payment" &&
      r.request().method() === "POST",
  );
  await payment.getByRole("button", { name: "결제하기", exact: true }).click();
  expect((await paid).ok()).toBe(true);
  await expect(payment).toBeHidden();
}

/** Full setup: approved office with an active paid subscription, owner logged in on `page`. */
export async function readyOffice(
  page: Page,
  browser: Browser,
  request: APIRequestContext,
  label: string,
  officeName: string,
): Promise<ReadyOffice> {
  const office = await registerOffice(page, request, label, officeName);
  await approveRegistration(browser, office.registrationId);
  // Approval rewrites the owner's stored session (MemberSessionRefresher). Logging in again on top
  // of that live session made /login race its own "already signed in" redirect, so start the
  // owner's login from a clean cookie jar, as a user on another device would.
  await page.context().clearCookies();
  await loginViaUi(page, office.owner.email, /\/(home|billing)$/);
  await activateSubscription(page);
  return office;
}

export type StaffRole = "AGENT" | "DEPUTY";

/**
 * Owner invites a new member by email (no role choice), the member accepts and the owner approves.
 *
 * The invitation screen has no role choice and the server makes every invited member an AGENT.
 * An assistant (DEPUTY) comes only from the owner's approval declaring legalStatus ASSISTANT, which
 * the approval screen does not offer, so DEPUTY members are approved through the server API with
 * that declaration (same as the owner's confirmed-status input) and the resulting role is checked.
 */
export async function addMember(
  ownerPage: Page,
  browser: Browser,
  request: APIRequestContext,
  role: StaffRole,
  label: string,
): Promise<{ member: Member; page: Page; close: () => Promise<void> }> {
  const member = newMember(label);
  const { context, page } = await openPublicPage(browser);
  await signupViaUi(page, request, member);
  await ownerPage.goto("/members/requests");
  await ownerPage.getByLabel("초대할 이메일").fill(member.email);
  await ownerPage.getByRole("button", { name: "초대 보내기" }).click();
  await expect(ownerPage.getByText(/초대를 보냈습니다/)).toBeVisible();
  await page.goto("/office/membership");
  const acceptance = page.getByRole("form", { name: "초대 수락" });
  await expect(acceptance).toBeVisible();
  await answerLicenseQuestion(acceptance);
  await confirmLegalNotice(acceptance);
  const accepted = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      /\/api\/memberships\/\d+\/accept-invitation$/.test(r.url()),
  );
  await acceptance.getByRole("button", { name: "초대 수락" }).click();
  await expect(page.getByText(/초대를 수락했습니다/)).toBeVisible();
  const { membershipId } = (await (await accepted).json()) as { membershipId: number };
  await ownerPage.reload();
  if (role === "DEPUTY") {
    // 중개보조원은 신분 선언(legalStatus)이 있어야 하므로 서버 API로 승인한다. 이 시험 준비 단계만의 예외이고, 화면의
    // 승인은 legalStatus를 보내지 않는다. 서버 카탈로그의 직원 승인 안내 확인 값도 함께 보낸다.
    const catalog = await pageApi<{
      items: Array<{ routeCode: string; itemCode: string; version: string; contentHash: string }>;
    }>(ownerPage, "GET", "/api/legal-notices/catalog");
    const notice = catalog.body.items.find((item) => item.routeCode === "STAFF_APPROVE");
    expect(notice, JSON.stringify(catalog.body)).toBeDefined();
    const approved = await pageApi<{ role: string; status: string }>(
      ownerPage,
      "POST",
      `/api/memberships/${membershipId}/approve`,
      {
        legalStatus: "ASSISTANT",
        legalNoticeConfirmation: {
          itemCode: notice?.itemCode,
          version: notice?.version,
          contentHash: notice?.contentHash,
        },
      },
    );
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({ role: "DEPUTY", status: "APPROVED" });
  } else {
    await approveMemberViaDialog(ownerPage, member.name);
    await expect(ownerPage.getByText("참여를 승인했습니다.")).toBeVisible();
  }
  await page.reload();
  return { member, page, close: () => context.close() };
}

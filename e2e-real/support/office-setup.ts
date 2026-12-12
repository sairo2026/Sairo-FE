import { expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { PNG_BYTES } from "./files";
import {
  forceCheck,
  loginViaUi,
  newMember,
  openPublicPage,
  pageApi,
  PASSWORD,
  signupViaUi,
  type Member,
} from "./flows";
import { capturedMessage } from "./messages";
import {
  adminSession,
  enrollOperator,
  hasStoredOperator,
  operatorStepUp,
  storedOperatorLogin,
} from "./ops";

export type ReadyOffice = {
  owner: Member;
  officeName: string;
  registrationId: string;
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
): Promise<ReadyOffice> {
  const owner = newMember(label);
  await signupViaUi(page, request, owner);
  await page.getByRole("radio", { name: /새 사무소 생성/ }).click();
  await page.getByRole("button", { name: "다음" }).click();
  await expect(page).toHaveURL(/\/office\/register/);
  await page.getByLabel("중개사무소 사업자등록번호").fill(uniqueDigits(10));
  await page.getByLabel("등록관청").fill("서울특별시 종로구");
  await page.getByLabel("개설등록번호").fill(licenseNumber);
  await page.getByRole("button", { name: "다음" }).click();
  await page.getByLabel("사무소명").fill(officeName);
  await page.getByLabel("사무소 대표자명").fill(owner.name);
  await page.getByLabel("사무소 대표 연락처").fill(owner.phone.replaceAll("-", ""));
  await page.getByLabel("중개사무소 주소").fill("서울특별시 종로구 시험로 9");
  await page.getByLabel("신청자의 등록관계").selectOption({ label: "대표 본인" });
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
  await page.getByRole("button", { name: "등록", exact: true }).click();
  await expect(page).toHaveURL(/\/office\/review/);
  return { owner, officeName, registrationId };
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

/** Registers the card through the local-e2e billing stub, agrees and pays the first invoice. */
export async function activateSubscription(page: Page) {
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

/** Owner invites a new member with the given role, the member accepts and the owner approves. */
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
  await ownerPage.getByLabel("역할", { exact: true }).selectOption(role);
  await ownerPage.getByRole("button", { name: "초대 보내기" }).click();
  await expect(ownerPage.getByText(/초대를 보냈습니다/)).toBeVisible();
  await page.goto("/office/membership");
  const acceptance = page.getByRole("form", { name: "초대 수락" });
  await expect(acceptance).toBeVisible();
  const license = acceptance.getByLabel("자격증 번호");
  if (await license.count()) await license.fill(`E2E-${role}-${Date.now().toString().slice(-6)}`);
  const training = role === "AGENT" ? "필요한 교육을 이수했습니다" : "직무교육을 이수했습니다";
  for (const name of ["고용신고를 확인했습니다", training]) {
    const box = acceptance.getByLabel(name);
    if (await box.count()) await forceCheck(box);
  }
  await acceptance.getByRole("button", { name: "초대 수락" }).click();
  await expect(page.getByText(/초대를 수락했습니다/)).toBeVisible();
  await ownerPage.reload();
  await ownerPage.getByRole("button", { name: `${member.name} 승인` }).click();
  await expect(ownerPage.getByText("참여를 승인했습니다.")).toBeVisible();
  await page.reload();
  return { member, page, close: () => context.close() };
}

export async function prepareOperator(
  browser: Browser,
  request: APIRequestContext,
  name: string,
  roles: string[],
) {
  if (hasStoredOperator(name)) return;
  const recipient = `launch-${name}@example.com`;
  const admin = await adminSession(browser);
  try {
    await operatorStepUp(admin);
    await admin.page.goto("/ops/operators/invitations");
    await admin.page.getByLabel("이름", { exact: true }).fill(`출시 시험 ${roles.join(" ")}`);
    await admin.page.getByLabel("이메일", { exact: true }).fill(recipient);
    for (const role of roles) await forceCheck(admin.page.getByLabel(role, { exact: true }));
    await admin.page.getByRole("button", { name: "초대 보내기" }).click();
    const mail = await capturedMessage(request, "mail", recipient, {
      match: /ops\/invitations\/accept\?token=/,
    });
    const link = mail.body.match(/https?:\/\/\S+\/ops\/invitations\/accept\?token=\S+/)?.[0];
    if (!link) throw new Error("Operator invitation is missing from the local mail capture");
    const invitation = new URL(link);
    const operator = await enrollOperator(browser, name, invitation.pathname + invitation.search);
    await operator.context.close();
  } finally {
    await admin.context.close();
  }
}

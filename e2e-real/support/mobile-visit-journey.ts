import { createHash } from "node:crypto";
import type { APIRequestContext, Browser, Locator, Page } from "@playwright/test";
import { FRONT_ORIGIN } from "./env";
import { forceCheck, loginViaUi, newMember, type Member } from "./flows";
import { protectLocalContext } from "./isolation";
import { capturedMessage } from "./messages";
import { expect } from "./test";

type Counts = { click: number; input: number; change: number };
type ObservedWindow = typeof globalThis & { visitEvents?: Counts };

// Compare exact payloads without printing links or submitted values on a failure.
function evidenceDigest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export async function openMobile(browser: Browser, width: number) {
  const context = await browser.newContext({
    baseURL: FRONT_ORIGIN,
    viewport: { width, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    serviceWorkers: "block",
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
  });
  await protectLocalContext(context);
  await context.addInitScript(() => {
    const counts: Counts = { click: 0, input: 0, change: 0 };
    (globalThis as ObservedWindow).visitEvents = counts;
    for (const kind of ["click", "input", "change"] as const) {
      window.addEventListener(
        kind,
        (event) => {
          if (event.isTrusted) counts[kind] += 1;
        },
        true,
      );
    }
  });
  return { context, page: await context.newPage() };
}

export async function measureLayout(page: Page, paragraph: Locator, width: number) {
  await expect(paragraph).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const layout = await paragraph.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0);
    const root = document.documentElement;
    return {
      viewport: root.clientWidth,
      document: root.scrollWidth,
      body: document.body.scrollWidth,
      lines: new Set(rects.map((rect) => Math.round(rect.top))).size,
      textOutOfViewport: rects.some((rect) => rect.left < -1 || rect.right > root.clientWidth + 1),
    };
  });
  expect(layout.viewport).toBe(width);
  expect(layout.document).toBeLessThanOrEqual(width + 1);
  expect(layout.body).toBeLessThanOrEqual(width + 1);
  expect(layout.lines).toBeGreaterThan(1);
  expect(layout.textOutOfViewport).toBe(false);
  return layout;
}

async function submitTimes(page: Page) {
  const submitted = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && response.url().endsWith("/available-times"),
  );
  await page.getByRole("button", { name: "가능한 시간 제출", exact: true }).tap();
  const response = await submitted;
  expect(response.ok()).toBe(true);
  await expect(page.getByText("가능한 시간을 제출했습니다.")).toBeVisible();
  const { timeSlots } = response.request().postDataJSON() as { timeSlots: unknown[] };
  return timeSlots;
}

export async function verifyMobileVisitFollowUp(
  browser: Browser,
  staff: Page,
  request: APIRequestContext,
  actor: Member,
  width: number,
) {
  await loginViaUi(staff, actor.email, /\/(home|billing)$/);

  const syntheticCustomer = newMember("모바일 행동 비교 고객");
  const email = `e2e-mobile-${Date.now().toString(36)}@example.com`;
  await staff.goto("/customers/new");
  await staff.getByLabel(/^이름/).fill(syntheticCustomer.name);
  await staff
    .getByLabel("연락처", { exact: true })
    .fill(syntheticCustomer.phone.replaceAll("-", ""));
  await staff.getByLabel("이메일 주소").fill(email);
  await staff.getByLabel(/^담당 공인중개사/).selectOption({ label: actor.name });
  await staff.getByLabel(/^수집 경로/).fill("합성 문의");
  await staff.getByLabel(/^처리 근거/).selectOption("CONSENT");
  await staff.getByLabel(/^수집 목적/).fill("방문 기능 시험");
  await staff.getByLabel(/^보유 기한/).fill("2029-11-10");
  await staff.getByRole("button", { name: "등록", exact: true }).click();
  await expect(staff).toHaveURL(/\/customers\/\d+$/);
  const customerPath = new URL(staff.url()).pathname;

  const propertyNames = [`모바일 첫 방문 ${Date.now()}`, `모바일 후속 방문 ${Date.now()}`] as const;
  const houseNumber = String(Date.now()).slice(-7);
  const propertyPaths = [];
  for (const [index, name] of propertyNames.entries()) {
    await staff.goto("/properties/new");
    await staff.getByLabel(/^매물명/).fill(name);
    await staff.getByRole("combobox", { name: "건물 카테고리" }).selectOption({ label: "아파트" });
    await staff
      .getByLabel("매물 주소")
      .fill(`서울특별시 종로구 율곡로 ${houseNumber}-${index + 1}`);
    await staff.getByLabel("담당 공인중개사").selectOption({ label: actor.name });
    await staff.getByRole("button", { name: "활성 등록" }).click();
    await expect(staff).toHaveURL(/\/properties\/\d+$/);
    propertyPaths.push(new URL(staff.url()).pathname);
  }

  const date = new Date(Date.now() + 2 * 86_400_000);
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(date);
  const weekday = new Intl.DateTimeFormat("ko-KR", {
    weekday: "long",
    timeZone: "Asia/Seoul",
  }).format(date);

  await staff.goto(`${propertyPaths[0]}/access-approvals`);
  await staff.getByRole("button", { name: "+ 출입승인 등록" }).click();
  const approval = staff.getByRole("dialog", { name: "출입승인 등록" });
  await approval.getByLabel("승인자 이름").fill("모바일 합성 승인자");
  await approval
    .getByLabel("승인자 연락처")
    .fill(newMember("시설 접근 시험").phone.replaceAll("-", ""));
  const approvalStart = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(
    new Date(),
  );
  await approval.getByLabel("승인 시작일").fill(approvalStart);
  await approval.getByLabel("승인 종료일").fill("2099-12-31");
  await approval.getByRole("button", { name: "등록", exact: true }).click();
  await expect(approval).toBeHidden();
  await staff.getByRole("button", { name: "링크 발급" }).click();
  const approverPath = new URL(await staff.getByLabel("발급된 링크").inputValue()).pathname;

  async function createRequest(propertyName: string) {
    await staff.goto(customerPath);
    await staff.getByRole("link", { name: "방문 조율 시작" }).click();
    await staff.getByRole("checkbox", { name: `${propertyName} 선택` }).check({ force: true });
    await staff.getByLabel("방문 가능 시작일").fill(day);
    await staff.getByLabel("방문 가능 종료일").fill(day);
    await staff.getByRole("button", { name: "조율 만들기" }).click();
    await expect(staff).toHaveURL(/\/coordinations\/\d+$/);
    await staff.getByRole("button", { name: "고객 링크 발급" }).click();
    return new URL(await staff.getByLabel("발급된 링크").inputValue()).pathname;
  }

  const initialPath = await createRequest(propertyNames[0]);
  const { context: customerContext, page: mobile } = await openMobile(browser, width);
  try {
    await mobile.goto(initialPath);
    const initialLayout = await measureLayout(
      mobile,
      mobile.getByText(
        "방문할 수 있는 시간을 모두 골라 주세요. 담당자가 일정을 확인해 안내합니다.",
        { exact: true },
      ),
      width,
    );
    for (const time of ["15:00", "15:30", "16:00", "16:30"]) {
      await mobile.getByRole("button", { name: time, exact: true }).tap();
    }
    const manuallySubmitted = await submitTimes(mobile);
    expect(manuallySubmitted.length).toBeGreaterThan(0);
    const manual = await mobile.evaluate(() => (globalThis as ObservedWindow).visitEvents);

    await mobile.getByRole("button", { name: "인증번호 받기" }).tap();
    const mail = await capturedMessage(request, "mail", email, {
      match: /SAIRO visit verification code/,
    });
    const code = mail.body.match(/verification code:\s*(\d{6})/i)?.[1];
    if (!code) throw new Error("synthetic verification code missing");
    await mobile.getByLabel("인증번호").fill(code);
    await mobile.getByRole("button", { name: "내 방문 요청 확인하기" }).tap();
    await mobile.getByRole("link", { name: "내 방문 요청 모아보기" }).tap();
    await expect(mobile).toHaveURL(/\/visit\/portal$/);
    await forceCheck(mobile.getByRole("checkbox", { name: weekday, exact: true }));
    await mobile.getByLabel("선호 시작 시간").fill("15:00");
    await mobile.getByLabel("선호 종료 시간").fill("17:00");
    await forceCheck(mobile.getByLabel("기본 방문 선호 저장 안내를 확인했습니다. (필수)"));
    await mobile.getByRole("button", { name: "선호 저장", exact: true }).tap();
    await expect(mobile.getByText("기본 선호를 저장했습니다.")).toBeVisible();

    const followUpPath = await createRequest(propertyNames[1]);
    expect(evidenceDigest(followUpPath), "새 조율은 자체 고객 링크를 발급한다").not.toBe(
      evidenceDigest(initialPath),
    );
    await mobile.goto(followUpPath);
    const followUpLayout = await measureLayout(
      mobile,
      mobile.getByText(/이전 링크가 없어도 등록된 이메일로 본인을 확인하면/),
      width,
    );
    await mobile.getByRole("button", { name: "기본 선호를 이번 요청에 표시하기" }).tap();
    await expect(mobile.getByText(/기본 선호.*표시했습니다/)).toBeVisible();
    const preferenceSubmitted = await submitTimes(mobile);
    expect(evidenceDigest(preferenceSubmitted), "두 동선이 같은 시간대를 제출한다").toBe(
      evidenceDigest(manuallySubmitted),
    );
    const preference = await mobile.evaluate(() => (globalThis as ObservedWindow).visitEvents);
    expect(manual).toEqual({ click: 5, input: 0, change: 0 });
    expect(preference).toEqual({ click: 2, input: 0, change: 0 });

    const { context: approverContext, page: publicApprover } = await openMobile(browser, width);
    try {
      await publicApprover.goto(approverPath);
      const approverLayout = await measureLayout(
        publicApprover,
        publicApprover.getByText(
          "출입 가능한 시간 조건을 등록하고 들어온 방문 신청을 비교해 선택합니다.",
          { exact: true },
        ),
        width,
      );
      for (const name of ["신청 비교·선택", "확정 일정", "조건 등록"]) {
        const tab = publicApprover.getByRole("tab", { name, exact: true });
        await tab.tap();
        await expect(tab).toHaveAttribute("aria-selected", "true");
        await expect(publicApprover.getByRole("tabpanel", { name, exact: true })).toBeVisible();
        expect(
          await publicApprover.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width + 1);
      }
      await publicApprover.getByRole("button", { name: `${weekday} 시간대 추가` }).tap();
      await publicApprover.getByLabel("하루 최대 방문 횟수").fill("4");
      const saved = publicApprover.waitForResponse(
        (response) =>
          response.request().method() === "PUT" && response.url().endsWith("/conditions"),
      );
      await publicApprover.getByRole("button", { name: "조건 저장" }).tap();
      expect((await saved).status()).toBe(200);
      await expect(publicApprover.getByText(/조건 \d+번 버전으로 저장했습니다/)).toBeVisible();
      console.log(
        JSON.stringify({
          width,
          initialLayout,
          followUpLayout,
          approverLayout,
          manual,
          preference,
        }),
      );
    } finally {
      await approverContext.close();
    }
  } finally {
    await customerContext.close();
  }
}

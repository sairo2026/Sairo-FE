import type { Page } from "@playwright/test";
import {
  forceCheck,
  openPublicPage,
  pageApi,
  pickVisitCandidate,
  pickVisitCustomer,
} from "./support/flows";
import {
  createCustomer,
  createProperty,
  issueApproval,
  phoneOf,
  seoulDate,
} from "./support/followup";
import { ensureWorld, loginAs } from "./support/journey-world";
import { expect, test } from "./support/test";

test.use({ actionTimeout: 30_000, navigationTimeout: 60_000 });

const STAMP = Date.now().toString(36);
const step = (name: string, detail: Record<string, unknown> = {}) =>
  console.log(`SAIRO-EVIDENCE BULK-DEFERRED ${name} ${JSON.stringify(detail)}`);

function dateChip(offsetDays: number): string {
  const [year = 0, month = 1, day = 1] = seoulDate(offsetDays).split("-").map(Number);
  const weekday = ["일", "월", "화", "수", "목", "금", "토"][
    new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  ];
  return `${month}월 ${day}일 (${weekday})`;
}

/** 비회원 화면의 필수 동의. 체크하기 전에는 저장·제출 버튼이 눌리지 않아야 한다. */
async function agree(page: Page, submit: string) {
  const button = page.getByRole("button", { name: submit });
  await expect(button).toBeDisabled();
  const box = page.getByRole("region", { name: "개인정보 수집·이용 동의" });
  await forceCheck(box.getByRole("checkbox"));
  await expect(button).toBeEnabled();
}

test("고객 없이 만든 조율에 나중에 고객을 연결해 방문 신청까지 잇는다", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  const world = await ensureWorld(browser, request);
  const owner = world.a.owner;
  const { context, page } = await loginAs(browser, owner.email);
  try {
    const listed = await pageApi<{ deferredCustomerEnabled?: boolean }>(
      page,
      "GET",
      "/api/visit-coordinations?page=0&size=25",
    );
    expect(listed.status).toBe(200);
    expect(listed.body.deferredCustomerEnabled).toBe(true);

    const property = `나중연결 매물 ${STAMP}`;
    const customer = `나중연결 고객 ${STAMP}`;
    const propertyPath = await createProperty(page, property, owner.name);
    await createCustomer(
      page,
      customer,
      `deferred-${STAMP}@launch-e2e.example.invalid`,
      owner.name,
      phoneOf("71"),
    );
    const approver = await issueApproval(page, propertyPath, "나중연결 승인자", phoneOf("72"));
    step("매물·고객·승인자 준비");

    await page.goto("/coordinations/new");
    await expect(page.getByText("고객은 나중에 연결할 수 있습니다.")).toBeVisible();
    await pickVisitCandidate(page, property);
    await page.getByRole("button", { name: "조율 만들기" }).click();
    await expect(page).toHaveURL(/\/coordinations\/\d+$/);
    const path = new URL(page.url()).pathname;
    const id = path.split("/").at(-1);
    const read = async () => {
      const found = await pageApi<{ customerId: number | null }>(
        page,
        "GET",
        `/api/visit-coordinations/${id}`,
      );
      expect(found.status).toBe(200);
      return found.body.customerId ?? null;
    };
    expect(await read()).toBeNull();
    await expect(page.getByRole("button", { name: "고객 링크 발급" })).toHaveCount(0);
    step("고객 없이 조율 저장");

    const guest = await openPublicPage(browser);
    await guest.page.goto(`/approver/${approver}`);
    for (const day of ["월", "화", "수", "목", "금", "토", "일"]) {
      await guest.page.getByRole("button", { name: `${day}요일 시간대 추가` }).click();
    }
    await agree(guest.page, "조건 저장");
    const saved = guest.page.waitForResponse(
      (r) => r.request().method() === "PUT" && /\/conditions$/.test(r.url()),
    );
    await guest.page.getByRole("button", { name: "조건 저장" }).click();
    expect((await saved).status()).toBe(200);
    await guest.context.close();
    step("고객 연결 전에 승인자 가능 시간 등록");

    await page.goto(path);
    await pickVisitCustomer(page, customer);
    const connected = page.waitForResponse(
      (r) => r.request().method() !== "GET" && /\/customer$/.test(new URL(r.url()).pathname),
    );
    await page.getByRole("button", { name: "선택한 고객 연결" }).click();
    expect((await connected).status()).toBe(200);
    expect(await read()).not.toBeNull();
    step("상세 화면에서 고객 연결");

    await page.getByRole("button", { name: "고객 링크 발급" }).click();
    const link = new URL(await page.getByLabel("발급된 링크").inputValue()).pathname;
    const visitor = await openPublicPage(browser);
    await visitor.page.goto(link);
    await visitor.page.getByRole("button", { name: dateChip(2) }).click();
    for (let minutes = 10 * 60; minutes < 18 * 60; minutes += 30) {
      const time = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
      await visitor.page.getByRole("button", { name: time, exact: true }).click();
    }
    await agree(visitor.page, "가능한 시간 제출");
    await visitor.page.getByRole("button", { name: "가능한 시간 제출" }).click();
    await expect(visitor.page.getByText("가능한 시간을 제출했습니다.")).toBeVisible();
    await visitor.context.close();
    step("고객 링크에서 가능한 시간 제출");

    await page.goto(path);
    await page.getByRole("button", { name: "일정 저장" }).click();
    await expect(page.getByText(/일정 구성을 저장했습니다/)).toBeVisible();
    await page.getByRole("button", { name: "방문 신청", exact: true }).first().click();
    const form = page.locator("form").filter({ hasText: "신청 가능 구간" });
    await form.getByRole("button", { name: / ~ / }).first().click();
    await form.getByRole("button", { name: "방문 신청 제출" }).click();
    await expect(page.getByText(/방문 신청을 제출했습니다/)).toBeVisible();
    step("방문 신청 제출");
  } finally {
    await context.close();
  }
});

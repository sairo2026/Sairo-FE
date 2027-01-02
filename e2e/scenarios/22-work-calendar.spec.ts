import { expect, test, type Page } from "@playwright/test";
import { settle, useMockOfficeRole, useMockWorkFeatures } from "../support/app";
import { fixMockClock } from "../support/scenario";

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
  await useMockOfficeRole(page, "OWNER");
});

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

test("기능이 없는 서버에서는 홈의 작은 캘린더만 보인다", async ({ page }) => {
  await useMockWorkFeatures(page, null);
  await page.goto("/home");
  await settle(page);
  await expect(page.getByRole("heading", { name: "캘린더" })).toBeVisible();
  await expect(page.getByRole("link", { name: /큰 달력 보기/ })).toHaveCount(0);
  await page.goto("/calendar");
  await expect(page.getByRole("heading", { name: "페이지를 찾을 수 없습니다" })).toBeVisible();
});

for (const width of [390, 1440]) {
  test(`${width}px에서 홈의 링크로 들어가 일정을 보고 돌아와도 보던 날이 남는다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockWorkFeatures(page, ["calendarRange", "homeOverview"]);
    await page.goto("/home");
    await expect(page.getByRole("switch", { name: "내 담당만 보기" })).toBeVisible();
    await page.getByRole("link", { name: /큰 달력 보기/ }).click();
    await expect(page.getByRole("heading", { name: "2026년 11월" })).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByRole("button", { name: /^11월 20일/ }).click();
    await page.getByRole("link", { name: /잔금 예정/ }).click();
    await expect(page).toHaveURL(/\/contracts\/601$/);
    await page.goBack();
    await expect(page.getByRole("link", { name: /잔금 예정/ })).toBeVisible();
    await page.getByRole("button", { name: "주", exact: true }).click();
    await expect(page.getByRole("heading", { name: "2026년 11월 15일 ~ 11월 21일" })).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });
}

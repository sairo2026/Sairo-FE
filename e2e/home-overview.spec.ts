import { expect, test, type Page } from "@playwright/test";
import { settle, useMockOfficeRole, useMockWorkFeatures } from "./support/app";
import { fixMockClock } from "./support/scenario";

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
});

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

for (const width of [390, 1440]) {
  test(`${width}px에서 기능이 없는 서버는 기존 홈을 보인다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockOfficeRole(page, "OWNER");
    await useMockWorkFeatures(page, null);
    await page.goto("/home");
    await settle(page);
    await expect(page.getByRole("region", { name: "오늘 업무 리스트" })).toBeVisible();
    await expect(page.getByRole("switch", { name: "내 담당만 보기" })).toHaveCount(0);
  });

  test(`${width}px에서 먼저 할 일을 보고 현황을 펼친다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockOfficeRole(page, "OWNER");
    await useMockWorkFeatures(page, ["homeOverview"]);
    await page.goto("/home");
    await settle(page);
    const first = page.getByRole("region", { name: "먼저 할 일" });
    await expect(first.getByRole("link", { name: /정릉로 77/ })).toBeVisible();
    await expect(first.getByRole("button", { name: /방문 안내 문자 확인/ })).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    await page.getByRole("switch", { name: "내 담당만 보기" }).click();
    await expect(first.getByRole("button", { name: /방문 안내 문자 확인/ })).toBeVisible();
    await page.getByRole("button", { name: /방문·계약 현황 보기/ }).click();
    await expect(page.getByRole("region", { name: "방문 신청 현황" })).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });
}

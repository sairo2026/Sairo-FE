import { expect, test, type Page } from "@playwright/test";
import { settle, useMockOfficeRole, useMockWorkFeatures } from "../support/app";
import { fixMockClock } from "../support/scenario";

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
});

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

test("기능이 없는 서버에서는 빠른 저장과 정리할 기록이 보이지 않는다", async ({ page }) => {
  await useMockOfficeRole(page, "OWNER");
  await useMockWorkFeatures(page, null);
  await page.goto("/home");
  await settle(page);
  await expect(page.getByRole("button", { name: "빠른 저장" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /정리할 기록/ })).toHaveCount(0);
  await page.goto("/quick-records");
  await expect(page.getByRole("heading", { name: "페이지를 찾을 수 없습니다" })).toBeVisible();
});

for (const width of [390, 1440]) {
  test(`${width}px에서 기본값을 정하고 고객을 빠르게 저장한 뒤 정리한다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockOfficeRole(page, "OWNER");
    await useMockWorkFeatures(page, ["quickRecords"]);
    await page.goto("/customers");
    await page.getByRole("button", { name: "빠른 저장" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("연락처").fill("010-1234-5678");
    await dialog.getByRole("button", { name: "기본값 정하기" }).click();
    await dialog.getByLabel(/수집 경로/).fill("전화 문의");
    await dialog.getByLabel(/수집 목적/).fill("매물 상담");
    await dialog.getByLabel(/처리 근거/).selectOption("CONTRACT_PERFORMANCE");
    await dialog.getByLabel(/보유 기한/).fill("12");
    await dialog.getByRole("button", { name: "기본값 저장" }).click();
    await expect(dialog.getByLabel("연락처")).toHaveValue("010-1234-5678");
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog.getByRole("heading", { name: "저장했습니다" })).toBeVisible();
    await expect(dialog.getByText(/자동으로 합치지 않았습니다/)).toBeVisible();
    await dialog.getByRole("button", { name: "하나 더 저장" }).click();
    await dialog.getByRole("link", { name: "정리할 기록 보기" }).click();

    await expect(page).toHaveURL(/\/quick-records$/);
    await expect(page.getByRole("link", { name: "이름 미확인" })).toBeVisible();
    await expect(page.getByText("이름 없음")).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByRole("button", { name: "이름 미확인 정리 끝" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "정리 끝" }).click();
    await expect(page.getByText("보여 줄 기록이 없습니다")).toBeVisible();
  });
}

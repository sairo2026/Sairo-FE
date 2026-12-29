import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { settle, useMockBuildingProperties, useMockOfficeRole } from "./support/app";

async function expectNoOverflow(page: Page) {
  await settle(page);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe("매물 대표 사진과 건물별 보기", () => {
  test.skip(({ isMobile }) => isMobile, "두 폭을 직접 정해 확인하므로 데스크톱에서만 돈다.");

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    test(`${viewport.width}px에서 사진을 확대하고 건물과 호실 사이를 오간다`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await useMockOfficeRole(page, "OWNER");
      await useMockBuildingProperties(page);
      await page.goto("/properties");
      await settle(page);

      const enlarge = page.getByRole("button", { name: "합성아파트 1201호 대표 사진 확대" });
      await enlarge.scrollIntoViewIfNeeded();
      await expect(enlarge.locator("img")).toHaveJSProperty("naturalWidth", 320);
      const withoutPhoto = page.getByRole("row").filter({ hasText: "합성아파트 1203호" });
      await expect(withoutPhoto.getByText("미입력", { exact: true })).toBeVisible();
      await expect(withoutPhoto.getByText(/사진\s*없음/)).toBeVisible();
      await expectNoOverflow(page);
      await enlarge.click();
      const dialog = page.getByRole("dialog", { name: "대표 사진" });
      // 작은 그림(320px)이 아니라 원본(1600px)을 새로 받아 보여 준다.
      await expect(dialog.getByRole("img")).toHaveJSProperty("naturalWidth", 1600);
      await expect(dialog.getByRole("img")).toHaveAttribute("src", /\/photos\/8201\/original$/);
      await dialog.getByRole("button", { name: "닫기" }).click();

      await page.getByRole("link", { name: "건물별 보기" }).click();
      await expect(page).toHaveURL(/\/properties\/buildings$/);
      await expectNoOverflow(page);
      await page.getByRole("button", { name: /합성아파트/ }).click();
      const units = page.getByRole("list", { name: "호실 목록" });
      await expect(units.getByRole("link", { name: "101동 1203호" })).toBeVisible();
      expect(decodeURIComponent(page.url())).not.toContain("합성아파트");
      await expectNoOverflow(page);

      await units.getByRole("link", { name: "101동 1203호" }).click();
      await expect(page).toHaveURL(/\/properties\/8102$/);
      const nav = page.getByRole("navigation", { name: "같은 건물 호실" });
      await expect(nav.getByRole("link", { name: /이전 호실/ })).toBeVisible();
      await expectNoOverflow(page);
      await page.goBack();
      await expect(units.getByRole("link", { name: "101동 1203호" })).toBeVisible();
      await page.goBack();
      await expect(page.getByRole("heading", { name: "건물별 매물" })).toBeVisible();

      await page.goForward();
      await units.getByRole("link", { name: "101동 1201호" }).click();
      await nav.getByRole("link", { name: /다음 호실/ }).click();
      await expect(page).toHaveURL(/\/properties\/8102$/);
      await nav.getByRole("link", { name: "같은 건물 호실 보기" }).click();
      await expect(page).toHaveURL(/\/properties\/8102\/building$/);
      await expect(page.getByText("보던 매물")).toBeVisible();
      await expectNoOverflow(page);
    });

    test(`${viewport.width}px에서 건물명을 적고 대표 사진을 바꾼 뒤 저장한다`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await useMockOfficeRole(page, "OWNER");
      await useMockBuildingProperties(page);
      await page.goto("/properties/8101/edit");
      await page.getByLabel("건물명 (선택)").fill("행복타워");
      await page.getByRole("button", { name: "주방 대표 사진으로 지정" }).click();
      await expect(page.getByRole("button", { name: "거실 대표 사진으로 지정" })).toBeVisible();
      await expectNoOverflow(page);
      await page.getByRole("button", { name: "저장", exact: true }).click();
      await expect(page).toHaveURL(/\/properties\/8101$/);
      await expect(page.getByText("행복타워", { exact: true })).toBeVisible();
      await expectNoOverflow(page);
    });
  }
});

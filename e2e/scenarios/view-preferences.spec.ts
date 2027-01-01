import { expect, test, type Page } from "@playwright/test";
import { settle, useMockOfficeRole, useMockWorkFeatures } from "../support/app";
import { fixMockClock } from "../support/scenario";

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
  await useMockOfficeRole(page, "OWNER");
});

async function expectNoOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test("기능이 없는 서버에서는 열 설정과 메뉴 정리가 보이지 않는다", async ({ page }) => {
  await useMockWorkFeatures(page, null);
  await page.goto("/customers");
  await settle(page);
  await expect(page.getByRole("columnheader", { name: "연락처" })).toBeVisible();
  await expect(page.getByRole("button", { name: "열 설정" })).toHaveCount(0);
  await page.goto("/account");
  await settle(page);
  await expect(page.getByRole("heading", { name: "글자 크기" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "메뉴 정리" })).toHaveCount(0);
});

for (const width of [390, 1440]) {
  test(`${width}px에서 고객 목록의 열을 숨기고 되돌린다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockWorkFeatures(page, ["viewPreferences"]);
    await page.goto("/customers");
    await page.getByRole("button", { name: "열 설정" }).click();
    const dialog = page.getByRole("dialog", { name: "고객 목록 열 설정" });
    await dialog.getByText("구분", { exact: true }).click();
    await dialog.getByRole("button", { name: "연락처 아래로" }).click();
    await expectNoOverflow(page);
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(page.getByText(/다른 기기에서도 같은 모양/)).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "구분" })).toHaveCount(0);
    await expect(page.getByRole("columnheader", { name: "연락처" })).toHaveCount(1);
    await expectNoOverflow(page);
    await page.getByRole("button", { name: "열 설정" }).click();
    await dialog.getByRole("button", { name: "처음 상태로 되돌리기" }).click();
    await expect(page.getByRole("columnheader", { name: "구분" })).toHaveCount(1);
  });

  test(`${width}px에서 메뉴를 숨기면 왼쪽 메뉴에서 사라진다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockWorkFeatures(page, ["viewPreferences"]);
    await page.goto("/account");
    await page.getByRole("button", { name: "메뉴 설정" }).click();
    const dialog = page.getByRole("dialog", { name: "메뉴 설정" });
    await dialog.getByText("사용법", { exact: true }).click();
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(page.getByText(/다른 기기에서도 같은 모양/)).toBeVisible();
    await expectNoOverflow(page);
    await page.getByRole("link", { name: "홈으로" }).click();
    await settle(page);
    const menu = page.getByRole("navigation", { name: "주요 메뉴" });
    if (width < 1024) {
      // 좁은 화면에는 왼쪽 메뉴가 없고 아래 탭은 이 설정을 쓰지 않는다.
      await expect(menu).toHaveCount(0);
    } else {
      await expect(menu.getByRole("link", { name: "홈 (오늘 할 일)" })).toHaveCount(1);
      await expect(menu.getByRole("link", { name: "사용법" })).toHaveCount(0);
    }
    await expectNoOverflow(page);
  });
}

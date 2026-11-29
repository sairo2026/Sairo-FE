import { expect, test } from "@playwright/test";

test.describe("약관 버전 주소의 응답 상태", () => {
  test("게시하지 않은 버전은 404 상태로 없는 페이지를 보여준다", async ({ page }) => {
    for (const path of ["/legal/terms?version=9.9", "/legal/policies/TERMS/9.9"]) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(404);
    }
  });

  test("현재·직전 시행 버전은 정상 상태로 보여준다", async ({ page }) => {
    const previous = await page.goto("/legal/terms?version=1.0");
    expect(previous?.status()).toBe(200);
    await expect(
      page.getByText("시행 버전 1.0 / 시행일 2026년 11월 10일", { exact: true }),
    ).toBeVisible();
    const current = await page.goto("/legal/terms?version=1.1");
    expect(current?.status()).toBe(200);
    await expect(
      page.getByText("시행 버전 1.1 / 시행일 2026년 12월 16일", { exact: true }),
    ).toBeVisible();
  });

  test("없는 직전 약관 주소는 약관 목록으로 이동한다", async ({ page }) => {
    const response = await page.goto("/legal/previous/terms/9.9");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/legal$/);
  });
});

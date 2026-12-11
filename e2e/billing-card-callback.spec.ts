import { expect, test } from "@playwright/test";
import { useMockOfficeRole } from "./support/app";

test.beforeEach(async ({ page }) => {
  await useMockOfficeRole(page, "OWNER");
});

test("실패 콜백에서 토스 오류 원문을 숨기고 허용 코드만 안내한다", async ({ page }) => {
  await page.goto("/billing/card/result?code=UNAUTHORIZED_KEY&message=external-untrusted-detail");
  await expect(
    page.getByRole("alert").filter({ hasText: "연결 설정을 확인해야 합니다" }),
  ).toBeVisible();
  await expect(page.getByText("external-untrusted-detail")).toHaveCount(0);
  await expect(page).toHaveURL(/\/billing\/card\/result$/);
});

test("토스 등록창을 취소하면 등록 없이 카드 화면으로 돌아갈 수 있다", async ({ page }) => {
  await page.goto("/billing/card/result?code=PAY_PROCESS_CANCELED");
  await expect(page.getByText(/카드 등록이 완료되지 않았습니다/)).toBeVisible();
  await page.getByRole("link", { name: "카드 등록으로 돌아가기" }).click();
  await expect(page).toHaveURL(/\/billing\/card$/);
  await expect(page.getByText("등록된 카드가 없습니다.")).toBeVisible();
});

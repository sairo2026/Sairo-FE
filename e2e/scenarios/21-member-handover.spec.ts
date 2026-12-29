import { expect, test } from "@playwright/test";
import { useMockOfficeRole } from "../support/app";
import { fixMockClock } from "../support/scenario";

test("대표는 업무를 넘긴 뒤 구성원의 접근을 정지할 수 있다", async ({ page }) => {
  await fixMockClock(page);
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/members/2");
  await page.getByLabel(/받을 사람/).selectOption({ label: "김대표" });
  await page.getByRole("button", { name: "업무 넘기기" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "넘기기" }).click();
  await expect(
    page.getByText(/김대표님에게 진행 고객 4건, 매물 7건, 업무 2건을 넘겼습니다/),
  ).toBeVisible();
  await expect(page.getByText(/바로 2단계로 진행할 수 있습니다/)).toBeVisible();
  await expect(page.getByRole("button", { name: "접근 정지" })).toBeVisible();
});

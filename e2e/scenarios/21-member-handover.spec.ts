import { expect, test } from "@playwright/test";
import { useMockOfficeRole } from "../support/app";
import { fixMockClock } from "../support/scenario";

test("대표는 업무를 넘긴 뒤 구성원의 접근을 정지한다", async ({ page }) => {
  await fixMockClock(page);
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/members/2");
  await page.getByLabel(/받을 사람/).selectOption({ label: "김대표" });
  await page.getByRole("button", { name: "업무 넘기기" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "넘기기" }).click();
  await expect(
    page.getByText(/김대표님에게 진행 고객 4건, 매물 7건, 업무 1건을 넘겼습니다/),
  ).toBeVisible();
  await expect(page.getByText(/바로 2단계로 진행할 수 있습니다/)).toBeVisible();

  await page.getByRole("button", { name: "접근 정지" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("사유").fill("휴직");
  await dialog.getByRole("button", { name: "정지", exact: true }).click();
  await expect(page.getByText("접근을 정지했습니다.")).toBeVisible();
  await expect(page.getByRole("button", { name: "정지 해제" })).toBeVisible();
  await expect(page.getByRole("button", { name: "접근 정지" })).toHaveCount(0);
  await expect(page.getByText("1단계. 업무 인계")).toHaveCount(0);
});

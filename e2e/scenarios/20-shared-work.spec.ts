import { expect, test } from "@playwright/test";
import { useMockWorkSharing } from "../support/app";
import { fixMockClock } from "../support/scenario";

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
});

test("참여자는 공유 업무를 맡았다가 반납한다", async ({ page }) => {
  await useMockWorkSharing(page, "AGENT");
  await page.goto("/tasks");
  await page.getByRole("button", { name: "공유 업무", exact: true }).click();
  await page.getByRole("button", { name: "업무 현장 사진 다시 찍기 내가 맡기" }).click();
  await expect(page.getByText("'현장 사진 다시 찍기' 업무를 맡았습니다.")).toBeVisible();
  await page.getByRole("button", { name: "업무 현장 사진 다시 찍기 반납" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "반납" }).click();
  await expect(page.getByText(/업무를 반납했습니다/)).toBeVisible();
});

test("대표는 업무 현황에서 직원의 업무 목록으로 들어간다", async ({ page }) => {
  await useMockWorkSharing(page, "OWNER");
  await page.goto("/work-status");
  await page.getByRole("link", { name: "이중개님의 미완료 업무 1건 보기" }).click();
  await expect(page).toHaveURL(/\/tasks\?assignee=2$/);
  await expect(page.getByText("방문 안내 문자 확인")).toBeVisible();
});

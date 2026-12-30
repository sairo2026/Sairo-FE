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

test("기능이 없는 서버에서는 지금 화면 그대로다", async ({ page }) => {
  await useMockWorkFeatures(page, null);
  await page.goto("/tasks");
  await settle(page);
  await expect(page.getByRole("link", { name: "맡을 사람을 기다리는 업무" })).toHaveCount(0);
  await page.goto("/members/2");
  await settle(page);
  await expect(page.getByRole("link", { name: "업무 골라 넘기기" })).toHaveCount(0);
  for (const path of ["/tasks/open", "/members/delegations", "/members/2/transfer"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "페이지를 찾을 수 없습니다" })).toBeVisible();
  }
});

for (const width of [390, 1440]) {
  test(`${width}px에서 올린 업무를 맡았다가 다시 올린다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockWorkFeatures(page, ["openTasks"]);
    await page.goto("/tasks");
    await expect(page.getByText("맡을 사람을 기다리는 중")).toBeVisible();
    await page.getByRole("link", { name: "맡을 사람을 기다리는 업무" }).click();
    await expect(page).toHaveURL(/\/tasks\/open$/);
    await expectNoOverflow(page);
    await page.getByRole("button", { name: "열쇠 받아 오기 내가 맡기" }).click();
    await expect(page.getByText(/'열쇠 받아 오기' 업무를 맡았습니다/)).toBeVisible();
    await page.getByRole("link", { name: "업무 목록", exact: true }).click();
    await page.getByRole("button", { name: "업무 열쇠 받아 오기 다시 올리기" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "다시 올리기" }).click();
    await expect(page.getByText(/'열쇠 받아 오기' 업무를 다시 올렸습니다/)).toBeVisible();
    await expectNoOverflow(page);
  });

  test(`${width}px에서 고른 업무를 휴가 동안 맡겼다가 돌려받는다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockWorkFeatures(page, ["handoverPreview"]);
    await page.goto("/members/2");
    await page.getByRole("link", { name: "업무 골라 넘기기" }).click();
    await page.getByLabel("박법인").check({ force: true });
    await page.getByLabel("받을 사람", { exact: true }).selectOption({ label: "김대표" });
    await page.getByLabel("휴가 동안 맡기기").check({ force: true });
    await page.getByLabel(/돌려받을 날/).fill("2026-11-20");
    await expectNoOverflow(page);
    await page.getByRole("button", { name: "고른 업무 맡기기" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "맡기기" }).click();
    await expect(page.getByText(/김대표님에게 1건을 맡겼습니다/)).toBeVisible();
    await page.getByRole("link", { name: "휴가 위임 보기" }).click();
    await expect(page).toHaveURL(/\/members\/delegations$/);
    await expect(page.getByText("모두 1건 가운데 1건이 남아 있습니다.")).toBeVisible();
    await expectNoOverflow(page);
    await page.getByRole("button", { name: "이중개님 → 김대표님 돌려받기" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "돌려받기" }).click();
    await expect(page.getByText("1건을 돌려받았습니다.")).toBeVisible();
    await expect(page.getByText("맡긴 업무가 없습니다")).toBeVisible();
  });
}

import { expect, test, type Page } from "@playwright/test";
import { settle, useMockOfficeRole, useMockVisitExtra } from "../support/app";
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

test("기능이 없는 서버에서는 조율·계약·허용 화면에 새 영역이 보이지 않는다", async ({ page }) => {
  await page.goto("/coordinations/801");
  await settle(page);
  await expect(page.getByRole("heading", { name: "방문 연락 기록" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "전화로 조율" })).toHaveCount(0);
  await page.goto("/contracts/9101/followups");
  await settle(page);
  await expect(page.getByRole("heading", { name: "계약 일정" })).toHaveCount(0);
  await page.goto("/granted-properties");
  await settle(page);
  await expect(page.getByRole("heading", { name: "받은 공동중개 제안" })).toHaveCount(0);
});

for (const width of [390, 1440]) {
  test(`${width}px에서 승인자와 전화로 정한 시간으로 방문을 확정한다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockVisitExtra(page, ["staff"]);
    await page.goto("/coordinations/801");
    await page.getByRole("button", { name: "국민대 앞 아파트 전화로 확정" }).click();
    const dialog = page.getByRole("dialog", { name: "전화로 방문 확정하기" });
    await dialog.getByLabel("방문 날짜").fill("2026-11-12");
    await dialog.getByLabel("시작 시각").fill("11:00");
    await dialog
      .getByRole("group", { name: "승인자 동의 방법" })
      .getByText("전화", { exact: true })
      .click();
    await dialog.getByRole("button", { name: "승인자 동의 시각을 지금으로 입력" }).click();
    await expectNoOverflow(page);
    await dialog.getByRole("button", { name: "방문 확정" }).click();
    await expect(page.getByText(/국민대 앞 아파트 방문을 .*확정했습니다/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "국민대 앞 아파트 전화로 시간 바꾸기" }),
    ).toBeVisible();
    await expectNoOverflow(page);
  });

  test(`${width}px에서 받은 공동중개 제안을 수락하고 매물 정보를 본다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockVisitExtra(page, ["cobrokerage"]);
    await page.goto("/granted-properties");
    await page.getByRole("button", { name: "정릉부동산 제안 수락" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "수락", exact: true }).click();
    await page.getByRole("button", { name: "정릉부동산 매물 정보 보기" }).click();
    await expect(page.getByRole("dialog").getByText(/850,000,000원/)).toBeVisible();
    await expectNoOverflow(page);
  });

  test(`${width}px에서 계약 일정과 서로 다른 잔금일 안내를 본다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockVisitExtra(page, ["followup"]);
    await page.goto("/contracts/9101/followups");
    await expect(page.getByRole("list", { name: "계약 일정 목록" })).toContainText("중도금 1회차");
    await expect(page.getByText(/대금 예정표의 잔금일이 다릅니다/)).toBeVisible();
    await expectNoOverflow(page);
  });
}

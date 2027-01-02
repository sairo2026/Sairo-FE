import { expect, test, type Page } from "@playwright/test";
import { settle, useMockOfficeRole, useMockWorkFeatures } from "../support/app";
import { fixMockClock } from "../support/scenario";

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
  await useMockOfficeRole(page, "OWNER");
});

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

test("추가 기능이 없는 서버에서는 기존 내보내기 화면만 보인다", async ({ page }) => {
  await useMockWorkFeatures(page, null);
  await page.goto("/exports");
  await settle(page);
  await expect(page.getByRole("button", { name: "내보내기 만들기" })).toBeVisible();
  await page.getByRole("radio", { name: "표 선택" }).check({ force: true });
  await expect(page.getByRole("heading", { name: "내보내기 현황" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "정기 내보내기" })).toHaveCount(0);
  await expect(page.getByLabel("시작일")).toHaveCount(0);
});

for (const width of [390, 1440]) {
  test(`${width}px에서 기간을 정해 내보내고 취소한 뒤 다시 만든다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/exports");
    await expect(page.getByRole("heading", { name: "내보내기 현황" })).toBeVisible();
    await page.getByRole("radio", { name: "표 선택" }).check({ force: true });
    await page.getByRole("checkbox", { name: "고객", exact: true }).check({ force: true });
    await page.getByRole("button", { name: "지난달" }).click();
    await expect(page.getByLabel("시작일")).toHaveValue("2026-10-01");
    await expect(page.getByLabel("종료일")).toHaveValue("2026-10-31");
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByRole("button", { name: "내보내기 만들기" }).click();
    await page.getByRole("button", { name: "만들기 취소" }).click();
    await expect(page.getByText(/내보내기를 취소했습니다/)).toBeVisible();
    await page.getByRole("button", { name: "같은 조건으로 다시 만들기" }).click();
    await expect(page.getByRole("button", { name: "파일 내려받기" })).toBeVisible({
      timeout: 20_000,
    });
    await page.getByRole("button", { name: "처리 기록 보기" }).click();
    await expect(page.getByRole("list", { name: "처리 기록" })).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    expect(new URL(page.url()).search).toBe("");
  });
}

for (const width of [390, 1440]) {
  test(`${width}px에서 정기 내보내기를 예약하고 멈춘다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/exports");
    const panel = page.getByRole("region", { name: "정기 내보내기" });
    await expect(panel.getByText("예약하지 않음")).toBeVisible();
    await panel.getByRole("button", { name: "정기 내보내기 예약" }).click();
    await panel.getByRole("checkbox", { name: "고객", exact: true }).check({ force: true });
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await panel.getByRole("button", { name: "예약 저장" }).click();
    await expect(panel.getByText("정기 내보내기를 예약했습니다.")).toBeVisible();
    await expect(panel.getByText("켜짐 · 매달 1일")).toBeVisible();
    await panel.getByRole("button", { name: "예약 멈추기" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "예약 멈추기" }).click();
    await expect(panel.getByText("대표가 멈췄습니다.")).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });
}

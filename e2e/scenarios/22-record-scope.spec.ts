import { expect, test, type Page } from "@playwright/test";
import { settle, useMockOfficeRole, useMockRecordScope, useMockWorkFeatures } from "../support/app";
import { fixMockClock } from "../support/scenario";

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
});

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

test("기능이 꺼진 서버에서는 업무 범위 화면과 안내가 보이지 않는다", async ({ page }) => {
  await useMockOfficeRole(page, "OWNER");
  await useMockWorkFeatures(page, ["quickRecords"]);
  await page.goto("/office");
  await settle(page);
  await expect(page.getByRole("link", { name: "사무소 종료" })).toBeVisible();
  await expect(page.getByRole("link", { name: "직원 업무 범위" })).toHaveCount(0);
  await page.goto("/office/record-scope");
  await expect(page.getByRole("heading", { name: "페이지를 찾을 수 없습니다" })).toBeVisible();
  await page.goto("/customers/merge?primary=301&merged=302");
  await expect(page.getByRole("heading", { name: "고객 병합" })).toBeVisible();
  await settle(page);
  await expect(page.getByText(/공동 담당자는 고객 A로 옮겨지지 않습니다/)).toHaveCount(0);
});

test("중개보조원은 업무 범위 화면을 열 수 없다", async ({ page }) => {
  await useMockOfficeRole(page, "DEPUTY");
  await useMockWorkFeatures(page, ["recordScope"]);
  await page.goto("/office/record-scope");
  await expect(page.getByRole("heading", { name: "접근 권한이 없습니다" })).toBeVisible();
});

for (const width of [390, 1440]) {
  test(`${width}px에서 대표가 범위별로 달라지는 점과 병합 안내를 본다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockOfficeRole(page, "OWNER");
    await useMockWorkFeatures(page, ["recordScope"]);
    await page.goto("/office");
    await page.getByRole("link", { name: "직원 업무 범위" }).click();
    await expect(page.getByRole("heading", { name: "직원 업무 범위" })).toBeVisible();
    await expect(page.getByText(/여기서 범위를 골라도 저장되지 않으며/)).toBeVisible();
    await expect(
      page.getByText("직원은 월말결산을 볼 수 없습니다.", { exact: true }),
    ).toBeVisible();
    await page.getByText("사무소 전체", { exact: true }).click();
    await expect(page.getByText("직원도 월말결산을 봅니다.", { exact: true })).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    await page.goto("/customers/merge?primary=301&merged=302");
    await expect(page.getByText(/공동 담당자는 고객 A로 옮겨지지 않습니다/)).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });

  test(`${width}px에서 범위를 좁힌 사무소의 중개사는 권한만큼만 고친다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockOfficeRole(page, "AGENT");
    await useMockWorkFeatures(page, ["recordScope"]);
    await useMockRecordScope(page, "view");

    await page.goto("/customers/302");
    await expect(page.getByText(/공유받은 기록이라 보기만 할 수 있습니다/)).toBeVisible();
    await expect(page.getByRole("link", { name: "수정", exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "데이터 관리" })).toHaveCount(0);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    await page.goto("/customers/302/edit");
    await expect(page.getByRole("link", { name: "상세로 돌아가기" })).toBeVisible();
    await expect(page.getByRole("button", { name: "저장", exact: true })).toHaveCount(0);

    await page.goto("/customers/301");
    await settle(page);
    await expect(page.getByRole("link", { name: "수정", exact: true })).toBeVisible();
    await page.getByRole("tab", { name: "관련 매물" }).click();
    await expect(page.getByText("권한 없는 매물").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "권한 없는 매물" })).toHaveCount(0);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

    await page.goto("/exports");
    await expect(
      page.getByText(/지금은 사무소가 정한 업무 범위에서 쓸 수 없는 기능입니다/),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "내보내기 만들기" })).toHaveCount(0);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });
}

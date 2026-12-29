import { expect, test, type Page } from "@playwright/test";
import { settle, useMockOfficeRole } from "./support/app";
import { fixMockClock } from "./support/scenario";

const WIDTHS = [390, 320] as const;

function bottomMenu(page: Page) {
  return page.getByRole("navigation", { name: "하단 메뉴" });
}

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
});

for (const width of WIDTHS) {
  test(`${width}px: 대표는 하단 탭으로 이동하고 관리 메뉴는 더보기에서 펼쳐 연다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 740 });
    await useMockOfficeRole(page, "OWNER");
    await page.goto("/home");
    await settle(page);
    const menu = bottomMenu(page);
    await expect(menu.getByRole("link")).toHaveText(["홈", "매물", "고객", "방문"]);
    await expect(menu.getByRole("link", { name: "홈" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("navigation", { name: "주요 메뉴" })).toBeHidden();

    await menu.getByRole("link", { name: "매물" }).click();
    await expect(page).toHaveURL(/\/properties$/);
    await expect(menu.getByRole("link", { name: "매물" })).toHaveAttribute("aria-current", "page");

    await menu.getByRole("button", { name: /더보기/ }).click();
    const sheet = page.getByRole("dialog", { name: "더보기" });
    await expect(sheet.getByRole("link", { name: "계약 관리" })).toBeVisible();
    await expect(sheet.getByRole("link", { name: "월말결산" })).toBeHidden();
    await sheet.getByText("관리 메뉴", { exact: true }).click();
    await sheet.getByRole("link", { name: "월말결산" }).click();
    await expect(page).toHaveURL(/\/settlements$/);
    await expect(sheet).toBeHidden();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test("중개보조원은 업무를 하단에서 열고, 접힌 화면도 주소로는 권한대로 열린다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await useMockOfficeRole(page, "DEPUTY");
  await page.goto("/members");
  await settle(page);
  await expect(bottomMenu(page).getByRole("link")).toHaveText(["홈", "업무", "방문"]);
  await expect(page.getByRole("navigation", { name: "사무소 관리 탭" })).toBeVisible();
  await page.goto("/settlements");
  await expect(page.getByRole("heading", { name: "접근 권한이 없습니다" })).toBeVisible();
});

test("입력 중 키보드가 올라오면 하단 탭이 사라지고 입력란이 보인다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/properties/new");
  await settle(page);
  const name = page.getByRole("textbox", { name: /^매물명/ });
  await name.focus();
  await expect(bottomMenu(page)).toBeVisible();
  // 앱과 일부 브라우저는 키보드 높이만큼 웹 화면을 줄인다.
  await page.setViewportSize({ width: 390, height: 420 });
  await expect(bottomMenu(page)).toBeHidden();
  await name.scrollIntoViewIfNeeded();
  await expect(name).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 390, height: 740 });
  await expect(bottomMenu(page)).toBeVisible();
});

test("화면 끝의 내용이 하단 탭에 가려지지 않고 넓은 화면에는 하단 탭이 없다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/coordinations");
  await settle(page);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const contentBottom = await page
    .locator('nav[aria-label$="페이지 이동"]')
    .evaluate((element) => element.getBoundingClientRect().bottom);
  const barTop = await bottomMenu(page).evaluate((element) => element.getBoundingClientRect().top);
  expect(contentBottom).toBeLessThanOrEqual(barTop);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(bottomMenu(page)).toBeHidden();
  await expect(page.getByRole("navigation", { name: "주요 메뉴" })).toBeVisible();
});

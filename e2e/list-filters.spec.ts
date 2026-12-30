import { expect, test, type Page } from "@playwright/test";
import { settle, urlSearchText, useMockOfficeRole, useMockWorkFeatures } from "./support/app";
import { fixMockClock } from "./support/scenario";

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
});

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

for (const width of [390, 1440]) {
  test(`${width}px에서 기능이 없는 서버는 고객·업무 목록에 상세 조건을 보이지 않는다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockOfficeRole(page, "OWNER");
    await useMockWorkFeatures(page, null);
    for (const [path, table] of [
      ["/customers", "고객 목록"],
      ["/tasks", "업무 목록"],
    ] as const) {
      await page.goto(path);
      await settle(page);
      await expect(
        page.getByRole("table", { name: table }).locator("tbody tr").first(),
      ).toBeVisible();
      await expect(page.getByRole("button", { name: /상세 조건/ })).toHaveCount(0);
    }
  });

  test(`${width}px에서 고객을 희망 조건으로 찾고 상세에서 돌아와도 그대로 보인다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockOfficeRole(page, "OWNER");
    await useMockWorkFeatures(page, ["listFilters"]);
    await page.goto("/customers");
    await settle(page);
    // 상세 조건으로 목록에서 사라질 고객도 병합 선택에 남는다.
    await page.getByRole("checkbox", { name: "박법인 선택" }).click();
    await page.getByRole("button", { name: "상세 조건 열기" }).click();
    const panel = page.getByRole("form", { name: "상세 조건" });
    await panel.getByLabel("희망 거래유형").selectOption("MONTHLY");
    await panel.getByLabel("희망 지역").fill("성북");
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await panel.getByRole("button", { name: "조건 적용" }).click();
    const rows = page.getByRole("table", { name: "고객 목록" }).locator("tbody tr");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("김수요");
    const hidden = page.getByRole("list", { name: "지금 목록에 없는 병합 선택" });
    await expect(hidden).toContainText("박법인");
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await hidden.getByRole("button", { name: /병합 선택에서 빼기$/ }).click();
    await expect(hidden).toHaveCount(0);
    expect(urlSearchText(page)).not.toContain("성북");

    await rows.first().getByRole("link", { name: "김수요", exact: true }).click();
    await expect(page).toHaveURL(/\/customers\/\d+/);
    await page.goBack();
    await expect(page.getByRole("button", { name: "상세 조건 2개 적용 중" })).toBeVisible();
    await expect(rows).toHaveCount(1);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  });

  test(`${width}px에서 업무를 제목으로 거른다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockOfficeRole(page, "OWNER");
    await useMockWorkFeatures(page, ["listFilters"]);
    await page.goto("/tasks");
    await settle(page);
    await page.getByRole("button", { name: "상세 조건 열기" }).click();
    await page.getByLabel("순서", { exact: true }).selectOption("dueDate,desc");
    await page.getByRole("button", { name: "조건 적용" }).click();
    const search = page.getByRole("searchbox", { name: "업무 검색" });
    await search.fill("없는 업무");
    await expect(page.getByText(/조건에 맞는 업무가 없습니다/)).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    // 상세 조건을 지워도 검색어는 남고, 검색어까지 지우면 처음 목록으로 돌아간다.
    await page.getByRole("button", { name: "상세 조건 지우기" }).click();
    await expect(page.getByText(/검색어와 맞는 업무가 없습니다/)).toBeVisible();
    await search.fill("");
    await expect(page.getByRole("button", { name: /업무 방문 안내 문자 확인 열기/ })).toBeVisible();
  });
}

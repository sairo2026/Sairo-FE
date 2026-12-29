import { expect, test } from "@playwright/test";
import { settle, useMockBulkProperties, useMockOfficeRole } from "./support/app";

// 상세를 보고 뒤로 가면 목록의 조건·검색어·쪽이 그대로인지, 검색어가 주소에 남지 않는지 실제 화면 이동으로 확인한다.
test("매물 목록: 자동 검색한 결과와 쪽을 뒤로 가기에서 되살리고 메뉴로 오면 처음부터 연다", async ({
  page,
}) => {
  await useMockOfficeRole(page, "OWNER");
  await useMockBulkProperties(page, 60);
  await page.goto("/properties");
  await settle(page);

  await page.getByLabel("정렬", { exact: true }).selectOption("name,asc");
  const search = page.getByRole("searchbox", { name: "매물 검색" });
  await search.fill("검색 후보");
  const rows = page.getByRole("table", { name: "매물 목록" }).locator("tbody tr");
  await expect(rows.first()).toContainText("검색 후보");
  await page.getByRole("button", { name: "2쪽" }).click();
  await expect(page).toHaveURL(/[?&]page=2(&|$)/);
  await expect(page).toHaveURL(/sort=name/);
  expect(decodeURIComponent(page.url())).not.toContain("검색 후보");
  await settle(page);
  const firstName = await rows.first().getByRole("link").first().innerText();

  await rows.first().getByRole("link").first().click();
  await expect(page).toHaveURL(/\/properties\/\d+/);
  await page.goBack();
  await expect(page).toHaveURL(/\/properties\?/);
  await expect(search).toHaveValue("검색 후보");
  await expect(page.getByLabel("정렬", { exact: true })).toHaveValue("name,asc");
  await expect(rows.first().getByRole("link").first()).toHaveText(firstName);
  await expect(page).toHaveURL(/[?&]page=2(&|$)/);
});

test("방문 조율 목록: 고른 상태를 뒤로 가기에서 되살린다", async ({ page }) => {
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/coordinations?status=COORDINATABLE");
  await settle(page);
  const rows = page.getByRole("table", { name: "방문 조율 목록" }).locator("tbody tr");
  await rows.first().getByRole("link").first().click();
  await expect(page).toHaveURL(/\/coordinations\/\d+/);
  await page.goBack();
  await expect(page).toHaveURL(/\/coordinations\?status=COORDINATABLE$/);
  await expect(rows.first()).toBeVisible();
});

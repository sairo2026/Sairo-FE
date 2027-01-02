import { expect, test, type Page } from "@playwright/test";
import { settle, urlSearchText, useMockBulkProperties, useMockOfficeRole } from "./support/app";
import { callMockApi, fixMockClock } from "./support/scenario";

function listMenu(page: Page, desktop: string, mobile: string) {
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("시험 화면 크기를 확인할 수 없습니다.");
  const narrow = viewport.width < 1024;
  return page
    .getByRole("navigation", { name: narrow ? "하단 메뉴" : "주요 메뉴" })
    .getByRole("link", { name: narrow ? mobile : desktop, exact: true });
}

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
  expect(urlSearchText(page)).not.toContain("검색 후보");
  const total = page.getByText(/^총 [\d,]+건$/);
  await expect(total).toHaveText("총 60건");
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

  // 메뉴로 다시 들어오면 검색어·정렬·쪽이 모두 처음 상태이고, 검색에 걸리지 않던 매물까지 센다.
  await listMenu(page, "매물 관리", "매물").click();
  await expect(page).toHaveURL(/\/properties$/);
  await expect(search).toHaveValue("");
  await expect(page.getByLabel("정렬", { exact: true })).toHaveValue("");
  await expect(page.getByRole("button", { name: "1쪽", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(total).toBeVisible();
  await expect(total).not.toHaveText("총 60건");
});

test("매물 목록: 새로고침하면 조건이 남고, 다른 계정이 남긴 방문 기록이면 처음 상태로 연다", async ({
  page,
}) => {
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/properties");
  await settle(page);
  const sort = page.getByLabel("정렬", { exact: true });
  await sort.selectOption("name,asc");
  await expect(page).toHaveURL(/sort=name/);

  await page.reload();
  await settle(page);
  await expect(sort).toHaveValue("name,asc");
  await expect(page).toHaveURL(/sort=name/);

  // 다른 계정(9999)이 조건을 남긴 뒤 카카오 로그인처럼 화면을 새로 열며 지금 계정으로 바뀐 상태를 만든다.
  const before = await page.evaluate(() => {
    const state = window.history.state as Record<string, unknown>;
    const owner = state.sairoListOwner as { userId: number; officeId: number | null };
    window.history.replaceState(
      { ...state, sairoListOwner: { ...owner, userId: 9_999 } },
      "",
      window.location.href,
    );
    window.localStorage.setItem(
      "sairo:session-principal:member",
      JSON.stringify({ userId: 9_999, officeId: owner.officeId }),
    );
    return owner.userId;
  });
  expect(before).toEqual(expect.any(Number));
  expect(before).not.toBe(9_999);
  await page.reload();
  await settle(page);
  await expect(sort).toHaveValue("");
  await expect(page).toHaveURL(/\/properties$/);
});

test("방문 조율 목록: 고른 상태를 뒤로 가기에서 되살린다", async ({ page }) => {
  await fixMockClock(page);
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/properties");
  await settle(page);
  // 상태가 다른 조율이 함께 있어야 필터가 풀린 것을 알아챈다. 새로고침하면 사라지므로 메뉴로 옮겨 간다.
  const created = await callMockApi(page, "POST", "/api/visit-coordinations", {
    customerId: 303,
    candidatePropertyIds: [501],
    periodStartDate: "2026-11-11",
    periodEndDate: "2026-11-20",
  });
  expect(created.status).toBe(201);
  await listMenu(page, "방문 조율", "방문").click();
  const rows = page.getByRole("table", { name: "방문 조율 목록" }).locator("tbody tr");
  const others = rows.filter({ hasNotText: "조율 가능" });
  await expect(rows).toHaveCount(2);
  await expect(others).toHaveCount(1);

  const filter = page
    .getByRole("group", { name: "상태별 건수" })
    .getByRole("button", { name: /^조율 가능/ });
  await filter.click();
  await expect(page).toHaveURL(/\/coordinations\?status=COORDINATABLE$/);
  await expect(rows).toHaveCount(1);
  await expect(others).toHaveCount(0);

  await rows.first().getByRole("link").first().click();
  await expect(page).toHaveURL(/\/coordinations\/\d+/);
  await page.goBack();
  await expect(page).toHaveURL(/\/coordinations\?status=COORDINATABLE$/);
  await expect(filter).toHaveAttribute("aria-pressed", "true");
  await expect(rows).toHaveCount(1);
  await expect(others).toHaveCount(0);
});

import { expect, test, type Page } from "@playwright/test";
import { settle, useMockOfficeRole, useMockWorkFeatures } from "../support/app";
import { fixMockClock } from "../support/scenario";

const FEATURES = ["recommendationReasons", "matchExclusion"] as const;

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
});

async function expectNoOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const width of [390, 1440]) {
  test(`${width}px에서 기능이 없는 서버의 매물 상세는 지금 모습 그대로다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockOfficeRole(page, "OWNER");
    await useMockWorkFeatures(page, null);
    await page.goto("/properties/501");
    await settle(page);
    await expect(page.getByRole("tab")).toHaveText([
      "기본 정보",
      "거래 제안",
      "소유·점유·이력",
      "사진",
    ]);
    await expectNoOverflow(page);
  });

  test(`${width}px에서 매물에 맞는 고객을 찾아 방문 조율로 잇는다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockOfficeRole(page, "AGENT");
    await useMockWorkFeatures(page, FEATURES);
    await page.goto("/properties/501");
    await page.getByRole("tab", { name: "맞는 고객" }).click();
    const list = page.getByRole("list", { name: "맞는 희망 고객" });
    await expect(list.getByRole("link", { name: "김수요", exact: true })).toBeVisible();
    await expect(list.getByText(/맞는 조건: 거래유형/)).toBeVisible();
    await expectNoOverflow(page);

    await page.getByRole("checkbox", { name: "추천에서 뺀 고객도 보기" }).check();
    await expect(page.getByText(/담당하지 않는 고객을 뺀 기록/)).toBeVisible();
    await expect(list.getByRole("link", { name: "김수요", exact: true })).toBeVisible();
    await expectNoOverflow(page);

    await list.getByRole("link", { name: "김수요 방문 조율 만들기" }).click();
    await expect(page).toHaveURL(/\/coordinations\/new\?propertyId=501&customerId=301$/);
  });

  test(`${width}px에서 고객 쪽에서 뺀 짝은 매물 쪽에서도 빠지고 골라야 보인다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockOfficeRole(page, "OWNER");
    await useMockWorkFeatures(page, FEATURES);
    await page.goto("/customers/301");
    await page.getByRole("tab", { name: "희망조건" }).click();
    await page.getByRole("button", { name: "후보 매물 보기" }).click();
    await page.getByRole("button", { name: "국민대 앞 아파트 추천에서 빼기" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/^빼는 이유/).selectOption("ALREADY_SHOWN");
    await dialog.getByRole("button", { name: "빼기", exact: true }).click();
    await page.getByRole("button", { name: "뺀 후보 보기" }).click();
    // 모의 서버의 기록이 남도록 새로 열지 않고 화면 안의 링크로 옮긴다.
    await page
      .getByRole("list", { name: "뺀 후보" })
      .getByRole("link", { name: "국민대 앞 아파트" })
      .click();
    await page.getByRole("tab", { name: "맞는 고객" }).click();
    await expect(page.getByText("조건에 맞는 고객이 없습니다.")).toBeVisible();
    await page.getByRole("checkbox", { name: "추천에서 뺀 고객도 보기" }).check();
    await expect(page.getByText(/추천에서 뺌 · 이미 안내함/)).toBeVisible();
    await expectNoOverflow(page);
  });
}

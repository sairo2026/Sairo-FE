import { expect, test, type Page } from "@playwright/test";
import { settle, useMockOfficeRole, useMockWorkFeatures } from "../support/app";
import { fixMockClock } from "../support/scenario";

const FEATURES = [
  "customerTimeline",
  "inquiryStatus",
  "recommendationReasons",
  "propertyFieldSearch",
  "contactDetails",
  "matchExclusion",
] as const;

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
});

async function expectNoOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test("기능이 없는 서버에서는 고객 상세가 지금 모습 그대로다", async ({ page }) => {
  await useMockOfficeRole(page, "OWNER");
  await useMockWorkFeatures(page, null);
  await page.goto("/customers/301");
  await settle(page);
  await expect(page.getByRole("tab")).toHaveCount(6);
  await expect(page.getByRole("tab", { name: "이력 모아보기" })).toHaveCount(0);
  await expect(page.getByText("연락 가능 시간")).toHaveCount(0);
});

for (const width of [390, 1440]) {
  test(`${width}px에서 한 고객의 이력과 다음 연락, 문의, 연락 시간을 이어 본다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockOfficeRole(page, "OWNER");
    await useMockWorkFeatures(page, FEATURES);
    await page.goto("/customers/301");

    await test.step("연락 가능 시간을 적는다", async () => {
      await page.getByRole("button", { name: "연락 가능 시간 적기" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "월", exact: true }).click();
      await dialog.getByRole("button", { name: "수", exact: true }).click();
      await dialog.getByRole("button", { name: "시간 넣기" }).click();
      await expectNoOverflow(page);
      await dialog.getByRole("button", { name: "저장", exact: true }).click();
      await expect(page.getByText("월·수 10:00~18:00")).toBeVisible();
    });

    await test.step("이력 모아보기에서 다음 연락일을 정한다", async () => {
      await page.getByRole("tab", { name: "이력 모아보기" }).click();
      await expect(page.getByRole("list", { name: "활동 기록" })).toBeVisible();
      await expectNoOverflow(page);
      await page.getByRole("button", { name: "다음 연락일 정하기" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel(/^연락할 날짜/).fill("2026-11-20");
      await expectNoOverflow(page);
      await dialog.getByRole("button", { name: "저장", exact: true }).click();
      await expect(
        page
          .getByRole("list", { name: "다음 연락과 할 일" })
          .getByText("다음 연락: 김수요", { exact: true }),
      ).toBeVisible();
      await expect(page.getByText("재연락 추가", { exact: true })).toBeVisible();
    });

    await test.step("문의를 추가한다", async () => {
      await page.getByRole("tab", { name: "문의", exact: true }).click();
      await page.getByRole("button", { name: "문의 추가" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel(/^문의 이름/).fill("정릉 월세");
      await dialog.getByLabel(/^진행 상태/).selectOption("CONTACTED");
      await dialog.getByLabel(/^방문 방법/).selectOption("STAFF_ACCOMPANIED");
      await expectNoOverflow(page);
      await dialog.getByRole("button", { name: "저장", exact: true }).click();
      await expect(page.getByRole("heading", { name: "정릉 월세" })).toBeVisible();
      await expectNoOverflow(page);
    });

    await test.step("후보 매물에서 맞는 이유를 본다", async () => {
      await page.getByRole("tab", { name: "희망조건" }).click();
      await page.getByRole("button", { name: "후보 매물 보기" }).click();
      await expect(page.getByText(/맞는 조건: 거래유형/)).toBeVisible();
      await expectNoOverflow(page);
    });

    await test.step("후보를 추천에서 빼고 되돌린다", async () => {
      await page.getByRole("button", { name: "국민대 앞 아파트 추천에서 빼기" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel(/^빼는 이유/).selectOption("ALREADY_SHOWN");
      await expectNoOverflow(page);
      await dialog.getByRole("button", { name: "빼기", exact: true }).click();
      await expect(page.getByText(/맞는 조건: 거래유형/)).toHaveCount(0);
      await page.getByRole("button", { name: "뺀 후보 보기" }).click();
      await expect(page.getByText(/이미 안내함/)).toBeVisible();
      await expectNoOverflow(page);
      await page.getByRole("button", { name: "국민대 앞 아파트 되돌리기" }).click();
      await expect(page.getByText(/맞는 조건: 거래유형/)).toBeVisible();
    });
  });

  test(`${width}px에서 매물명으로 고객을 찾는다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockOfficeRole(page, "OWNER");
    await useMockWorkFeatures(page, FEATURES);
    await page.goto("/customers");
    await page.getByRole("searchbox", { name: "고객 검색" }).fill("국민대 앞");
    await page.getByRole("button", { name: "검색", exact: true }).click();
    const found = page.getByRole("region", { name: "매물명·주소로 찾은 고객" });
    await expect(found.getByRole("link", { name: "김수요", exact: true })).toBeVisible();
    await expectNoOverflow(page);
  });
}

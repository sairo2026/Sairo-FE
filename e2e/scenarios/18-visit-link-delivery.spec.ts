import { expect, test } from "@playwright/test";
import { settle, useMockOfficeRole } from "../support/app";
import { fixMockClock } from "../support/scenario";

// 방문 조율 상세의 링크 전달 구역이 승인자 링크와 고객 링크를 나눠 보여 주고,
// 좁은 화면에서도 가로로 넘치지 않으며 승인자 링크를 바로 발급·복사할 수 있는지 확인한다.
const SHOT_DIR = process.env.LINK_SHOT_DIR;

for (const width of [320, 390, 1280]) {
  test(`링크 전달 구역은 ${width}px 폭에서 승인자와 고객 안내를 나눠 보이고 넘치지 않는다`, async ({
    page,
  }) => {
    await fixMockClock(page);
    await useMockOfficeRole(page, "OWNER");
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/coordinations/801");
    await settle(page);

    const delivery = page.getByRole("region", { name: "링크 전달" });
    await expect(delivery).toBeVisible();
    const approver = delivery.getByRole("region", { name: "승인자에게 보내기" });
    const customer = delivery.getByRole("region", { name: "고객에게 보내기" });
    await expect(approver).toBeVisible();
    await expect(customer).toBeVisible();
    await expect(approver.getByRole("button", { name: "박점유 승인자 링크 발급" })).toBeVisible();
    await expect(approver.getByRole("link", { name: "승인자 지정하러 가기" })).toBeVisible();

    const overflow = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      card: (() => {
        const el = document.querySelector('[aria-labelledby="link-delivery-title"]');
        return el ? el.scrollWidth - el.clientWidth : -1;
      })(),
    }));
    expect(overflow.page, "문서 가로 넘침").toBeLessThanOrEqual(0);
    expect(overflow.card, "링크 전달 구역 가로 넘침").toBeLessThanOrEqual(0);

    // 터치 영역은 너무 작지 않아야 한다.
    for (const target of [
      approver.getByRole("button", { name: "박점유 승인자 링크 발급" }),
      approver.getByRole("link", { name: "승인자 지정하러 가기" }),
      customer.getByRole("link", { name: "고객 링크 발급하러 가기" }),
    ]) {
      const box = await target.boundingBox();
      expect(box?.height ?? 0, "버튼 높이").toBeGreaterThanOrEqual(36);
    }

    if (SHOT_DIR) await delivery.screenshot({ path: `${SHOT_DIR}/delivery-${width}.png` });
  });
}

test("승인자 링크를 발급하면 승인자 전용 안내와 주소가 나오고 고객 링크와 섞이지 않는다", async ({
  page,
}) => {
  await fixMockClock(page);
  await useMockOfficeRole(page, "OWNER");
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/coordinations/801");
  await settle(page);

  await page.getByRole("button", { name: "박점유 승인자 링크 발급" }).click();
  const dialog = page.getByRole("dialog", { name: "승인자 링크 · 박점유" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/고객 링크가 아닙니다/)).toBeVisible();
  const url = await dialog.getByLabel("발급된 링크").inputValue();
  expect(url).toContain("/approver/");
  expect(url).not.toContain("/visit-responses/");
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/approver-dialog-390.png` });
});

test("승인자가 없는 매물의 안내 링크는 해당 매물의 승인자 화면으로 이동한다", async ({ page }) => {
  await fixMockClock(page);
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/coordinations/801");
  await settle(page);
  await page.getByRole("link", { name: "승인자 지정하러 가기" }).click();
  await expect(page).toHaveURL(/\/properties\/502\/access-approvals$/);
});

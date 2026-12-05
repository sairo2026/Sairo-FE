import { expect, test } from "@playwright/test";

test("특별 프로모션 양식은 PC와 모바일에서 1204 카드와 입력 규격을 유지한다", async ({ page }) => {
  await page.goto("/ops/launch-promotion-targets");
  const lookup = page.getByRole("heading", { name: "제안 상태 조회" }).locator("..");
  const identity = page.getByRole("heading", { name: "정식 식별 정보 확인" }).locator("..");

  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });

    for (const card of [lookup, identity]) {
      await expect(card).toHaveCSS("border-radius", "16px");
      await expect(card).toHaveCSS("padding", "24px");
    }

    for (const label of ["제안 번호", "등록 관청", "개설등록번호", "내부 근거 코드"]) {
      const control = page.getByRole("textbox", { name: label, exact: true }).locator("..");
      await expect(control).toHaveCSS("height", "48px");
      await expect(control).toHaveCSS("border-radius", "8px");
      await expect(control.locator("..")).toHaveCSS("row-gap", "8px");
    }

    await expect(page.getByLabel("혜택 유형")).toHaveCSS("height", "48px");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
});

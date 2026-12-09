import { expect, test } from "@playwright/test";

test("특별 프로모션 양식은 PC와 모바일에서 1204 카드와 입력 규격을 유지한다", async ({ page }) => {
  await page.addInitScript(() => {
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, options) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.pathname === "/api/ops/special-promotion-issuance") {
        return Promise.resolve(
          Response.json({ programCode: "SPECIAL_FREE", paused: false, revisions: [] }),
        );
      }
      return realFetch(input, options);
    };
  });
  await page.goto("/ops/launch-promotion-targets");
  const lookup = page.getByRole("heading", { name: "제안 상태 조회" }).locator("..");
  const identity = page.getByRole("heading", { name: "정식 식별 정보 확인" }).locator("..");

  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });

    for (const card of [lookup, identity]) {
      await expect(card).toHaveCSS("border-radius", "16px");
      await expect(card).toHaveCSS("padding", "24px");
    }

    await expect(page.getByText(/정식 사무소 식별 근거를 확인하고/)).toHaveCSS("font-size", "14px");
    await expect(identity.getByRole("heading", { level: 2 })).toHaveCSS("margin-bottom", "4px");
    await expect(identity.getByText(/확인한 사무소 정보와 내부 근거 코드를/)).toHaveCSS(
      "font-size",
      "14px",
    );
    const search = lookup.getByRole("button", { name: "조회", exact: true });
    await expect(search).toHaveCSS("height", "40px");
    await expect(search).toHaveCSS("padding-inline-start", "16px");
    await expect(search).toBeDisabled();
    await expect(lookup.getByText("제안 번호를 입력하면 조회할 수 있습니다.")).toBeVisible();

    const propose = identity.getByRole("button", { name: "특별 대상 제안", exact: true });
    await expect(propose).toHaveCSS("height", "48px");
    await expect(propose).toHaveCSS("padding-inline-start", "16px");

    for (const label of ["제안 번호", "등록 관청", "개설등록번호", "내부 근거 코드"]) {
      const input = page.getByRole("textbox", { name: label, exact: true });
      const control = input.locator("..");
      const field = control.locator("..");
      await expect(control).toHaveCSS("height", "48px");
      await expect(control).toHaveCSS("border-radius", "8px");
      await expect(control).toHaveCSS("padding-inline-start", "16px");
      await expect(field).toHaveCSS("row-gap", "8px");
      await expect(field.locator("label")).toHaveCSS("font-size", "14px");
      await expect(field.locator("label")).toHaveCSS("font-weight", "600");
      await expect(input).toHaveCSS("font-size", "16px");
      await expect(input).toHaveCSS("font-weight", "400");
    }

    const select = page.getByLabel("혜택 유형");
    await expect(select).toHaveCSS("height", "48px");
    await expect(select.locator("..")).toHaveCSS("font-size", "14px");
    await expect(select.locator("..")).toHaveCSS("font-weight", "600");
    await expect(select).toHaveCSS("font-size", "16px");
    await expect(select).toHaveCSS("font-weight", "400");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
});

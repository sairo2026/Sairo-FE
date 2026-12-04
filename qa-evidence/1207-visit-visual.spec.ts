import { expect, test } from "@playwright/test";
import { useMockOfficeRole } from "../support/app";
import { clientNavigate, fixMockClock } from "../support/scenario";
import { confirmBothVisits } from "../support/visit-flow";

test("visually checks nine tiles and the confirmed layout across four supported widths", async ({ page }) => {
  test.setTimeout(180_000);
  await fixMockClock(page);
  await useMockOfficeRole(page, "OWNER");
  await confirmBothVisits(page);
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 940 });
    await clientNavigate(page, "/coordinations");
    const tiles = page.getByRole("group", { name: "상태별 건수" });
    await expect(tiles.getByRole("button")).toHaveCount(9);
    const planned = tiles.getByRole("button", { name: /^방문 예정/ });
    await expect(planned).toBeVisible();
    expect(await planned.evaluate((node) => ({
      width: node.getBoundingClientRect().width,
      height: node.getBoundingClientRect().height,
      background: getComputedStyle(node).backgroundColor,
      color: getComputedStyle(node).color,
    }))).toEqual({ width: 140, height: 88, background: "rgb(236, 253, 243)", color: "rgb(21, 128, 61)" });
    await planned.focus();
    await page.keyboard.press("Enter");
    await expect(planned).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('a[href="/coordinations/801"]').first()).toBeVisible();
    await tiles.screenshot({ path: `qa-captures/tiles-${width}.png`, animations: "disabled" });
    await clientNavigate(page, "/coordinations/801");
    await expect(page.getByRole("heading", { name: "확정된 방문 2건" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "조율 요약" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "지금 할 일" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: `qa-captures/confirmed-${width}.png`, fullPage: true, animations: "disabled" });
  }
});

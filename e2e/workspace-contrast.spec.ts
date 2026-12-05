import { expect, test } from "@playwright/test";
import { settle, useMockOfficeRole } from "./support/app";

test("업무 도움말의 대비를 높이고 공개 화면과 같은 값을 쓴다", async ({ page }) => {
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/home");
  await settle(page);
  const help = page.locator("[data-workspace] .text-muted:visible").first();
  await expect(help).toHaveCSS("color", "rgb(89, 98, 115)");

  await page.goto("/login/email");
  const publicMuted = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--text-muted").trim(),
  );
  expect(publicMuted).toBe("#596273");
});

test("알림 패널을 매물 표 위에 표시하고 닫으면 포커스를 돌려준다", async ({ page }) => {
  const desktop = (page.viewportSize()?.width ?? 0) >= 1024;
  if (desktop) await page.setViewportSize({ width: 1440, height: 1024 });
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/properties");
  const opener = page.getByRole("button", { name: /^알림 열기/ });
  await opener.click();
  const panel = page.getByRole("dialog", { name: "알림", exact: true });
  const allNotifications = panel.getByRole("link", { name: "알림함에서 모두 보기" });
  await expect(allNotifications).toBeVisible();

  if (desktop) {
    await expect(page.locator("table th").first()).toBeAttached();
    const tableHeaders = await panel.evaluate((drawer) => {
      const bounds = drawer.getBoundingClientRect();
      const overlaps = [...document.querySelectorAll("table th")].flatMap((header) => {
        const cell = header.getBoundingClientRect();
        const left = Math.max(bounds.left, cell.left, 0);
        const right = Math.min(bounds.right, cell.right, innerWidth);
        const top = Math.max(bounds.top, cell.top, 0);
        const bottom = Math.min(bounds.bottom, cell.bottom, innerHeight);
        if (left >= right || top >= bottom) return [];
        return [drawer.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))];
      });
      return { overlapCount: overlaps.length, fullyCovered: overlaps.every(Boolean) };
    });
    expect(tableHeaders.overlapCount).toBeGreaterThan(0);
    expect(tableHeaders.fullyCovered).toBe(true);
  }

  await allNotifications.scrollIntoViewIfNeeded();
  expect(
    await allNotifications.evaluate((link) => {
      const rect = link.getBoundingClientRect();
      return link.contains(
        document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2),
      );
    }),
  ).toBe(true);

  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(opener).toBeFocused();
});

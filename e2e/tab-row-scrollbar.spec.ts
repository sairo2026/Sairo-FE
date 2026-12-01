import { expect, test } from "@playwright/test";
import { settle, useMockOfficeRole } from "./support/app";
import { fixMockClock } from "./support/scenario";

// 탭 줄은 가로로만 스크롤된다. 탭을 -mb-px로 끌어내려 선과 겹치던 때는 1px가 넘쳐 세로 스크롤바(▲▼)가 보였다.
// 렌더 결과로만 드러나므로 브라우저에서 넘침 크기를 직접 잰다.
const ROUTES = ["/settlements", "/billing", "/members", "/customers/301", "/notifications"] as const;

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
  await useMockOfficeRole(page, "OWNER");
});

for (const route of ROUTES) {
  test(`${route}: 탭 줄에 세로 스크롤바가 생기지 않는다`, async ({ page }) => {
    await page.goto(route);
    await settle(page);
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll('nav[aria-label$="탭"], [role="tablist"]')].map((row) => ({
        label: row.getAttribute("aria-label") ?? "",
        overflow: row.scrollHeight - row.clientHeight,
        overflowY: getComputedStyle(row).overflowY,
      })),
    );
    expect(rows.length, "탭 줄이 보이지 않습니다").toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.overflow, `${row.label} 세로 넘침`).toBeLessThanOrEqual(0);
    }
  });
}

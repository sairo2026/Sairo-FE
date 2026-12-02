import { expect, test } from "@playwright/test";
import { settle } from "./support/app";
import { fixMockClock } from "./support/scenario";

// 운영 화면은 제목·설명 영역과 첫 내용 사이에 간격이 있어야 한다(사무소 화면과 같은 24px).
// 간격이 없으면 첫 카드가 부제 문장에 붙어 보이므로 브라우저에서 실제 간격을 잰다.
const ROUTES = [
  "/ops/launch",
  "/ops/offices",
  "/ops/billing",
  "/ops/incidents",
  "/ops/company-info",
] as const;

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
});

for (const route of ROUTES) {
  test(`${route}: 제목 영역과 첫 내용 사이에 24px 간격이 있다`, async ({ page }) => {
    await page.goto(route);
    await settle(page);
    const gap = await page.evaluate(() => {
      const header = document.querySelector("main header");
      const first = header?.nextElementSibling?.firstElementChild;
      if (!header || !first) return null;
      return Math.round(first.getBoundingClientRect().top - header.getBoundingClientRect().bottom);
    });
    expect(gap, "제목 영역 또는 첫 내용을 찾지 못했습니다").not.toBeNull();
    expect(gap).toBe(24);
  });
}

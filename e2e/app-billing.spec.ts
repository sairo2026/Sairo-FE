import { expect, test } from "@playwright/test";
import { useMockOfficeRole } from "./support/app";
import { fixMockClock } from "./support/scenario";

for (const platform of ["android", "ios"]) {
  test(`${platform} 앱의 구매 경로 직접 진입도 내역 조회와 지원만 제공한다`, async ({ page }) => {
    await fixMockClock(page);
    await useMockOfficeRole(page, "OWNER");
    await page.addInitScript((os) => {
      if (os === "ios") {
        Object.defineProperty(window, "__SAIRO_APP__", {
          value: { platform: os, version: "1.0.0" },
        });
      } else {
        Object.defineProperty(navigator, "userAgent", {
          value: navigator.userAgent + " SairoApp/1.0.0 (android; shell/1)",
        });
      }
    }, platform);
    const writes: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (
        request.method() !== "GET" &&
        /^(?:\/api)?\/(billing|subscriptions|payments)(?:\/|$)/.test(path)
      )
        writes.push(request.method());
    });
    for (const path of [
      "/billing",
      "/billing/plans",
      "/billing/card-guide",
      "/billing/consent",
      "/billing/card/result",
    ]) {
      await page.goto(path);
      await expect(page.getByText(/앱에서는 구독 상태와 이용 내역/)).toBeVisible();
      await expect(page.getByRole("link", { name: "결제 내역", exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "환불 신청 내역", exact: true })).toBeVisible();
      await expect(
        page.locator(
          'a[href="/billing/plans"],a[href="/billing/consent"],a[href="/billing/card-guide"]',
        ),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: /지금 결제|지금 재결제|다시 구독하기|첫 결제하기/ }),
      ).toHaveCount(0);
    }
    await page.goto("/billing/card");
    await expect(page.getByText("등록된 카드", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /카드 등록|다른 카드로 교체/ })).toHaveCount(0);
    expect(writes).toEqual([]);
  });
}

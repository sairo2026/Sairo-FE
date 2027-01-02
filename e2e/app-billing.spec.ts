import { expect, test } from "@playwright/test";
import { useMockOfficeRole } from "./support/app";
import { fixMockClock } from "./support/scenario";

const PURCHASE_LINKS =
  'a[href="/billing/plans"],a[href="/billing/consent"],a[href="/billing/card-guide"]';
// 이용 중인 대표, 아직 결제하지 않은 대표, 이용료가 밀린 대표는 웹에서 서로 다른 구매 단추를 본다.
const ROLES = ["OWNER", "OWNER_UNPAID", "OWNER_OVERDUE"] as const;
const CASES = ["android", "ios"].flatMap((platform) =>
  ROLES.map((role) => [platform, role] as const),
);

const PURCHASE_BUTTONS = /지금 결제|지금 재결제|다시 구독하기|첫 결제하기/;
// 웹에도 구매 경로가 없는 상태라면 아래 앱 시험은 언제나 통과한다. 두 상태 모두 웹에는 있음을 먼저 확인한다.
for (const role of ["OWNER_UNPAID", "OWNER_OVERDUE"] as const) {
  test(`웹의 ${role}에게는 구매 경로가 보인다`, async ({ page }) => {
    await fixMockClock(page);
    await useMockOfficeRole(page, role);
    await page.goto("/billing");
    await expect(
      page
        .locator(PURCHASE_LINKS)
        .or(page.getByRole("button", { name: PURCHASE_BUTTONS }))
        .first(),
    ).toBeVisible();
  });
}

for (const [platform, role] of CASES) {
  test(`${platform} 앱의 ${role}는 구매 경로로 바로 들어와도 내역 조회와 지원만 본다`, async ({
    page,
  }) => {
    await fixMockClock(page);
    await useMockOfficeRole(page, role);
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
      await expect(page.locator(PURCHASE_LINKS)).toHaveCount(0);
      await expect(page.getByRole("button", { name: PURCHASE_BUTTONS })).toHaveCount(0);
    }
    await page.goto("/billing/card");
    await expect(page.getByText("등록된 카드", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /카드 등록|다른 카드로 교체/ })).toHaveCount(0);
    expect(writes).toEqual([]);
  });
}

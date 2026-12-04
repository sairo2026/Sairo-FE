import { expect, test } from "@playwright/test";
import { fixMockClock } from "../support/scenario";

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
  await page.setViewportSize({ width: 1440, height: 1024 });
});

test("captures the selected failed job without executing a billing retry", async ({ page }) => {
  await page.goto("/ops/billing/invoices/2");
  await page.getByRole("button", { name: "실행 108 다시 실행" }).click();
  const dialog = page.getByRole("dialog", { name: "실패한 결제 작업을 다시 실행하시겠습니까?" });
  await expect(dialog.getByText(/이미 성공한 결제는 다시 청구하지 않습니다/)).toBeVisible();
  await page.screenshot({ path: "qa-captures/1350-actual-retry-dialog.png" });
  await dialog.getByRole("button", { name: "취소", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test("captures and recovers a reconciliation run history 503", async ({ page }) => {
  await page.addInitScript(() => {
    const appFetch = window.fetch;
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
      if (
        url.origin === location.origin &&
        url.pathname === "/api/ops/system-jobs" &&
        !sessionStorage.getItem("qa-reconciliation-recovered")
      ) {
        return Promise.resolve(Response.json({ code: "SERVICE_UNAVAILABLE" }, { status: 503 }));
      }
      return appFetch(input, init);
    };
  });
  await page.goto("/ops/billing/reconciliation");
  const retry = page.getByRole("button", { name: "실행 이력 다시 시도" });
  await expect(retry).toBeVisible();
  await page.screenshot({ path: "qa-captures/1381-actual-execution-history-error.png" });
  await page.evaluate(() => sessionStorage.setItem("qa-reconciliation-recovered", "1"));
  await retry.click();
  await expect(page.locator("dl").filter({ hasText: "대사 영업일" })).toContainText("109");
  await expect(retry).toHaveCount(0);
});

test("captures the price notice empty filter and cancel-only confirmation", async ({ page }) => {
  await page.goto("/ops/price-changes");
  const filter = page.getByRole("search", { name: "가격 변경 안내 조회" });
  await filter.getByLabel("사무소 ID", { exact: true }).fill("99999");
  await filter.getByRole("button", { name: "조회", exact: true }).click();
  await expect(page.getByText("조건에 맞는 가격 변경 안내가 없습니다.")).toBeVisible();
  await page.screenshot({ path: "qa-captures/1395-actual-price-filter-empty.png", fullPage: true });
  await filter.getByRole("button", { name: "초기화", exact: true }).click();
  const versions = page.getByLabel("새 가격 버전");
  const later = versions.getByRole("option", { name: /2027-01-STD/ });
  await expect(later).toHaveCount(1);
  await versions.selectOption({ label: (await later.textContent()) ?? "" });
  await page.getByRole("button", { name: "안내 생성", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "가격 변경 안내 생성" });
  await expect(dialog.getByRole("button", { name: "안내 생성" })).toBeVisible();
  await page.screenshot({ path: "qa-captures/1396-actual-price-confirmation.png" });
  await dialog.getByRole("button", { name: "취소", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test("captures agreement filters without changing any registered agreement", async ({ page }) => {
  await page.goto("/ops/start-customer-agreements");
  const filter = page.getByRole("search", { name: "시작 고객 합의 조회" });
  const table = page.getByRole("table", { name: "시작 고객 합의 목록" });
  await filter.getByLabel("상태", { exact: true }).selectOption("REGISTERED");
  await filter.getByRole("button", { name: "조회", exact: true }).click();
  await expect(table.getByRole("cell", { name: "등록됨", exact: true }).first()).toBeVisible();
  await expect(table.getByRole("cell", { name: "승인됨", exact: true })).toHaveCount(0);
  await page.screenshot({ path: "qa-captures/1406-actual-registered-filter.png", fullPage: true });
  await filter.getByLabel("사무소 ID", { exact: true }).fill("99999");
  await filter.getByRole("button", { name: "조회", exact: true }).click();
  await expect(table.getByText(/시작 고객 합의가 없습니다/)).toBeVisible();
  await page.screenshot({ path: "qa-captures/1409-actual-agreement-empty.png", fullPage: true });
});

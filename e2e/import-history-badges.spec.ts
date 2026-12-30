import { expect, test } from "@playwright/test";
import { settle, useMockOfficeRole } from "./support/app";

const LABELS = ["업로드됨", "실행 중", "실패", "완료", "일부 실패"];

test("가져오기 이력의 상태 배지는 상태와 화면 폭이 달라도 실제 높이가 같다", async ({ page }) => {
  await useMockOfficeRole(page, "OWNER");
  await page.addInitScript(() => {
    const item = (batchId: number, status: string, succeeded: number | null, failed: number) => ({
      batchId,
      fileName: `합성-이력-${batchId}.csv`,
      targetType: "CUSTOMER",
      status,
      rowCount: 30,
      succeededCount: succeeded,
      failedCount: succeeded === null ? null : failed,
      skippedDuplicateCount: null,
      createdAt: "2026-12-29T10:00:00+09:00",
      executedAt: null,
      cancellableUntil: null,
      supportRequestId: null,
      supportRequestStatus: null,
      eligibleForSupport: false,
      officeId: 12,
      updatedAt: "2026-12-29T10:00:00+09:00",
      version: 1,
    });
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      if (url.pathname !== "/api/import-batches" || method.toUpperCase() !== "GET") {
        return original(input, init);
      }
      return Response.json({
        remainingThisMonth: 3,
        items: [
          item(1, "UPLOADED", null, 0),
          item(2, "EXECUTING", null, 0),
          item(3, "FAILED", 1, 29),
          item(4, "COMPLETED", 30, 0),
          item(5, "COMPLETED", 28, 2),
        ],
      });
    };
  });
  await page.goto("/import");
  await settle(page);
  const badges = page
    .getByRole("region", { name: "가져오기 이력", exact: true })
    .locator("[data-status-group]")
    .filter({ visible: true });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(badges).toHaveText(LABELS);
    const heights = await badges.evaluateAll((items) =>
      items.map((element) => Math.round(element.getBoundingClientRect().height)),
    );
    expect(new Set(heights).size, `${width}px 배지 높이: ${heights.join(", ")}`).toBe(1);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${width}px 가로 넘침`).toBeLessThanOrEqual(0);
  }
});

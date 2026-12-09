import { randomUUID } from "node:crypto";
import { reviewedPropertyBatchCsv } from "../src/features/migration/model/scan-intake";
import { pageApi } from "./support/flows";
import { ensureWorld, loginAs } from "./support/journey-world";
import { expect, test } from "./support/test";

test("한 사무소에서 정형 매물 1만 행 두 묶음을 차례로 저장하고 2만 행을 확인한다", async ({
  browser,
  request,
}) => {
  test.setTimeout(420_000);
  const world = await ensureWorld(browser, request);
  const { page, context } = await loginAs(browser, world.a.owner.email);
  const batchSize = 10_000;
  const prefix = `합성분할-${randomUUID().slice(0, 8)}`;
  const importedBatches: number[] = [];
  const requestFor = (method: string, path: string) =>
    page.waitForResponse(
      (response) =>
        response.request().method() === method && new URL(response.url()).pathname === path,
    );
  const findPropertyCount = async () => {
    const found = await pageApi<{ totalElements: number }>(
      page,
      "GET",
      `/api/properties?keyword=${encodeURIComponent(prefix)}`,
    );
    expect(found.status).toBe(200);
    return found.body.totalElements;
  };
  const findQuota = async () => {
    const limits = await pageApi<{ remainingThisMonth: number }>(
      page,
      "GET",
      "/api/import-batches",
    );
    expect(limits.status).toBe(200);
    return limits.body.remainingThisMonth;
  };
  const start = performance.now();

  try {
    await page.goto("/import");
    const initialQuota = await findQuota();
    expect(initialQuota).toBeGreaterThanOrEqual(2);

    for (const part of [0, 1]) {
      const rows = Array.from({ length: batchSize }, (_, index) => {
        const number = part * batchSize + index + 1;
        return {
          name: `${prefix}-${number}`,
          address: `서울특별시 종로구 분할시험로 ${number}`,
          addressDetail: `${number + 100}호`,
        };
      });
      await page.goto("/import");
      await page.getByLabel("이전할 자료").selectOption("PROPERTY");
      await page.locator("#import-file").setInputFiles({
        name: `${prefix}-${part + 1}.csv`,
        mimeType: "text/csv",
        buffer: Buffer.from(reviewedPropertyBatchCsv(rows), "utf8"),
      });
      const upload = requestFor("POST", "/api/import-batches");
      await page.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
      const uploaded = await upload;
      expect(uploaded.ok()).toBe(true);
      const { batchId } = (await uploaded.json()) as { batchId: number };
      expect(importedBatches).not.toContain(batchId);
      importedBatches.push(batchId);
      await expect(page).toHaveURL(new RegExp(`/import/${batchId}$`));
      const detail = `/api/import-batches/${batchId}`;

      await page.getByLabel("원본 시스템 이름").fill(prefix);
      const mapping = requestFor("PUT", detail + "/mapping");
      await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
      expect((await mapping).status()).toBe(200);
      await expect(
        page.getByText("이 단계에서는 아무 데이터도 만들어지지 않습니다."),
      ).toBeVisible();
      expect(await findPropertyCount()).toBe(part * batchSize);

      await page.getByRole("button", { name: "이전 실행" }).click();
      const execute = requestFor("POST", detail + "/execute");
      await page
        .getByRole("dialog", { name: "이전을 실행하시겠습니까?" })
        .getByRole("button", { name: "실행", exact: true })
        .click();
      expect((await execute).ok()).toBe(true);

      await page.goto("/home");
      await page.goto("/import");
      await page.locator(`a[href="/import/${batchId}"]`).first().click();
      await expect(
        page.getByText("전체 10000건 중 성공 10000건, 실패 0건, 제외 0건입니다."),
      ).toBeVisible({ timeout: 180_000 });
      expect(await findPropertyCount()).toBe((part + 1) * batchSize);
      expect(await findQuota()).toBe(initialQuota - part - 1);
    }

    await page.goto("/import");
    await page.reload();
    for (const batchId of importedBatches) {
      await expect(page.locator(`a[href="/import/${batchId}"]`).first()).toBeVisible();
    }
    expect(await findPropertyCount()).toBe(20_000);
    console.log(
      `SAIRO-EVIDENCE 동일 사무소 분할 10000행×2, 한도 2회 차감, 최종 20000행 재조회 ${Math.round(performance.now() - start)}ms`,
    );
  } finally {
    await context.close();
  }
});

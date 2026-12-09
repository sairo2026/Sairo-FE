import { randomUUID } from "node:crypto";
import { reviewedPropertyBatchCsv } from "../src/features/migration/model/scan-intake";
import { expect, test } from "./support/test";
import { pageApi } from "./support/flows";
import { ensureWorld, loginAs } from "./support/journey-world";

for (const rowCount of [1, 100, 10_000]) {
  test(`검수 형식 합성 매물 ${rowCount}행을 격리 서버에서 매핑·재입장·저장한다`, async ({
    browser,
    request,
  }) => {
    test.setTimeout(300_000);
    const world = await ensureWorld(browser, request);
    const session = await loginAs(browser, world.a.owner.email);
    const { context } = session;
    let page = session.page;
    const prefix = `합성검수-${randomUUID().slice(0, 8)}`;
    const rows = Array.from({ length: rowCount }, (_, index) => ({
      name: `${prefix}-${String(index + 1).padStart(3, "0")}`,
      address: `서울특별시 종로구 시험로 ${index + 1}`,
      addressDetail: `${index + 101}호`,
    }));
    const successText = `전체 ${rowCount}건 중 성공 ${rowCount}건, 실패 0건, 제외 0건입니다.`;
    const waitForApi = (method: string, path: string) =>
      page.waitForResponse(
        (response) =>
          response.request().method() === method && new URL(response.url()).pathname === path,
      );
    try {
      await page.goto("/import");
      await page.getByLabel("이전할 자료").selectOption("PROPERTY");
      await page.locator("#import-file").setInputFiles({
        name: `${prefix}.csv`,
        mimeType: "text/csv",
        buffer: Buffer.from(reviewedPropertyBatchCsv(rows), "utf8"),
      });

      const upload = waitForApi("POST", "/api/import-batches");
      const uploadStart = performance.now();
      await page.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
      const uploaded = await upload;
      expect(uploaded.ok()).toBe(true);
      const { batchId } = (await uploaded.json()) as { batchId: number };
      const path = `/api/import-batches/${batchId}`;
      await expect(page).toHaveURL(new RegExp(`/import/${batchId}$`));
      console.log(
        `SAIRO-EVIDENCE 합성 ${rowCount}행 정형 업로드·화면 진입 ${Math.round(performance.now() - uploadStart)}ms`,
      );

      await page.getByLabel("원본 시스템 이름").fill(prefix);
      const mapping = waitForApi("PUT", path + "/mapping");
      const mappingStart = performance.now();
      await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
      expect((await mapping).status()).toBe(200);
      await expect(
        page.getByText("이 단계에서는 아무 데이터도 만들어지지 않습니다."),
      ).toBeVisible();
      expect(
        (
          await pageApi<{ totalElements: number }>(
            page,
            "GET",
            `/api/properties?keyword=${encodeURIComponent(prefix)}`,
          )
        ).body.totalElements,
      ).toBe(0);
      console.log(
        `SAIRO-EVIDENCE 합성 ${rowCount}행 매핑·미리보기·저장 전 검증 ${Math.round(performance.now() - mappingStart)}ms`,
      );

      await page.goto("/import");
      await page.locator(`a[href="/import/${batchId}"]`).first().click();
      await expect(
        page.getByText("이 단계에서는 아무 데이터도 만들어지지 않습니다."),
      ).toBeVisible();
      await page.getByRole("button", { name: "이전 실행" }).click();
      const executed = waitForApi("POST", path + "/execute");
      const executeStart = performance.now();
      await page
        .getByRole("dialog", { name: "이전을 실행하시겠습니까?" })
        .getByRole("button", { name: "실행", exact: true })
        .click();
      const execution = await executed;
      expect(execution.ok()).toBe(true);
      if (rowCount === 10_000) {
        expect((await execution.json()) as { status: string }).toMatchObject({
          status: "EXECUTING",
        });
        const detailUrl = page.url();
        await page.close();
        page = await context.newPage();
        const workStart = performance.now();
        const customers = waitForApi("GET", "/api/customers");
        await page.goto("/customers");
        expect((await customers).status()).toBe(200);
        await expect(page.getByRole("heading", { name: "고객 관리", exact: true })).toBeVisible();
        const duringImport = await pageApi<{ status: string }>(page, "GET", path);
        expect(duringImport.status).toBe(200);
        expect(duringImport.body.status).toBe("EXECUTING");
        console.log(
          `SAIRO-EVIDENCE 합성 10000행 이전 중 원래 탭 종료 및 고객 목록 응답 ${Math.round(performance.now() - workStart)}ms`,
        );
        await page.goto(detailUrl);
      }
      await expect(page.getByText(successText)).toBeVisible({ timeout: 180_000 });
      await page.reload();
      await expect(page.getByText(successText)).toBeVisible();
      const stored = await pageApi<{ totalElements: number }>(
        page,
        "GET",
        `/api/properties?keyword=${encodeURIComponent(prefix)}`,
      );
      expect(stored.status).toBe(200);
      expect(stored.body.totalElements).toBe(rowCount);
      console.log(
        `SAIRO-EVIDENCE 합성 ${rowCount}행 실행·새로고침·저장 재조회 ${Math.round(performance.now() - executeStart)}ms`,
      );

      const other = await loginAs(browser, world.b.owner.email);
      try {
        expect((await pageApi(other.page, "GET", path)).status).toBe(404);
      } finally {
        await other.context.close();
      }
    } finally {
      await context.close();
    }
  });
}

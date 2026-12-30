import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { settle, useMockImportContracts, useMockOfficeRole } from "./support/app";

async function expectNoOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${label} 가로 넘침`).toBeLessThanOrEqual(0);
}

async function uploadFile(page: Page, target: string, name: string) {
  await page.goto("/import");
  await settle(page);
  await page.getByLabel("가져올 자료").selectOption({ label: target });
  await page
    .locator("#import-file")
    .setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from("합성 자료\n1") });
}

for (const width of [1440, 390]) {
  test(`계약 파일을 올려 이을 자료를 확인하고 결과를 대조한다 (${width}px)`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 900 });
    await useMockOfficeRole(page, "OWNER");
    await useMockImportContracts(page);
    await uploadFile(page, "계약", "합성-계약.csv");
    await expect(page.getByText("계약 파일 예시")).toBeVisible();
    await expectNoOverflow(page, `${width}px 올리기`);
    await page.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
    await page.getByLabel(/원본 시스템 이름/).fill("합성 장부");
    await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
    await expect(page.getByText("매물 501번")).toBeAttached();
    await expectNoOverflow(page, `${width}px 미리보기`);
    await page.getByRole("button", { name: "가져오기 실행" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "실행" }).click();
    await expect(page.getByText(/원본 파일과 저장 결과가 같습니다/)).toBeVisible({
      timeout: 30_000,
    });
    await expectNoOverflow(page, `${width}px 결과`);
    // 만기일은 고른 줄에만 실제 종료일로 저장한다.
    const save = page.getByRole("button", { name: "고른 줄에 종료일 저장" });
    await expect(save).toBeDisabled();
    await page.getByText("파일 8행 · 만기일 2026-04-01").click();
    await save.click();
    await expect(page.getByText(/1줄에 실제 종료일을 저장했습니다/)).toBeVisible();
    await expect(page.getByText("고침 저장됨")).toHaveCount(1);
    await expectNoOverflow(page, `${width}px 종료일 저장 뒤`);
  });

  test(`매물 거래 조건은 바뀔 값을 보고 고른 뒤에만 연결한다 (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await useMockOfficeRole(page, "OWNER");
    await useMockImportContracts(page);
    await uploadFile(page, "매물", "합성-매물.csv");
    await page.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
    const dealType = page.getByLabel("거래유형 열에 연결할 사이로 항목");
    await expect(dealType).toHaveValue("EXTRA_INFO");
    await expectNoOverflow(page, `${width}px 제안`);
    await page.getByText("위 내용대로 거래 조건을 연결합니다").click();
    await page.getByRole("button", { name: "고른 항목 연결" }).click();
    await expect(dealType).toHaveValue("propertyDealType");
    await expect(page.getByLabel("담당자 열에 연결할 사이로 항목")).toHaveValue("EXTRA_INFO");
  });
}

for (const width of [1440, 390]) {
  test(`앞자리 0이 빠진 번호는 확인한 줄만 고친다 (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await useMockOfficeRole(page, "OWNER");
    await useMockImportContracts(page);
    await page.goto("/import/301");
    await settle(page);
    const apply = page.getByRole("button", { name: /연락처 이 값으로 고치기$/ });
    await expect(apply).toHaveCount(2);
    await expect(page.getByText("010-1534-5678")).toBeVisible();
    await expectNoOverflow(page, `${width}px 제안`);
    await apply.first().click();
    await expect(page.getByText("고침 저장됨")).toHaveCount(1);
    await expect(apply).toHaveCount(1);
  });
}

test("계약을 받지 않는 서버에서는 고객과 매물만 고를 수 있다", async ({ page }) => {
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/import");
  await settle(page);
  const options = page.getByLabel("가져올 자료").locator("option:not([disabled])");
  await expect(options.filter({ hasText: "계약" })).toHaveCount(0);
  await expect(options.filter({ hasText: "매물" })).toHaveCount(1);
});

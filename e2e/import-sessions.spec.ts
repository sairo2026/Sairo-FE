import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { settle, useMockImportSessions, useMockOfficeRole } from "./support/app";

async function expectNoOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${label} 가로 넘침`).toBeLessThanOrEqual(0);
}

for (const width of [1440, 390]) {
  test(`여러 파일과 큰 파일을 한 묶음에 올리고 남은 작업을 확인한다 (${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await useMockOfficeRole(page, "OWNER");
    await useMockImportSessions(page);
    await page.goto("/import");
    await settle(page);
    await expect(page.getByRole("heading", { name: "여러 파일 묶음" })).toBeVisible();
    await expectNoOverflow(page, `${width}px 목록`);

    await page.getByLabel("묶음 이름 (선택)").fill("합성 자료 이전");
    await page.getByRole("button", { name: "새 묶음 만들기" }).click();
    await expect(page.getByRole("heading", { name: "합성 자료 이전" })).toBeVisible();

    await page.getByLabel("더할 자료").selectOption({ label: "고객" });
    await page.locator("#import-session-file").setInputFiles([
      { name: "합성-고객-1.csv", mimeType: "text/csv", buffer: Buffer.from("성명\n합성1") },
      {
        name: "합성-큰-고객-자료-이름이-아주-긴-파일.csv",
        mimeType: "text/csv",
        buffer: Buffer.alloc(5_000_000, "합성 자료\n"),
      },
    ]);
    await expectNoOverflow(page, `${width}px 올리기 전`);
    await page.getByRole("button", { name: "파일 2개 올리기" }).click();

    // 작은 파일 하나와, 큰 파일을 나눈 두 개가 묶음에 들어온다.
    await expect(page.getByText(/파일 2개로 나누어 묶음에 넣었습니다/)).toBeVisible({
      timeout: 30_000,
    });
    const files = page.getByRole("list", { name: "묶음의 파일" }).getByRole("listitem");
    await expect(files).toHaveCount(3);
    await expect(files.getByText("업로드됨")).toHaveCount(3);
    // 열 연결을 마친 파일이 없으므로 실행할 수 없다.
    await expect(page.getByRole("button", { name: "차례대로 실행" })).toBeDisabled();
    await expectNoOverflow(page, `${width}px 올린 뒤`);
  });
}

for (const width of [1440, 390]) {
  test(`자료가 든 시트가 여럿인 큰 엑셀은 고른 시트만 이어서 나눈다 (${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await useMockOfficeRole(page, "OWNER");
    await useMockImportSessions(page);
    await page.goto("/import");
    await settle(page);
    await page.getByRole("button", { name: "새 묶음 만들기" }).click();
    await page.getByLabel("더할 자료").selectOption({ label: "고객" });
    await page.locator("#import-session-file").setInputFiles({
      name: "합성-여러시트.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.alloc(5_000_000, "합성 자료"),
    });
    await page.getByRole("button", { name: "올리기", exact: true }).click();
    const sheet = page.getByLabel("가져올 시트");
    await expect(sheet).toHaveValue("", { timeout: 30_000 });
    await expectNoOverflow(page, `${width}px 시트 고르기`);
    // 이름이 긴 시트를 골라도 화면을 넘지 않는다.
    await sheet.selectOption({ index: 2 });
    await expectNoOverflow(page, `${width}px 시트 고른 뒤`);
    await page.getByRole("button", { name: "고른 시트로 이어서 나누기" }).click();
    await expect(page.getByText(/파일 2개로 나누어 묶음에 넣었습니다/)).toBeVisible({
      timeout: 30_000,
    });
    await expectNoOverflow(page, `${width}px 나눈 뒤`);
  });
}

test("묶음을 받지 않는 서버에서는 지금 화면을 그대로 보인다", async ({ page }) => {
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/import");
  await settle(page);
  await expect(page.getByLabel(/파일 \(XLS, XLSX, CSV · 최대 4MB\)/)).toBeAttached();
  await expect(page.getByRole("heading", { name: "여러 파일 묶음" })).toHaveCount(0);
});

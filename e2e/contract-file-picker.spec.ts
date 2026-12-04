import { expect, test } from "@playwright/test";
import { useMockOfficeRole } from "./support/app";

test.use({ locale: "en-US" });

test("계약 서류의 파일 선택과 오류를 브라우저 언어와 관계없이 한국어로 표시한다", async ({
  page,
}) => {
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/contracts/9101/documents");
  await page.getByRole("button", { name: "+ 서류 올리기", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "서류 올리기" });
  await expect(dialog.getByText("선택된 파일이 없습니다.", { exact: true })).toBeVisible();

  await dialog.getByRole("button", { name: "올리기", exact: true }).click();
  const required = dialog.getByText("올릴 파일을 선택해 주세요.", { exact: true });
  await expect(required).toBeVisible();

  const choose = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "파일 선택", exact: true }).click();
  await (
    await choose
  ).setFiles({
    name: "거래계약서.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
  });
  await expect(dialog.getByText("거래계약서.pdf", { exact: true })).toBeVisible();
  await expect(required).toHaveCount(0);
});

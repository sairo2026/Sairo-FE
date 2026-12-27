import { expect, test } from "@playwright/test";
import { settle, useMockOfficeRole } from "./support/app";

test("매물 등록에서 합성 PNG 21장 중 20장만 미리보고 확대와 제외를 처리한다", async ({ page }) => {
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/properties/new");
  await settle(page);
  const input = page.getByLabel("사진 파일 선택");
  await input.evaluate(async (element: HTMLInputElement) => {
    const canvas = document.createElement("canvas");
    canvas.width = 8;
    canvas.height = 8;
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((value) => (value ? resolve(value) : reject(new Error("PNG 생성 실패")))),
    );
    const transfer = new DataTransfer();
    for (let i = 1; i <= 21; i++)
      transfer.items.add(new File([blob], `sample-${i}.png`, { type: "image/png" }));
    element.files = transfer.files;
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(input).toBeDisabled();
  await expect(page.getByText(/1장 제외.*20장/)).toBeVisible();
  const remove = page.getByRole("button", { name: "목록에서 빼기" });
  await expect(remove).toHaveCount(20);
  await page.getByRole("button", { name: "sample-1.png 미리보기 확대", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "사진 확대" });
  await expect(dialog.getByRole("img")).toHaveJSProperty("naturalWidth", 8);
  await dialog.getByRole("button", { name: "닫기" }).click();
  await remove.first().click();
  await expect(remove).toHaveCount(19);
  await expect(input).toBeEnabled();
});

test("합성 매물에서 두 번째 저장 응답이 유실되면 세 번째 전송을 멈추고 저장된 두 건을 조회한다", async ({
  page,
}) => {
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/properties/501/edit");
  await settle(page);
  const input = page.getByLabel("사진 파일 선택");
  await expect(input).toBeEnabled();
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    let count = 0;
    window.fetch = async (resource, options) => {
      const response = await original(resource, options);
      if (
        options?.method === "POST" &&
        String(resource).endsWith("/api/properties/501/photos") &&
        response.ok &&
        ++count === 2
      )
        throw new TypeError("network");
      return response;
    };
  });
  const png = await page.evaluate(
    () => document.createElement("canvas").toDataURL().split(",")[1] ?? "",
  );
  expect(png.length).toBeGreaterThan(0);
  await input.setInputFiles(
    [1, 2, 3].map((i) => ({
      name: `synthetic-${i}.png`,
      mimeType: "image/png",
      buffer: Buffer.from(png, "base64"),
    })),
  );
  await expect(page.getByText(/2번째 사진의 저장 여부가 확인되지 않았습니다/)).toBeVisible();
  await expect(input).toBeDisabled();
  await page.getByRole("button", { name: "사진 목록 다시 조회" }).click();
  await expect(page.getByLabel("사진 설명")).toHaveCount(2);
  await page.getByRole("button", { name: "등록된 사진을 확인했습니다" }).click();
  await expect(input).toBeEnabled();
});

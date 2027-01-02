import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { useMockOfficeRole, useMockOpsRoles } from "./support/app";

test("좁은 화면에서 고객·매물 빈 엑셀을 원본 그대로 받는다", async ({ page }) => {
  await useMockOfficeRole(page, "OWNER");
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/import");
  const simple = page.getByRole("link", { name: /고객·매물 간편 양식/ });
  await expect(simple).toBeVisible();
  const [blank] = await Promise.all([page.waitForEvent("download"), simple.click()]);
  expect(blank.suggestedFilename()).toBe("SAIRO_고객_매물_간편.xlsx");
  expect(
    (await readFile(await blank.path())).equals(await readFile("public/import-simple.xlsx")),
  ).toBe(true);
  await expect(simple).toBeInViewport();
  const link = page.getByRole("link", { name: /고객·매물 빈 양식/ });
  await expect(link).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), link.click()]);
  expect(file.suggestedFilename()).toBe("SAIRO_고객_매물_입력양식.xlsx");
  const bytes = await readFile(await file.path());
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(
    createHash("sha256")
      .update(await readFile("public/import-template.xlsx"))
      .digest("hex"),
  );
  expect(await link.evaluate((el) => el.getBoundingClientRect().right <= window.innerWidth)).toBe(
    true,
  );
});

test("운영 담당자는 필수·선택 상태를 따로 조회하고 대리 동의할 수 없다", async ({ page }) => {
  await useMockOpsRoles(page, ["SUPPORT"]);
  await page.goto("/ops/offices/501");
  await page.getByRole("button", { name: "재위탁 동의 상태 조회" }).click();
  await expect(page.getByText("필수 · 서비스 운영 · 최신 고지 재동의 필요")).toBeVisible();
  await expect(page.getByText("선택 · 고객 이메일 인증 · 미동의")).toBeVisible();
  await expect(page.getByText("2027-01-01 00:03 KST")).toBeVisible();
  await expect(page.getByRole("button", { name: /^동의하기$|^철회하기$/ })).toHaveCount(0);
});

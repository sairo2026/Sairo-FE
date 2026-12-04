import { type Locator, expect, test } from "@playwright/test";
import { useMockOfficeRole } from "./support/app";

async function expectAtMostTwoLines(description: Locator) {
  await expect(description).toBeVisible();
  const lines = await description.evaluate(async (node) => {
    await document.fonts.ready;
    return node.scrollHeight / Number.parseFloat(getComputedStyle(node).lineHeight);
  });
  expect(lines).toBeLessThanOrEqual(2);
}

test("좁은 화면에서 알림함 설명과 방문 신청 알림을 볼 수 있다", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/notifications");
  const description = page
    .locator("main header")
    .getByText("앱 안에서만 전달되는 알림을 모아 봅니다.", { exact: true });
  await expectAtMostTwoLines(description);

  const visitTab = page.getByRole("tab", { name: "방문 신청 알림", exact: true });
  await visitTab.click();
  await expect(visitTab).toHaveAttribute("aria-selected", "true");
  await expectAtMostTwoLines(description);
});

test("좁은 화면에서 수신 정보 설명과 세금계산서 발급 조건을 확인할 수 있다", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/billing/tax-recipient");
  const description = page
    .locator("main header")
    .getByText("세금계산서를 받으시려면 사업자등록번호와 수신 이메일을 입력해 주세요.", {
      exact: true,
    });
  await expectAtMostTwoLines(description);

  const issuanceRequest = page.getByRole("checkbox", { name: "세금계산서 발급을 요청합니다" });
  await expect(issuanceRequest).toHaveAccessibleDescription(
    "청구가 시작되기 전에는 세금계산서가 발급되지 않습니다.",
  );
});

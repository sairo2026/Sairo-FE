import { expect, test, type Page } from "@playwright/test";
import { settle, useMockOfficeExtra, useMockOfficeRole, useMockWorkFeatures } from "../support/app";
import { fixMockClock } from "../support/scenario";

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
});

async function expectNoOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test("기능이 꺼진 서버에서는 연락처·공동 대표 영역이 보이지 않는다", async ({ page }) => {
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/office");
  await settle(page);
  await expect(page.getByRole("heading", { name: "사무소 관리", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "고객에게 보이는 연락처" })).toHaveCount(0);
  await page.goto("/members");
  await settle(page);
  await expect(page.getByRole("tab", { name: "고용명부" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "공동 대표" })).toHaveCount(0);
});

test("보낸 초대 목록이 없는 서버에서는 영역을 보이지 않고 초대는 그대로 보낸다", async ({
  page,
}) => {
  await useMockOfficeRole(page, "OWNER");
  await useMockOfficeExtra(page, ["no-invitations"]);
  const listed = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/offices/current/invitations",
  );
  await page.goto("/members/requests");
  expect((await listed).status()).toBe(404);
  await settle(page);
  await expect(page.getByRole("heading", { name: "승인 대기", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "보낸 초대", exact: true })).toHaveCount(0);
  await page.getByLabel("초대할 이메일").fill("new-staff@example.com");
  await page.getByRole("button", { name: "초대 보내기", exact: true }).click();
  await expect(page.getByText(/초대를 보냈습니다.*수락할 수 있습니다/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "보낸 초대", exact: true })).toHaveCount(0);
});

for (const width of [390, 1440]) {
  test(`${width}px에서 업무 연락처를 정하면 고객에게 보이는 번호가 바뀐다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockOfficeRole(page, "OWNER");
    await useMockOfficeExtra(page, ["contact"]);
    await page.goto("/office");
    await expect(page.getByText(/고객에게 대표 번호가 보입니다/)).toBeVisible();
    await page.getByRole("button", { name: "업무 연락처 정하기" }).click();
    await page.getByLabel("업무 연락처", { exact: true }).fill("0212345678");
    await expectNoOverflow(page);
    await page.getByRole("button", { name: "업무 연락처 저장" }).click();
    await expect(page.getByText("업무 연락처를 저장했습니다.")).toBeVisible();
    await expect(page.getByText(/고객에게 대표 번호가 보입니다/)).toHaveCount(0);
  });

  test(`${width}px에서 보낸 초대를 확인하고 취소한다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockOfficeRole(page, "OWNER");
    await useMockOfficeExtra(page, ["invitations"]);
    await page.goto("/members/requests");
    const list = page.getByRole("list", { name: "보낸 초대 목록" });
    await expect(list).toContainText("수락 전");
    await expectNoOverflow(page);
    await page.getByRole("button", { name: "staff@example.com 초대 취소" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "초대 취소", exact: true }).click();
    await expect(list).toContainText("취소됨");
  });

  test(`${width}px에서 직원을 공동 대표로 지정한다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockOfficeRole(page, "OWNER");
    await useMockOfficeExtra(page, ["coowners"]);
    await page.goto("/members");
    await page.getByRole("button", { name: "공동 대표 지정" }).click();
    const dialog = page.getByRole("dialog", { name: "공동 대표 지정" });
    await dialog.getByLabel("직원", { exact: true }).selectOption({ label: "이중개" });
    await dialog.getByText("구성원 관리", { exact: true }).click();
    await expectNoOverflow(page);
    await dialog.getByRole("button", { name: "지정", exact: true }).click();
    await expect(page.getByRole("list", { name: "공동 대표 목록" })).toContainText("이중개");
    await expectNoOverflow(page);
  });

  test(`${width}px에서 고객을 보관하기 전에 남는 기록을 본다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await useMockOfficeRole(page, "OWNER");
    await useMockWorkFeatures(page, ["deletionEffects"]);
    await page.goto("/customers/301");
    await page.getByRole("button", { name: "보관", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("상담 기록 100건 이상")).toBeVisible();
    await expectNoOverflow(page);
    await dialog.getByRole("button", { name: "보관", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "고객을 보관했습니다." })).toBeVisible();
  });
}

test("구성원 관리를 맡은 직원은 참여 요청 화면을 연다", async ({ page }) => {
  await useMockOfficeRole(page, "AGENT");
  await useMockOfficeExtra(page, ["coowners"]);
  await page.goto("/members");
  await page.getByRole("link", { name: "참여 요청·초대" }).click();
  await expect(page.getByRole("button", { name: "초대 보내기" })).toBeVisible();
});

test("참여 전인 사람은 상태 화면에서 참여 결과 알림을 본다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await useMockOfficeRole(page, "NEW");
  await useMockOfficeExtra(page, ["notifications"]);
  await page.goto("/office/membership");
  await expect(page.getByRole("list", { name: "받은 알림 목록" })).toContainText("참여 결과");
  await expectNoOverflow(page);
});

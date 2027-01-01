import { expect, test } from "@playwright/test";
import { useMockOfficeExtra, useMockOfficeRole } from "./support/app";
import { callMockApi, fixMockClock } from "./support/scenario";

test("접근 정지 구성원 목록의 빈 문구는 Heading/H4를 사용한다", async ({ page }) => {
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/members");
  await page.getByRole("tab", { name: "접근 정지", exact: true }).click();

  const emptyMessage = page.getByText("접근이 정지된 구성원이 없습니다.", { exact: true });
  await expect(emptyMessage).toBeVisible();
  await expect(emptyMessage).toHaveCSS("font-size", "20px");
  await expect(emptyMessage).toHaveCSS("line-height", "28px");
  await expect(emptyMessage).toHaveCSS("font-weight", "500");
});

test("고객이 가능 시간을 모두 취소하면 제출 완료 대신 취소 완료를 알린다", async ({ page }) => {
  await fixMockClock(page);
  await page.goto("/visit-responses/customer-token-0000001");
  await page.getByRole("button", { name: "11월 19일 (목)", exact: true }).click();
  const time = page.getByRole("button", { name: "10:00", exact: true });
  await time.click();
  await page.getByRole("button", { name: "가능한 시간 제출", exact: true }).click();
  const submitted = page.getByText("가능한 시간을 제출했습니다.", { exact: true });
  await expect(submitted).toBeVisible();

  await time.click();
  await page.getByRole("button", { name: "제출한 시간 모두 취소", exact: true }).click();
  await expect(page.getByText("제출한 시간을 모두 취소했습니다.", { exact: true })).toBeVisible();
  await expect(submitted).toHaveCount(0);
  const saved = await callMockApi(page, "POST", "/api/public/customer-visit-links/access/read", {
    token: "customer-token-0000001",
  });
  expect(saved.status).toBe(200);
  expect(saved.body).toMatchObject({ submittedTimeSlots: [] });
});

test("보낸 구성원 초대를 취소하면 해당 초대는 수락할 수 있다고 안내하지 않는다", async ({
  page,
}) => {
  await useMockOfficeRole(page, "OWNER");
  // 보낸 초대 목록이 없는 서버에서는 승인 대기 목록에서 초대를 취소한다.
  await useMockOfficeExtra(page, ["no-invitations"]);
  await page.goto("/members/requests");
  await page.getByLabel("초대할 이메일").fill("ui-invite-state@example.com");
  await page.getByRole("button", { name: "초대 보내기", exact: true }).click();
  const sent = page.getByText(/초대를 보냈습니다.*수락할 수 있습니다/);
  await expect(sent).toBeVisible();

  const cancel = page.getByRole("button", { name: "초대받은분 초대 취소", exact: true });
  await cancel.click();
  await expect(page.getByText("초대를 취소했습니다.", { exact: true })).toBeVisible();
  await expect(cancel).toHaveCount(0);
  await expect(sent).toHaveCount(0);
});

import type { Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { forceCheck, pageApi } from "./support/flows";
import { ensureWorld, loginAs } from "./support/journey-world";
import { sqlRows } from "./support/tenancy-db";

function posted(page: Page, path: string) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname === path,
  );
}

test("같은 사용자가 기존 소속을 종료하고 새 사무소의 승인을 받으면 새 권한만 적용된다", async ({
  browser,
  request,
}) => {
  test.setTimeout(240_000);
  const world = await ensureWorld(browser, request);
  const staff = await loginAs(browser, world.deputy.email);
  const owner = await loginAs(browser, world.b.owner.email);
  try {
    const principal = await pageApi<{ userId: number }>(staff.page, "GET", "/api/me");
    expect(principal.status).toBe(200);
    const oldMembership = await pageApi<{ officeId: number; status: string }>(
      staff.page,
      "GET",
      "/api/memberships/me",
    );
    expect(oldMembership.body).toMatchObject({ officeId: world.a.officeId, status: "APPROVED" });
    await staff.page.goto("/account");
    const left = posted(staff.page, "/api/memberships/me/leave");
    await staff.page.getByRole("button", { name: "사무소 나가기", exact: true }).click();
    await staff.page.getByRole("dialog").getByRole("button", { name: "사무소 나가기" }).click();
    expect((await left).ok()).toBe(true);
    await expect(staff.page).toHaveURL(/\/office\/start/);
    console.log("SAIRO-EVIDENCE office-transfer first membership ended");

    await staff.page.getByRole("button", { name: "다음" }).click();
    await staff.page.getByRole("radio", { name: "사무소명과 지역" }).click();
    await staff.page.getByLabel("사무소명").fill(world.b.officeName);
    await staff.page.getByLabel("지역 (시·군·구)").fill("종로구");
    await staff.page.getByRole("button", { name: "검색", exact: true }).click();
    await staff.page.getByRole("button", { name: `${world.b.officeName} 참여 신청` }).click();
    await expect(staff.page).toHaveURL(new RegExp(`/office/join/${world.b.officeId}$`));
    await staff.page.getByRole("radio", { name: "중개보조원" }).click();
    await forceCheck(staff.page.getByLabel("고용신고를 확인했습니다"));
    await forceCheck(staff.page.getByLabel("직무교육을 이수했습니다"));
    const joined = posted(staff.page, `/api/offices/${world.b.officeId}/memberships`);
    await staff.page.getByRole("button", { name: "참여 요청", exact: true }).click();
    expect((await joined).ok()).toBe(true);
    await staff.page.getByRole("dialog").getByRole("button", { name: "확인", exact: true }).click();
    await expect(staff.page).toHaveURL(/\/office\/membership/);
    console.log("SAIRO-EVIDENCE office-transfer second membership pending");

    await owner.page.goto("/members/requests");
    await owner.page.getByRole("button", { name: `${world.deputy.name} 승인` }).click();
    await expect(owner.page.getByText("참여를 승인했습니다.")).toBeVisible();
    await staff.page.reload();
    const active = await pageApi<{ officeId: number; status: string }>(
      staff.page,
      "GET",
      "/api/memberships/me",
    );
    expect(active.status).toBe(200);
    expect(active.body).toMatchObject({ officeId: world.b.officeId, status: "APPROVED" });
    const stillSame = await pageApi<{ userId: number }>(staff.page, "GET", "/api/me");
    expect(stillSame.status).toBe(200);
    expect(stillSame.body.userId).toBe(principal.body.userId);
    await staff.page.goto("/account");
    await expect(staff.page.getByText(world.b.officeName, { exact: true }).first()).toBeVisible();
    await expect(staff.page.getByText(world.a.officeName, { exact: true })).toHaveCount(0);
    const oldProperty = sqlRows<{ id: number }>(
      `SELECT id FROM property WHERE office_id = ${world.a.officeId} ORDER BY id LIMIT 1`,
    )[0];
    if (!oldProperty) throw new Error("이전 사무소의 격리 매물이 없습니다.");
    const isolated = await pageApi(staff.page, "GET", `/api/properties/${oldProperty.id}`);
    expect([403, 404]).toContain(isolated.status);
    console.log("SAIRO-EVIDENCE office-transfer same account approved and isolated");
  } finally {
    await staff.context.close();
    await owner.context.close();
  }
});

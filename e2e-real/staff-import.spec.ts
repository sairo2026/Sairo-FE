import type { Page } from "@playwright/test";
import { pageApi } from "./support/flows";
import { ensureWorld, loginAs } from "./support/journey-world";
import { ensureSubprocessingConsent } from "./support/subprocessing-consent";
import { expect, test } from "./support/test";

test.use({ actionTimeout: 30_000, navigationTimeout: 60_000 });

const STAMP = Date.now().toString(36);
const step = (name: string, detail: Record<string, unknown> = {}) =>
  console.log(`SAIRO-EVIDENCE BULK-STAFF-IMPORT ${name} ${JSON.stringify(detail)}`);

type Property = { registrationStage: string; managingMembershipId?: number | null };

/** 대표가 가져오기 화면에서 직원 권한을 켜거나 끈다. */
async function changePermission(page: Page, name: string, allow: boolean) {
  await page.goto("/import");
  await page.getByRole("button", { name: "직원 가져오기 권한" }).click();
  const select = page.getByLabel("권한을 확인할 직원");
  const option = select.locator("option", { hasText: name });
  await expect(option).toHaveCount(1);
  await select.selectOption((await option.getAttribute("value")) ?? "");
  await page.getByRole("button", { name: allow ? "가져오기 허용" : "가져오기 권한 회수" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: allow ? "허용" : "회수", exact: true })
    .click();
  await expect(
    page.getByText(allow ? "가져오기를 허용했습니다." : "가져오기 권한을 회수했습니다."),
  ).toBeVisible();
}

test("공인중개사 직원은 처음부터 가져올 수 있고 본인 담당으로 저장되며, 대표가 끄면 막힌다", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  const world = await ensureWorld(browser, request);
  if (!world.agent) throw new Error("공인중개사 구성원이 준비되지 않았습니다.");
  const owner = await loginAs(browser, world.a.owner.email);
  const staff = await loginAs(browser, world.agent.email);
  try {
    await ensureSubprocessingConsent(
      owner.page,
      browser,
      request,
      `S${STAMP.slice(-5)}`,
      (name, status) => step(`동의 ${name}`, { status }),
    );
    const mine = () =>
      pageApi<{ allowed: boolean }>(staff.page, "GET", "/api/import-permissions/me");
    const before = await mine();
    expect(before.status).toBe(200);
    expect(before.body.allowed).toBe(true);
    step("대표 설정 없이 기본 허용 확인");

    const page = staff.page;
    await page.goto("/home");
    // 권한을 확인한 뒤에 메뉴가 가져오기로 열린다.
    const menu = page.getByRole("link", { name: /데이터 관리/ }).first();
    await expect(menu).toHaveAttribute("href", "/import");
    await menu.click();
    await expect(page).toHaveURL(/\/import$/);
    await expect(page.getByRole("button", { name: "직원 가져오기 권한" })).toHaveCount(0);
    const quota = await pageApi<{ remainingThisMonth: number }>(page, "GET", "/api/import-batches");
    expect(quota.status).toBe(200);
    expect(quota.body.remainingThisMonth).toBeGreaterThan(20);
    await expect(page.getByLabel("가져올 자료")).toBeVisible();
    await expect(page.getByText(/직접 실행 .*회 남음/)).toHaveCount(0);
    step("남은 횟수와 안내 숨김", { remaining: quota.body.remainingThisMonth });
    step("직원 메뉴에서 가져오기 진입");

    const active = `직원가져오기 주소있음 ${STAMP}`;
    const draft = `직원가져오기 주소없음 ${STAMP}`;
    const csv = [
      "매물번호,매물명,주소",
      `S-${STAMP}-1,${active},서울특별시 종로구 직원로 ${STAMP}`,
      `S-${STAMP}-2,${draft},`,
    ].join("\r\n");
    await page.getByLabel("가져올 자료").selectOption("PROPERTY");
    await page.locator("#import-file").setInputFiles({
      name: `staff-${STAMP}.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(csv, "utf-8"),
    });
    const uploaded = page.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/import-batches",
      { timeout: 60_000 },
    );
    await page.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
    const response = await uploaded;
    expect(response.status()).toBeLessThan(300);
    const { batchId } = (await response.json()) as { batchId: number };
    await page.getByLabel("원본 시스템 이름").fill(`staff-${STAMP}`);
    await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
    await expect(page.getByRole("table", { name: "미리보기 행" })).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "가져오기 실행" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "실행", exact: true }).click();
    await expect
      .poll(
        async () => {
          const batch = await pageApi<{
            status: string;
            counts: { succeeded: number; failed: number } | null;
          }>(page, "GET", `/api/import-batches/${batchId}`);
          return `${batch.body.status} ${batch.body.counts?.succeeded}/${batch.body.counts?.failed}`;
        },
        { timeout: 120_000 },
      )
      .toBe("COMPLETED 2/0");
    step("직원이 실행 완료", { succeeded: 2, failed: 0 });

    const rows = await pageApi<{ rows: { label: string; targetId: number }[] }>(
      page,
      "GET",
      `/api/import-batches/${batchId}/rows?outcome=SUCCEEDED&page=0&size=25`,
    );
    const read = async (name: string) => {
      const id = rows.body.rows.find((row) => row.label === name)?.targetId;
      const found = await pageApi<Property>(owner.page, "GET", `/api/properties/${id}`);
      expect(found.status).toBe(200);
      return found.body;
    };
    const saved = { active: await read(active), draft: await read(draft) };
    // 담당자가 대표인지 가져온 직원인지 소속 번호로 가린다.
    const members = await pageApi<{ items: { membershipId: number; role: string }[] }>(
      owner.page,
      "GET",
      "/api/offices/current/memberships?status=APPROVED&page=0&size=100",
    );
    expect(members.status).toBe(200);
    const managerRole = (property: Property) =>
      members.body.items.find((item) => item.membershipId === property.managingMembershipId)
        ?.role ?? "없음";
    step("저장된 담당자", {
      withAddress: managerRole(saved.active),
      withoutAddress: managerRole(saved.draft),
    });
    step("저장된 단계", {
      withAddress: saved.active.registrationStage,
      withoutAddress: saved.draft.registrationStage,
      hasManager: Boolean(saved.active.managingMembershipId),
    });
    expect(saved.active.registrationStage).toBe("ACTIVE");
    expect(saved.active.managingMembershipId).toBeTruthy();
    expect(saved.draft.registrationStage).toBe("DRAFT");
    expect(managerRole(saved.active)).toBe("AGENT");
    expect(managerRole(saved.draft)).toBe("AGENT");

    await changePermission(owner.page, world.agent.name, false);
    expect((await mine()).body.allowed).toBe(false);
    const blocked = await pageApi(page, "GET", `/api/import-batches/${batchId}`);
    expect(blocked.status).toBe(403);
    await page.goto("/import");
    await expect(page.getByLabel("가져올 자료")).toHaveCount(0);
    step("회수 뒤 바로 차단", { status: blocked.status });

    await changePermission(owner.page, world.agent.name, true);
    expect((await mine()).body.allowed).toBe(true);
    step("대표가 다시 허용");
  } finally {
    await staff.context.close();
    await owner.context.close();
  }
});

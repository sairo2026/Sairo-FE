import type { Page } from "@playwright/test";
import { pageApi } from "./support/flows";
import { createCustomer, createProperty } from "./support/followup";
import { ensureWorld, loginAs } from "./support/journey-world";
import { addMember } from "./support/office-setup";
import { expect, test } from "./support/test";

// 희망조건 끝내기를 켠 서버에서 끝내기, 추천에서 빠짐, 다시 열기, 삭제와 역할별 권한을 화면으로 확인한다.
test.describe.configure({ mode: "serial", timeout: 900_000 });
test.use({ actionTimeout: 45_000, navigationTimeout: 60_000 });

type Detail = {
  version: number;
  demandConditions: {
    conditionId: number;
    version: number;
    endedAt?: string | null;
    endSupported?: boolean;
  }[];
};
let hasTab: boolean | undefined;
type Target = { customerId: number; propertyId: number; customer: string; property: string };

const detailOf = async (page: Page, customerId: number) => {
  const result = await pageApi<Detail>(page, "GET", `/api/customers/${customerId}`);
  expect(result.status).toBe(200);
  return result.body;
};

async function prepare(page: Page, manager: string, label: string): Promise<Target> {
  const suffix = Date.now().toString(36).slice(-6);
  const property = `끝내기매물${label}${suffix}`;
  const customer = `끝내기고객${label}${suffix}`;
  const propertyId = Number((await createProperty(page, property, manager)).split("/").at(-1));
  const offer = await pageApi(page, "POST", `/api/properties/${propertyId}/offers`, {
    dealType: "MONTHLY",
    depositAmount: 20_000_000,
    monthlyRentAmount: 900_000,
  });
  expect(offer.status).toBe(201);
  const digits = String(Date.now()).slice(-8);
  await createCustomer(
    page,
    customer,
    `demand-${digits}@example.test`,
    manager,
    `010-${digits.slice(0, 4)}-${digits.slice(4)}`,
  );
  const customerId = Number(new URL(page.url()).pathname.split("/").at(-1));
  const condition = await pageApi(page, "POST", `/api/customers/${customerId}/demand-conditions`, {
    dealType: "MONTHLY",
    rentMax: 1_000_000,
  });
  expect(condition.status).toBe(201);
  const [saved] = (await detailOf(page, customerId)).demandConditions;
  expect(saved?.endSupported).toBe(true);
  return { customerId, propertyId, customer, property };
}

async function openConditions(page: Page, target: Target) {
  await page.goto(`/customers/${target.customerId}`);
  await page.getByRole("tab", { name: "희망조건" }).click();
}

/** 고객 쪽 후보 매물과 매물 쪽 맞는 고객이 함께 바뀌는지 본다. */
async function expectRecommended(page: Page, target: Target, expected: boolean) {
  await openConditions(page, target);
  const show = page.getByRole("button", { name: "후보 매물 보기" });
  if (expected) {
    await show.click();
    await expect(page.getByRole("link", { name: target.property, exact: true })).toBeVisible();
  } else {
    await expect(page.getByRole("button", { name: "희망조건 추가" })).toBeVisible();
    await expect(show).toHaveCount(0);
  }
  const found = await pageApi<{ items: { customerId: number }[]; hasNext: boolean }>(
    page,
    "GET",
    `/api/properties/${target.propertyId}/matching-customers`,
  );
  expect(found.status).toBe(200);
  expect(found.body.items.some(({ customerId }) => customerId === target.customerId)).toBe(
    expected,
  );
  await page.goto(`/properties/${target.propertyId}`);
  const tab = page.getByRole("tab", { name: "맞는 고객" });
  // 매물 쪽 추천 화면은 서버가 그 기능을 켰을 때만 있다. 처음에 한 번 정하고 이후에는 늘 있어야 한다.
  hasTab ??= await tab
    .waitFor({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  if (!hasTab) return;
  await tab.click();
  const row = page.getByRole("link", { name: target.customer, exact: true });
  if (expected) await expect(row.first()).toBeVisible();
  else {
    await expect(page.getByText(/맞는 고객을 모두 찾았습니다|맞는 고객이 없습니다/)).toBeVisible();
    await expect(row).toHaveCount(0);
  }
}

async function walk(page: Page, target: Target, reason: string) {
  await expectRecommended(page, target, true);

  await openConditions(page, target);
  await page.getByRole("button", { name: "희망조건 끝내기" }).click();
  const ending = page.getByRole("dialog");
  // 까닭을 고르기 전에는 끝낼 수 없다.
  await expect(ending.getByRole("button", { name: "끝내기", exact: true })).toBeDisabled();
  await ending.getByLabel("끝내는 까닭").selectOption({ label: reason });
  await ending.getByRole("button", { name: "끝내기", exact: true }).click();
  await expect(page.getByText(/희망조건을 끝냈습니다/)).toBeVisible();
  await expect(page.getByText(new RegExp(`에 끝낸 조건입니다. 까닭: ${reason}`))).toBeVisible();
  await expect(page.getByRole("button", { name: "희망조건 수정" })).toHaveCount(0);
  await expectRecommended(page, target, false);

  await openConditions(page, target);
  await page.getByRole("button", { name: "희망조건 다시 열기" }).click();
  await expect(page.getByText("희망조건을 다시 열었습니다.")).toBeVisible();
  await expectRecommended(page, target, true);

  await openConditions(page, target);
  await page.getByRole("button", { name: "희망조건 삭제" }).click();
  const deleting = page.getByRole("dialog");
  await expect(deleting.getByText(/되살릴 수 없습니다/)).toBeVisible();
  await deleting.getByRole("button", { name: "삭제", exact: true }).click();
  await expect(page.getByText("희망조건을 삭제했습니다.")).toBeVisible();
  await expect(page.getByText("등록된 희망조건이 없습니다.")).toBeVisible();
  await expectRecommended(page, target, false);
  expect((await detailOf(page, target.customerId)).demandConditions).toEqual([]);
}

test("희망조건 끝내기를 켠 서버에서 대표와 소속공인중개사가 끝내고 다시 열고 삭제한다", async ({
  browser,
  request,
}) => {
  const world = await ensureWorld(browser, request);
  const owner = await loginAs(browser, world.a.owner.email);
  const spare = await prepare(owner.page, world.a.owner.name, "나");
  await test.step("대표", async () => {
    await walk(owner.page, await prepare(owner.page, world.a.owner.name, "가"), "계약 완료");
  });
  console.log(
    `SAIRO-EVIDENCE DEMAND-END owner end, both lists, reopen, delete; property tab ${hasTab}`,
  );

  await test.step("소속공인중개사", async () => {
    const added = await addMember(owner.page, browser, request, "AGENT", "끝내기중개사");
    await added.close();
    const agent = await loginAs(browser, added.member.email);
    await walk(agent.page, await prepare(agent.page, added.member.name, "다"), "계약하지 않음");
    await agent.context.close();
  });
  console.log("SAIRO-EVIDENCE DEMAND-END agent end, both lists, reopen, delete");

  const saved = await detailOf(owner.page, spare.customerId);
  const conditionId = saved.demandConditions[0]?.conditionId;
  const version = saved.demandConditions[0]?.version ?? saved.version;
  const attempts = (page: Page) =>
    Promise.all([
      pageApi(
        page,
        "POST",
        `/api/demand-conditions/${conditionId}/end`,
        { reason: "OTHER" },
        {
          "If-Match": String(version),
        },
      ),
      pageApi(page, "DELETE", `/api/demand-conditions/${conditionId}`, undefined, {
        "If-Match": String(version),
      }),
    ]);
  await test.step("중개보조원은 화면을 열 수 없고 요청도 거절된다", async () => {
    const deputy = await loginAs(browser, world.deputy.email);
    await deputy.page.goto(`/customers/${spare.customerId}`);
    await expect(deputy.page.getByRole("button", { name: /희망조건/ })).toHaveCount(0);
    expect((await attempts(deputy.page)).map(({ status }) => status)).toEqual([403, 403]);
    await deputy.context.close();
  });
  await test.step("다른 사무소 대표에게는 없는 조건이다", async () => {
    const other = await loginAs(browser, world.b.owner.email);
    expect((await attempts(other.page)).map(({ status }) => status)).toEqual([404, 404]);
    await other.context.close();
  });
  const after = await detailOf(owner.page, spare.customerId);
  expect(after.demandConditions).toHaveLength(1);
  expect(after.demandConditions[0]?.endedAt ?? null).toBeNull();
  await owner.context.close();
  console.log("SAIRO-EVIDENCE DEMAND-END deputy 403, other office 404, condition untouched");
});

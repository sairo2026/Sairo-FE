import type { Page, Response } from "@playwright/test";
import { expect, test } from "./support/test";
import { pageApi } from "./support/flows";
import { createCustomer, createProperty } from "./support/followup";
import { ensureWorld, loginAs, type JourneyWorld } from "./support/journey-world";

// 두 사람이 같은 자료를 고칠 때, 저장은 됐는데 응답을 잃었을 때, 인터넷이 끊겼을 때
// 입력을 지키고 자료가 덮이거나 두 번 생기지 않는지 실제 서버에서 본다.

test.describe.configure({ mode: "serial", timeout: 300_000 });
test.use({ actionTimeout: 45_000, navigationTimeout: 60_000 });

const RUN = Date.now().toString(36).slice(-5);
// 화면 위 단절 안내와 구분되도록 저장 실패 안내에만 있는 말을 함께 본다.
const NETWORK_ERROR =
  /(서버에 연결하지 못했습니다|인터넷 연결이 끊긴 것으로 보입니다).*저장되었는지 확인해 주세요/;
let world: JourneyWorld;
let serial = 0;

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  world = await ensureWorld(browser, request);
});

const phone = () =>
  `0107${String(Date.now()).slice(-5)}${String((serial += 1)).padStart(2, "0")}`.slice(0, 11);

function answered(page: Page, method: string, path: string) {
  return page.waitForResponse(
    (response: Response) =>
      response.request().method() === method && new URL(response.url()).pathname === path,
  );
}

async function savedCustomers(page: Page, name: string): Promise<number> {
  const found = await pageApi<{ items: { name: string }[] }>(
    page,
    "POST",
    "/api/customers/search",
    { criteria: { keyword: name }, page: 0, size: 25 },
  );
  expect(found.status).toBe(200);
  return found.body.items.filter((item) => item.name === name).length;
}

async function fillCustomer(page: Page, name: string) {
  await page.goto("/customers/new");
  await page.getByLabel(/^이름/).fill(name);
  await page.getByLabel("연락처", { exact: true }).fill(phone());
  await page.getByLabel(/^담당자/).selectOption({ label: world.a.owner.name });
  await page.getByLabel(/^수집 경로/).fill("전화 문의");
  await page.getByLabel(/^처리 근거/).selectOption("CONSENT");
  await page.getByLabel(/^수집 목적/).fill("매물 상담");
  await page.getByLabel(/^보유 기한/).fill("2029-11-10");
}

test("같은 고객과 매물을 동시에 고치면 늦은 저장은 거절되고 먼저 저장한 값이 남는다", async ({
  browser,
}) => {
  const first = await loginAs(browser, world.a.owner.email);
  const second = await loginAs(browser, world.a.owner.email);
  try {
    const customerPath = await createCustomer(
      first.page,
      `동시수정고객${RUN}`,
      `race${RUN}@example.com`,
      world.a.owner.name,
      phone(),
    );
    const propertyPath = await createProperty(first.page, `동시수정매물${RUN}`, world.a.owner.name);
    for (const [path, label, early, late] of [
      [customerPath, "업무 메모", "먼저 저장한 메모", "늦게 저장한 메모"],
      [propertyPath, "상세 주소 (선택)", "101동 101호", "202동 202호"],
    ] as const) {
      await test.step(path.split("/")[1] ?? path, async () => {
        for (const { page } of [first, second]) {
          await page.goto(`${path}/edit`);
          await expect(page.getByLabel(label)).toBeVisible();
        }
        await first.page.getByLabel(label).fill(early);
        await second.page.getByLabel(label).fill(late);
        const accepted = answered(first.page, "PATCH", `/api${path}`);
        await first.page.getByRole("button", { name: "저장", exact: true }).click();
        expect((await accepted).status()).toBe(200);

        const refused = answered(second.page, "PATCH", `/api${path}`);
        await second.page.getByRole("button", { name: "저장", exact: true }).click();
        expect((await refused).status()).toBe(409);
        await expect(second.page.getByText(/다른 사용자가 먼저 수정했습니다/)).toBeVisible();
        await second.page.getByRole("button", { name: "최신 내용 불러오기" }).click();
        await expect(second.page.getByLabel(label)).toHaveValue(early);
      });
    }
  } finally {
    await first.context.close();
    await second.context.close();
  }
});

test("저장된 뒤 응답을 잃으면 입력을 지키고 다시 눌러도 고객이 한 건만 남는다", async ({
  browser,
}) => {
  const name = `응답유실고객${RUN}`;
  const { context, page } = await loginAs(browser, world.a.owner.email);
  try {
    const keys: (string | undefined)[] = [];
    await page.route(
      (url) => url.pathname === "/api/customers",
      async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        keys.push(route.request().headers()["idempotency-key"]);
        if (keys.length > 1) return route.fallback();
        // 서버는 저장을 마쳤지만 화면은 결과를 받지 못한다.
        const stored = await route.fetch({ maxRedirects: 0 });
        expect(stored.status()).toBe(201);
        await route.abort("connectionreset");
      },
    );
    await fillCustomer(page, name);
    await page.getByRole("button", { name: "등록", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: NETWORK_ERROR })).toBeVisible();
    await expect(page.getByLabel(/^이름/)).toHaveValue(name);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toBeTruthy();
    expect(await savedCustomers(page, name)).toBe(1);

    await page.getByRole("button", { name: "등록", exact: true }).click();
    // 방금 저장된 고객을 같은 고객 후보로 보여 주면 그 안내에서 멈춘다. 아니면 같은 키로 다시 보내 같은 고객을 연다.
    const duplicate = page.getByRole("dialog").filter({ hasText: name });
    await expect
      .poll(async () => /\/customers\/\d+$/.test(page.url()) || (await duplicate.isVisible()))
      .toBe(true);
    if (keys.length > 1) expect(keys[1]).toBe(keys[0]);
    expect(await savedCustomers(page, name)).toBe(1);
  } finally {
    await context.close();
  }
});

test("인터넷이 끊기면 저장됐다고 하지 않고 연결된 뒤 직접 저장해야 한 건이 생긴다", async ({
  browser,
}) => {
  const name = `단절복구고객${RUN}`;
  const { context, page } = await loginAs(browser, world.a.owner.email);
  try {
    await fillCustomer(page, name);
    let offline = true;
    await page.route("**/api/**", (route) =>
      offline ? route.abort("internetdisconnected") : route.fallback(),
    );
    await context.setOffline(true);
    await expect(page.getByTestId("offline-banner")).toContainText("인터넷 연결이 끊긴");
    await page.getByRole("button", { name: "등록", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: NETWORK_ERROR })).toBeVisible();
    await expect(page).toHaveURL(/\/customers\/new$/);

    offline = false;
    await context.setOffline(false);
    await expect(page.getByTestId("offline-banner")).toContainText("연결이 돌아왔습니다");
    await expect(page.getByLabel(/^이름/)).toHaveValue(name);
    expect(await savedCustomers(page, name)).toBe(0);
    await page.getByRole("button", { name: "등록", exact: true }).click();
    await expect(page).toHaveURL(/\/customers\/\d+$/);
    expect(await savedCustomers(page, name)).toBe(1);
  } finally {
    await context.close();
  }
});

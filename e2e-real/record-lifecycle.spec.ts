import type { Page, Response } from "@playwright/test";
import { expect, test } from "./support/test";
import { clockOffsetMs } from "./support/env";
import { pageApi } from "./support/flows";
import { createCustomer, createProperty } from "./support/followup";
import { ensureWorld, loginAs, type JourneyWorld } from "./support/journey-world";

// 고객·매물을 화면에서 등록하고 고친 값, 소유·점유 연결과 종료, 보관과 복원이 서버에 남아 다시 열어도 같은지 본다.

test.describe.configure({ mode: "serial", timeout: 300_000 });
test.use({ actionTimeout: 45_000, navigationTimeout: 60_000 });

const RUN = Date.now().toString(36).slice(-5);
const PROPERTY = `수명주기매물${RUN}`;
const OWNER = `수명주기소유${RUN}`;
const OCCUPANT = `수명주기점유${RUN}`;

type Detail = { version: number; status: string };
type Link = { linkId: number; customerName: string; role: string; endDate?: string | null };

let world: JourneyWorld;

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  world = await ensureWorld(browser, request);
});

function saved(page: Page, method: string, path: string | RegExp) {
  return page.waitForResponse((response: Response) => {
    const { pathname } = new URL(response.url());
    return (
      response.request().method() === method &&
      (typeof path === "string" ? pathname === path : path.test(pathname))
    );
  });
}

async function read<T>(page: Page, path: string): Promise<T> {
  const result = await pageApi<T>(page, "GET", path);
  expect(result.status, path).toBe(200);
  return result.body;
}

async function link(page: Page, customerPath: string, role: "OWNER" | "OCCUPANT") {
  await page.goto(customerPath);
  await page.getByRole("tab", { name: "관련 매물" }).click();
  await page.getByLabel("관계", { exact: true }).selectOption(role);
  await page.getByRole("combobox", { name: "매물 검색" }).fill(PROPERTY);
  await page.getByRole("option", { name: new RegExp(PROPERTY) }).click();
  const added = saved(page, "POST", /\/owner-occupants$/);
  await page.getByRole("button", { name: "연결 추가" }).click();
  expect((await added).ok()).toBe(true);
  await expect(page.getByText("관계를 추가했습니다.")).toBeVisible();
}

test("등록한 고객과 매물을 고치고 연결하고 보관해도 다시 열면 저장한 값 그대로다", async ({
  browser,
}) => {
  const { context, page } = await loginAs(browser, world.a.owner.email);
  const assistant = await loginAs(browser, world.deputy.email);
  const phone = (tail: string) => `0108${tail}${String(Date.now()).slice(-4)}`.slice(0, 11);
  try {
    const propertyPath = await createProperty(page, PROPERTY, world.a.owner.name);
    const propertyId = Number(propertyPath.split("/").at(-1));

    await test.step("매물 수정 화면에서 적은 동·호와 면적이 다시 열어도 그대로다", async () => {
      await page.goto(`${propertyPath}/edit`);
      await page.getByLabel("상세 주소 (선택)").fill("101동 1203호");
      await page.getByLabel("전용면적").fill("84.97");
      await page.getByLabel("공급면적").fill("112.5");
      const patched = saved(page, "PATCH", `/api${propertyPath}`);
      await page.getByRole("button", { name: "저장", exact: true }).click();
      expect((await patched).status()).toBe(200);
      await expect(page).toHaveURL(new RegExp(`${propertyPath}$`));
      await page.goto(`${propertyPath}/edit`);
      await expect(page.getByLabel("상세 주소 (선택)")).toHaveValue("101동 1203호");
      await expect(page.getByLabel("전용면적")).toHaveValue("84.97");
      await expect(page.getByLabel("공급면적")).toHaveValue(/^112\.50?$/);
      await expect(page.getByLabel("공용면적")).toHaveValue("");
    });

    const ownerPath = await createCustomer(
      page,
      OWNER,
      `owner${RUN}@example.com`,
      world.a.owner.name,
      phone("111"),
    );
    const occupantPath = await createCustomer(
      page,
      OCCUPANT,
      `occupant${RUN}@example.com`,
      world.a.owner.name,
      phone("222"),
    );

    await test.step("고객 수정값이 다시 열어도 그대로다", async () => {
      await page.goto(`${ownerPath}/edit`);
      await page.getByLabel("업무 메모").fill("전화는 오후에만");
      const patched = saved(page, "PATCH", `/api${ownerPath}`);
      await page.getByRole("button", { name: "저장", exact: true }).click();
      expect((await patched).status()).toBe(200);
      await expect(page).toHaveURL(new RegExp(`${ownerPath}$`));
      await page.goto(`${ownerPath}/edit`);
      await expect(page.getByLabel("업무 메모")).toHaveValue("전화는 오후에만");
    });

    await test.step("소유자와 점유자를 나눠 연결하면 매물에서도 섞이지 않는다", async () => {
      await link(page, ownerPath, "OWNER");
      await link(page, occupantPath, "OCCUPANT");
      const { ownerOccupants } = await read<{ ownerOccupants: Link[] }>(
        page,
        `/api${propertyPath}`,
      );
      expect(ownerOccupants.map((item) => [item.customerName, item.role]).sort()).toEqual(
        [
          [OWNER, "OWNER"],
          [OCCUPANT, "OCCUPANT"],
        ].sort(),
      );
      const refused = await pageApi(
        assistant.page,
        "POST",
        `/api/properties/${propertyId}/owner-occupants`,
        {
          customerId: Number(ownerPath.split("/").at(-1)),
          role: "OCCUPANT",
          startDate: "2026-12-01",
        },
      );
      expect(refused.status).toBe(403);
    });

    await test.step("점유를 끝내면 고객과 매물 양쪽에 종료일이 보인다", async () => {
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(
        Date.now() + clockOffsetMs(),
      );
      await page.goto(occupantPath);
      await page.getByRole("tab", { name: "관련 매물" }).click();
      const row = page.getByRole("listitem").filter({ hasText: PROPERTY });
      await row.getByRole("button", { name: "종료일·메모 수정" }).click();
      await row.getByLabel("종료일").fill(today);
      const ended = saved(page, "PATCH", /^\/api\/owner-occupants\/\d+$/);
      await row.getByRole("button", { name: "저장", exact: true }).click();
      expect((await ended).status()).toBe(200);
      await expect(page.getByText("관계를 수정했습니다.")).toBeVisible();
      const property = await read<{ ownerOccupants: Link[] }>(page, `/api${propertyPath}`);
      const occupant = property.ownerOccupants.find((item) => item.role === "OCCUPANT");
      const owner = property.ownerOccupants.find((item) => item.role === "OWNER");
      expect(owner?.endDate ?? null).toBeNull();
      // 끝난 관계는 서버가 종료일과 함께 주거나 현재 목록에서 뺀다. 계속 진행 중으로 남으면 안 된다.
      if (occupant) expect(occupant.endDate).toBe(today);
      const customer = await read<{
        relatedProperties: { propertyId: number; role: string; endDate?: string | null }[];
      }>(page, `/api${occupantPath}`);
      const relation = customer.relatedProperties.find((item) => item.propertyId === propertyId);
      if (relation) expect(relation.endDate).toBe(today);
      console.log(
        `SAIRO-EVIDENCE LIFECYCLE ended property=${occupant ? "dated" : "removed"} customer=${relation ? "dated" : "removed"}`,
      );
    });

    await test.step("보관하면 목록에서 빠지고 복원하면 돌아온다", async () => {
      const inList = async () => {
        const list = await pageApi<{ items: { name: string }[] }>(
          page,
          "POST",
          "/api/customers/slice",
          { criteria: { keyword: OWNER }, page: 0, size: 25 },
        );
        expect(list.status).toBe(200);
        return list.body.items.some((item) => item.name === OWNER);
      };
      expect(await inList()).toBe(true);
      expect(
        (
          await pageApi(assistant.page, "DELETE", `/api${ownerPath}`, undefined, {
            "If-Match": "1",
          })
        ).status,
      ).toBe(403);
      await page.goto(ownerPath);
      await page.getByRole("button", { name: "보관", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "고객 보관" });
      const removed = saved(page, "DELETE", `/api${ownerPath}`);
      await dialog.getByRole("button", { name: "보관", exact: true }).click();
      expect((await removed).ok()).toBe(true);
      // 이전 서버는 보관했는지 알려 주지 않으므로 결과 창 없이 바로 목록으로 간다.
      if (process.env.E2E_WORK_FEATURES === "1") {
        await page
          .getByRole("dialog", { name: "고객을 보관했습니다." })
          .getByRole("button", { name: "확인", exact: true })
          .click();
      } else {
        await expect(page).toHaveURL(/\/customers$/);
      }
      expect(await inList()).toBe(false);
      await page.goto(ownerPath);
      await expect(page.getByText("보관됨", { exact: true }).first()).toBeVisible();
      const restored = saved(page, "POST", `/api${ownerPath}/restore`);
      await page.getByRole("button", { name: "복원", exact: true }).click();
      expect((await restored).ok()).toBe(true);
      await expect(page.getByText("보관됨", { exact: true })).toHaveCount(0);
      expect(await inList()).toBe(true);
      expect((await read<Detail>(page, `/api${ownerPath}`)).status).not.toBe("ARCHIVED");
    });
  } finally {
    await assistant.context.close();
    await context.close();
  }
});

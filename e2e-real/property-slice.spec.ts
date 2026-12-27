import { randomUUID } from "node:crypto";
import type { Page, Response } from "@playwright/test";
import { expectCountBody } from "./support/count";
import { pageApi } from "./support/flows";
import { createCustomer, createProperty } from "./support/followup";
import { ensureWorld, loginAs } from "./support/journey-world";
import { expect, test } from "./support/test";

const SLICE = "/api/properties/slice";
const COUNT = "/api/properties/count";
type PageResult = { items: { propertyId: number; name: string }[]; hasNext: boolean };

function expectResponse(page: Page, path: string, keyword?: string) {
  return page.waitForResponse(
    (response) => {
      const request = response.request();
      if (request.method() !== "POST" || new URL(request.url()).pathname !== path) return false;
      return keyword === undefined || request.postDataJSON()?.criteria?.keyword === keyword;
    },
    { timeout: 15_000 },
  );
}

function expectPrivateRead(response: Response) {
  expect(response.status()).toBe(200);
  expect(new URL(response.url()).search).toBe("");
  expect(response.headers()["cache-control"]).toContain("no-store");
}

async function chooseProperty(page: Page, label: RegExp, name: string, propertyId: number) {
  const input = page.getByRole("combobox", { name: label });
  await expect(input).toBeVisible();
  const [result] = await Promise.all([expectResponse(page, SLICE, name), input.fill(name)]);
  expectPrivateRead(result);
  const body = (await result.json()) as PageResult;
  expect(body.items.map((item) => item.propertyId)).toContain(propertyId);
  await page
    .getByRole("option", { name: new RegExp(name) })
    .first()
    .click();
}

test("매물 목록과 건수, 각 매물 선택 화면은 사무소 범위의 본문 조회를 사용한다", async ({
  browser,
  request,
}) => {
  test.setTimeout(240_000);
  const world = await ensureWorld(browser, request);
  const owner = await loginAs(browser, world.a.owner.email);
  const name = `합성 분리 매물 ${randomUUID().slice(0, 8)}`;
  const page = owner.page;
  try {
    const propertyPath = await createProperty(page, name, world.a.owner.name);
    const propertyId = Number(propertyPath.split("/").at(-1));

    const [home] = await Promise.all([expectResponse(page, SLICE), page.goto("/home")]);
    expectPrivateRead(home);

    await page.goto("/properties");
    const search = page.getByRole("searchbox", { name: "매물 검색" });
    // 검색 결과 건수는 목록과 따로, 1만 건 상한으로 자동으로 센다.
    const [slice, count] = await Promise.all([
      expectResponse(page, SLICE, name),
      expectResponse(page, COUNT, name),
      search.fill(name).then(() => search.press("Enter")),
    ]);
    expectPrivateRead(slice);
    const body = (await slice.json()) as PageResult;
    expect(body.items.map((item) => item.propertyId)).toEqual([propertyId]);
    expect(body.hasNext).toBe(false);
    await expect(page.getByRole("link", { name, exact: true })).toBeVisible();

    expectPrivateRead(count);
    expect(count.request().postDataJSON()).toEqual({ criteria: { keyword: name }, limit: 10_000 });
    expectCountBody(await count.json(), 1, false);
    await expect(page.getByText("총 1건", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "정확한 건수 보기" })).toHaveCount(0);

    await page.goto("/contracts/new");
    await test.step("계약 등록의 자동 검색에서 해당 매물을 고른다", async () => {
      await chooseProperty(page, /^매물 선택/, name, propertyId);
    });

    await page.goto("/tasks");
    await test.step("업무 만들기의 자동 검색에서 관련 매물을 고른다", async () => {
      await page.getByRole("button", { name: "+ 업무 만들기" }).click();
      await chooseProperty(page, /^관련 매물/, name, propertyId);
    });

    await page.goto("/coordinations/new");
    await test.step("방문 조율의 자동 검색에서 후보 매물을 고른다", async () => {
      await chooseProperty(page, /^매물 검색/, name, propertyId);
    });

    const suffix = String(Date.now()).slice(-8);
    await createCustomer(
      page,
      "합성 관심 매물 고객",
      `interest-${suffix}@example.test`,
      world.a.owner.name,
      `010-${suffix.slice(0, 4)}-${suffix.slice(4)}`,
    );
    await page.getByRole("tab", { name: "관련 매물" }).click();
    await page.getByRole("button", { name: "연결 추가" }).click();
    await test.step("고객 관련 매물의 자동 검색에서 해당 매물을 고른다", async () => {
      await chooseProperty(page, /^매물 검색/, name, propertyId);
    });

    const other = await loginAs(browser, world.b.owner.email);
    try {
      const mismatch = await pageApi<PageResult>(other.page, "POST", SLICE, {
        criteria: { keyword: name },
        page: 0,
        size: 25,
      });
      expect(mismatch.status).toBe(200);
      expect(mismatch.body.items).toEqual([]);
      // 건수 응답은 정확 건수·상한 건수 모두 {totalElements, capped}다. 다른 사무소 결과는 어느 쪽이든 0건이다.
      const otherCount = await pageApi<{ totalElements: number; capped: boolean }>(
        other.page,
        "POST",
        COUNT,
        { criteria: { keyword: name } },
      );
      expect(otherCount.status).toBe(200);
      expectCountBody(otherCount.body, 0, false);
      const otherBounded = await pageApi<{ totalElements: number; capped: boolean }>(
        other.page,
        "POST",
        COUNT,
        { criteria: { keyword: name }, limit: 10_000 },
      );
      expect(otherBounded.status).toBe(200);
      expectCountBody(otherBounded.body, 0, false);
    } finally {
      await other.context.close();
    }
    console.log(
      "SAIRO-EVIDENCE property POST slice and count; home, contract, task, visit and interest pickers; separate office empty",
    );
  } finally {
    await owner.context.close();
  }
});

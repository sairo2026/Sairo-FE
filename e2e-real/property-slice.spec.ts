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
  return page.waitForResponse((response) => {
    const request = response.request();
    if (request.method() !== "POST" || new URL(request.url()).pathname !== path) return false;
    return keyword === undefined || request.postDataJSON()?.criteria?.keyword === keyword;
  });
}

function expectPrivateRead(response: Response) {
  expect(response.status()).toBe(200);
  expect(new URL(response.url()).search).toBe("");
  expect(response.headers()["cache-control"]).toContain("no-store");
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

    const home = expectResponse(page, SLICE);
    await page.goto("/home");
    expectPrivateRead(await home);

    await page.goto("/properties");
    const search = page.getByRole("searchbox", { name: "매물 검색" });
    await search.fill(name);
    const returning = expectResponse(page, SLICE, name);
    // 검색 결과 건수는 목록과 따로, 1만 건 상한으로 자동으로 센다.
    const counting = expectResponse(page, COUNT, name);
    await search.press("Enter");
    const slice = await returning;
    expectPrivateRead(slice);
    const body = (await slice.json()) as PageResult;
    expect(body.items.map((item) => item.propertyId)).toEqual([propertyId]);
    expect(body.hasNext).toBe(false);
    await expect(page.getByRole("link", { name, exact: true })).toBeVisible();

    const count = await counting;
    expectPrivateRead(count);
    expect(count.request().postDataJSON()).toEqual({ criteria: { keyword: name }, limit: 10_000 });
    expectCountBody(await count.json(), 1, false);
    await expect(page.getByText("총 1건", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "정확한 건수 보기" })).toHaveCount(0);

    await page.goto("/contracts/new");
    const contract = expectResponse(page, SLICE, name);
    await page.getByLabel("매물 검색").fill(name);
    expectPrivateRead(await contract);
    await page.getByLabel("매물 선택").selectOption(String(propertyId));

    await page.goto("/tasks");
    const task = expectResponse(page, SLICE);
    await page.getByRole("button", { name: "+ 업무 만들기" }).click();
    expectPrivateRead(await task);
    await page.getByLabel("관련 매물(선택)").selectOption(String(propertyId));

    await page.goto("/coordinations/new");
    const visitSearch = page.getByRole("searchbox", { name: "매물 검색" });
    await visitSearch.fill(name);
    const visit = expectResponse(page, SLICE, name);
    await visitSearch.press("Enter");
    expectPrivateRead(await visit);
    await expect(page.getByRole("checkbox", { name: `${name} 선택` })).toBeVisible();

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
    await page.getByLabel("매물 검색").fill(name);
    const interest = expectResponse(page, SLICE, name);
    await page.getByRole("button", { name: "검색", exact: true }).click();
    expectPrivateRead(await interest);
    await expect(page.getByRole("radio", { name: new RegExp(name) })).toBeVisible();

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

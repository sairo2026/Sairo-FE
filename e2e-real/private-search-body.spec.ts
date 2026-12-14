import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { openPublicPage, pageApi } from "./support/flows";
import { createCustomer, createProperty, dashed, phoneOf } from "./support/followup";
import { ensureWorld, loginAs } from "./support/journey-world";
import { expect, test } from "./support/test";

const routes = {
  duplicate: "/api/customers/duplicate-candidates",
  customers: "/api/customers/search",
  properties: "/api/properties/search",
};

type Items = { items: { customerId?: number; propertyId?: number; name: string }[] };

async function searchUi(page: Page, path: "/customers" | "/properties", keyword: string) {
  await page.goto(path);
  const search = page.getByRole("searchbox");
  await search.fill(keyword);
  const apiPath = path === "/customers" ? routes.customers : routes.properties;
  const incoming = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === apiPath && response.request().method() === "POST",
  );
  await search.press("Enter");
  const response = await incoming;
  expect(response.status()).toBe(200);
  expect(new URL(response.url()).search).toBe("");
  expect(await response.headerValue("cache-control")).toContain("no-store");
  expect(response.request().postDataJSON()).toMatchObject({
    criteria: { keyword },
    page: 0,
    size: 25,
  });
  const body = (await response.json()) as Items;
  expect(body.items.map(({ name }) => name)).toEqual([keyword]);
  await expect(page.getByRole("link", { name: keyword, exact: true })).toBeVisible();
  return body.items;
}

test("연락처와 검색어는 고정 POST에 담고 현재 사무소 결과만 가져온다", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  const world = await ensureWorld(browser, request);
  const a = await loginAs(browser, world.a.owner.email);
  const suffix = randomUUID().slice(0, 8);
  const name = `합성 고객 ${suffix}`;
  const propertyName = `합성 매물 ${suffix}`;
  const phone = phoneOf("2");
  const rawGetQueries: string[] = [];
  a.page.on("request", (outgoing) => {
    const url = new URL(outgoing.url());
    if (
      outgoing.method() === "GET" &&
      ["/api/customers", "/api/properties", routes.duplicate].includes(url.pathname) &&
      (url.searchParams.has("keyword") ||
        url.searchParams.has("region") ||
        url.searchParams.has("phone"))
    ) {
      rawGetQueries.push(url.pathname);
    }
  });
  try {
    const duplication = a.page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === routes.duplicate &&
        response.request().method() === "POST",
    );
    const customerPath = await createCustomer(a.page, name, "", world.a.owner.name, phone);
    const duplicate = await duplication;
    expect(duplicate.status()).toBe(200);
    expect(new URL(duplicate.url()).search).toBe("");
    expect(await duplicate.headerValue("cache-control")).toContain("no-store");
    expect(duplicate.request().postDataJSON()).toEqual({ name, phone: dashed(phone) });
    const propertyPath = await createProperty(a.page, propertyName, world.a.owner.name);
    const customer = await searchUi(a.page, "/customers", name);
    expect(customer[0]?.customerId).toBe(Number(customerPath.split("/").at(-1)));
    const properties = await searchUi(a.page, "/properties", propertyName);
    expect(properties[0]?.propertyId).toBe(Number(propertyPath.split("/").at(-1)));
    expect(rawGetQueries).toEqual([]);

    const b = await loginAs(browser, world.b.owner.email);
    try {
      for (const [route, body] of [
        [routes.customers, { criteria: { keyword: name }, page: 0, size: 25 }],
        [routes.properties, { criteria: { keyword: propertyName }, page: 0, size: 25 }],
        [routes.duplicate, duplicate.request().postDataJSON()],
      ] as const) {
        const crossOffice = await pageApi<Items>(b.page, "POST", route, body);
        expect(crossOffice.status).toBe(200);
        expect(crossOffice.body.items).toEqual([]);
      }
    } finally {
      await b.context.close();
    }

    const guest = await openPublicPage(browser);
    try {
      await guest.page.goto("/coming-soon");
      expect((await pageApi(guest.page, "GET", "/api/terms?context=SIGNUP")).status).toBe(200);
      const unauthenticated = await pageApi(guest.page, "POST", routes.customers, {
        criteria: { keyword: name },
        page: 0,
        size: 25,
      });
      expect(unauthenticated.status).toBe(401);
    } finally {
      await guest.context.close();
    }
    console.log(
      "SAIRO-EVIDENCE private customer duplicate and search body, property search and tenant denial",
    );
  } finally {
    await a.context.close();
  }
});

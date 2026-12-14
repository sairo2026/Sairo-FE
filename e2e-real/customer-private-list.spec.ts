import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { ensureWorld, loginAs } from "./support/journey-world";
import { expect, test } from "./support/test";

const SLICE = "/api/customers/slice";
const COUNT = "/api/customers/count";

async function verifySearch(page: Page, keyword: string, matches: number) {
  let keywordUrls = 0;
  page.on("request", (request) => {
    if (decodeURIComponent(request.url()).includes(keyword)) keywordUrls++;
  });
  const responseFor = (path: string) =>
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === path &&
        response.request().method() === "POST" &&
        response.request().postDataJSON()?.criteria?.keyword === keyword,
    );
  await page.goto("/customers");
  await page.getByRole("searchbox", { name: "고객 검색" }).fill(keyword);
  const result = responseFor(SLICE);
  await page.getByRole("button", { name: "검색", exact: true }).click();
  const slice = await result;
  expect(slice.status()).toBe(200);
  expect(slice.headers()["cache-control"]).toContain("no-store");
  expect(new URL(slice.url()).search).toBe("");
  expect(await slice.json()).toMatchObject({
    items: Array.from({ length: matches }, () => expect.objectContaining({ name: keyword })),
    hasNext: false,
  });
  if (matches) await expect(page.getByRole("link", { name: keyword, exact: true })).toBeVisible();
  else await expect(page.getByText("조건에 맞는 고객이 없습니다.", { exact: false })).toBeVisible();
  const count = responseFor(COUNT);
  await page.getByRole("button", { name: "전체 건수 확인", exact: true }).click();
  const total = await count;
  expect(total.status()).toBe(200);
  expect(total.headers()["cache-control"]).toContain("no-store");
  expect(new URL(total.url()).search).toBe("");
  expect(await total.json()).toEqual({ totalElements: matches });
  expect(keywordUrls).toBe(0);
}

test("고객 검색과 전체 건수는 고정 주소의 본문을 쓰고 사무소별 결과를 분리한다", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  const world = await ensureWorld(browser, request);
  const customerName = `합성검색고객${randomUUID().slice(0, 8)}`;
  const owner = await loginAs(browser, world.a.owner.email);
  try {
    const { page } = owner;
    await page.goto("/customers/new");
    await page.getByLabel(/^이름/).fill(customerName);
    await page.getByLabel("연락처", { exact: true }).fill("01077776666");
    await page.getByLabel(/^담당 공인중개사/).selectOption({ label: world.a.owner.name });
    await page.getByLabel(/^수집 경로/).fill("합성 시험");
    await page.getByLabel(/^처리 근거/).selectOption("CONSENT");
    await page.getByLabel(/^수집 목적/).fill("합성 시험");
    await page.getByLabel(/^보유 기한/).fill("2029-11-10");
    await page.getByRole("button", { name: "등록", exact: true }).click();
    await expect(page).toHaveURL(/\/customers\/\d+$/);
    await verifySearch(page, customerName, 1);
    console.log(
      "SAIRO-EVIDENCE customer body search own office slice/count HTTP 200, URL keyword 0",
    );
  } finally {
    await owner.context.close();
  }
  const other = await loginAs(browser, world.b.owner.email);
  try {
    await verifySearch(other.page, customerName, 0);
    console.log("SAIRO-EVIDENCE customer body search separate office returned zero matches");
  } finally {
    await other.context.close();
  }
});

import type { BrowserContext } from "@playwright/test";
import { expect, test } from "./support/test";
import { pageApi } from "./support/flows";
import { ensureWorld, loginAs } from "./support/journey-world";
import { clockOffsetMs } from "./support/env";
import { xsrfHeaders } from "./support/ops";

type Property = { propertyId: number; version: number; commonAreaSqm?: number | null };
type Offer = { offerId: number; version: number };
type Results = { items: { propertyId: number; name: string }[] };
const runKey = `격리 중개검색 ${Date.now().toString(36)}`;

function dateAfter(days: number) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(
    new Date(Date.now() + clockOffsetMs() + days * 86_400_000),
  );
}

async function patch(context: BrowserContext, path: string, version: number, data: object) {
  return context.request.patch(path, {
    headers: { "If-Match": String(version), ...(await xsrfHeaders(context)) },
    data,
    maxRetries: 0,
  });
}

test("공용면적과 지역·입주·가격·활성 거래의 경계를 실제 목록에서 확인한다", async ({
  browser,
  request,
}) => {
  test.setTimeout(240_000);
  const world = await ensureWorld(browser, request);
  const { context, page } = await loginAs(browser, world.a.owner.email);
  const moveInBy = dateAfter(7);
  try {
    await page.goto("/properties/new");
    const manager = await page
      .getByLabel("담당 공인중개사")
      .getByRole("option", { name: world.a.owner.name })
      .getAttribute("value");
    const category = await page
      .getByLabel("건물 카테고리")
      .getByRole("option", { name: "아파트" })
      .getAttribute("value");
    expect(Number(manager)).toBeGreaterThan(0);
    expect(Number(category)).toBeGreaterThan(0);

    async function seed(
      index: number,
      neighborhood: string,
      input: { date?: string; negotiable?: boolean; area?: number },
    ) {
      const created = await pageApi<Property>(page, "POST", "/api/properties", {
        name: `${runKey} ${index}`,
        categoryId: Number(category),
        managingMembershipId: Number(manager),
        address: `서울특별시 ${neighborhood} 격리검증로 ${100 + index}`,
        commonAreaSqm: input.area ?? 12.34,
        exclusiveAreaSqm: 55,
        supplyAreaSqm: 70,
        moveInDate: input.date ?? null,
        moveInNegotiable: input.negotiable ?? false,
      });
      expect(created.status).toBe(201);
      const path = `/api/properties/${created.body.propertyId}`;
      const offer = await pageApi<Offer>(page, "POST", `${path}/offers`, {
        dealType: "SALE",
        salePrice: 200_000_000,
      });
      expect(offer.status).toBe(201);
      const detail = await pageApi<Property>(page, "GET", path);
      expect(detail.status).toBe(200);
      const activation = await patch(context, path, detail.body.version, {
        registrationStage: "ACTIVE",
      });
      expect(activation.status()).toBe(200);
      return { id: created.body.propertyId, path };
    }

    const matching = await seed(1, "강남구", { date: moveInBy });
    await seed(2, "종로구", { date: moveInBy });
    await seed(3, "강남구", { date: dateAfter(8) });
    await seed(4, "강남구", { negotiable: true });
    await seed(5, "강남구", { area: 12.33, date: moveInBy });
    await seed(6, "강남구", {});
    const completed = await seed(7, "강남구", { date: moveInBy });
    const lease = await pageApi(page, "POST", `${completed.path}/offers`, {
      dealType: "JEONSE",
      depositAmount: 200_000_000,
    });
    expect(lease.status).toBe(201);
    const signed = await pageApi<{ contractStatus: string }>(
      page,
      "POST",
      `${completed.path}/contracts`,
      {
        dealType: "SALE",
        managingMembershipId: Number(manager),
        signedDate: dateAfter(-1),
        balanceDueDate: dateAfter(30),
        salePrice: 200_000_000,
        sellerLandlordParties: [{ name: "Fixture Seller" }],
        buyerTenantParties: [{ name: "Fixture Buyer" }],
      },
    );
    expect(signed.status).toBe(201);
    expect(signed.body.contractStatus).toBe("SIGNED");
    const filters = new URLSearchParams({
      keyword: runKey,
      searchScope: "AVAILABLE",
      dealType: "SALE",
      region: "서울 강남구",
      areaType: "COMMON",
      areaMin: "12.34",
      areaMax: "12.34",
      priceMin: "200000000",
      priceMax: "200000000",
      moveInType: "FIXED",
      moveInBy,
    });
    async function results(query: URLSearchParams) {
      const response = await pageApi<Results>(page, "GET", `/api/properties?${query}`);
      expect(response.status).toBe(200);
      return response.body.items.map((item) => item.propertyId);
    }
    expect(await results(filters)).toEqual([matching.id]);
    const leaseFilters = new URLSearchParams(filters);
    leaseFilters.set("dealType", "JEONSE");
    expect(await results(leaseFilters)).toEqual([completed.id]);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/properties");
    await page
      .getByLabel("지역", { exact: true })
      .count()
      .then((count) => expect(count).toBe(0));
    await page.getByRole("switch", { name: "중개 가능한 거래만" }).click();
    await page.getByLabel("지역", { exact: true }).fill("서울특별시 강남구");
    await page.getByLabel("입주 조건").selectOption("NEGOTIABLE");
    const applied = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname === "/api/properties" && url.searchParams.get("moveInType") === "NEGOTIABLE"
      );
    });
    await page.getByRole("button", { name: "조건 적용" }).click();
    expect((await applied).status()).toBe(200);
    await expect(page.getByRole("link", { name: `${runKey} 4` })).toBeVisible();
    await expect(page.getByRole("link", { name: `${runKey} 6` })).toHaveCount(0);

    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
    }));
    expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport + 1);

    const before = await pageApi<Property>(page, "GET", matching.path);
    expect(before.body.commonAreaSqm).toBe(12.34);
    const unchanged = await patch(context, matching.path, before.body.version, {
      memo: "공용면적 유지 격리 확인",
    });
    expect(unchanged.status()).toBe(200);
    const after = (await unchanged.json()) as Property;
    expect(after.commonAreaSqm).toBe(12.34);
    const cleared = await patch(context, matching.path, after.version, { commonAreaSqm: null });
    expect(cleared.status()).toBe(200);
    expect(((await cleared.json()) as Property).commonAreaSqm).toBeNull();
    const reread = await pageApi<Property>(page, "GET", matching.path);
    expect(reread.body.commonAreaSqm).toBeNull();
    expect(await results(filters)).toEqual([]);

    const other = await loginAs(browser, world.b.owner.email);
    try {
      const hidden = await pageApi<Results>(other.page, "GET", `/api/properties?${filters}`);
      expect(hidden.status).toBe(200);
      expect(hidden.body.items).toEqual([]);
    } finally {
      await other.context.close();
    }
    console.log(
      "SAIRO-EVIDENCE combined region price area fixed date scope, completed offer excluded, other type and office isolation",
    );
    console.log(
      "SAIRO-EVIDENCE optional common area persisted, omission preserved, explicit null cleared",
    );
  } finally {
    await context.close();
  }
});

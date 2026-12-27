import { expect, test } from "@playwright/test";
import { settle, useMockOfficeRole } from "../support/app";
import { callMockApi } from "../support/scenario";

// 개발플로우 4장 시나리오 3: 고객 등록 → 희망조건 입력 → 후보 매물 필터 조회
test.describe("시나리오 3 고객 등록부터 후보 매물 조회까지", () => {
  test("고객을 등록하고 희망조건을 저장한 뒤 후보 매물을 연다", async ({ page }) => {
    await useMockOfficeRole(page, "OWNER");

    await test.step("/customers/new에서 담당자·수집근거·목적·보유기한을 넣어 고객을 등록한다", async () => {
      await page.goto("/customers");
      await page.getByRole("link", { name: "고객 등록" }).click();
      await expect(page.getByRole("heading", { name: "고객 등록" })).toBeVisible();
      await page.getByLabel(/^이름/).fill("신규고객");
      await page.getByLabel("연락처", { exact: true }).fill("01099998888");
      await page.getByLabel(/^담당자/).selectOption("2");
      await page.getByLabel(/^수집 경로/).fill("전화 문의");
      await page.getByLabel(/^처리 근거/).selectOption("CONSENT");
      await page.getByLabel(/^수집 목적/).fill("매물 상담");
      await page.getByLabel(/^보유 기한/).fill("2029-11-10");
      await page.getByRole("button", { name: "등록", exact: true }).click();
      await expect(page).toHaveURL(/\/customers\/9\d\d$/);
      await expect(page.getByRole("heading", { level: 1, name: "신규고객" })).toBeVisible();
    });

    await test.step("희망조건 탭에서 월세 조건과 희망 지역을 저장한다", async () => {
      await page.getByRole("tab", { name: "희망조건" }).click();
      await expect(page.getByText("등록된 희망조건이 없습니다.")).toBeVisible();
    await captureField(page, 12);
      await page.getByRole("button", { name: "희망조건 추가" }).click();
      await page.getByLabel("거래유형").selectOption("MONTHLY");
      await page.getByLabel("보증금 상한 (만원)").fill("3000");
      await page.getByLabel("희망 지역").fill("성북구, 종로구");
      await page.getByRole("button", { name: "저장", exact: true }).click();
      await expect(page.getByText("희망조건을 등록했습니다.")).toBeVisible();
      await expect(page.getByText("성북구, 종로구")).toBeVisible();
    await captureField(page, 13);
    });

    await test.step("후보 매물 보기로 조건에 맞는 매물 목록을 연다", async () => {
      await page.getByRole("button", { name: "후보 매물 보기" }).click();
      await expect(page.getByText(/적합성을 보증하지 않습니다/)).toBeVisible();
      await expect(page.getByRole("link", { name: "국민대 앞 아파트" })).toBeVisible();
      await expect(page.getByRole("button", { name: "후보 매물 닫기" })).toBeVisible();
    await captureField(page, 14);
    });
  });

  test("후보 매물이 희망조건 값으로 걸러진다", async ({ page }) => {
    await useMockOfficeRole(page, "OWNER");
    await page.goto("/customers/301");
    await settle(page);

    type Candidates = { items: { propertyId: number; dealType: string }[] };
    async function createProperty(
      body: { name: string; address: string; exclusiveAreaSqm: number },
      offer: Record<string, unknown>,
    ): Promise<number> {
      const created = await callMockApi(page, "POST", "/api/properties", {
        ...body,
        categoryId: 6,
      });
      expect(created.status).toBe(201);
      const propertyId = (created.body as { propertyId: number }).propertyId;
      const offered = await callMockApi(
        page,
        "POST",
        `/api/properties/${propertyId}/offers`,
        offer,
      );
      expect(offered.status).toBe(201);
      return propertyId;
    }
    async function candidatesOf(condition: Record<string, unknown>): Promise<number[]> {
      const created = await callMockApi(page, "POST", "/api/customers/301/demand-conditions", {
        regions: [],
        ...condition,
      });
      expect(created.status).toBe(201);
      const conditionId = (created.body as { conditionId: number }).conditionId;
      const listed = await callMockApi(
        page,
        "GET",
        `/api/demand-conditions/${conditionId}/candidate-properties`,
      );
      expect(listed.status).toBe(200);
      return (listed.body as Candidates).items.map((item) => item.propertyId).sort();
    }

    const sale = await createProperty(
      { name: "종로 매매 아파트", address: "서울특별시 종로구 사직로 1", exclusiveAreaSqm: 84 },
      { dealType: "SALE", salePrice: 500_000_000 },
    );
    const jeonse = await createProperty(
      { name: "성북 전세 아파트", address: "서울특별시 성북구 보문로 9", exclusiveAreaSqm: 45 },
      { dealType: "JEONSE", depositAmount: 300_000_000 },
    );
    const monthly = 501;

    await test.step("거래유형이 같은 진행 중 제안만 후보가 된다", async () => {
      expect(await candidatesOf({ dealType: "SALE" })).toEqual([sale]);
      expect(await candidatesOf({ dealType: "JEONSE" })).toEqual([jeonse]);
      expect(await candidatesOf({ dealType: "MONTHLY" })).toEqual([monthly]);
    });

    await test.step("금액 하한과 상한이 제안 금액에 적용된다", async () => {
      expect(await candidatesOf({ dealType: "SALE", priceMin: 400_000_000 })).toEqual([sale]);
      expect(await candidatesOf({ dealType: "SALE", priceMin: 600_000_000 })).toEqual([]);
      expect(await candidatesOf({ dealType: "SALE", priceMax: 499_999_999 })).toEqual([]);
      expect(await candidatesOf({ dealType: "JEONSE", depositMax: 300_000_000 })).toEqual([jeonse]);
      expect(await candidatesOf({ dealType: "JEONSE", depositMax: 200_000_000 })).toEqual([]);
      expect(
        await candidatesOf({ dealType: "MONTHLY", depositMax: 30_000_000, rentMax: 1_000_000 }),
      ).toEqual([monthly]);
      expect(await candidatesOf({ dealType: "MONTHLY", rentMax: 800_000 })).toEqual([]);
    });

    await test.step("전용면적과 카테고리가 맞아야 한다", async () => {
      expect(await candidatesOf({ dealType: "SALE", areaMin: 80, areaMax: 90 })).toEqual([sale]);
      expect(await candidatesOf({ dealType: "SALE", areaMin: 90 })).toEqual([]);
      expect(await candidatesOf({ dealType: "SALE", categoryId: 6 })).toEqual([sale]);
      expect(await candidatesOf({ dealType: "SALE", categoryId: 3 })).toEqual([]);
    });

    await test.step("희망 지역 가운데 하나가 주소에 들어 있으면 후보가 된다", async () => {
      expect(await candidatesOf({ dealType: "SALE", regions: ["종로구"] })).toEqual([sale]);
      expect(await candidatesOf({ dealType: "SALE", regions: ["성북구"] })).toEqual([]);
      expect(await candidatesOf({ dealType: "SALE", regions: ["성북구", "종로구"] })).toEqual([
        sale,
      ]);
    });

    await test.step("진행 중이 아닌 제안은 후보에서 빠진다", async () => {
      const offers = await callMockApi(page, "GET", `/api/properties/${sale}/offers`);
      const offer = (offers.body as { items: { offerId: number; version: number }[] }).items[0];
      if (!offer) throw new Error("매물 제안이 없습니다.");
      const closed = await callMockApi(
        page,
        "PATCH",
        `/api/properties/${sale}/offers/${offer.offerId}`,
        { status: "WITHDRAWN" },
        { "If-Match": String(offer.version) },
      );
      expect(closed.status).toBe(200);
      expect(await candidatesOf({ dealType: "SALE" })).toEqual([]);
    });
  });
});

async function captureField(page: import('@playwright/test').Page, index: number) {
  const link = new URL(page.url());
  if (!['localhost','127.0.0.1'].includes(link.hostname)) throw new Error('Synthetic local only');
  await page.evaluate(async()=>{await document.fonts.ready;});
  await page.screenshot({
    path: 'visit-evidence/'+String(index).padStart(2,'0')+'-'+test.info().project.name+'.png',
    animations:'disabled',
    fullPage:true,
    mask:[page.locator('input[type="password"]:visible,input[inputmode="tel"]:visible,input[inputmode="email"]:visible,input[type="tel"]:visible,input[type="email"]:visible')],
    maskColor:'#E5E7EB',
  });
}

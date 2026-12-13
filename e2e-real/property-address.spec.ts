import { expect, test } from "./support/test";
import { pageApi } from "./support/flows";
import { ensureWorld, loginAs } from "./support/journey-world";

const roadAddress = "가상특별자치도 모형시 모형구 예제읍 테스트로 7-4";
const lotAddress = "가상특별자치도 모형시 모형구 예제읍 실험리 12-7";
const detailAddress = "시험 101동 202호";

test("기본 도로명·지번 조회 뒤 매물 및 면적을 저장하고 재조회한다", async ({
  browser,
  request,
}) => {
  test.setTimeout(180_000);
  expect(process.env.E2E_PROPERTY_ADDRESS_TEST).toBe("1");
  const world = await ensureWorld(browser, request);
  const { context, page } = await loginAs(browser, world.a.owner.email);
  try {
    await page.goto("/properties/new");
    await page.getByLabel(/^매물명/).fill("격리 도로명 면적 검증");
    await page.getByRole("combobox", { name: "건물 카테고리" }).selectOption({ label: "아파트" });
    const detail = page.getByLabel("상세 주소 (선택)");
    await detail.fill(detailAddress);
    await page.getByRole("button", { name: "주소 검색", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "기본 주소 검색" });
    const lookup = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/addresses/search",
    );
    const search = dialog.getByRole("searchbox", { name: "찾을 도로명 또는 지번" });
    await search.fill("테스트로 7-4");
    await search.press("Enter");
    const lookupResponse = await lookup;
    expect(lookupResponse.status()).toBe(200);
    expect(lookupResponse.headers()["cache-control"]).toContain("no-store");
    expect(lookupResponse.request().postDataJSON()).toEqual({ query: "테스트로 7-4" });
    expect(new URL(lookupResponse.url()).search).toBe("");
    await expect(dialog.getByText(`도로명 ${roadAddress}`)).toBeVisible();
    await expect(dialog.getByText(`지번 ${lotAddress}`)).toBeVisible();
    const lotLookup = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/addresses/search",
    );
    await search.fill("표본동 14");
    await search.press("Enter");
    const lotResponse = await lotLookup;
    expect(lotResponse.status()).toBe(200);
    expect(lotResponse.request().postDataJSON()).toEqual({ query: "표본동 14" });
    await expect(dialog.getByText("지번 가상특별자치도 모형시 모형구 표본동 14")).toBeVisible();
    await dialog.getByRole("button", { name: `도로명 주소 선택 ${roadAddress}` }).click();
    await expect(page.getByLabel("매물 주소")).toHaveValue(roadAddress);
    await expect(detail).toHaveValue(detailAddress);
    console.log(
      "SAIRO-EVIDENCE synthetic address POST catalog returns road and lot without detail",
    );

    await page.getByLabel("담당 공인중개사").selectOption({ label: world.a.owner.name });
    await page.getByText("전체 항목", { exact: true }).click();
    await page.getByLabel("전용면적").fill("84.99");
    await page.getByLabel("공급면적").fill("110");
    const duplicate = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/properties/duplicate-check",
    );
    await page.getByRole("button", { name: "활성 등록" }).click();
    const duplicateResponse = await duplicate;
    expect(duplicateResponse.status()).toBe(200);
    expect(duplicateResponse.request().method()).toBe("POST");
    expect(new URL(duplicateResponse.url()).search).toBe("");
    expect(duplicateResponse.request().postDataJSON()).toMatchObject({
      address: roadAddress,
      addressDetail: detailAddress,
    });
    await expect(page).toHaveURL(/\/properties\/\d+$/);
    const path = new URL(page.url()).pathname;
    await expect(page.getByText("약 25.71평")).toBeVisible();
    await expect(page.getByText("약 33.28평")).toBeVisible();
    const detailResponse = await pageApi(page, "GET", `/api${path}`);
    expect(detailResponse.status).toBe(200);
    expect(detailResponse.body).toMatchObject({
      address: roadAddress,
      addressDetail: detailAddress,
      exclusiveAreaSqm: 84.99,
      supplyAreaSqm: 110,
    });
    console.log("SAIRO-EVIDENCE duplicate check POST body and independent persisted sqm confirmed");
  } finally {
    await context.close();
  }
});

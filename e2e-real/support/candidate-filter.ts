import type { Page } from "@playwright/test";
import { loginViaUi, newMember, pageApi, type Member } from "./flows";
import { expect } from "./test";

export async function verifyCandidateFilter(page: Page, actor: Member) {
  const suffix = Date.now().toString(36);
  const houseNumber = String(Date.now()).slice(-7);
  const properties = [
    {
      name: `보증금 적합 ${suffix}`,
      address: `서울특별시 강남구 역삼로 ${houseNumber}-1`,
      deposit: 20_000_000,
    },
    {
      name: `보증금 초과 ${suffix}`,
      address: `서울특별시 강남구 역삼로 ${houseNumber}-2`,
      deposit: 90_000_000,
    },
    {
      name: `다른 지역 ${suffix}`,
      address: `부산광역시 해운대구 해운대로 ${houseNumber}`,
      deposit: 20_000_000,
    },
  ] as const;
  await loginViaUi(page, actor.email);

  for (const property of properties) {
    await page.goto("/properties/new");
    await page.getByLabel(/^매물명/).fill(property.name);
    await page.getByRole("combobox", { name: "건물 카테고리" }).selectOption({ label: "오피스텔" });
    await page.getByLabel("매물 주소").fill(property.address);
    await page.getByLabel("담당 공인중개사").selectOption({ label: actor.name });
    await page.getByRole("button", { name: "활성 등록" }).click();
    await expect(page).toHaveURL(/\/properties\/\d+$/);
    const propertyId = new URL(page.url()).pathname.split("/").at(-1);
    const offer = await pageApi(page, "POST", `/api/properties/${propertyId}/offers`, {
      dealType: "MONTHLY",
      depositAmount: property.deposit,
      monthlyRentAmount: 900_000,
    });
    expect(offer.status).toBe(201);
  }

  const customer = newMember("후보 조건 검증 고객");
  await page.goto("/customers/new");
  await page.getByLabel(/^이름/).fill(customer.name);
  await page.getByLabel("연락처", { exact: true }).fill(customer.phone.replaceAll("-", ""));
  await page.getByLabel(/^담당 공인중개사/).selectOption({ label: actor.name });
  await page.getByLabel(/^수집 경로/).fill("합성 문의");
  await page.getByLabel(/^처리 근거/).selectOption("CONSENT");
  await page.getByLabel(/^수집 목적/).fill("후보 조건 시험");
  await page.getByLabel(/^보유 기한/).fill("2029-11-10");
  await page.getByRole("button", { name: "등록", exact: true }).click();
  await expect(page).toHaveURL(/\/customers\/\d+$/);

  await page.getByRole("tab", { name: "희망조건" }).click();
  await page.getByRole("button", { name: "희망조건 추가" }).click();
  await page.getByLabel("거래유형").selectOption("MONTHLY");
  await page.getByRole("combobox", { name: "카테고리" }).selectOption({ label: "오피스텔" });
  await page.getByLabel("보증금 하한 (만원)").fill("1000");
  await page.getByLabel("보증금 상한 (만원)").fill("3000");
  await page.getByLabel("희망 지역").fill("강남구");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByText("희망조건을 등록했습니다.")).toBeVisible();
  await page.getByRole("button", { name: "후보 매물 보기" }).click();

  const link = (property: (typeof properties)[number]) =>
    page.getByRole("link", { name: property.name, exact: true });
  await expect(link(properties[0])).toBeVisible();
  await expect(link(properties[1])).toHaveCount(0);
  await expect(link(properties[2])).toHaveCount(0);
  await page.getByRole("button", { name: "희망조건 수정" }).click();
  await page.getByLabel("보증금 상한 (만원)").fill("10000");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByText("희망조건을 수정했습니다.")).toBeVisible();
  await page.getByRole("button", { name: "후보 매물 보기" }).click();
  await expect(link(properties[0])).toBeVisible();
  await expect(link(properties[1])).toBeVisible();
  await expect(link(properties[2])).toHaveCount(0);
}

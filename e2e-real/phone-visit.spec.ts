import { expect, test } from "./support/test";
import { createCustomer, createProperty, phoneOf } from "./support/followup";
import { pageApi } from "./support/flows";
import { ensureWorld, loginAs } from "./support/journey-world";
import { clockOffsetMs } from "./support/env";

type ContactRecord = { id: number; recordKind: string; contactMethod: string; memo: string };

test("전화로 합의한 방문 기록을 저장하고 일정과 사무소 접근 권한을 유지한다", async ({
  browser,
  request,
}) => {
  test.setTimeout(180_000);
  const world = await ensureWorld(browser, request);
  const { context, page } = await loginAs(browser, world.a.owner.email);
  try {
    const propertyName = "격리 전화 방문 아파트";
    const customerName = "격리 전화 방문 고객";
    const memo = "전화 합의 내용을 기록하는 격리 시험";
    const propertyPath = await createProperty(page, propertyName, world.a.owner.name);
    const propertyId = Number(propertyPath.split("/").at(-1));
    await createCustomer(
      page,
      customerName,
      "phone-visit@launch-e2e.example.invalid",
      world.a.owner.name,
      phoneOf("04"),
    );
    await page.goto("/coordinations/new");
    await page
      .getByRole("radio", { name: new RegExp(customerName) })
      .first()
      .check({ force: true });
    await page.getByRole("checkbox", { name: `${propertyName} 선택` }).check({ force: true });
    await page.getByRole("button", { name: "조율 만들기" }).click();
    await expect(page).toHaveURL(/\/coordinations\/\d+$/);
    const detailPath = `/api${new URL(page.url()).pathname.replace("/coordinations/", "/visit-coordinations/")}`;
    const contactPath = `${detailPath}/contact-records`;
    const before = await pageApi(page, "GET", detailPath);
    expect(before.status).toBe(200);
    await page.getByRole("button", { name: "방문 연락 기록 추가" }).click();
    const form = page.getByRole("dialog", { name: "방문 연락 기록 남기기" });
    await form.getByRole("radio", { name: "전화로 합의한 방문" }).check({ force: true });
    await form.getByRole("radio", { name: "고객", exact: true }).check({ force: true });
    await form.getByRole("radio", { name: "전화", exact: true }).check({ force: true });
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(
      new Date(Date.now() + clockOffsetMs() + 86_400_000),
    );
    await form.getByLabel("방문 예정 날짜").fill(date);
    await form.getByLabel("방문 예정 시각").fill("13:00");
    await form.getByLabel("방문할 매물 (선택)").selectOption(String(propertyId));
    await form.getByLabel("메모 (선택)").fill(memo);
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" && new URL(response.url()).pathname === contactPath,
    );
    await form.getByRole("button", { name: "연락 기록 저장" }).click();
    const response = await saved;
    expect(response.status()).toBe(201);
    expect(response.request().postDataJSON()).toMatchObject({
      recordKind: "PHONE_AGREED",
      contactParty: "CUSTOMER",
      contactMethod: "PHONE",
      propertyId,
      outsideApprovedTime: false,
    });
    await expect(page.getByText(/방문 연락 기록을 남겼습니다/)).toBeVisible();
    const persisted = (await response.json()) as ContactRecord;
    const list = await pageApi<{ items: ContactRecord[] }>(page, "GET", contactPath);
    expect(list.status).toBe(200);
    expect(list.body.items).toMatchObject([{ id: persisted.id, recordKind: "PHONE_AGREED", memo }]);
    const after = await pageApi(page, "GET", detailPath);
    expect(after.status).toBe(200);
    expect(after.body).toMatchObject(before.body as object);
    await page.reload();
    await expect(
      page.getByRole("list", { name: "방문 연락 기록 목록" }).getByText(memo),
    ).toBeVisible();

    const other = await loginAs(browser, world.b.owner.email);
    try {
      const inaccessible = await pageApi(other.page, "GET", contactPath);
      expect(inaccessible.status).toBe(404);
    } finally {
      await other.context.close();
    }
    console.log(
      "SAIRO-EVIDENCE phone visit contact persisted once, schedule unchanged, other office 404",
    );
  } finally {
    await context.close();
  }
});

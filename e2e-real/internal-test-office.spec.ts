import { expect, test } from "@playwright/test";
import { operatorStepUpViaDialog, storedOperatorLogin } from "./support/ops";
import { sqlRows } from "./support/tenancy-db";

const apiPath = "/api/ops/billing/internal-test-offices";
const pagePath = "/ops/billing/internal-test-offices";

test("격리 환경에서 결제담당만 내부 시험 사무소를 분류할 수 있다", async ({ browser }) => {
  expect(sqlRows<{ id: number }>("SELECT id FROM office WHERE id = 1")).toEqual([{ id: 1 }]);
  const reviewer = await storedOperatorLogin(browser, "reviewer");
  const billing = await storedOperatorLogin(browser, "billing");
  try {
    await reviewer.page.goto(pagePath);
    await expect(
      reviewer.page.getByRole("heading", { name: "이 화면을 볼 수 있는 운영 역할이 아닙니다" }),
    ).toBeVisible();
    expect((await reviewer.context.request.get(apiPath)).status()).toBe(403);

    const operator = await billing.context.request.get("/api/ops/me");
    expect(operator.status()).toBe(200);
    const { name } = await operator.json();

    await billing.page.goto("/ops/billing");
    await billing.page.getByRole("link", { name: "내부 시험 사무소" }).click();
    await expect(billing.page).toHaveURL(new RegExp(`${pagePath}$`));
    await expect(billing.page.getByText("내부 시험으로 분류된 사무소가 없습니다.")).toBeVisible();
    await billing.page.getByLabel("사무소 ID").fill("1");
    await billing.page.getByLabel("분류 사유").fill("격리 업무 확인");
    await billing.page.getByRole("button", { name: "분류 검토" }).click();
    await expect(billing.page.getByText(/사무소 ID 1에 내부 시험 분류를 적용/)).toBeFocused();

    const changed = billing.page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `${apiPath}/1/classify` &&
        response.request().method() === "POST" &&
        response.status() !== 401,
    );
    await billing.page.getByRole("button", { name: "분류 확정" }).click();
    const outcome = await Promise.race([changed, operatorStepUpViaDialog(billing, name)]);
    const response = typeof outcome === "boolean" ? await changed : outcome;
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({
      officeId: 1,
      internalTest: true,
      reason: "격리 업무 확인",
    });
    await expect(
      billing.page.getByText("사무소 ID 1의 내부 시험 분류를 완료했습니다."),
    ).toBeVisible();
    await expect(billing.page.getByText("사무소 1 · 내부 시험")).toBeVisible();
  } finally {
    await reviewer.context.close();
    await billing.context.close();
  }
});

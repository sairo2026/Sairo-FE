import { expect, test, type Page } from "@playwright/test";

async function passStepUp(page: Page) {
  const dialog = page.getByRole("dialog", { name: "운영자 재인증" });
  await expect(dialog.getByText(/현재 로그인한 운영자/)).toBeVisible();
  await dialog.getByLabel("확인 코드").fill("123456");
  await dialog.getByRole("button", { name: "확인", exact: true }).click();
}

for (const width of [320, 390, 768, 1440]) {
  test(`출시 프로모션 정책 화면은 ${width}px에서 넘치지 않고 제안은 독립 승인을 기다린다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/ops/launch-promotion-policies");

    await expect(page.getByRole("heading", { name: "출시 프로모션 정책" })).toBeVisible();
    const table = page.getByRole("table", { name: "정책 변경 기록" });
    await expect(table.getByText("승인 완료")).toBeVisible();

    await page.getByLabel(/적용 시작 날짜/).fill("2027-01-01");
    await page.getByLabel(/가입 대상 시작일/).fill("2026-12-14");
    await page.getByLabel(/가입 대상 마감일/).fill("2027-04-13");
    await page.getByRole("textbox", { name: /무료 이용 개월 수/ }).fill("3");
    await page.getByRole("textbox", { name: /내부 근거 코드/ }).fill("extend-2027-01");
    await page.getByRole("button", { name: "정책 변경 제안" }).click();
    await passStepUp(page);

    await expect(page.getByText(/번 제안을 등록했습니다/)).toBeVisible();
    await expect(table.getByText("독립 승인 대기")).toBeVisible();
    // 제안한 운영자 본인에게는 승인 버튼이 없다.
    await expect(page.getByRole("button", { name: /번 제안 승인/ })).toHaveCount(0);

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
    const submit = await page.getByRole("button", { name: "정책 변경 제안" }).boundingBox();
    if (!submit) throw new Error("제안 버튼의 렌더링 영역을 확인할 수 없습니다.");
    expect(submit.x + submit.width).toBeLessThanOrEqual(width);
  });
}

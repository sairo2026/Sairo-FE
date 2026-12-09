import { expect, test, type Page } from "@playwright/test";
import { useMockTrustedDeviceEnabled } from "./support/app";

async function passStepUp(page: Page) {
  const dialog = page.getByRole("dialog", { name: "운영자 재인증" });
  await expect(dialog.getByText(/현재 로그인한 운영자/)).toBeVisible();
  await dialog.getByLabel("확인 코드").fill("123456");
  await dialog.getByRole("button", { name: "확인", exact: true }).click();
}

/** 가로로 넘치거나 화면 밖으로 나간 요소가 없는지 실제 배치 값으로 확인한다. */
async function expectNoHorizontalOverflow(page: Page, width: number) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
  for (const name of ["이 기기 신뢰하기", "모든 기기 신뢰 해제"]) {
    const button = page.getByRole("button", { name });
    if ((await button.count()) === 0) continue;
    const bounds = await button.boundingBox();
    if (!bounds) throw new Error(`${name} 버튼의 렌더링 영역을 확인할 수 없습니다.`);
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
  }
}

for (const width of [320, 390, 768, 1280]) {
  test(`내 보안 화면은 ${width}px에서 넘치지 않고 등록부터 현재 기기 해제까지 이어진다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    // 모의 서버의 신뢰 기기 기능은 기본이 꺼짐이라 켠 상태로 연다.
    await useMockTrustedDeviceEnabled(page);
    await page.goto("/ops/security");

    await expect(page.getByRole("heading", { name: "내 보안" })).toBeVisible();
    await expect(page.getByText("등록된 신뢰 기기가 없습니다.")).toBeVisible();
    await expectNoHorizontalOverflow(page, width);

    await page.getByLabel(/기기 이름/).fill("사무실 PC");
    await page.getByRole("button", { name: "이 기기 신뢰하기" }).click();
    await passStepUp(page);

    await expect(page.getByText("이 기기를 신뢰 기기로 등록했습니다.")).toBeVisible();
    await expect(page.getByText("이 기기", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "이 기기 신뢰하기" })).toHaveCount(0);
    await expectNoHorizontalOverflow(page, width);

    await page.getByRole("button", { name: "사무실 PC 신뢰 해제" }).click();
    await expect(page.getByText(/해제하면 바로 로그아웃됩니다/)).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "해제", exact: true }).click();
    await expect(page).toHaveURL(/\/ops\/login/);
  });
}

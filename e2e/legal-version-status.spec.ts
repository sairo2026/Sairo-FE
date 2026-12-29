import { expect, test } from "@playwright/test";

test.describe("약관 버전 주소의 응답 상태", () => {
  test("게시하지 않은 버전은 404 상태로 없는 페이지를 보여준다", async ({ page }) => {
    for (const path of ["/legal/terms?version=9.9", "/legal/policies/TERMS/9.9"]) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(404);
    }
  });

  test("현재·직전 시행 버전은 정상 상태로 보여준다", async ({ page }) => {
    const previous = await page.goto("/legal/terms?version=1.0");
    expect(previous?.status()).toBe(200);
    await expect(
      page.getByText("시행 버전 1.0 / 시행일 2026년 11월 10일", { exact: true }),
    ).toBeVisible();
    const current = await page.goto("/legal/terms?version=1.1");
    expect(current?.status()).toBe(200);
    await expect(
      page.getByText("시행 버전 1.1 / 시행일 2026년 12월 1일", { exact: true }),
    ).toBeVisible();
  });

  test("시행을 연기한 이용약관 1.2는 날짜 없이 연기 안내와 현행 1.1을 보여준다", async ({
    page,
  }) => {
    const notice =
      "이용약관 1.2의 시행을 연기합니다. 시행 일정은 필요한 확인을 마친 뒤 다시 안내하며, 그때까지 현행 이용약관 1.1이 계속 적용됩니다.";
    const announcement = await page.goto("/legal/notices/terms-1-2");
    expect(announcement?.status()).toBe(200);
    await expect(page.getByText(notice, { exact: true })).toBeVisible();
    await expect(page.locator("main")).not.toContainText(/12월 15일|시행 확인 대기|시행 예정/);

    const revision = await page.goto("/legal/terms?version=1.2");
    expect(revision?.status()).toBe(200);
    await expect(page.getByText(notice)).toBeVisible();
    await expect(
      page.getByText("시행 버전 1.2 / 시행일 추후 안내할 날", { exact: true }),
    ).toBeVisible();
    await expect(page.locator("main")).not.toContainText(/2026년 12월 15일|시행 확인 대기/);

    await page.goto("/legal/terms");
    await expect(
      page.getByText("시행 버전 1.1 / 시행일 2026년 12월 1일", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("listitem").filter({ hasText: "버전 1.2" }).filter({ hasText: "시행 연기" }),
    ).toBeVisible();
  });

  test("처리방침은 서버 표기 1.2.1로 열리고 먼저 안내한 1.2 주소와 원문도 남는다", async ({
    page,
    request,
  }) => {
    for (const path of ["/legal/privacy", "/legal/policies/PRIVACY/1.2.1"]) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(200);
      await expect(
        page.getByText("시행 버전 1.2.1 / 시행일 2026년 12월 22일", { exact: true }),
      ).toBeVisible();
    }
    const former = await page.goto("/legal/privacy?version=1.2");
    expect(former?.status()).toBe(200);
    await expect(
      page.getByText("시행 버전 1.2 / 시행일 2026년 12월 22일", { exact: true }),
    ).toBeVisible();
    const sources = await Promise.all(
      ["1.2.1", "1.2"].map(async (version) => {
        const response = await request.get(`/legal/source/PRIVACY/${version}`);
        expect(response.status(), version).toBe(200);
        return response.text();
      }),
    );
    expect(sources[1]).toBe(`${sources[0]}\n`);
  });

  test("없는 직전 약관 주소는 약관 목록으로 이동한다", async ({ page }) => {
    const response = await page.goto("/legal/previous/terms/9.9");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/legal$/);
  });
});

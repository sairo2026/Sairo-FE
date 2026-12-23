import { expect, test } from "@playwright/test";
import { useMockOfficeRole } from "./support/app";

test("업무 중 회원 세션이 만료되면 로그인 전에 사무소 화면과 입력창을 숨긴다", async ({ page }) => {
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/home");
  const workspace = page.locator("[data-workspace]");
  const openTask = page.getByRole("button", { name: /업무 만들기/ });
  await expect(openTask).toBeEnabled();
  await expect(workspace).toBeVisible();

  await page.evaluate(() => {
    const fetchNormally = window.fetch.bind(window);
    window.fetch = (input, options) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
      // 업무 만들기 창은 고객 선택 목록을 본문 조회(/slice)로 100명까지 읽는다.
      const body = typeof options?.body === "string" ? (JSON.parse(options.body) as unknown) : null;
      if (
        url.origin === location.origin &&
        url.pathname === "/api/customers/slice" &&
        (body as { size?: number } | null)?.size === 100
      ) {
        return Promise.resolve(
          Response.json(
            { code: "UNAUTHENTICATED", message: "로그인이 필요합니다." },
            { status: 401 },
          ),
        );
      }
      return fetchNormally(input, options);
    };
  });

  await openTask.click();
  const expired = page.getByRole("dialog", { name: "로그인 시간이 끝났습니다" });
  await expect(expired).toBeVisible();
  await expect(workspace).toHaveCount(0);
  await expect(page.getByLabel("할 일 제목")).toHaveCount(0);

  await expired.getByRole("button", { name: "로그인하기" }).click();
  // 다시 로그인하면 보던 화면으로 돌아오도록 경로만 넘긴다(쿼리·해시 제외).
  await expect(page).toHaveURL(/\/login\?next=%2Fhome$/);
  await expect(expired).toHaveCount(0);
  await expect(workspace).toHaveCount(0);
});

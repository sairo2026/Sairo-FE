import { randomBytes } from "node:crypto";
import { measureLayout, openMobile } from "./support/mobile-visit-journey";
import { expect, test } from "./support/test";

for (const width of [390, 320]) {
  test(`잘못된 고객과 승인자 공개 링크를 ${width}px 화면에서 안내한다`, async ({ browser }) => {
    const { context, page } = await openMobile(browser, width);
    try {
      for (const [path, accessPath] of [
        ["visit-responses", "/api/public/customer-visit-links/access/read"],
        ["approver", "/api/public/approver-property-links/access/conditions/read"],
      ] as const) {
        const unknownToken = randomBytes(32).toString("base64url");
        const rejected = page.waitForResponse(
          (response) =>
            response.request().method() === "POST" &&
            new URL(response.url()).pathname === accessPath,
          { timeout: 25_000 },
        );
        const document = await page.goto(`/${path}/${unknownToken}`);
        expect(document?.headers()["referrer-policy"]).toBe("no-referrer");
        expect(document?.headers()["cache-control"]).toContain("no-store");
        const response = await rejected;
        expect(response.status()).toBe(404);
        expect(new URL(response.url()).search).toBe("");
        expect(response.request().postDataJSON()).toEqual({ token: unknownToken });
        await expect(page.getByRole("heading", { name: "링크를 열 수 없습니다" })).toBeVisible();
        await measureLayout(
          page,
          page.getByText(/입력하신 내용은 정해진 보관 기간|받은 링크를 다시 확인해 주세요/),
          width,
        );
      }
    } finally {
      await context.close();
    }
  });
}

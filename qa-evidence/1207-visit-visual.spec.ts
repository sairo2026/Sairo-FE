import { expect, test } from "@playwright/test";
import { useMockOfficeRole } from "../support/app";
import { clientNavigate, fixMockClock } from "../support/scenario";
import { confirmBothVisits } from "../support/visit-flow";

test("visually checks nine tiles and the confirmed layout across four supported widths", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await fixMockClock(page);
  await useMockOfficeRole(page, "OWNER");
  await confirmBothVisits(page);
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 940 });
    await clientNavigate(page, "/coordinations");
    const tiles = page.getByRole("group", { name: "상태별 건수" });
    await expect(tiles.getByRole("button")).toHaveCount(9);
    const planned = tiles.getByRole("button", { name: /^방문 예정/ });
    await expect(planned).toBeVisible();
    const style = await planned.evaluate((node) => ({
      width: node.getBoundingClientRect().width,
      height: node.getBoundingClientRect().height,
      background: getComputedStyle(node).backgroundColor,
      color: getComputedStyle(node).color,
    }));
    expect(style.width).toBeLessThanOrEqual(140);
    expect(style.width).toBeGreaterThan(110);
    expect(style).toMatchObject({
      height: 88,
      background: "rgb(236, 253, 243)",
      color: "rgb(21, 128, 61)",
    });
    if (width === 320) {
      const firstRow = await tiles
        .getByRole("list", { name: "조율 끝" })
        .getByRole("button")
        .evaluateAll((nodes) =>
          nodes
            .slice(0, 2)
            .map((node) => ({
              x: node.getBoundingClientRect().left,
              y: node.getBoundingClientRect().top,
            })),
        );
      expect(firstRow[0].y).toBe(firstRow[1].y);
      expect(firstRow[0].x).toBeLessThan(firstRow[1].x);
    }
    await planned.focus();
    await page.keyboard.press("Enter");
    await expect(planned).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('a[href="/coordinations/801"]').first()).toBeVisible();
    await tiles.screenshot({ path: `qa-captures/tiles-${width}.png`, animations: "disabled" });
    await clientNavigate(page, "/coordinations/801");
    await expect(page.getByRole("heading", { name: "확정된 방문 2건" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "조율 요약" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "지금 할 일" })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({
      path: `qa-captures/confirmed-${width}.png`,
      fullPage: true,
      animations: "disabled",
    });
  }
});

test("opens the public policy from both customer time forms and preserves selected times", async ({
  page,
}) => {
  await fixMockClock(page);
  const token = "customer-token-0000001";
  const direct = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/public/customer-visit-links/" + token,
  );
  await page.goto("/visit-responses/" + token);
  const response = await direct;
  expect(response.status()).toBe(200);
  const safeFixture = await response.json();
  await page.addInitScript((fixture) => {
    const fetchFromApp = window.fetch;
    window.fetch = (input, options) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
      if (
        url.origin === location.origin &&
        url.pathname === "/api/public/customer-visit-links/portal/requests/71"
      ) {
        return Promise.resolve(Response.json(fixture));
      }
      return fetchFromApp(input, options);
    };
  }, safeFixture);

  for (const route of ["/visit-responses/" + token, "/visit/portal/71"]) {
    await page.goto(route);
    await page.getByRole("button", { name: "11월 12일 (목)" }).click();
    await page.getByRole("button", { name: "10:00", exact: true }).click();
    const draft = page.getByText("선택한 시간 · 11월 12일 10:00~10:30");
    await expect(draft).toBeVisible();
    const privacy = page.getByRole("link", { name: "개인정보처리방침 (새 탭)" });
    await expect(privacy).toHaveAttribute("rel", "noreferrer");
    const opened = page.waitForEvent("popup");
    await privacy.click();
    const policy = await opened;
    await policy.waitForURL("**/legal/privacy");
    expect(await policy.evaluate(() => document.referrer)).toBe("");
    await policy.close();
    await expect(draft).toBeVisible();
    await expect(privacy).toBeVisible();
    await page.screenshot({
      path: route.endsWith("/71")
        ? "qa-captures/privacy-portal.png"
        : "qa-captures/privacy-link.png",
      fullPage: true,
    });
  }
  await page.goto("/visit-responses/customer-expired-0000001");
  await expect(page.getByRole("link", { name: "개인정보 관련 문의 안내" })).toHaveAttribute(
    "href",
    "/legal/privacy",
  );
});

import { FRONT_ORIGIN } from "./support/env";
import { loginViaUi, pageApi } from "./support/flows";
import { ensureWorld } from "./support/journey-world";
import { expect, test } from "./support/test";

test("운영 빌드 PWA 재연결은 로그인 상태를 서버에서 다시 읽고 업무 응답을 저장하지 않는다", async ({
  browser,
  request,
}) => {
  const world = await ensureWorld(browser, request);
  const context = await browser.newContext({ baseURL: FRONT_ORIGIN, serviceWorkers: "allow" });
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === FRONT_ORIGIN
      ? route.continue()
      : route.abort("blockedbyclient"),
  );
  try {
    const page = await context.newPage();
    await loginViaUi(page, world.a.owner.email, /\/(home|billing)$/);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    expect(
      await page.evaluate(
        () =>
          new URL(navigator.serviceWorker.controller?.scriptURL ?? "/", location.origin).pathname,
      ),
    ).toBe("/sairo-pwa.js");
    const worker = await page.request.get("/sairo-pwa.js");
    expect(worker.status()).toBe(200);
    expect(worker.headers()["cache-control"]).toBe("no-store");
    expect(worker.headers()["content-security-policy"]).toBe(
      "default-src 'self'; connect-src 'self'",
    );
    expect(
      (await pageApi<{ officeId: number }>(page, "GET", "/api/offices/current")).body.officeId,
    ).toBe(world.a.officeId);

    await context.setOffline(true);
    const offline = await page.goto("/home?pwa-offline-test=1");
    console.log(`SAIRO-EVIDENCE offline document HTTP ${offline?.status() ?? 0}`);
    expect(offline?.status()).toBe(503);
    expect(offline?.fromServiceWorker()).toBe(true);
    expect(offline?.headers()["cache-control"]).toBe("no-store");
    await expect(
      page.getByRole("heading", { name: "네트워크 연결을 확인해 주세요" }),
    ).toBeVisible();
    await expect(page.getByText(world.a.officeName)).toHaveCount(0);
    expect(await page.evaluate(() => caches.keys())).toEqual([]);

    await context.setOffline(false);
    await page.getByRole("link", { name: "다시 시도" }).click();
    await expect(page.getByRole("heading", { name: "네트워크 연결을 확인해 주세요" })).toHaveCount(
      0,
    );
    const office = await pageApi<{ officeId: number }>(page, "GET", "/api/offices/current");
    expect(office.status).toBe(200);
    expect(office.body.officeId).toBe(world.a.officeId);
    expect(await page.evaluate(() => caches.keys())).toEqual([]);
    console.log(
      "SAIRO-EVIDENCE PWA offline 503, server office read 200 after reconnection, no cache storage",
    );
  } finally {
    await context.close();
  }
});

import { API_ORIGIN, FRONT_ORIGIN } from "./support/env";
import { createCustomer } from "./support/followup";
import { loginViaUi, pageApi } from "./support/flows";
import { ensureWorld, type JourneyWorld } from "./support/journey-world";
import { expect, test } from "./support/test";

// 설치한 웹앱과 같은 조건(서비스 워커 허용, 시작 주소 /home)으로 실제 서버에 저장하고 다시 본다.
// 설치 창 자체와 Chrome을 완전히 끈 뒤의 로그인은 사람이 PC에서 확인한다.

test.describe.configure({ timeout: 300_000 });

let world: JourneyWorld;

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  world = await ensureWorld(browser, request);
});

test("설치형 앱 조건에서 창을 다시 열어도 로그인과 저장한 자료가 남고 오프라인 안내 뒤 이어서 쓴다", async ({
  browser,
}) => {
  const name = `설치앱고객${Date.now().toString(36).slice(-5)}`;
  const context = await browser.newContext({
    baseURL: FRONT_ORIGIN,
    serviceWorkers: "allow",
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
  });
  const local = new Set([API_ORIGIN, FRONT_ORIGIN]);
  await context.route(
    (url) => !local.has(url.origin),
    (route) => route.abort("blockedbyclient"),
  );
  try {
    const first = await context.newPage();
    await loginViaUi(first, world.a.owner.email, /\/(home|billing)$/);
    const worker = await first.evaluate(async () => {
      const ready = await navigator.serviceWorker.ready;
      return ready.active?.scriptURL ?? "";
    });
    expect(new URL(worker).pathname).toBe("/sairo-pwa.js");
    const customer = await createCustomer(
      first,
      name,
      `installed${Date.now().toString(36)}@example.com`,
      world.a.owner.name,
      `0105${String(Date.now()).slice(-7)}`,
    );
    await first.close();

    const again = await context.newPage();
    await again.goto("/home");
    await expect(again).toHaveURL(/\/home$/);
    expect(await again.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    expect((await pageApi(again, "GET", "/api/auth/context")).status).toBe(200);
    await again.goto(customer);
    await expect(again.getByRole("heading", { name, exact: true }).first()).toBeVisible();
    // 고객 자료를 기기 캐시에 남기지 않는다.
    expect(await again.evaluate(() => caches.keys())).toEqual([]);

    await context.setOffline(true);
    await again.goto(customer).catch(() => undefined);
    await expect(
      again.getByRole("heading", { name: "네트워크 연결을 확인해 주세요" }),
    ).toBeVisible();
    await expect(again.getByText(name)).toHaveCount(0);
    await context.setOffline(false);
    await again.getByRole("link", { name: "다시 시도" }).click();
    await expect(again.getByRole("heading", { name, exact: true }).first()).toBeVisible();
  } finally {
    await context.close();
  }
});

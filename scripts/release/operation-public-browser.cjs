const { existsSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { createHash } = require("node:crypto");

const [workspace, phase] = process.argv.slice(2);
if (!workspace || !["before", "after"].includes(phase)) {
  throw new Error("FE 작업 경로와 before 또는 after를 지정하세요.");
}
const { chromium, devices } = require(join(resolve(workspace), "node_modules/playwright"));
const origin = "https://app.sairo.agency";
const out = join(__dirname, "fe875-public-browser");
mkdirSync(out, { recursive: true });

async function waitForPage(page, path) {
  const response = await page.goto(origin + path, { timeout: 25_000, waitUntil: "domcontentloaded" });
  const finalUrl = new URL(page.url());
  if (finalUrl.origin !== origin || finalUrl.pathname !== path) {
    throw new Error(`운영 도메인의 요청 경로에 도달하지 못했습니다 (${path}).`);
  }
  return response;
}

async function publicJson(context, path) {
  const response = await context.request.get(origin + path, { maxRedirects: 0 });
  if (!response.ok()) throw new Error(`운영 공개 API ${path} HTTP ${response.status()}`);
  const body = await response.json();
  return body.data ?? body;
}

async function inspectSignup(context, page) {
  const availability = await publicJson(context, "/api/public/launch-availability");
  const email = page.getByText("이메일로 회원가입하기", { exact: true });
  if (typeof availability.memberSignup !== "boolean") throw new Error("가입 가능 여부 응답이 없습니다.");
  if (availability.memberSignup) {
    await email.waitFor({ state: "visible", timeout: 15_000 });
  } else {
    await page.getByText("신규 회원가입을 아직 받지 않습니다. 기존 회원은 로그인할 수 있습니다.", { exact: true })
      .waitFor({ state: "visible", timeout: 15_000 });
    await email.waitFor({ state: "hidden", timeout: 15_000 });
  }
  return { memberSignup: availability.memberSignup, emailEntry: await email.isVisible() };
}

async function inspectPricing(context, page) {
  const offer = await publicJson(context, "/api/public/launch-offer");
  const catalog = page.getByRole("list", { name: "정액 요금제" });
  if (typeof offer.published !== "boolean" || typeof offer.purchaseEnabled !== "boolean" || !Array.isArray(offer.plans)) {
    throw new Error("공개 요금제 응답 형식이 다릅니다.");
  }
  const plans = [];
  if (offer.published) {
    await catalog.waitFor({ state: "visible", timeout: 15_000 });
    for (const plan of offer.plans) {
      const heading = page.getByRole("heading", { name: plan.displayName, exact: true });
      const card = catalog.getByRole("listitem").filter({ has: heading });
      const amount = new Intl.NumberFormat("ko-KR").format(plan.monthlyAmountWon);
      await card.getByText(`월 ${amount}원`, { exact: true }).waitFor({ state: "visible", timeout: 15_000 });
      await card.getByText(`전체 사용자 ${plan.memberLimit}명까지`, { exact: true }).waitFor({ state: "visible" });
      await card.getByText(plan.vatIncluded ? "부가세 포함" : "부가세 별도", { exact: true }).waitFor({ state: "visible" });
      plans.push({ code: plan.planCode, monthlyAmountWon: plan.monthlyAmountWon, memberLimit: plan.memberLimit });
    }
    if (plans.length === 0) throw new Error("게시된 가격표에 요금제가 없습니다.");
    if (!offer.purchaseEnabled) {
      const notice = offer.launchPaidPromotion?.applicationOpen && offer.launchPaidPromotion.status === "OPEN"
        ? "정상 요금제 단독 구매는 아직 열리지 않았습니다. 지금은 아래 출시 프로모션으로 시작할 수 있습니다."
        : "신규 요금제 구매를 준비 중입니다.";
      await page.getByText(notice, { exact: true }).waitFor({ state: "visible", timeout: 15_000 });
    }
  } else {
    await page.getByText("새 요금제 안내", { exact: true }).waitFor({ state: "visible", timeout: 15_000 });
    await catalog.waitFor({ state: "hidden", timeout: 15_000 });
  }
  return { published: offer.published, purchaseEnabled: offer.purchaseEnabled, plans };
}

async function inspect(profile, name, device) {
  const context = await chromium.launchPersistentContext(join(out, profile), {
    ...device,
    locale: "ko-KR",
    serviceWorkers: "allow",
  });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    const errors = [];
    page.on("pageerror", () => errors.push("브라우저 실행 오류"));
    const pages = {};
    for (const path of ["/", "/login", "/signup", "/pricing", "/install"]) {
      const response = await waitForPage(page, path);
      if (response?.status() !== 200) throw new Error(`${name} ${path} HTTP ${response?.status()}`);
      await page.locator("h1").first().waitFor({ state: "visible", timeout: 15_000 });
      const assets = await page.evaluate(() =>
        Array.from(
          new Set(
            Array.from(document.querySelectorAll("script[src],link[href]"), (node) =>
              new URL(node.src || node.href, location.href),
            )
              .filter((url) => url.origin === location.origin && url.pathname.startsWith("/_next/static/"))
              .map((url) => url.pathname),
          ),
        ).sort(),
      );
      pages[path] = { status: response.status(), assets };
      if (path === "/signup") pages[path].publicState = await inspectSignup(context, page);
      if (path === "/pricing") pages[path].publicState = await inspectPricing(context, page);
    }
    const manifestLink = await page.locator('link[rel="manifest"]').getAttribute("href");
    const manifestUrl = new URL(manifestLink, origin);
    if (manifestUrl.origin !== origin) throw new Error("다른 출처의 매니페스트입니다.");
    const manifestResponse = await context.request.get(manifestUrl.href);
    if (!manifestResponse.ok()) throw new Error(`매니페스트 HTTP ${manifestResponse.status()}`);
    const { start_url: startUrl, scope, display } = await manifestResponse.json();
    await page.waitForLoadState("load", { timeout: 15_000 });
    if (!(await page.evaluate(() => navigator.serviceWorker.controller !== null))) {
      await page.reload({ waitUntil: "load", timeout: 15_000 });
    }
    const browserCache = await page.evaluate(async () => ({
      workers: (await navigator.serviceWorker.getRegistrations()).map((registration) => ({
        scope: new URL(registration.scope).pathname,
        active: registration.active?.state ?? null,
        waiting: registration.waiting?.state ?? null,
        installing: registration.installing?.state ?? null,
      })),
      controller: navigator.serviceWorker.controller
        ? new URL(navigator.serviceWorker.controller.scriptURL).pathname
        : null,
      cacheCount: (await caches.keys()).length,
    }));
    const workerResponse = await context.request.get(origin + "/sairo-pwa.js");
    if (!workerResponse.ok()) throw new Error(`PWA 스크립트 HTTP ${workerResponse.status()}`);
    browserCache.servedWorkerSha256 = createHash("sha256").update(await workerResponse.body()).digest("hex");
    const reconnect = {};
    await context.setOffline(true);
    try {
      const offline = await waitForPage(page, "/install");
      reconnect.offlineStatus = offline?.status();
      reconnect.serviceWorkerResponse = offline?.fromServiceWorker() === true;
      reconnect.offlinePage = await page.getByRole("heading", { name: "네트워크 연결을 확인해 주세요" }).isVisible();
    } catch (error) {
      reconnect.error = String(error).match(/net::[A-Z_]+/)?.[0] ?? "navigation-failed";
    } finally {
      await context.setOffline(false);
    }
    reconnect.onlineStatus = (await waitForPage(page, "/install"))?.status();
    if (reconnect.onlineStatus !== 200) throw new Error(`${name} 온라인 복귀 실패`);
    if (phase === "after" && (
      reconnect.offlineStatus !== 503 || !reconnect.offlinePage || !reconnect.serviceWorkerResponse ||
      browserCache.controller !== "/sairo-pwa.js"
    )) {
      throw new Error(`${name} PWA 네트워크 안내 미확인 (${JSON.stringify({ browserCache, reconnect })})`);
    }
    if (errors.length) throw new Error(`${name} 브라우저 실행 오류 ${errors.length}건`);
    return { name, pages, manifest: { startUrl, scope, display }, browserCache, reconnect };
  } finally {
    await context.close();
  }
}

(async () => {
  const results = [];
  const priorFile = join(out, "before.json");
  const prior = phase === "after" && existsSync(priorFile)
    ? JSON.parse(readFileSync(priorFile, "utf8"))
    : null;
  for (const [name, device] of [
    ["desktop", devices["Desktop Chrome"]],
    ["mobile", devices["Pixel 7"]],
  ]) {
    const profile = `warm-${name}`;
    if (phase === "before") {
      results.push(await inspect(profile, name, device));
      continue;
    }
    const previous = prior?.results.find((item) => item.name === name);
    if (prior?.phase !== "before" || !previous || !existsSync(join(out, profile))) {
      throw new Error(`${name}의 운영 전환 전 프로필 또는 기준 증빙이 없습니다.`);
    }
    const warm = await inspect(profile, `warm-${name}`, device);
    warm.servedWorkerChanged = warm.browserCache.servedWorkerSha256 !== previous.browserCache.servedWorkerSha256;
    warm.assetChanges = Object.fromEntries(
      Object.entries(warm.pages).map(([path, page]) => {
        const oldAssets = previous.pages[path].assets;
        return [path, {
          added: page.assets.filter((asset) => !oldAssets.includes(asset)),
          removed: oldAssets.filter((asset) => !page.assets.includes(asset)),
        }];
      }),
    );
    results.push(warm);
    results.push(await inspect(`fresh-${name}`, `fresh-${name}`, device));
  }
  writeFileSync(join(out, `${phase}.json`), JSON.stringify({ phase, results }, null, 2) + "\n");
  console.log(`공개 브라우저 ${phase} ${results.length}개 화면 환경 기록 완료`);
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

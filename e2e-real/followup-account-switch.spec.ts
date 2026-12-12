import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { chromium, type BrowserContext, type Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { FRONT_ORIGIN } from "./support/env";
import { PASSWORD } from "./support/flows";
import { ensureWorld, loginAs, updateWorld, type JourneyWorld } from "./support/journey-world";
import { addMember } from "./support/office-setup";
import { dbConfigured, sqlRows } from "./support/tenancy-db";
import {
  createCustomer,
  createProperty,
  outDir,
  phoneOf,
  shot,
  writeResult,
} from "./support/followup";

/**
 * 2nd real-stack item 2: same browser profile, office A owner works → logs out → office B agent logs
 * in. Runs in the real Chrome binary (channel "chrome", fresh profile, service workers allowed, no
 * request interception so the HTTP cache and back/forward cache behave like a normal browser).
 * Each collected path (other tab after logout, storage after logout and after B's login, B's
 * screens and API responses, back button, new window) is asserted on its own: any marker of
 * account A left on any of them fails the test.
 */
test.describe.configure({ mode: "serial" });
test.skip(!dbConfigured(), "isolated DB is required");

type Marker = { kind: string; value: string };
let world: JourneyWorld & { bAgent?: { name: string; email: string; phone: string } };
let markers: Marker[] = [];
const DRAFT_MEMO = "A사무소 저장 안 한 메모 followup";
const result: Record<string, unknown> = {};
const hosts = new Set<string>();

function aMarkers(officeA: number): Marker[] {
  const rows = sqlRows<{ kind: string; value: string }>(`
    select 'office' kind, name value from office where id = ${officeA}
    union all select 'property', name from (select name from property where office_id = ${officeA} order by id desc limit 6) p
    union all select 'customer', name from (select name from customer where office_id = ${officeA} order by id desc limit 6) c
    union all select 'ownerEmail', email from app_user where id = (select user_id from office_membership where office_id = ${officeA} and role = 'OWNER' limit 1)`);
  return rows.filter((r) => r.value && r.value.length >= 4);
}

function found(text: string): string[] {
  return markers.filter((m) => text.includes(m.value)).map((m) => `${m.kind}:${m.value}`);
}

/** Every value the browser keeps for this origin, scanned in full for the previous account's markers. */
async function storageDump(page: Page) {
  const values = markers.map((m) => m.value);
  return page.evaluate(async (values) => {
    const hits = (text: string) => values.filter((v) => text.includes(v));
    const local: Record<string, string[]> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) ?? "";
      local[k] = hits(`${k} ${localStorage.getItem(k) ?? ""}`);
    }
    const session: Record<string, string[]> = {};
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i) ?? "";
      session[k] = hits(`${k} ${sessionStorage.getItem(k) ?? ""}`);
    }
    const idb: { db: string; store: string; records: number; markers: string[] }[] = [];
    const idbNames =
      "databases" in indexedDB ? (await indexedDB.databases()).map((d) => d.name ?? "") : [];
    for (const name of idbNames) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      for (const store of Array.from(db.objectStoreNames)) {
        const all = await new Promise<unknown[]>((resolve, reject) => {
          const request = db.transaction(store, "readonly").objectStore(store).getAll();
          request.onsuccess = () => resolve(request.result as unknown[]);
          request.onerror = () => reject(request.error);
        });
        let text = "";
        try {
          text = JSON.stringify(all);
        } catch {
          text = String(all);
        }
        idb.push({ db: name, store, records: all.length, markers: hits(text) });
      }
      db.close();
    }
    const cacheNames = "caches" in window ? await caches.keys() : [];
    const cacheEntries: { entry: string; markers: string[] }[] = [];
    for (const name of cacheNames) {
      const c = await caches.open(name);
      for (const req of await c.keys()) {
        const response = await c.match(req);
        const body = response
          ? await response
              .clone()
              .text()
              .catch(() => "")
          : "";
        cacheEntries.push({
          entry: `${name} ${new URL(req.url).pathname}`,
          markers: hits(`${req.url} ${body}`),
        });
      }
    }
    const sw =
      "serviceWorker" in navigator
        ? (await navigator.serviceWorker.getRegistrations()).map((r) => r.scope)
        : [];
    return {
      local,
      session,
      idbNames,
      idb,
      cacheNames,
      cacheEntries,
      sw,
      cookieNames: document.cookie.split("; ").map((c) => c.split("=")[0]),
    };
  }, values);
}

type StorageDump = Awaited<ReturnType<typeof storageDump>>;

/** Markers of the previous account found anywhere in a storage dump, as "area key: markers". */
function storageLeaks(dump: StorageDump): string[] {
  return [
    ...Object.entries(dump.local)
      .filter(([, found]) => found.length)
      .map(([key, found]) => `localStorage ${key}: ${found.join(",")}`),
    ...Object.entries(dump.session)
      .filter(([, found]) => found.length)
      .map(([key, found]) => `sessionStorage ${key}: ${found.join(",")}`),
    ...dump.idb
      .filter((store) => store.markers.length)
      .map((store) => `IndexedDB ${store.db}/${store.store}: ${store.markers.join(",")}`),
    ...dump.cacheEntries
      .filter((entry) => entry.markers.length)
      .map((entry) => `Cache Storage ${entry.entry}: ${entry.markers.join(",")}`),
  ];
}

async function emailLogin(page: Page, email: string) {
  await page.goto("/login");
  await page.getByRole("link", { name: "이메일로 로그인하기" }).click();
  await page.getByLabel(/^이메일/).fill(email);
  await page.getByLabel(/^비밀번호/).fill(PASSWORD);
  await page.getByRole("button", { name: "로그인하기", exact: true }).click();
  await expect(page).toHaveURL(/\/(home|billing)$/, { timeout: 30_000 });
}

async function visible(page: Page) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(600);
  return page.locator("body").innerText();
}

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  world = (await ensureWorld(browser, request)) as typeof world;
  if (!world.bAgent) {
    const owner = await loginAs(browser, world.b.owner.email);
    const added = await addMember(owner.page, browser, request, "AGENT", "여정B중개사");
    await added.close();
    await owner.context.close();
    world = updateWorld({ bAgent: added.member } as Partial<JourneyWorld>) as typeof world;
  }
  // Office A needs its own property and customer, or the screens carry no A data to leak.
  const hasData = sqlRows<{ n: number }>(
    `select (select count(*) from property where office_id = ${world.a.officeId}) + (select count(*) from customer where office_id = ${world.a.officeId}) n`,
  )[0];
  if (!hasData || Number(hasData.n) < 2) {
    const owner = await loginAs(browser, world.a.owner.email);
    const suffix = Date.now().toString(36).slice(-4);
    await createProperty(owner.page, `전환A매물${suffix}`, world.a.owner.name);
    await createCustomer(
      owner.page,
      `전환A고객${suffix}`,
      `switch-a-${suffix}@example.com`,
      world.a.owner.name,
      phoneOf("71"),
    );
    await owner.context.close();
  }
  markers = aMarkers(world.a.officeId);
});

test("2-1 같은 Chrome 프로필: A 대표 작업 → 로그아웃 → B 중개사 로그인, 화면·저장소·캐시·뒤로 가기·새 창·두 탭", async () => {
  test.setTimeout(240_000);
  const dir = mkdtempSync(join(outDir(), "chrome-profile-"));
  const context: BrowserContext = await chromium.launchPersistentContext(dir, {
    channel: "chrome",
    headless: true,
    baseURL: FRONT_ORIGIN,
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    serviceWorkers: "allow",
  });
  context.setDefaultTimeout(12_000);
  context.setDefaultNavigationTimeout(20_000);
  context.on("request", (r) => hosts.add(new URL(r.url()).host));
  try {
    const tab1 = context.pages()[0] ?? (await context.newPage());
    await emailLogin(tab1, world.a.owner.email);
    console.log("SAIRO-EVIDENCE account-switch office A signed in");
    const aPaths = [
      "/home",
      "/properties",
      "/customers",
      "/coordinations",
      "/contracts",
      "/notifications",
    ];
    const aSeen: Record<string, string[]> = {};
    for (const p of aPaths) {
      await tab1.goto(p);
      aSeen[p] = found(await visible(tab1));
    }
    const aProperty = sqlRows<{ id: number }>(
      `select id from property where office_id = ${world.a.officeId} order by id desc limit 1`,
    )[0]?.id;
    const aCustomer = sqlRows<{ id: number }>(
      `select id from customer where office_id = ${world.a.officeId} order by id desc limit 1`,
    )[0]?.id;
    await tab1.goto(`/properties/${aProperty}`);
    aSeen[`/properties/${aProperty}`] = found(await visible(tab1));
    await tab1.goto(`/customers/${aCustomer}`);
    aSeen[`/customers/${aCustomer}`] = found(await visible(tab1));
    // start an unsaved edit (in-memory form) to see whether anything is persisted client-side
    await tab1.goto(`/customers/${aCustomer}/edit`).catch(() => undefined);
    const memo = tab1.getByLabel(/메모/).first();
    if (await memo.count()) {
      await memo.fill(DRAFT_MEMO);
      markers.push({ kind: "unsavedDraft", value: DRAFT_MEMO });
    }
    result.aSeen = aSeen;
    result.aStorage = await storageDump(tab1);
    const apiHeaders = await tab1.evaluate(async () => {
      const r = await fetch("/api/customers", { credentials: "same-origin" });
      return {
        cacheControl: r.headers.get("cache-control"),
        pragma: r.headers.get("pragma"),
        vary: r.headers.get("vary"),
      };
    });
    const docHeaders = (await context.request.get(`${FRONT_ORIGIN}/customers`)).headers();
    result.cacheHeaders = {
      api: apiHeaders,
      document: { cacheControl: docHeaders["cache-control"] },
    };

    // second tab of the same profile, left on A's customer list
    const tab2 = await context.newPage();
    await tab2.goto("/customers");
    const tab2Before = found(await visible(tab2));

    // logout in tab 1 through the header menu
    await tab1.goto("/home");
    await tab1.getByRole("button", { name: /내 계정/ }).click();
    await tab1.getByRole("button", { name: "로그아웃" }).click();
    await expect(tab1).toHaveURL(/\/login/, { timeout: 15_000 });
    console.log("SAIRO-EVIDENCE account-switch first tab logged out");
    // Tab 2 is not touched: the logout must reach it on its own.
    const propagated = await expect
      .poll(() => new URL(tab2.url()).pathname, { timeout: 15_000 })
      .toMatch(/^\/login/)
      .then(() => true)
      .catch(() => false);
    await tab2.waitForTimeout(800);
    const tab2AfterLogoutIdle = found(await tab2.locator("body").innerText());
    const tab2UrlAfterLogout = new URL(tab2.url()).pathname;
    await shot(tab2, "item2-01-tab2-after-logout-idle.png", false);
    // tab 2 does something: focus + client navigation
    await tab2.bringToFront();
    await tab2.waitForTimeout(1500);
    const tab2AfterFocus = found(await tab2.locator("body").innerText());
    const propertyLink = tab2.getByRole("link", { name: "매물" }).first();
    if (await propertyLink.isVisible()) {
      await propertyLink.click();
    } else {
      await tab2.goto("/properties");
    }
    await tab2.waitForTimeout(3000);
    const dialog = tab2.getByRole("dialog").first();
    const tab2AfterNav = {
      url: new URL(tab2.url()).pathname,
      markers: found(await tab2.locator("body").innerText()),
      dialog: (await dialog.isVisible()) ? await dialog.innerText() : "",
    };
    await shot(tab2, "item2-02-tab2-after-nav.png", false);
    result.twoTabs = {
      tab2Before,
      logoutPropagated: propagated,
      tab2UrlAfterLogout,
      tab2AfterLogoutIdle,
      tab2AfterFocus,
      tab2AfterNav,
    };
    result.afterLogoutStorage = await storageDump(tab1);
    await tab2.close();

    // B agent logs in on the same tab
    await emailLogin(tab1, world.bAgent?.email ?? "");
    console.log("SAIRO-EVIDENCE account-switch office B signed in");
    const bSeen: Record<string, { markers: string[]; leakedResponses: string[] }> = {};
    const leaked: string[] = [];
    tab1.on("response", async (r) => {
      if (!new URL(r.url()).pathname.startsWith("/api/")) return;
      const text = await r.text().catch(() => "");
      const f = found(text);
      if (f.length) leaked.push(`${new URL(r.url()).pathname}: ${f.join(",")}`);
    });
    for (const p of aPaths) {
      leaked.length = 0;
      await tab1.goto(p);
      bSeen[p] = { markers: found(await visible(tab1)), leakedResponses: [...leaked] };
      if (p === "/home") await shot(tab1, "item2-03-b-agent-home.png", false);
    }
    result.bSeen = bSeen;
    result.bStorage = await storageDump(tab1);

    // back button through A's history entries
    const back: Record<string, unknown>[] = [];
    for (let i = 0; i < 12; i++) {
      const r = await tab1.goBack({ waitUntil: "domcontentloaded" }).catch(() => null);
      if (!r && i > 0 && tab1.url() === back.at(-1)?.url) break;
      await tab1.waitForTimeout(1200);
      const text = await tab1.locator("body").innerText();
      back.push({
        url: new URL(tab1.url()).pathname,
        markers: found(text),
        head: text.replace(/\s+/g, " ").slice(0, 80),
      });
      if (found(text).length) await shot(tab1, `item2-04-back-${i}.png`, false);
    }
    result.backButton = back;

    // new window of the same profile
    const win = await context.newPage();
    await win.goto(`/properties/${aProperty}`);
    const direct = await visible(win);
    result.newWindowDirectAUrl = {
      markers: found(direct),
      head: direct.replace(/\s+/g, " ").slice(0, 120),
    };
    await shot(win, "item2-05-new-window-a-url.png", false);
    await win.goto(`/customers/${aCustomer}`);
    result.newWindowDirectACustomer = { markers: found(await visible(win)) };
    await win.close();
    result.markersChecked = markers.length;
    result.requestHosts = [...hosts];
    console.log("SAIRO-EVIDENCE account-switch navigation and storage inspected");
  } finally {
    await context.close();
    writeResult("item2-account-switch.json", result);
  }
  // Every collected path is a separate check: one leftover marker of account A fails the test.
  const twoTabs = result.twoTabs as {
    tab2Before: string[];
    logoutPropagated: boolean;
    tab2UrlAfterLogout: string;
    tab2AfterLogoutIdle: string[];
    tab2AfterFocus: string[];
    tab2AfterNav: { url: string; markers: string[] };
  };
  const bSeen = result.bSeen as Record<string, { markers: string[]; leakedResponses: string[] }>;
  const back = result.backButton as { url: string; markers: string[] }[];
  const newWindow = result.newWindowDirectAUrl as { markers: string[] };
  const newWindowCustomer = result.newWindowDirectACustomer as { markers: string[] };
  const aSeen = result.aSeen as Record<string, string[]>;
  const kindsSeen = new Set(
    Object.values(aSeen)
      .flat()
      .map((m) => m.split(":")[0]),
  );
  const checks: Record<string, string[]> = {
    "baseline: account A screens showed its office, property and customer markers": [
      "office",
      "property",
      "customer",
    ].filter((kind) => !kindsSeen.has(kind)),
    "baseline: tab 2 showed account A before logout":
      twoTabs.tab2Before.length > 0 ? [] : ["no A marker on tab 2 before logout"],
    "other tab: logout reached tab 2 without interaction": twoTabs.logoutPropagated
      ? []
      : [`tab 2 stayed on ${twoTabs.tab2UrlAfterLogout}`],
    "other tab: no A marker right after logout": twoTabs.tab2AfterLogoutIdle,
    "other tab: no A marker after focus": twoTabs.tab2AfterFocus,
    "other tab: no A marker after navigation": twoTabs.tab2AfterNav.markers,
    "storage after logout: no A marker in local/session storage, IndexedDB, Cache Storage":
      storageLeaks(result.afterLogoutStorage as StorageDump),
    "account B: no A marker on screen or in API responses": Object.entries(bSeen).flatMap(
      ([path, seen]) => [...seen.markers, ...seen.leakedResponses].map((m) => `${path} ${m}`),
    ),
    "storage after B login: no A marker in local/session storage, IndexedDB, Cache Storage":
      storageLeaks(result.bStorage as StorageDump),
    "back button: every history entry shows no A marker": back.flatMap((entry) =>
      entry.markers.map((m) => `${entry.url} ${m}`),
    ),
    "back button: at least one history step was taken":
      back.length > 0 ? [] : ["no history entry was visited"],
    "new window: A property URL shows no A marker": newWindow.markers,
    "new window: A customer URL shows no A marker": newWindowCustomer.markers,
  };
  writeResult("item2-account-switch-checks.json", checks);
  expect(
    Object.entries(checks).filter(([, problems]) => problems.length > 0),
    "account A leftovers after logout and account switch",
  ).toEqual([]);
});

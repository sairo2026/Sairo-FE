// 사용법: node e2e/visual/parity/run.mjs --shard 0 --of 8 [--ids 001,002] [--port 3100] [--out visual-parity]
// screens.json의 상태를 모의 API로 띄운 화면에서 재현해 화면 크기 그대로 찍는다.
// --measure 를 주면 사무소 등록 설명의 줄 수를 1440·1024·390 폭에서 잰다.
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf("--" + k);
  return i >= 0 ? args[i + 1] : d;
};
const flag = (k) => args.includes("--" + k);
const PORT = Number(opt("port", "3100"));
const BASE = `http://localhost:${PORT}`;
const OUT = opt("out", "visual-parity");
const MOCK_NOW = "2026-11-10T09:30:00+09:00";
mkdirSync(OUT, { recursive: true });

let items = JSON.parse(readFileSync(join(HERE, "screens.json"), "utf8")).screens;
if (opt("ids")) {
  const set = new Set(opt("ids").split(","));
  items = items.filter((s) => set.has(s.id));
}
const shard = Number(opt("shard", "0"));
const of = Number(opt("of", "1"));
items = items.filter((_, i) => i % of === shard);

async function settle(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page
    .waitForFunction(() => !document.querySelector('[aria-busy="true"]'), undefined, { timeout: 15000 })
    .catch(() => {});
  await page.waitForTimeout(400);
}

const lre = (k) => {
  const s = String(k);
  return new RegExp(s.endsWith("$") && !s.endsWith("\\$") ? s.slice(0, -1) + "\\s*\\*?\\s*$" : s);
};

async function runStep(page, st) {
  if (st.goto) {
    await page.goto(st.goto.startsWith("http") ? st.goto : BASE + st.goto);
    await settle(page);
  } else if (st.ss) await page.evaluate(([k, v]) => sessionStorage.setItem(k, v), st.ss);
  else if (st.reload) {
    await page.reload();
    await settle(page);
  } else if (st.ls) await page.evaluate(([k, v]) => localStorage.setItem(k, v), st.ls);
  else if (st.click) {
    const name = st.click;
    let scope = st.within ? page.getByRole(st.within).last() : page;
    if (!st.within && (await page.getByRole("dialog").count())) {
      const dlg = page.getByRole("dialog").last();
      const inDialog = st.exact
        ? dlg.getByRole("button", { name, exact: true })
        : dlg.getByRole("button", { name });
      if (await inDialog.count()) scope = dlg;
    }
    const nth = st.nth ?? 0;
    const loc = st.exact ? scope.getByRole("button", { name, exact: true }) : scope.getByRole("button", { name });
    const cands = [
      loc.nth(nth),
      scope.getByRole("link", { name }).nth(nth),
      scope.getByRole("tab", { name }).nth(nth),
      scope.getByRole("menuitem", { name }).nth(nth),
      scope.getByRole("checkbox", { name }).nth(nth),
      scope.getByRole("radio", { name }).nth(nth),
      scope.getByText(name).nth(nth),
    ];
    const kinds = ["button", "link", "tab", "menuitem", "checkbox", "radio", "text"];
    let done = false;
    for (let k = 0; k < cands.length; k++) {
      const c = cands[k];
      if (await c.count()) {
        await c.click({ timeout: 5000, force: !!st.force });
        page.__clickKinds = [...(page.__clickKinds ?? []), kinds[k]];
        done = true;
        break;
      }
    }
    if (!done) throw new Error("click 대상 없음: " + name);
    await page.waitForTimeout(st.wait ?? 500);
  } else if (st.fill) {
    const [key, val] = st.fill;
    const FIELD = "input:not([type=radio]):not([type=checkbox]),textarea,select,[contenteditable]";
    const c = [
      page.getByLabel(lre(key)).and(page.locator(FIELD)).first(),
      page.getByLabel(lre(key)).first(),
      page.getByPlaceholder(new RegExp(key)).first(),
    ];
    let done = false;
    for (const l of c) {
      if (await l.count()) {
        await l.fill(val);
        done = true;
        break;
      }
    }
    if (!done) throw new Error("fill 대상 없음: " + key);
  } else if (st.tab) {
    await page.getByRole("tab", { name: st.tab, exact: true }).nth(st.nth ?? 0).click();
    await page.waitForTimeout(st.wait ?? 600);
  } else if (st.toggle) {
    await page.getByLabel(st.toggle).first().click({ force: true });
    await page.waitForTimeout(st.wait ?? 1200);
  } else if (st.linkText) {
    await page.getByRole("link", { name: st.linkText }).first().click();
    await page.waitForTimeout(st.wait ?? 1200);
  } else if (st.check) await page.getByLabel(lre(st.check)).nth(st.nth ?? 0).check({ force: true });
  else if (st.select) {
    const sl = page.getByLabel(lre(st.select[0])).and(page.locator("select"));
    await ((await sl.count()) ? sl : page.getByLabel(lre(st.select[0]))).first().selectOption(st.select[1]);
  } else if (st.press) {
    await page.keyboard.press(st.press);
    await page.waitForTimeout(300);
  } else if (st.wait) await page.waitForTimeout(st.wait);
  else if (st.scrollLabel) {
    const lb = page.getByLabel(new RegExp(st.scrollLabel)).first();
    if (await lb.count()) await lb.scrollIntoViewIfNeeded();
    else await page.evaluate(() => window.scrollBy(0, 500));
    await page.waitForTimeout(300);
  } else if (st.scrollTo) await page.getByText(st.scrollTo).first().scrollIntoViewIfNeeded();
  else if (st.hover) {
    await page.getByText(st.hover).first().hover();
    await page.waitForTimeout(300);
  } else if (st.uploadAll) {
    const inputs = page.locator("input[type=file]");
    const n = await inputs.count();
    for (let i = 0; i < n; i++)
      await inputs.nth(i).setInputFiles({ name: "증빙.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%mock\n") });
    await page.waitForTimeout(400);
  } else if (st.upload === "image") {
    await page.locator("input[type=file]").first().setInputFiles({
      name: "거실.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        "base64",
      ),
    });
    await page.waitForTimeout(400);
  } else if (st.upload === "badtype") {
    await page.locator("input[type=file]").first().setInputFiles({ name: "설치파일.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ") });
    await page.waitForTimeout(400);
  } else if (st.upload === "big") {
    await page.locator("input[type=file]").first().setInputFiles({ name: "계약서스캔.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(21 * 1024 * 1024, 0x20) });
    await page.waitForTimeout(400);
  } else if (st.upload) {
    await page.locator("input[type=file]").first().setInputFiles({ name: "증빙.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%mock\n") });
    await page.waitForTimeout(400);
  } else throw new Error("알 수 없는 단계: " + JSON.stringify(st));
}

async function openState(browser, s, width) {
  const vw = width ?? (s.viewport === 390 || s.viewport === 360 ? s.viewport : 1440);
  const mobile = vw < 768;
  const baseH = mobile ? 844 : 1024;
  const ctx = await browser.newContext({
    viewport: { width: vw, height: baseH },
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    deviceScaleFactor: 1,
    ...(mobile ? { isMobile: true, hasTouch: true } : {}),
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  await page.clock.setFixedTime(new Date(MOCK_NOW));
  await page.addInitScript(
    ([k, v]) => {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    },
    ["sairo-mock-office-role", s.role ?? null],
  );
  if (s.opsRoles) await page.addInitScript(([k, v]) => localStorage.setItem(k, v), ["sairo-mock-ops-roles", s.opsRoles.join(",")]);
  if (s.fetchRules)
    await page.addInitScript((rules) => {
      const of = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const method = String((init && init.method) || (typeof input !== "string" && input.method) || "GET").toUpperCase();
        for (const r of rules) {
          if (r.method && r.method !== method) continue;
          if (!new RegExp(r.url).test(url)) continue;
          r._n = (r._n || 0) + 1;
          if (r.skip && r._n <= r.skip) continue;
          if (r.times && r._n > (r.skip || 0) + r.times) continue;
          if (r.mode === "hang") return new Promise(() => {});
          if (r.mode === "json")
            return new Response(JSON.stringify(r.body), { status: r.status || 200, headers: { "content-type": "application/json" } });
          if (r.mode === "patch") {
            const res = await of(input, init);
            const j = await res.json();
            Object.assign(j, r.set);
            return new Response(JSON.stringify(j), { status: res.status, headers: { "content-type": "application/json" } });
          }
        }
        return of(input, init);
      };
    }, s.fetchRules);
  if (s.phoneRequired) await page.addInitScript(() => localStorage.setItem("sairo-mock-phone-verification", "required"));
  await page.goto(BASE + s.route, { waitUntil: "load", timeout: 90000 });
  await settle(page);
  for (const st of s.steps ?? []) await runStep(page, st);
  await page.waitForTimeout(300);
  return { ctx, page, vw, baseH };
}

async function capture(browser, s) {
  const { ctx, page, vw, baseH } = await openState(browser, s);
  if (s.full) {
    const need = await page.evaluate(() => {
      let extra = 0;
      for (const el of document.querySelectorAll("*")) {
        const cs = getComputedStyle(el);
        if (["auto", "scroll"].includes(cs.overflowY) && el.scrollHeight > el.clientHeight + 4)
          extra = Math.max(extra, el.scrollHeight - el.clientHeight);
      }
      return Math.max(extra, document.documentElement.scrollHeight - window.innerHeight);
    });
    if (need > 0) {
      await page.setViewportSize({ width: vw, height: Math.min(8000, baseH + need) });
      await page.waitForTimeout(500);
    }
  }
  const keepScroll =
    (s.steps ?? []).some((q) => (q.scrollTo || q.scrollLabel) && q.keep) || (await page.getByRole("dialog").count()) > 0;
  if (!keepScroll) await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: join(OUT, `${s.id}.png`) });
  const text = await page.evaluate(() => document.body.innerText);
  writeFileSync(join(OUT, `${s.id}.txt`), text);
  const finalUrl = new URL(page.url()).pathname;
  const clickKinds = page.__clickKinds ?? [];
  await ctx.close();
  return { finalUrl, clickKinds };
}

/** 사무소 등록 설명(늘 보이는 문단)의 줄 수를 잰다. */
async function measureOfficeIntro(browser) {
  const s = {
    route: "/office/register",
    role: "NEW",
    steps: [
      { fill: ["중개사무소의 사업자등록번호", "1234567891"] },
      { fill: ["중개사무소를 등록한 관청", "서울특별시 종로구"] },
      { fill: ["중개사무소의 개설등록번호", "11110-2026-00002"] },
      { click: "다음", exact: true },
      { wait: 800 },
    ],
  };
  const rows = [];
  for (const width of [1440, 1024, 390]) {
    const { ctx, page } = await openState(browser, s, width);
    const el = page.getByText(/사무소 확인을 위해 개설등록증, 사업자등록증, 대표 자격증 사본을 받으며/).first();
    await el.scrollIntoViewIfNeeded();
    const m = await el.evaluate((node) => {
      const cs = getComputedStyle(node);
      const range = document.createRange();
      range.selectNodeContents(node);
      const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
      const rect = node.getBoundingClientRect();
      const lh = parseFloat(cs.lineHeight);
      return {
        text: node.textContent,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        lineHeight: lh,
        fontSize: cs.fontSize,
        linesByRects: tops.size,
        linesByHeight: Math.round(rect.height / lh),
      };
    });
    await page.screenshot({ path: join(OUT, `F033-${width}.png`) });
    rows.push({ width, ...m });
    await ctx.close();
  }
  return rows;
}

(async () => {
  const browser = await chromium.launch();
  if (flag("measure")) {
    const rows = await measureOfficeIntro(browser);
    writeFileSync(join(OUT, "F033-measure.json"), JSON.stringify(rows, null, 1));
    console.log(JSON.stringify(rows));
  }
  const report = [];
  for (const s of flag("measure-only") ? [] : items) {
    const t0 = Date.now();
    try {
      const r = await capture(browser, s);
      report.push({ id: s.id, ok: true, ms: Date.now() - t0, finalUrl: r.finalUrl, clickKinds: r.clickKinds });
      console.log(`OK ${s.id} ${Date.now() - t0}ms ${r.finalUrl}`);
    } catch (e) {
      report.push({ id: s.id, ok: false, err: String(e).replace(/\x1b\[[0-9;]*m/g, "").slice(0, 700) });
      console.log(`FAIL ${s.id} ${String(e).replace(/\x1b\[[0-9;]*m/g, "").replace(/\s*\n\s*/g, " | ").slice(0, 300)}`);
    }
  }
  await browser.close();
  writeFileSync(join(OUT, `report-${shard}.json`), JSON.stringify(report, null, 1));
  process.exitCode = report.some((row) => !row.ok) ? 1 : 0;
})();
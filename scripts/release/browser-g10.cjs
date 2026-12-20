const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { resolve } = require("node:path");
const { performance } = require("node:perf_hooks");
const { createHash } = require("node:crypto");

const VITAL_LIMITS = { LCP: 2500, INP: 200, CLS: 0.1 };

/**
 * @typedef {object} SampleOptions
 * @property {string} origin
 * @property {string} path
 * @property {(page: import('playwright').Page, initialApi: Map<string, import('playwright').Response>) => Promise<void>} ready
 * @property {(page: import('playwright').Page) => Promise<void>} [interact]
 * @property {(page: import('playwright').Page) => Promise<unknown>} [audit]
 * @property {{ method: string, path: string }[]} [requiredApi]
 */

function instrumentation(workspace) {
  const fromWorkspace = createRequire(resolve(workspace, "package.json"));
  const bundle = readFileSync(fromWorkspace.resolve("next/dist/compiled/web-vitals"), "utf8");
  return `(() => {
    if (window !== window.top || (location.protocol !== "https:" && location.protocol !== "http:")) return;
    const module = { exports: {} };
    const __dirname = "";
    ${bundle}
    const documentId = crypto.randomUUID();
    window.__sairoG10Document = documentId;
    for (const name of ["LCP", "INP", "CLS"]) {
      module.exports["on" + name](({ id, value }) => {
        void window.__sairoG10Vital(documentId, name, id, value).catch(() => {});
      }, { reportAllChanges: true });
    }
  })();`;
}

async function openMeter(context, workspace, profile) {
  const page = await context.newPage();
  const byDocument = new Map();
  await page.exposeBinding("__sairoG10Vital", ({ frame }, documentId, name, metricId, value) => {
    if (frame !== page.mainFrame() || typeof documentId !== "string" ||
        typeof metricId !== "string" || !Object.hasOwn(VITAL_LIMITS, name) || !Number.isFinite(value) || value < 0) return;
    const recorded = byDocument.get(documentId) ?? {};
    if (!recorded[name] || recorded[name].id === metricId) recorded[name] = { id: metricId, value };
    byDocument.set(documentId, recorded);
  });
  await page.addInitScript({ content: instrumentation(workspace) });
  if (profile.throttle) {
    const cdp = await context.newCDPSession(page);
    const { cpu, latencyMs, downloadBytesPerSecond, uploadBytesPerSecond } = profile.throttle;
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
    await cdp.send("Network.emulateNetworkConditionsByRule", {
      offline: false,
      matchedNetworkConditions: [{
        urlPattern: "",
        latency: latencyMs,
        downloadThroughput: downloadBytesPerSecond,
        uploadThroughput: uploadBytesPerSecond,
      }],
    });
  }
  const appErrors = [];
  page.on("pageerror", () => appErrors.push({ kind: "pageerror" }));
  return {
    page,
    /** @param {SampleOptions} options */
    async sample({ origin, path, ready, interact, audit, requiredApi = [] }) {
      byDocument.clear();
      appErrors.length = 0;
      const responseErrors = [];
      const requested = new Map();
      const tracked = new Set(requiredApi.map(({ method, path }) => `${method} ${path}`));
      const pendingApi = new Set(tracked);
      const initialApi = new Map();
      let phase = "navigation";
      let resolveRequiredApi;
      const allRequiredApi = new Promise((done) => { resolveRequiredApi = done; });
      if (pendingApi.size === 0) resolveRequiredApi();
      function observeRequest(request) {
        const url = new URL(request.url());
        const method = request.method();
        if (url.origin !== origin || !tracked.has(`${method} ${url.pathname}`)) return;
        const fingerprint = createHash("sha256").update(`${method} ${url.pathname}${url.search}`)
          .update(request.postData() ?? "").digest("hex");
        requested.set(request, { path: url.pathname, method, phase, fingerprint, status: null, state: "unfinished" });
      }
      function observeResponse(response) {
        const url = new URL(response.url());
        if (url.origin !== origin) return;
        const entry = requested.get(response.request());
        if (entry) entry.status = response.status();
        const key = entry && `${entry.method} ${entry.path}`;
        if (entry?.phase === "navigation" && pendingApi.has(key) && response.ok()) {
          void response.finished().then((error) => {
            if (!error && pendingApi.delete(key)) {
              initialApi.set(key, response);
              if (pendingApi.size === 0) resolveRequiredApi();
            }
          }).catch(() => {});
        }
        if (response.status() >= 500) {
          responseErrors.push({ resource: response.request().resourceType(), status: response.status() });
        }
      }
      function settleRequest(request) {
        const entry = requested.get(request);
        if (!entry) return;
        const errorText = request.failure()?.errorText;
        entry.state = !errorText ? "completed" : errorText === "net::ERR_ABORTED" ? "aborted" : "failed";
      }
      page.on("request", observeRequest);
      page.on("response", observeResponse);
      page.on("requestfinished", settleRequest);
      page.on("requestfailed", settleRequest);
      // 표본 실패 진단: 같은 출처 /api 응답 상태와 실패한 요청만 가려서 남긴다(본문·쿼리·헤더는 저장하지 않는다).
      const trace = [];
      const safeApiPath = (pathname) => pathname.replace(/\/\d+(?=\/|$)/g, "/:id").slice(0, 120);
      function remember(entry) { trace.push(entry); if (trace.length > 40) trace.shift(); }
      function traceResponse(response) {
        const url = new URL(response.url());
        if (url.origin === origin && url.pathname.startsWith("/api/")) {
          remember({ kind: "response", method: response.request().method(), path: safeApiPath(url.pathname), status: response.status() });
        }
      }
      function traceFailure(request) {
        const url = new URL(request.url());
        if (url.origin === origin) {
          remember({ kind: "failed", method: request.method(), path: safeApiPath(url.pathname), error: String(request.failure()?.errorText ?? "").slice(0, 80) });
        }
      }
      page.on("response", traceResponse);
      page.on("requestfailed", traceFailure);
      let apiTimer;
      let settleTimer;
      try {
        const start = performance.now();
        const checkedApi = Promise.race([allRequiredApi, new Promise((_, reject) => {
          apiTimer = setTimeout(() => reject(new Error("필수 실제 API 성공 응답을 확인하지 못했습니다.")), 60_000);
        })]);
        void checkedApi.catch(() => {});
        const response = await page.goto(origin + path, { waitUntil: "domcontentloaded" });
        if (!response?.ok() || new URL(page.url()).origin !== origin || new URL(page.url()).pathname !== path) {
          throw new Error(`요청 경로에 도달하지 못했습니다 (${path}).`);
        }
        const documentId = await page.evaluate(() => window.__sairoG10Document);
        if (typeof documentId !== "string") throw new Error("현재 문서에 성능 계측이 설치되지 않았습니다.");
        await checkedApi;
        await ready(page, initialApi);
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        const readyMs = performance.now() - start;
        phase = "interaction";
        const interactionStart = performance.now();
        if (interact) await interact(page);
        const interactionMs = interact ? performance.now() - interactionStart : undefined;
        // DOM 단언 후 스타일 및 상호작용을 화면에 반영한다.
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        const accessibility = audit ? await audit(page) : undefined;
        await Promise.race([
          Promise.all([...requested].filter(([, entry]) => entry.state === "unfinished").map(async ([request]) => {
            const response = await request.response();
            if (response) await response.finished();
            settleRequest(request);
          })).catch(() => {}),
          new Promise((done) => { settleTimer = setTimeout(done, 20_000); }),
        ]);
        const duplicateApiRequests = requested.size - new Set([...requested.values()]
          .map(({ phase, fingerprint }) => `${phase}:${fingerprint}`)).size;
        const apiRequests = [...requested.values()].map(({ fingerprint, ...entry }) => entry);
        // 문서 종료 시 Web Vitals가 마지막 값을 보고한다. 종료 전 상태만 요청 증거로 쓴다.
        await page.goto("about:blank");
        const vitals = Object.fromEntries(Object.entries(byDocument.get(documentId) ?? {})
          .map(([name, metric]) => [name, metric.value]));
        return {
          path, readyMs, interactionMs, vitals, accessibility,
          appErrors: [...appErrors], responseErrors, apiRequests, duplicateApiRequests,
        };
      } catch (error) {
        // 실패 원인을 알 수 있게 현재 경로·남은 필수 API·API 응답 상태·화면 경고·스크린샷을 오류에 붙인다.
        try {
          const diagnostics = {
            path: safeApiPath(new URL(page.url()).pathname),
            pendingRequiredApi: [...pendingApi],
            observedApi: trace.slice(),
            appErrorCount: appErrors.length,
          };
          diagnostics.alerts = (await page.getByRole("alert").allInnerTexts()).slice(0, 3)
            .map((text) => text.replace(/\s+/g, " ").slice(0, 120));
          error.sampleDiagnostics = diagnostics;
          error.sampleScreenshot = await page.screenshot({ timeout: 10_000 }).catch(() => null);
        } catch { /* 진단 수집 실패는 원래 오류를 가리지 않는다. */ }
        throw error;
      } finally {
        page.off("response", traceResponse);
        page.off("requestfailed", traceFailure);
        clearTimeout(apiTimer);
        clearTimeout(settleTimer);
        page.off("request", observeRequest);
        page.off("response", observeResponse);
        page.off("requestfinished", settleRequest);
        page.off("requestfailed", settleRequest);
      }
    },
  };
}

function percentile(values, quantile) {
  if (!values.length || values.some((value) => !Number.isFinite(value) || value < 0)) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * quantile) - 1];
}

function summarize(samples, readyLimitMs, minimumSamples) {
  return {
    count: samples.length,
    complete: samples.length >= minimumSamples,
    readyP95: percentile(samples.map((entry) => entry.readyMs), 0.95),
    interactionP95: percentile(samples.map((entry) => entry.interactionMs), 0.95),
    readyLimitMs,
    vitals: Object.fromEntries(Object.entries(VITAL_LIMITS).map(([name, limit]) => {
      const values = samples.map((entry) => entry.vitals[name]);
      return [name, { p75: percentile(values, 0.75), limit, missing: values.filter((value) => value === undefined).length }];
    })),
  };
}

function createAudit(workspace) {
  const fromWorkspace = createRequire(resolve(workspace, "package.json"));
  const axeSource = readFileSync(fromWorkspace.resolve("axe-core/axe.min.js"), "utf8");
  return async (page) => {
    await page.evaluate(axeSource);
    return page.evaluate(async () => {
      const result = await window.axe.run({
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
      });
      return {
        violations: result.violations.map(({ id, impact, nodes }) => ({ id, impact, count: nodes.length })),
        needsManual: result.incomplete.map(({ id, nodes }) => ({ id, count: nodes.length })),
        viewportWidth: innerWidth,
        documentWidth: document.documentElement.scrollWidth,
      };
    });
  };
}

module.exports = { createAudit, openMeter, summarize };

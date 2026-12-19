const { execFileSync } = require("node:child_process");
const { existsSync, readFileSync, renameSync, writeFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { resolve } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { openMeter, summarize } = require("./browser-g10.cjs");

const SAMPLES = 20;
const sha = /^[a-f0-9]{40}$/;

function loopback(origin) {
  const url = new URL(origin);
  return url.origin === origin && url.protocol === "http:" &&
    url.hostname === "127.0.0.1" && Number(url.port) > 1024;
}

function loadContract(file, workspace) {
  const data = JSON.parse(readFileSync(file, "utf8"));
  const pinned = execFileSync("git", ["rev-parse", "HEAD"], { cwd: workspace, encoding: "utf8" }).trim();
  const markers = [data.customerListMarker, data.propertyListMarker, data.customerSearchTerm,
    data.propertySearchTerm, data.todayTaskTitle, data.otherTaskTitle];
  if (pinned !== data.frontendSha || ![data.frontendSha, data.backendExecutionSha, data.backendProductSha].every((item) => sha.test(item)) ||
      !loopback(data.frontendOrigin) || !loopback(data.backendOrigin) || data.frontendOrigin === data.backendOrigin ||
      !Number.isSafeInteger(data.officeId) || data.officeId < 1 || !["OWNER", "AGENT"].includes(data.role) ||
      ![200_000, 500_000, 1_000_000].includes(data.rowsEach) || !Number.isInteger(data.clockOffsetMs ?? 0) ||
      typeof data.email !== "string" || !data.email.includes("@") ||
      typeof data.password !== "string" || data.password.length < 8 ||
      markers.some((item) => typeof item !== "string" || !item || item.length > 100) ||
      !["Desktop Chrome", "Pixel 7"].includes(data.device)) {
    throw new Error("격리 FE·BE와 합성 시험 입력이 일치하지 않습니다.");
  }
  return data;
}

async function validateBuild(workspace, data) {
  execFileSync("git", ["diff", "--quiet", "HEAD", "--"], { cwd: workspace });
  const rewrites = JSON.parse(readFileSync(resolve(workspace, ".next/routes-manifest.json"), "utf8")).rewrites;
  if (!rewrites?.afterFiles?.some(({ source, destination }) => source === "/api/:path*" &&
      destination === data.backendOrigin + "/api/:path*") ||
      !rewrites?.beforeFiles?.some(({ source, destination }) => source === "/mockServiceWorker.js" &&
        destination === "/__mock-worker-disabled")) {
    throw new Error("고정한 격리 BE 또는 모의 비활성 빌드와 다릅니다.");
  }
  const buildId = readFileSync(resolve(workspace, ".next/BUILD_ID"), "utf8").trim();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(buildId)) throw new Error("격리 FE 빌드 식별자가 없습니다.");
  const fixed = readFileSync(resolve(workspace, ".next/static", buildId, "_buildManifest.js"));
  const supplied = await fetch(`${data.frontendOrigin}/_next/static/${buildId}/_buildManifest.js`, {
    redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  if (!supplied.ok || !fixed.equals(Buffer.from(await supplied.arrayBuffer()))) {
    throw new Error("실제 프론트엔드 응답이 격리 빌드와 다릅니다.");
  }
  return buildId;
}

function record(directory, filename, value) {
  const target = resolve(directory, filename);
  const temporary = target + ".tmp";
  if (existsSync(target)) throw new Error("동일한 증빙 경로를 다시 사용했습니다.");
  writeFileSync(temporary, JSON.stringify(value, null, 2), { flag: "wx", mode: 0o600 });
  renameSync(temporary, target);
}

async function waitForLoad(directory, backendExecutionSha) {
  const file = resolve(directory, "start.json");
  const deadline = Date.now() + 180_000;
  while (!existsSync(file) && Date.now() < deadline) await delay(250);
  if (!existsSync(file)) throw new Error("기한 내 대표 혼합 업무 시작을 확인하지 못했습니다.");
  const state = JSON.parse(readFileSync(file, "utf8"));
  if (state.backendExecutionSha !== backendExecutionSha || state.activeHttpUsers !== 99 ||
      !Number.isSafeInteger(state.startedAtEpochMs) || state.startedAtEpochMs > Date.now() ||
      state.startedAtEpochMs < Date.now() - 180_000) {
    throw new Error("대표 99명 혼합 업무 시작 표식이 계약과 다릅니다.");
  }
  return state.startedAtEpochMs;
}

const COUNT_CAP = 10_000;

// 고객은 필터가 없어도 건수 계산에 상한(1만)이 있어 첫 화면이 "10,000명 이상"이다. 매물은 필터 없음·미보관만 정확한 건수다.
function listScenario(data, kind, label, listMarker, searchTerm) {
  const path = `/${kind}`;
  const capped = kind === "customers";
  return {
    path,
    limit: 1000,
    requiredApi: ["slice", "count"].map((suffix) => ({ method: "POST", path: `/api${path}/${suffix}` })),
    async ready(page, initialApi) {
      const count = await initialApi.get(`POST /api${path}/count`).json();
      if (capped) {
        if (count.capped !== true || count.totalElements !== COUNT_CAP ||
            (count.cappedAt !== undefined && count.cappedAt !== COUNT_CAP)) {
          throw new Error("대표 업무 혼합 고객 목록의 상한 건수 응답이 계약과 다릅니다.");
        }
        await page.getByText("10,000명 이상").first().waitFor();
      } else {
        if (count.capped || !Number.isSafeInteger(count.totalElements) || count.totalElements < data.rowsEach) {
          throw new Error("대표 업무 혼합 목록의 정확 건수가 없습니다.");
        }
        await page.getByText(`총 ${count.totalElements.toLocaleString("ko-KR")}건`, { exact: true }).first().waitFor();
      }
      await page.locator(`main a[href^='${path}/']`).filter({ hasText: listMarker }).first().waitFor();
    },
    async interact(page) {
      const search = page.getByLabel(label);
      await search.fill(searchTerm);
      const find = (suffix) => page.waitForResponse((response) =>
        new URL(response.url()).pathname === `/api${path}/${suffix}` &&
        response.request().method() === "POST" && response.request().postDataJSON()?.criteria?.keyword === searchTerm
      );
      const responses = Promise.all([find("slice"), find("count")]);
      await search.press("Enter");
      const [slice, count] = await responses;
      const counted = await count.json();
      if (!slice.ok() || !count.ok() || await slice.finished() || await count.finished() ||
          counted.capped || counted.totalElements !== 1) {
        throw new Error("대표 업무 혼합의 검색과 건수가 일치하지 않습니다.");
      }
      await page.getByRole("link", { name: searchTerm, exact: true }).first().waitFor();
      await page.getByText("총 1건", { exact: true }).first().waitFor();
    },
  };
}

function homeScenario(data) {
  const formatDate = (date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(date);
  const adjusted = Date.now() + (data.clockOffsetMs ?? 0);
  const today = formatDate(new Date(adjusted));
  const nextDay = formatDate(new Date(adjusted + 86_400_000));
  const selectedDay = nextDay.slice(0, 7) === today.slice(0, 7)
    ? nextDay : formatDate(new Date(adjusted - 86_400_000));
  return {
    path: "/home",
    limit: 2000,
    requiredApi: ["/api/home", "/api/home/calendar"].map((path) => ({ method: "GET", path })),
    async ready(page, initialApi) {
      const home = await initialApi.get("GET /api/home").json();
      const calendar = await initialApi.get("GET /api/home/calendar").json();
      if (home.todayScheduledVisits?.length !== 20 || !Number.isSafeInteger(home.todayScheduledVisitCount) ||
          home.todayScheduledVisitCount < 20 || calendar.date !== today || calendar.visits?.length !== 20 ||
          !Number.isSafeInteger(calendar.visitTotal) || calendar.visitTotal < 20) {
        throw new Error("대표 업무 혼합 홈의 방문 또는 달력 범위가 다릅니다.");
      }
      await page.getByRole("link", { name: `오늘 방문 목록 ${home.todayScheduledVisitCount}건` }).waitFor();
      await page.getByText(data.todayTaskTitle, { exact: true }).first().waitFor();
    },
    async interact(page) {
      const grid = page.getByRole("grid", { name: "이번 달 일정" });
      const day = grid.locator(`button[data-day="${Number(selectedDay.slice(-2))}"]`);
      const calendar = page.waitForResponse((item) => {
        const url = new URL(item.url());
        return url.pathname === "/api/home/calendar" && item.request().method() === "GET" &&
          url.searchParams.get("date") === selectedDay;
      });
      await day.click();
      const response = await calendar;
      if (!response.ok() || (await response.json()).date !== selectedDay) {
        throw new Error("대표 업무 혼합의 달력 선택일 조회가 실패했습니다.");
      }
      await page.locator('section[aria-labelledby="calendar-selected-date"]')
        .getByText(data.otherTaskTitle, { exact: true }).waitFor();
    },
  };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] : null;
  return { n: sorted.length, p50: pick(50), p95: pick(95), max: pick(100) };
}

function responseMs(response) {
  const timing = response.request().timing();
  return timing.responseEnd >= 0 ? Math.round(timing.responseEnd) : -1;
}

// 브라우저 안에서 같은 출처 API를 호출한다(쿠키·XSRF 토큰 사용). 응답 시간은 브라우저 시계로 잰다.
async function pageApi(page, method, path, body) {
  return page.evaluate(async ({ method, path, body }) => {
    const xsrf = document.cookie.split("; ").find((entry) => entry.startsWith("XSRF-TOKEN="))?.split("=")[1];
    const started = performance.now();
    const response = await fetch(path, {
      method, credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(xsrf ? { "X-XSRF-TOKEN": xsrf } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const ms = Math.round(performance.now() - started);
    const text = await response.text();
    return { status: response.status, ms, body: text ? JSON.parse(text) : null };
  }, { method, path, body });
}

// 1만 건 너머 접근 증명과 깊은 offset 지연: 쪽 번호 한도 직전(page=399)에서 cursor로 앞·뒤 이동하며 중복·누락이 없는지,
// 끝으로(edge=LAST)가 끝에서 size건을 주고 건수 기준 마지막 쪽과 맞는지 확인한다.
async function proveBeyondLimit(page, kind, total, repeats = 5, steps = 4, size = 25) {
  const slice = async (body) => {
    const result = await pageApi(page, "POST", `/api/${kind}/slice`, { criteria: {}, size, ...body });
    assert(result.status === 200, `${kind} slice ${JSON.stringify(Object.keys(body))} 응답 ${result.status}`);
    return { ms: result.ms, data: result.body, ids: result.body.items.map((item) => String(item.customerId ?? item.propertyId)) };
  };
  const same = (left, right) => left.length === right.length && left.every((item, index) => item === right[index]);
  assert(total > COUNT_CAP + size * steps, `${kind} 건수가 1만 건 너머 접근을 증명하기에 부족합니다.`);
  const deepMs = [];
  let boundary = await slice({ page: 399 });
  for (let index = 0; index < repeats; index++) {
    boundary = await slice({ page: 399 });
    deepMs.push(boundary.ms);
  }
  assert(boundary.data.hasNext === true && boundary.data.nextCursor, `${kind} 쪽 번호 응답에 nextCursor가 없습니다.`);
  const offset400 = await slice({ page: 400 });
  const seen = new Set(boundary.ids);
  const forward = [];
  const forwardMs = [];
  const prevCursors = [];
  let cursor = boundary.data.nextCursor;
  for (let step = 0; step < steps; step++) {
    const next = await slice({ cursor });
    forwardMs.push(next.ms);
    assert(next.ids.length === size, `${kind} cursor 앞으로 ${step + 1}쪽 항목 수가 다릅니다.`);
    for (const id of next.ids) {
      assert(!seen.has(id), `${kind} cursor 이동 중 중복 항목이 있습니다.`);
      seen.add(id);
    }
    assert(next.data.hasPrevious === true && next.data.prevCursor, `${kind} cursor 응답에 이전 쪽 정보가 없습니다.`);
    forward.push(next.ids);
    prevCursors.push(next.data.prevCursor);
    if (step === 0) assert(same(next.ids, offset400.ids), `${kind} page=399의 nextCursor 쪽이 page=400과 다릅니다.`);
    if (!next.data.hasNext) break;
    cursor = next.data.nextCursor;
  }
  const backwardMs = [];
  for (let step = forward.length - 1; step >= 1; step--) {
    const back = await slice({ cursor: prevCursors[step] });
    backwardMs.push(back.ms);
    assert(same(back.ids, forward[step - 1]), `${kind} cursor 뒤로 이동 결과가 앞서 본 쪽과 다릅니다.`);
  }
  const lastOffset = await slice({ page: Math.ceil(total / size) - 1 });
  const edge = await slice({ edge: "LAST" });
  assert(edge.ids.length === size && edge.data.hasNext === false && !edge.data.nextCursor &&
    edge.data.hasPrevious === true && edge.data.prevCursor, `${kind} 끝으로 응답이 계약과 다릅니다.`);
  assert(same(edge.ids.slice(edge.ids.length - lastOffset.ids.length), lastOffset.ids),
    `${kind} 끝으로 응답의 끝이 건수 기준 마지막 쪽과 다릅니다.`);
  const beforeEdge = await slice({ cursor: edge.data.prevCursor });
  assert(beforeEdge.ids.every((id) => !edge.ids.includes(id)), `${kind} 끝 앞쪽이 끝 쪽과 겹칩니다.`);
  return {
    pagesChecked: forward.length, deepOffset399: stats(deepMs), cursorForward: stats(forwardMs),
    cursorBackward: stats(backwardMs), offsetLastMs: lastOffset.ms, edgeLastMs: edge.ms, lastPageItems: lastOffset.ids.length,
  };
}

// 규모 증명: 고객은 정확한 건수 작업(count-jobs)의 완료 결과로, 매물은 상한 없는 정확 건수 응답으로 rowsEach 이상임을 확인하고
// 접수·조회·완료 시간을 남긴다. 대표 업무 부하 시작 전에 한 번만 실행해 표본 시간에 섞이지 않는다.
async function proveScale(browser, device, storageState, data) {
  const context = await browser.newContext({
    ...device, storageState, locale: "ko-KR", timezoneId: "Asia/Seoul", serviceWorkers: "block",
  });
  try {
    const page = await context.newPage();
    const jobs = "/api/customers/count-jobs";
    const pollMs = [];
    let acceptMs = -1;
    let accepted;
    let last;
    page.on("response", async (response) => {
      const url = new URL(response.url());
      const method = response.request().method();
      if (method === "POST" && url.pathname === jobs) {
        acceptMs = responseMs(response);
        accepted = await response.json().catch(() => undefined);
        last = accepted;
      } else if (method === "GET" && url.pathname.startsWith(`${jobs}/`)) {
        pollMs.push(responseMs(response));
        last = (await response.json().catch(() => undefined)) ?? last;
      }
    });
    await page.goto(data.frontendOrigin + "/customers");
    await page.getByText("10,000명 이상").first().waitFor();
    const started = Date.now();
    await page.getByRole("button", { name: "정확한 건수 보기" }).click();
    await page.getByText(/^총 \d{1,3}(,\d{3})+건$/).first().waitFor({ timeout: 180_000 });
    const completeMs = Date.now() - started;
    const shown = Number((await page.getByText(/^총 \d{1,3}(,\d{3})+건$/).first().innerText()).replace(/\D/g, ""));
    assert(last?.status === "SUCCEEDED" && last.totalElements === shown && shown >= data.rowsEach,
      "고객 정확한 건수 작업 결과가 규모와 다릅니다.");
    const customers = await proveBeyondLimit(page, "customers", shown);
    await page.goto(data.frontendOrigin + "/properties");
    await page.getByText(/^총 \d{1,3}(,\d{3})+건$/).first().waitFor();
    const exact = await pageApi(page, "POST", "/api/properties/count", { criteria: {} });
    assert(exact.status === 200 && exact.body.capped !== true && exact.body.totalElements >= data.rowsEach,
      "매물 정확 경로 건수가 규모와 다릅니다.");
    const properties = await proveBeyondLimit(page, "properties", exact.body.totalElements);
    return {
      customers: {
        totalElements: shown, acceptMs, poll: stats(pollMs), completeMs, reused: accepted?.status === "SUCCEEDED", beyondLimit: customers,
      },
      properties: { exactPath: true, totalElements: exact.body.totalElements, beyondLimit: properties },
    };
  } finally {
    await context.close();
  }
}

async function login(browser, data) {
  const context = await browser.newContext({ locale: "ko-KR", serviceWorkers: "block" });
  try {
    const page = await context.newPage();
    await page.goto(data.frontendOrigin + "/login/email");
    await page.getByLabel(/^이메일/).fill(data.email);
    await page.getByLabel(/^비밀번호/).fill(data.password);
    await page.getByRole("button", { name: "로그인하기", exact: true }).click();
    await page.waitForURL(data.frontendOrigin + "/home");
    for (const origin of [data.frontendOrigin, data.backendOrigin]) {
      const response = await context.request.get(origin + "/api/auth/context", { maxRedirects: 0 });
      if (!response.ok()) throw new Error("합성 계정 로그인 확인에 실패했습니다.");
      const auth = await response.json();
      if (auth.officeId !== data.officeId || auth.role !== data.role) {
        throw new Error("승인된 혼합 합성 사무소나 역할이 다릅니다.");
      }
    }
    return { cookies: (await context.storageState()).cookies, origins: [] };
  } finally {
    await context.close();
  }
}

async function main() {
  const [workspace, file, directory] = process.argv.slice(2);
  if (!workspace || !file || !directory || existsSync(resolve(directory, "start.json")) ||
      existsSync(resolve(directory, "ready.json")) || existsSync(resolve(directory, "results.json"))) {
    throw new Error("정확 FE 경로·격리 입력·새 신호 디렉터리가 필요합니다.");
  }
  const data = loadContract(file, workspace);
  const buildId = await validateBuild(workspace, data);
  const fromWorkspace = createRequire(resolve(workspace, "package.json"));
  const { chromium, devices } = fromWorkspace("@playwright/test");
  const profile = data.device === "Desktop Chrome" ? { device: data.device } : {
    device: data.device,
    throttle: { cpu: 4, latencyMs: 150, downloadBytesPerSecond: 200_000, uploadBytesPerSecond: 93_750 },
  };
  const { defaultBrowserType, ...device } = devices[profile.device];
  const browser = await chromium.launch({
    proxy: { server: "http://127.0.0.1:9", bypass: "127.0.0.1" },
    args: ["--disable-background-networking"],
  });
  const evidence = {
    frontendSha: data.frontendSha, backendProductSha: data.backendProductSha, backendExecutionSha: data.backendExecutionSha,
    buildId, chromium: browser.version(), profile, rowsEach: data.rowsEach, requiredSamplesPerRouteAndCache: SAMPLES,
    scope: "BE 프로세스·부하 원본과 표본 시작·끝을 대조하기 전의 브라우저 증빙",
    stage: "login", suites: [], issues: [],
  };
  try {
    const storageState = await login(browser, data);
    evidence.stage = "scale-proof";
    const { defaultBrowserType: _ignored, ...proofDevice } = devices[profile.device];
    evidence.scaleProof = await proveScale(browser, proofDevice, storageState, data);
    evidence.stage = "login";
    record(directory, "ready.json", {
      frontendSha: data.frontendSha, backendExecutionSha: data.backendExecutionSha, buildId,
      readyAtEpochMs: Date.now(), browserPrincipalCount: 1,
    });
    evidence.stage = "wait-for-load";
    evidence.loadStartedAtEpochMs = await waitForLoad(directory, data.backendExecutionSha);
    evidence.stage = "measure";
    async function context() {
      const fresh = await browser.newContext({
        ...device, storageState, locale: "ko-KR", timezoneId: "Asia/Seoul", serviceWorkers: "block",
      });
      if (data.clockOffsetMs) await fresh.clock.setFixedTime(new Date(Date.now() + data.clockOffsetMs));
      return fresh;
    }
    const scenarios = [
      listScenario(data, "customers", "고객 검색", data.customerListMarker, data.customerSearchTerm),
      listScenario(data, "properties", "매물 검색", data.propertyListMarker, data.propertySearchTerm),
      homeScenario(data),
    ];
    for (const scenario of scenarios) {
      for (const cache of ["fresh", "warm"]) {
        const suite = { path: scenario.path, cache, samples: [], rejected: [] };
        evidence.suites.push(suite);
        const warm = cache === "warm" ? await context() : null;
        try {
          const warmMeter = warm && await openMeter(warm, workspace, profile);
          if (warmMeter) await warmMeter.sample({ origin: data.frontendOrigin, ...scenario, interact: undefined });
          for (let index = 0; index < SAMPLES; index++) {
            if (existsSync(resolve(directory, "load-stopped.json"))) {
              evidence.issues.push("브라우저보다 대표 99명 업무가 먼저 끝났습니다.");
              throw new Error("브라우저보다 대표 99명 업무가 먼저 끝났습니다.");
            }
            const fresh = warm ? null : await context();
            const startEpochMs = Date.now();
            try {
              const meter = warmMeter ?? await openMeter(fresh, workspace, profile);
              const sample = await meter.sample({ origin: data.frontendOrigin, ...scenario });
              suite.samples.push({ startEpochMs, endEpochMs: Date.now(), ...sample });
            } catch {
              suite.rejected.push({ index, startEpochMs, endEpochMs: Date.now() });
            } finally {
              await fresh?.close();
            }
          }
          if (existsSync(resolve(directory, "load-stopped.json"))) {
            evidence.issues.push("마지막 표본의 대표 99명 업무 중첩을 확인하지 못했습니다.");
            throw new Error("마지막 표본의 대표 99명 업무 중첩을 확인하지 못했습니다.");
          }
          suite.summary = summarize(suite.samples, scenario.limit, SAMPLES);
          if (!suite.summary.complete || suite.summary.readyP95 > scenario.limit ||
              Object.values(suite.summary.vitals).some(({ p75, limit }) => p75 === null || p75 > limit) ||
              suite.samples.some((sample) => sample.appErrors.length || sample.responseErrors.length ||
                sample.duplicateApiRequests || sample.apiRequests.some((request) =>
                  request.state !== "completed" || request.status === null || request.status >= 400))) {
            evidence.issues.push(`${scenario.path} ${cache}: 성능, 응답 또는 표본 범위 미충족`);
          }
        } finally {
          await warm?.close();
        }
      }
    }
    evidence.stage = "complete";
  } catch {
    evidence.issues.push(`격리 실행 단계 실패: ${evidence.stage}`);
  } finally {
    evidence.finishedAtEpochMs = Date.now();
    await browser.close();
    record(directory, "results.json", evidence);
  }
  if (evidence.issues.length) process.exitCode = 1;
}

main().catch(() => {
  console.error("격리 대표 혼합 브라우저 초기화 또는 증빙 저장 실패");
  process.exitCode = 1;
});

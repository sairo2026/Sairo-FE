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
      // 매물 '필터 없음·미보관' 정확 건수는 prepare가 DB에서 직접 센 값이며 상한(1만)을 넘고 시드 행 수 이하여야 한다.
      !Number.isSafeInteger(data.propertyExactCount) || data.propertyExactCount <= COUNT_CAP || data.propertyExactCount > data.rowsEach ||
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
      const countResponse = initialApi.get(`POST /api${path}/count`);
      const count = await countResponse.json();
      // 단언·임계값은 그대로 두고, 불일치 때 원인을 알 수 있게 첫 화면이 보낸 건수 요청 본문(조건)과 응답 숫자·기대값을 오류에 담는다.
      const observed = () => {
        let body = null;
        try { body = JSON.stringify(countResponse.request().postDataJSON()).slice(0, 240); } catch { /* 본문 없음 */ }
        return ` [관측: body=${body} capped=${count.capped} totalElements=${count.totalElements} cappedAt=${count.cappedAt ?? null} 기대 propertyExactCount=${data.propertyExactCount} rowsEach=${data.rowsEach}]`;
      };
      if (capped) {
        if (count.capped !== true || count.totalElements !== COUNT_CAP ||
            (count.cappedAt != null && count.cappedAt !== COUNT_CAP)) {
          throw new Error("대표 업무 혼합 고객 목록의 상한 건수 응답이 계약과 다릅니다." + observed());
        }
        await page.getByText("10,000명 이상").first().waitFor();
      } else {
        // 기대값: 시드 행 수가 아니라 prepare가 DB에서 직접 센 미보관 정확 건수와 같아야 한다(보관·삭제 행은 건수에 들지 않는다).
        if (count.capped !== false || count.totalElements !== data.propertyExactCount || count.totalElements <= COUNT_CAP) {
          throw new Error("대표 업무 혼합 목록의 정확 건수가 계약과 다릅니다." + observed());
        }
        await page.getByText(`총 ${count.totalElements.toLocaleString("ko-KR")}건`, { exact: true }).first().waitFor();
      }
      await page.locator(`main a[href^='${path}/']`).filter({ hasText: listMarker }).first().waitFor();
    },
    async interact(page) {
      const search = page.getByLabel(label);
      // 실제 포인터 입력(누름·뗌·클릭)으로 입력칸에 초점을 주어 Event Timing 항목을 남긴다. 이후 입력·Enter는 기존과 같다.
      await search.click();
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

// 진단 문구에는 이메일·비밀번호를 남기지 않고 길이를 줄인다.
function safeText(value, data, limit = 200) {
  return String(value ?? "").replaceAll(data.password, "[secret]")
    .replace(/[\w.+-]+@[\w.-]+\.\w+/g, "[email]").replace(/\s+/g, " ").slice(0, limit);
}

// 경로의 숫자 구간은 가린다(합성 번호라도 진단에는 모양만 필요하다).
function safePath(pathname) {
  return pathname.replace(/\/\d+(?=\/|$)/g, "/:id").slice(0, 120);
}

// 로그인 실패 진단: 현재 경로(쿼리 제외), 화면 경고 문구, 최근 API 응답 상태, 인증 확인 상태와 일치 여부, 쿠키 이름 수, 소요 시간.
async function describeLoginFailure(page, context, responses, startedAt, error, data, directory) {
  const diagnostics = { message: safeText(error?.message, data, 300), elapsedMs: Date.now() - startedAt };
  try { diagnostics.path = safePath(new URL(page.url()).pathname); } catch { diagnostics.path = null; }
  try {
    diagnostics.alerts = (await page.getByRole("alert").allInnerTexts())
      .slice(0, 3).map((text) => safeText(text, data, 120));
  } catch { diagnostics.alerts = null; }
  diagnostics.recentApi = responses.slice(-12);
  diagnostics.auth = {};
  for (const [name, origin] of [["frontend", data.frontendOrigin], ["backend", data.backendOrigin]]) {
    try {
      const response = await context.request.get(origin + "/api/auth/context", { maxRedirects: 0, timeout: 10_000 });
      const entry = { status: response.status() };
      if (response.ok()) {
        const auth = await response.json();
        entry.accessCondition = safeText(auth.accessCondition, data, 40);
        entry.officeMatches = auth.officeId === data.officeId;
        entry.roleMatches = auth.role === data.role;
      }
      diagnostics.auth[name] = entry;
    } catch (cause) { diagnostics.auth[name] = { error: safeText(cause?.message, data, 120) }; }
  }
  try { diagnostics.cookieCount = (await context.cookies()).length; } catch { diagnostics.cookieCount = null; }
  try {
    writeFileSync(resolve(directory, "login-failure.png"), await page.screenshot({ timeout: 10_000 }), { flag: "wx", mode: 0o600 });
    diagnostics.screenshot = "login-failure.png";
  } catch { diagnostics.screenshot = null; }
  return diagnostics;
}

async function login(browser, data, directory, diagnostics) {
  const context = await browser.newContext({ locale: "ko-KR", serviceWorkers: "block" });
  const responses = [];
  const startedAt = Date.now();
  let page;
  try {
    page = await context.newPage();
    page.on("response", (response) => {
      const url = new URL(response.url());
      if (url.pathname.startsWith("/api/")) responses.push({ path: safePath(url.pathname), status: response.status() });
      if (responses.length > 40) responses.shift();
    });
    await page.goto(data.frontendOrigin + "/login/email");
    await page.getByLabel(/^이메일/).fill(data.email);
    await page.getByLabel(/^비밀번호/).fill(data.password);
    await page.getByRole("button", { name: "로그인하기", exact: true }).click();
    // 도착 화면은 계정 상태(활성·결제 등)에 따라 /home 또는 /billing이다. 느린 로그인에서 화면이 먼저 포기해도
    // 서버가 세션을 만들었을 수 있어, 아래 인증 확인(사무소·역할 일치)이 합격의 기준이다. 이 단계는 표본이 아니다.
    await page.waitForURL((url) => url.origin === data.frontendOrigin &&
      ["/home", "/billing"].includes(url.pathname), { timeout: 120_000 }).catch(() => undefined);
    for (const origin of [data.frontendOrigin, data.backendOrigin]) {
      const response = await context.request.get(origin + "/api/auth/context", { maxRedirects: 0 });
      if (!response.ok()) throw new Error("합성 계정 로그인 확인에 실패했습니다.");
      const auth = await response.json();
      if (auth.officeId !== data.officeId || auth.role !== data.role) {
        throw new Error("승인된 혼합 합성 사무소나 역할이 다릅니다.");
      }
    }
    return { cookies: (await context.storageState()).cookies, origins: [] };
  } catch (error) {
    if (page) diagnostics.login = await describeLoginFailure(page, context, responses, startedAt, error, data, directory);
    throw error;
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
    const storageState = await login(browser, data, directory, evidence);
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
            } catch (error) {
              const rejected = { index, startEpochMs, endEpochMs: Date.now(), message: safeText(error?.message, data, 160) };
              // 처음 몇 건만 진단(경로·API 상태·화면 경고)을 남기고, 스크린샷은 첫 실패 한 장만 쓴다.
              if (error?.sampleDiagnostics && (evidence.sampleFailureDiagnostics = (evidence.sampleFailureDiagnostics ?? 0) + 1) <= 6) {
                rejected.diagnostics = error.sampleDiagnostics;
              }
              if (error?.sampleScreenshot && !evidence.sampleFailureScreenshot) {
                try {
                  writeFileSync(resolve(directory, "sample-failure.png"), error.sampleScreenshot, { flag: "wx", mode: 0o600 });
                  evidence.sampleFailureScreenshot = "sample-failure.png";
                } catch { /* 기록 실패는 표본 판정에 영향이 없다. */ }
              }
              suite.rejected.push(rejected);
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
  } catch (error) {
    evidence.issues.push(`격리 실행 단계 실패: ${evidence.stage}`);
    evidence.failureMessage = safeText(error?.message, data, 300);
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

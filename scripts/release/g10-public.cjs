const { writeFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { resolve } = require("node:path");
const { createAudit, openMeter, summarize } = require("./browser-g10.cjs");

const [workspace, output] = process.argv.slice(2);
if (!workspace || !output) throw new Error("FE 작업 경로와 증빙 출력 경로를 지정하세요.");
const fromWorkspace = createRequire(resolve(workspace, "package.json"));
const { chromium, devices } = fromWorkspace("playwright");
const { expect } = fromWorkspace("@playwright/test");
const audit = createAudit(workspace);
const origin = "https://app.sairo.agency";
const profiles = [
  { name: "desktop", device: "Desktop Chrome" },
  { name: "tablet-portrait", device: "iPad (gen 11)" },
  {
    name: "mobile-throttled",
    device: "Pixel 7",
    throttle: { cpu: 4, latencyMs: 150, downloadBytesPerSecond: 200_000, uploadBytesPerSecond: 93_750 },
  },
];

const scenarios = [
  {
    path: "/signup",
    ready: (page) => page.getByRole("link", { name: "이메일로 회원가입하기", exact: true }).waitFor(),
  },
  {
    path: "/pricing",
    ready: (page) => page.getByRole("list", { name: "정액 요금제" }).waitFor(),
  },
  {
    path: "/login/email",
    ready: (page) => page.getByRole("heading", { level: 1, name: "로그인", exact: true }).waitFor(),
    async interact(page) {
      const password = page.getByLabel("비밀번호", { exact: true });
      const toggle = page.getByRole("button", { name: "입력값 보기: 비밀번호" });
      await password.focus();
      await page.keyboard.press("Tab");
      await expect(toggle).toBeFocused();
      await expect(toggle).toHaveCSS("outline-width", "2px");
      await page.keyboard.press("Enter");
      await expect(password).toHaveAttribute("type", "text");
    },
  },
];

async function main() {
  const browser = await chromium.launch();
  const evidence = {
    measuredAt: new Date().toISOString(),
    origin,
    scope: "공개 운영 기준값 읽기. 제품 후보 및 업무 성능 판정 대상 제외",
    browser: { engine: "Chromium", version: browser.version() },
    samples: [],
  };
  try {
    for (const profile of profiles) {
      const { defaultBrowserType, ...device } = devices[profile.device];
      for (const scenario of scenarios) {
        const context = await browser.newContext({ ...device, locale: "ko-KR", timezoneId: "Asia/Seoul" });
        try {
          const meter = await openMeter(context, workspace, profile);
          const sample = await meter.sample({ origin, ...scenario, audit });
          evidence.samples.push({ profile, sample, diagnostic: summarize([sample], 1_000, 20) });
        } catch {
          // 실패한 경로만 기록한다. 예외 원문과 화면에는 요청값이 포함될 수 있다.
          evidence.samples.push({ profile, path: scenario.path, state: "ERROR" });
          process.exitCode = 1;
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
    writeFileSync(output, JSON.stringify(evidence, null, 2));
  }
}

main().catch(() => {
  console.error("공개 화면 증빙 실행을 마치지 못했습니다.");
  process.exitCode = 1;
});

import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3000);
const visualCaptureIgnore = process.env.VISUAL_CAPTURE ? [] : ["**/visual/**"];

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 60_000,
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never" }], ["./scripts/required-browser-tests.ts"]]
    : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
  },
  projects: [
    {
      name: "desktop",
      testIgnore: visualCaptureIgnore,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
    {
      name: "mobile",
      // 역할 순회와 랜드마크 구조는 데스크톱에서 검사한다. 시나리오는 방문 조율 흐름(고객 링크·승인자 링크 포함)만 모바일에서도 검사한다.
      testIgnore: [
        ...visualCaptureIgnore,
        /roles\//,
        /scenarios\/(?!04-05|13-14|15-17)/,
        "**/landmarks.spec.ts",
        // 390px와 1440px를 직접 정해 데스크톱에서 모두 검사한다.
        "**/property-buildings.spec.ts",
      ],
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 360, height: 740 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: "firefox-smoke",
      testMatch:
        /(report-only-csp|ops-refund-reprocess|office-start-mobile|auth-purpose-copy|install-pwa|customer-time-reuse|customer-portal-index|billing-card-callback)\.spec\.ts/,
      use: { ...devices["Desktop Firefox"] },
    },
    {
      name: "webkit-smoke",
      testMatch:
        /(report-only-csp|ops-refund-reprocess|office-start-mobile|auth-purpose-copy|install-pwa|customer-time-reuse|customer-portal-index|billing-card-callback)\.spec\.ts/,
      use: { ...devices["Desktop Safari"] },
    },
    {
      name: "mobile-webkit-smoke",
      testMatch:
        /(report-only-csp|ops-refund-reprocess|office-start-mobile|auth-purpose-copy|install-pwa|customer-time-reuse|customer-portal-index|billing-card-callback)\.spec\.ts/,
      use: { ...devices["iPhone 13"] },
    },
  ],
  webServer: {
    command: `npm run start -- --port ${PORT}`,
    url: `http://localhost:${PORT}/coming-soon`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});

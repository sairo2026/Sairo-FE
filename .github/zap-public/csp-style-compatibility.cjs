const { createRequire } = require("node:module");
const { writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const { chromium } = createRequire(join(process.cwd(), "package.json"))("playwright");

const origin = "http://127.0.0.1:3212";
const andStyleAttribute = "'self' 'unsafe-inline'";
const paths = ["/", "/pricing", "/login", "/signup", "/install", "/legal/privacy", "/legal/subscription-terms"];

async function main() {
  const browser = await chromium.launch();
  const evidence = { sha: process.env.CANDIDATE_SHA, browser: browser.version(), routes: [] };
  try {
    for (const useCandidate of [false, true]) {
      const context = await browser.newContext({ locale: "ko-KR", viewport: { width: 390, height: 844 } });
      try {
        await context.addInitScript(() => {
          window.styleViolations = [];
          document.addEventListener("securitypolicyviolation", (event) => {
            if (event.effectiveDirective.startsWith("style-src")) {
              window.styleViolations.push({ kind: event.effectiveDirective, disposition: event.disposition });
            }
          });
        });
        if (useCandidate) {
          await context.route("**/*", async (route) => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.origin !== origin || request.resourceType() !== "document") {
              return route.continue();
            }
            const response = await route.fetch({ maxRedirects: 0 });
            const headers = response.headers();
            const existing = headers["content-security-policy"];
            const nonce = existing?.match(/script-src[^;]*'nonce-([^']+)'/)?.[1];
            if (nonce && existing.includes("style-src " + andStyleAttribute)) {
              headers["content-security-policy"] = existing.replace(
                "style-src " + andStyleAttribute,
                "style-src 'self' 'nonce-" + nonce + "'; style-src-attr 'unsafe-inline'",
              );
            }
            return route.fulfill({ response, headers });
          });
        }

        const page = await context.newPage();
        for (const path of paths) {
          const response = await page.goto(origin + path, { waitUntil: "networkidle", timeout: 20000 });
          const info = await page.evaluate(() => {
            const header = document.querySelector("h1, h2");
            const style = header && getComputedStyle(header);
            return {
              heading: header?.innerText,
              headingFont: style?.fontFamily,
              headingSize: style?.fontSize,
              cssSheets: [...document.styleSheets].length,
              overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              violations: window.styleViolations,
            };
          });
          evidence.routes.push({
            path, case: useCandidate ? "스타일 정책 변경" : "현행",
            http: response?.status(),
            changed: response?.headers()["content-security-policy"]?.includes("style-src-attr"),
            ...info,
          });
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
    await writeFile(process.argv[2], JSON.stringify(evidence, null, 2), "utf8");
  }
}

main().catch((error) => {
  console.error(error.name);
  process.exitCode = 1;
});

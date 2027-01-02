import type { BrowserContext } from "@playwright/test";
import { API_ORIGIN, clockOffsetMs, FRONT_ORIGIN } from "./env";

/** 웹을 끄고 다시 켜는 몇 초 동안만 연다. 이때 열린 화면의 조회는 시험 실패가 아니라 끊긴 연결로 화면에 돌려준다. */
export const webRestart = { isOpen: false };

export async function protectLocalContext(context: BrowserContext) {
  // BE가 고정한 사업 시각으로 도는 시험에서는 화면의 남은 시간·만료 판단이 BE 시각을 따르도록 브라우저 시각도 맞춘다.
  // 실제 시각이 고정 시각을 지나면 서버가 준 만료 시각이 브라우저에는 이미 지난 때로 보여 등록 화면이 막힌다.
  // 시각은 설치한 뒤에도 실제 속도로 흐른다. 오프셋이 없으면 아무것도 바꾸지 않는다.
  const offset = clockOffsetMs();
  if (offset !== 0) await context.clock.install({ time: Date.now() + offset });
  const allowed = new Set([API_ORIGIN, FRONT_ORIGIN]);
  // Register before the Kakao stub, so its explicitly mocked requests take precedence.
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!allowed.has(url.origin)) {
      await route.abort("blockedbyclient");
      return;
    }
    try {
      // Retry only cacheable assets and read-only schedule queries after a local reset.
      const isStaticAsset = url.pathname.startsWith("/_next/static/");
      const isScheduleRead =
        url.pathname === "/api/home" ||
        /^\/api\/visit-coordinations\/\d+$/.test(url.pathname) ||
        /^\/api\/public\/approver-property-links\/[^/]+\/confirmed-schedules$/.test(url.pathname);
      const retryableRead =
        request.method() === "GET" &&
        url.origin === FRONT_ORIGIN &&
        (isStaticAsset || isScheduleRead);
      const response = await route.fetch({ maxRedirects: 0, maxRetries: retryableRead ? 2 : 0 });
      const location = response.headers()["location"];
      if (response.status() >= 300 && response.status() < 400 && location) {
        const target = new URL(location, url);
        if (!allowed.has(target.origin)) {
          await route.abort("blockedbyclient");
          return;
        }
      }
      await route.fulfill({ response });
    } catch (error) {
      if (
        webRestart.isOpen &&
        request.method() === "GET" &&
        url.origin === FRONT_ORIGIN &&
        error instanceof Error &&
        /ECONNRESET|ECONNREFUSED|socket hang up/.test(error.message)
      ) {
        await route.abort("connectionrefused").catch(() => undefined);
        return;
      }
      // A test can close its context while a page prefetch is still running.
      if (
        error instanceof Error &&
        /Request context disposed|Fetch response has been disposed|Test ended|Target page, context or browser has been closed/.test(
          error.message,
        )
      ) {
        return;
      }
      if (error instanceof Error && /ECONNRESET/.test(error.message)) {
        // Only classify the failed request. Paths and payloads can contain private data.
        const method = request.method() === "GET" ? "GET" : "other";
        const destination = url.origin === FRONT_ORIGIN ? "web" : "api";
        const type = url.pathname.startsWith("/api/") ? "endpoint" : "page-or-asset";
        console.info(`SAIRO-EVIDENCE connection reset ${method} ${destination} ${type}`);
      }
      throw error;
    }
  });
}

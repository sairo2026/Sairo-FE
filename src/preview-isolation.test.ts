import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxy } from "./proxy";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("Vercel 미리보기에서 잘못 지정한 서버로 요청을 보내지 않는다", () => {
  it.each([
    ["preview", "preview", "disabled", "1", "production"],
    ["preview", "staging", "enabled", "1", "production"],
    ["production", "staging", "disabled", "1", "production"],
    [undefined, undefined, "disabled", "1", "production"],
    [undefined, undefined, "disabled", undefined, "production"],
    [undefined, undefined, "disabled", undefined, "staging"],
    [undefined, undefined, "disabled", undefined, ""],
    ["production", "production", "disabled", "1", "preview"],
  ] as const)(
    "빌드 %s 대상 %s 모의 API %s 배포 표지 %s 공개 환경 %s",
    async (env, target, mocking, hosted, publicEnv) => {
      vi.stubEnv("VERCEL", hosted);
      vi.stubEnv("VERCEL_ENV", env);
      vi.stubEnv("VERCEL_TARGET_ENV", target);
      vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", publicEnv);
      vi.stubEnv("NEXT_PUBLIC_API_MOCKING", mocking);
      vi.stubEnv("COMING_SOON", "false");
      vi.stubEnv("API_PROXY_TARGET", "https://example.invalid");
      const server = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
      vi.stubGlobal("fetch", server);
      const { default: config } = await import("../next.config");
      const rules = await config.rewrites?.();
      expect(rules).toBeDefined();
      expect.soft(JSON.stringify(rules)).not.toContain("example.invalid");
      expect.soft(config.env?.NEXT_PUBLIC_SAIRO_TOSS_LIVE).toBe("disabled");
      for (const [path, method] of [
        ["/api", "GET"],
        ["/api/subscriptions/first-payment", "POST"],
        ["/api/auth/signup", "POST"],
        ["/api/customers/1", "DELETE"],
      ] as const) {
        const res = proxy(new NextRequest("https://preview.invalid" + path, { method }));
        expect.soft(res.status).toBe(503);
        expect.soft(res.headers.get("cache-control")).toBe("no-store");
        expect.soft(res.headers.has("x-middleware-next")).toBe(false);
      }
      const { loadPublicPricing } = await import("./shared/lib/server-public-data");
      await loadPublicPricing();
      expect.soft(server).not.toHaveBeenCalled();
    },
  );
  it.each(["production", undefined])("운영과 별도 CI는 원래 프록시를 사용한다 %s", async (env) => {
    vi.stubEnv("VERCEL", env ? "1" : undefined);
    vi.stubEnv("VERCEL_ENV", env);
    vi.stubEnv("VERCEL_TARGET_ENV", env);
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", undefined);
    vi.stubEnv("API_PROXY_TARGET", "http://127.0.0.1:8080");
    const { default: config } = await import("../next.config");
    expect(JSON.stringify(await config.rewrites?.())).toContain("http://127.0.0.1:8080/api/:path*");
  });
});

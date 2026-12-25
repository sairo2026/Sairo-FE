import { readdirSync } from "node:fs";
import { join } from "node:path";
import { checkCustomRoutes } from "next/dist/lib/load-custom-routes";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { describe, expect, it, vi } from "vitest";

import nextConfig from "../../next.config";

async function headersFor(source: string) {
  const rules = (await nextConfig.headers?.()) ?? [];
  return rules.filter((rule) => rule.source === source).flatMap((rule) => rule.headers);
}

describe("보안 응답 헤더 설정", () => {
  it("응답에 프레임워크 이름(X-Powered-By)을 붙이지 않는다", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("모든 경로에 프레임 삽입·형식 추측 방지와 권한 제한을 적용한다", async () => {
    const headers = await headersFor("/:path*");
    const byKey = Object.fromEntries(headers.map((h) => [h.key, h.value]));

    expect(byKey["X-Frame-Options"]).toBe("DENY");
    expect(byKey["X-Content-Type-Options"]).toBe("nosniff");
    expect(byKey["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(byKey["Permissions-Policy"]).toContain("camera=()");
    expect(byKey["Permissions-Policy"]).toContain("microphone=()");
    expect(byKey["Permissions-Policy"]).toContain("geolocation=()");
  });

  it("전체 경로 규칙에는 CSP를 두지 않아 프록시가 붙이는 정책과 겹치지 않는다", async () => {
    const headers = await headersFor("/:path*");

    expect(headers.some((h) => h.key.toLowerCase().startsWith("content-security-policy"))).toBe(
      false,
    );
  });

  it("프록시를 거치지 않는 정적 경로에는 기준선 CSP만 붙인다", async () => {
    const headers = await headersFor("/_next/static/:path*");
    const enforced = headers.find((h) => h.key === "Content-Security-Policy")?.value;

    expect(enforced).toBe("frame-ancestors 'none'; object-src 'none'; base-uri 'self'");
    expect(enforced).not.toContain("script-src");
  });

  describe("공개 이미지·글꼴 파일 캐시", () => {
    const CACHE_VALUE = "public, max-age=3600";

    async function cacheRules() {
      const rules = (await nextConfig.headers?.()) ?? [];
      return rules.filter((rule) =>
        rule.headers.some((h) => h.key === "Cache-Control" && h.value === CACHE_VALUE),
      );
    }

    async function cachedBy(url: string) {
      const rules = await cacheRules();
      return rules.some((rule) => getPathMatch(rule.source)(url) !== false);
    }

    /** public/ 아래 폴더 안의 모든 파일 주소. 루트의 파일(sairo-pwa.js 등)은 캐시 대상이 아니라 뺀다. */
    function publicFolderFiles(): string[] {
      const found: string[] = [];
      const walk = (relative: string) => {
        for (const entry of readdirSync(join("public", relative), { withFileTypes: true })) {
          const next = `${relative}/${entry.name}`;
          if (entry.isDirectory()) walk(next);
          else found.push(`/${next}`);
        }
      };
      for (const entry of readdirSync("public", { withFileTypes: true })) {
        if (entry.isDirectory()) walk(entry.name);
      }
      return found.sort();
    }

    it("Next가 받아들이는 형식의 경로만 쓴다", async () => {
      const rules = await cacheRules();
      expect(rules.length).toBeGreaterThan(0);
      expect(() => checkCustomRoutes(rules, "header")).not.toThrow();
    });

    it("규칙 목록은 public/ 폴더 안의 실제 파일 목록과 정확히 같다", async () => {
      const sources = (await cacheRules()).map((rule) => rule.source).sort();
      expect(sources).toEqual(publicFolderFiles());
    });

    it("public/의 실제 파일은 모두 1시간 캐시 규칙에 걸린다", async () => {
      const files = publicFolderFiles();
      expect(files.length).toBeGreaterThan(0);
      for (const url of files) expect(await cachedBy(url), url).toBe(true);
    });

    it.each([
      "/api/legal-notices/catalog",
      "/api/home",
      "/legal",
      "/legal/terms",
      "/home",
      "/",
      "/brand",
      "/brand/",
      "/brand/page.html",
      "/brand/sub/sairo-symbol.png",
      "/brand/sairo-symbol.png.html",
      "/brand/unlisted.png",
      "/brand/unlisted.svg",
      "/email/unlisted.png",
      "/office-start/unlisted.png",
      "/fonts/unlisted.ttf",
      "/brand/sairo-symbol.jpg",
      "/api/brand/sairo-symbol.png",
      "/fonts/Pretendard-Regular.woff2",
      "/_next/static/chunks/a.js",
      "/sairo-pwa.js",
      "/mockServiceWorker.js",
    ])("%s에는 파일 캐시를 적용하지 않는다", async (url) => {
      expect(await cachedBy(url)).toBe(false);
    });

    it("캐시 규칙은 하나의 Cache-Control만 붙이고 다른 헤더를 바꾸지 않는다", async () => {
      for (const rule of await cacheRules()) {
        expect(rule.headers).toEqual([{ key: "Cache-Control", value: CACHE_VALUE }]);
      }
    });
  });

  it.each([
    "/visit-responses/:path*",
    "/approver/:path*",
    "/visit/portal/:path*",
    "/privacy-requests/:path*",
    "/billing/card/result",
    "/ops/invitations/accept",
    "/signup/verify-email",
    "/password/reset",
    "/unsubscribe",
    "/settings/login-methods/verify-email",
    "/settings/login-methods/kakao-callback",
    "/auth/kakao/step-up/callback",
    "/grant/verify",
    "/settings/contact/verify-email",
  ])("%s에 전역 규칙보다 우선하는 리퍼러·캐시 보호를 적용한다", async (source) => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const globalIndex = rules.findIndex((rule) => rule.source === "/:path*");
    const tokenIndex = rules.findIndex((rule) => rule.source === source);

    expect(globalIndex).toBeGreaterThanOrEqual(0);
    expect(tokenIndex).toBeGreaterThan(globalIndex);
    expect(rules[tokenIndex]?.headers).toEqual([
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "Cache-Control", value: "no-store" },
    ]);
  });
});

describe("모의 API 작업자 스크립트 노출", () => {
  async function rewritesWith(mocking: string) {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_API_MOCKING", mocking);
    try {
      const { default: config } = await import("../../next.config");
      return await config.rewrites?.();
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  }

  it("일반 빌드에서는 모의 작업자 스크립트를 존재하지 않는 경로로 돌리고 API 프록시는 유지한다", async () => {
    const rewrites = await rewritesWith("disabled");
    if (Array.isArray(rewrites) || rewrites === undefined) {
      throw new Error("beforeFiles 규칙이 필요합니다.");
    }
    expect(rewrites.beforeFiles).toEqual([
      { source: "/mockServiceWorker.js", destination: "/__mock-worker-disabled" },
    ]);
    expect(rewrites.afterFiles).toEqual([expect.objectContaining({ source: "/api/:path*" })]);
  });

  it("모의 API 빌드에서는 작업자 스크립트를 그대로 열고 API 프록시 규칙만 둔다", async () => {
    const rewrites = await rewritesWith("enabled");
    expect(Array.isArray(rewrites)).toBe(true);
    expect(rewrites).toEqual([expect.objectContaining({ source: "/api/:path*" })]);
  });
});

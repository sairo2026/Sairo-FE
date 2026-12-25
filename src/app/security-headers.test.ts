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

  it.each(["/brand/:path*", "/email/:path*", "/office-start/:path*", "/fonts/:path*"])(
    "%s의 공개 이미지·글꼴 파일은 하루 동안 다시 확인하지 않고 쓴다",
    async (source) => {
      const headers = await headersFor(source);
      const cache = headers.filter((h) => h.key === "Cache-Control");

      expect(cache).toEqual([
        { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
      ]);
    },
  );

  it("로그인 뒤 화면과 민감 링크 경로에는 공개 파일 캐시를 적용하지 않는다", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const cached = rules
      .filter((rule) => rule.headers.some((h) => h.value.includes("max-age=86400")))
      .map((rule) => rule.source);

    expect(cached.sort()).toEqual(
      ["/brand/:path*", "/email/:path*", "/fonts/:path*", "/office-start/:path*"].sort(),
    );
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

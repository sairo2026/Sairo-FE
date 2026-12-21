import { describe, expect, it } from "vitest";
import {
  DEFAULT_MEDIA_SOURCES,
  buildContentSecurityPolicy,
  createNonce,
  cspHeaderName,
  resolveCspMode,
  resolveMediaSources,
} from "./csp";

function directive(policy: string, name: string): string {
  return policy.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";
}

function matchesHostSource(source: string, url: string): boolean {
  const { protocol, host } = new URL(url);
  const [scheme, sourceHost = ""] = source.split("://");
  if (`${scheme}:` !== protocol || sourceHost === "") return false;
  if (sourceHost.startsWith("*.")) return host.endsWith(sourceHost.slice(1));
  return host === sourceHost;
}

describe("콘텐츠 보안 정책", () => {
  it("요청마다 다른 nonce를 만든다", () => {
    expect(createNonce()).not.toBe(createNonce());
  });

  it("운영 정책은 인라인·eval 스크립트를 허용하지 않고 nonce와 strict-dynamic만 허용한다", () => {
    const policy = buildContentSecurityPolicy("abc", false);
    const script = policy.split("; ").find((d) => d.startsWith("script-src")) ?? "";
    expect(script).toContain("'nonce-abc'");
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toContain("'unsafe-inline'");
    expect(script).not.toContain("'unsafe-eval'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("upgrade-insecure-requests");
  });

  it("개발 정책만 eval을 허용한다", () => {
    expect(buildContentSecurityPolicy("abc", true)).toContain("'unsafe-eval'");
  });

  it("운영의 스타일 태그는 nonce를 요구하고 요소 스타일 속성만 인라인을 허용한다", () => {
    const policy = buildContentSecurityPolicy("abc", false);
    expect(directive(policy, "style-src")).toBe("style-src 'self' 'nonce-abc'");
    expect(directive(policy, "style-src-attr")).toBe("style-src-attr 'unsafe-inline'");
    expect(directive(buildContentSecurityPolicy("abc", true), "style-src")).toBe(
      "style-src 'self' 'unsafe-inline'",
    );
  });

  it("루프백 HTTP의 프로덕션 빌드는 요청 업그레이드 없이 nonce 정책을 유지한다", () => {
    const policy = buildContentSecurityPolicy("abc", false, true);
    expect(policy).not.toContain("upgrade-insecure-requests");
    expect(policy).toContain("'nonce-abc' 'strict-dynamic'");
    expect(policy).not.toContain("'unsafe-eval'");
  });

  it("모드에 따라 강제 또는 보고 전용 헤더를 고른다", () => {
    expect(resolveCspMode({})).toBe("enforce");
    expect(resolveCspMode({ CSP_MODE: "report-only" })).toBe("report-only");
    expect(cspHeaderName("enforce")).toBe("Content-Security-Policy");
    expect(cspHeaderName("report-only")).toBe("Content-Security-Policy-Report-Only");
  });

  it("매물 사진의 S3 서명 주소를 이미지로 불러올 수 있다", () => {
    // 서버가 AWS SDK 기본값으로 서명한 가상 호스트 주소 형태다.
    const signedUrl =
      "https://sairo-prod-objects-000000000000-ap-northeast-2.s3.ap-northeast-2.amazonaws.com/properties/1/photos/a.jpg?X-Amz-Signature=abc";
    const img = directive(buildContentSecurityPolicy("abc", false), "img-src");
    const sources = img.split(" ").slice(1);
    expect(sources).toEqual(expect.arrayContaining(["'self'", "blob:", "data:"]));
    expect(
      sources.some((source) => source.includes("://") && matchesHostSource(source, signedUrl)),
    ).toBe(true);
  });

  it("이미지 출처는 S3로만 넓히고 https 전체나 다른 지시어는 넓히지 않는다", () => {
    const policy = buildContentSecurityPolicy("abc", false);
    const img = directive(policy, "img-src").split(" ");
    expect(img).not.toContain("https:");
    expect(img).not.toContain("*");
    expect(img.some((source) => matchesHostSource(source, "https://evil.example.com/a.png"))).toBe(
      false,
    );
    expect(directive(policy, "connect-src")).not.toContain("amazonaws.com");
    expect(directive(policy, "default-src")).toBe("default-src 'self'");
  });

  it("CSP_MEDIA_SOURCES에 적은 정확한 버킷 출처만 허용하고 올바르지 않은 값은 거른다", () => {
    expect(resolveMediaSources({})).toEqual(DEFAULT_MEDIA_SOURCES);
    expect(resolveMediaSources({ CSP_MEDIA_SOURCES: "" })).toEqual(DEFAULT_MEDIA_SOURCES);
    expect(
      resolveMediaSources({
        CSP_MEDIA_SOURCES:
          "https://bucket-a.s3.ap-northeast-2.amazonaws.com, https://cdn.example.com",
      }),
    ).toEqual(["https://bucket-a.s3.ap-northeast-2.amazonaws.com", "https://cdn.example.com"]);
    expect(
      resolveMediaSources({
        CSP_MEDIA_SOURCES:
          "https: * http://bucket.example.com https://a.example.com/path 'unsafe-inline'",
      }),
    ).toEqual(DEFAULT_MEDIA_SOURCES);
    const policy = buildContentSecurityPolicy("abc", false, false, [
      "https://bucket-a.s3.ap-northeast-2.amazonaws.com",
    ]);
    expect(directive(policy, "img-src")).toBe(
      "img-src 'self' blob: data: https://bucket-a.s3.ap-northeast-2.amazonaws.com",
    );
  });
});

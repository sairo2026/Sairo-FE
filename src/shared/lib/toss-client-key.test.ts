import { afterEach, describe, expect, it, vi } from "vitest";

const LIVE_KEY = ["live", "ck", "x".repeat(20)].join("_");
const TEST_KEY = ["test", "ck", "x".repeat(20)].join("_");
const SECRET_SHAPE = ["live", "sk", "x".repeat(20)].join("_");

afterEach(() => vi.unstubAllEnvs());

describe("결제 환경별 Next 빌드 설정", () => {
  it.each([
    ["production", "disabled", LIVE_KEY, LIVE_KEY, "enabled"],
    ["preview", "disabled", LIVE_KEY, "", "disabled"],
    ["preview", "disabled", TEST_KEY, TEST_KEY, "disabled"],
    ["production", "enabled", LIVE_KEY, "", "disabled"],
    ["production", "disabled", SECRET_SHAPE, "", "enabled"],
    [undefined, "disabled", LIVE_KEY, "", "disabled"],
  ])("배포 환경 %s의 유효한 공개 키만 포함한다", async (environment, mocking, value, key, live) => {
    vi.resetModules();
    vi.stubEnv("VERCEL_ENV", environment);
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", undefined);
    vi.stubEnv("NEXT_PUBLIC_API_MOCKING", mocking);
    vi.stubEnv("NEXT_PUBLIC_TOSS_CLIENT_KEY", value);
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", undefined);
    vi.stubEnv("GITHUB_SHA", undefined);

    const { default: nextConfig } = await import("../../../next.config");

    expect(nextConfig.env).toEqual({
      NEXT_PUBLIC_SAIRO_CLIENT_BUILD: "dev",
      NEXT_PUBLIC_SAIRO_TOSS_CLIENT_KEY: key,
      NEXT_PUBLIC_SAIRO_TOSS_LIVE: live,
    });
  });

  it.each([
    ["0123ABCDEF99887766554433221100aabbccdd", "0123abcd"],
    ["not-a-sha-value", "dev"],
    ["", "dev"],
  ])(
    "빌드 식별 헤더 값은 커밋 해시 앞 8자(소문자 16진수)만 쓰고 아니면 dev다(%s)",
    async (sha, expected) => {
      vi.resetModules();
      vi.stubEnv("VERCEL_GIT_COMMIT_SHA", sha);
      vi.stubEnv("GITHUB_SHA", undefined);

      const { default: nextConfig } = await import("../../../next.config");

      expect(nextConfig.env?.NEXT_PUBLIC_SAIRO_CLIENT_BUILD).toBe(expected);
    },
  );
});

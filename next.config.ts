import type { NextConfig } from "next";
import { BASELINE_CONTENT_SECURITY_POLICY } from "./src/shared/lib/csp";
import { allowedTossClientKey, parseTossClientKey } from "./src/shared/lib/toss-client-key";

const API_PROXY_TARGET = process.env.API_PROXY_TARGET ?? "http://localhost:8080";

const IS_API_MOCKING = process.env.NEXT_PUBLIC_API_MOCKING === "enabled";
// 시연 데이터는 모의 API와 함께 켠 시연 빌드에서만 번들에 넣는다.
const IS_DEMO_MODE = IS_API_MOCKING && process.env.NEXT_PUBLIC_DEMO_MODE === "enabled";
const IS_TOSS_LIVE_ALLOWED =
  !IS_API_MOCKING &&
  (process.env.VERCEL_ENV ?? process.env.NEXT_PUBLIC_VERCEL_ENV) === "production";
const TOSS_CLIENT_KEY = IS_API_MOCKING
  ? ""
  : allowedTossClientKey(
      parseTossClientKey(process.env.NEXT_PUBLIC_TOSS_CLIENT_KEY),
      IS_TOSS_LIVE_ALLOWED,
    );

const PERMISSIONS_POLICY = [
  "camera=()",
  "microphone=()",
  "geolocation=()",
  "usb=()",
  "bluetooth=()",
  "serial=()",
  "hid=()",
].join(", ");

const BASE_SECURITY_HEADERS = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: PERMISSIONS_POLICY },
];

const STATIC_PATHS = ["/_next/static/:path*", "/brand/:path*", "/email/:path*"];

// public 폴더의 이미지·글꼴 파일은 Next 기본값이 `max-age=0, must-revalidate`라 화면을 열 때마다 서버에 다시 확인한다.
// 파일 이름에 해시가 없어 오래 고정할 수는 없다. 로고 교체 지연을 얼마나 허용할지 정해진 기록이 없으므로 1시간만 확인을 건너뛴다.
// HTML·API·법적 고지 카탈로그처럼 내용이 바뀌는 응답과 저장소에 없는 파일 이름에는 붙지 않도록 파일 경로를 하나씩 적는다.
// public/에 파일을 더하거나 지우면 security-headers.test.ts가 이 목록과 달라 실패하므로 함께 고친다.
// 이 규칙을 되돌리려면(롤백) 이 목록과 아래 규칙 한 줄을 지우면 되고, 파일은 다시 매번 확인 방식으로 돌아간다.
const CACHEABLE_PUBLIC_PATHS = [
  "/brand/sairo-app-icon-192.png",
  "/brand/sairo-app-icon-192.svg",
  "/brand/sairo-app-icon-512.png",
  "/brand/sairo-app-icon-512.svg",
  "/brand/sairo-app-icon-maskable-512.png",
  "/brand/sairo-logo-horizontal-white.png",
  "/brand/sairo-logo-horizontal.png",
  "/brand/sairo-logo-vertical.png",
  "/brand/sairo-og.png",
  "/brand/sairo-symbol.png",
  "/email/sairo-logo.png",
  "/fonts/Pretendard-Regular.ttf",
  "/office-start/create.png",
  "/office-start/join.png",
];
const PUBLIC_ASSET_CACHE_CONTROL = "public, max-age=3600";

const SENSITIVE_LINK_PATHS = [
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
];

// 서버가 구 번들과 신 번들을 구분해 세도록 빌드 해시 앞 8자를 클라이언트 요청 헤더에 싣는다. 비밀이 아니다(공개 저장소의 커밋 해시).
const CLIENT_BUILD = (process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GITHUB_SHA ?? "")
  .slice(0, 8)
  .toLowerCase();

const nextConfig: NextConfig = {
  // 기존 Vercel 설정을 읽고 배포 환경과 형식을 확인한 공개 키만 클라이언트 빌드에 넣는다.
  env: {
    NEXT_PUBLIC_SAIRO_CLIENT_BUILD: /^[0-9a-f]{8}$/.test(CLIENT_BUILD) ? CLIENT_BUILD : "dev",
    NEXT_PUBLIC_SAIRO_TOSS_CLIENT_KEY: TOSS_CLIENT_KEY,
    NEXT_PUBLIC_SAIRO_TOSS_LIVE: IS_TOSS_LIVE_ALLOWED ? "enabled" : "disabled",
  },
  // 응답에 프레임워크 이름을 드러내지 않는다.
  poweredByHeader: false,
  turbopack: {
    // msw/browser는 node 조건에서 막혀 있어 서버 번들 분석이 실패한다. 브라우저에서만 실행되므로 파일로 직접 가리킨다.
    resolveAlias: {
      // 스키마 생성 전에 zod의 new Function 탐지를 꺼서 엄격한 CSP에서 eval 위반이 나지 않게 한다.
      zod: "./src/shared/lib/zod-entry.ts",
      "msw/browser": "./node_modules/msw/lib/browser/index.js",
      ...(IS_API_MOCKING ? {} : { "@/mocks/browser": "./src/mocks/browser-disabled.ts" }),
      ...(IS_DEMO_MODE ? {} : { "@/mocks/demo": "./src/mocks/demo-disabled.tsx" }),
    },
  },
  experimental: {
    // 자료 이전 업로드는 20MB까지 받는다. 프록시가 요청 본문을 버퍼링하는 기본 한도(10MB)를 넘으면 BE가 잘린 본문을 받아
    // 500으로 끝나므로(실서버 시험 9MB 성공·11MB 이상 500) 20MB와 멀티파트 여유를 합친 값으로 올린다.
    proxyClientMaxBodySize: "24mb",
  },
  async rewrites() {
    const api = { source: "/api/:path*", destination: `${API_PROXY_TARGET}/api/:path*` };
    // 모의 API 작업자 스크립트는 모의 빌드에서만 쓴다. 운영에서는 public 파일이 그대로 열리지 않게 먼저 존재하지 않는 경로로 돌린다.
    if (IS_API_MOCKING) return [api];
    return {
      beforeFiles: [{ source: "/mockServiceWorker.js", destination: "/__mock-worker-disabled" }],
      afterFiles: [api],
      fallback: [],
    };
  },
  async headers() {
    const noReferrerHeaders = [
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "Cache-Control", value: "no-store" },
    ];
    return [
      { source: "/:path*", headers: BASE_SECURITY_HEADERS },
      // 프록시가 CSP를 붙이는 경로 밖의 정적 파일에는 최소 기준선만 붙인다.
      ...STATIC_PATHS.map((source) => ({
        source,
        headers: [{ key: "Content-Security-Policy", value: BASELINE_CONTENT_SECURITY_POLICY }],
      })),
      ...CACHEABLE_PUBLIC_PATHS.map((source) => ({
        source,
        headers: [{ key: "Cache-Control", value: PUBLIC_ASSET_CACHE_CONTROL }],
      })),
      {
        source: "/sairo-pwa.js",
        headers: [
          { key: "Cache-Control", value: "no-store" },
          { key: "Content-Security-Policy", value: "default-src 'self'; connect-src 'self'" },
        ],
      },
      ...SENSITIVE_LINK_PATHS.map((source) => ({ source, headers: noReferrerHeaders })),
    ];
  },
};

export default nextConfig;

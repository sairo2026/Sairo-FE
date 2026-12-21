export type CspMode = "enforce" | "report-only";

export const CSP_NONCE_HEADER = "x-nonce";

// 토스페이먼츠 카드 등록창이 쓰는 출처. 테스트 키로 등록창을 열어 측정했다.
// 측정값: SDK는 js.tosspayments.com, 로그·모니터링은 event/log.tosspayments.com,
// 세션 확인은 apigw-sandbox.tosspayments.com, 등록창 iframe은 payment-gateway-sandbox.tosspayments.com이다.
// 운영 키는 같은 이름의 sandbox 없는 호스트를 쓰므로 토스 소유 하위 도메인 전체를 연결·프레임에만 허용한다.
export const TOSS_SCRIPT_SOURCES: readonly string[] = ["https://js.tosspayments.com"];
export const TOSS_CONNECT_SOURCES: readonly string[] = ["https://*.tosspayments.com"];
export const TOSS_FRAME_SOURCES: readonly string[] = ["https://*.tosspayments.com"];

// 매물 사진은 서버가 발급한 S3 서명 주소를 이미지로 바로 불러온다.
// 서버는 AWS SDK 기본 설정으로 서명하므로 주소는 https://<버킷>.s3.ap-northeast-2.amazonaws.com 형태의 가상 호스트 주소다.
// 운영 버킷 이름에는 계정 번호가 들어가 공개 저장소에 적지 않는다. 기본값은 서울 리전 S3 가상 호스트로 두고,
// CSP_MEDIA_SOURCES 환경변수에 정확한 버킷 출처를 넣으면 그 출처만 허용한다.
export const DEFAULT_MEDIA_SOURCES: readonly string[] = [
  "https://*.s3.ap-northeast-2.amazonaws.com",
];

// https 출처 한 개만 받는다. 경로·따옴표·와일드카드 단독 값은 거른다. 하위 도메인 와일드카드는 맨 앞 한 칸만 허용한다.
const MEDIA_SOURCE_PATTERN = /^https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$/i;

// 프록시를 거치지 않는 응답과 보고 전용 모드에서도 항상 강제하는 최소 기준선이다.
export const BASELINE_CONTENT_SECURITY_POLICY = [
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
].join("; ");

export function createNonce(): string {
  return btoa(crypto.randomUUID());
}

export function resolveCspMode(env: Readonly<Record<string, string | undefined>>): CspMode {
  // 기본은 강제다. 장애 시 CSP_MODE=report-only 환경변수를 넣고 다시 배포하면 코드 변경 없이 보고 전용으로 되돌아간다.
  return env.CSP_MODE === "report-only" ? "report-only" : "enforce";
}

/** CSP_MEDIA_SOURCES에서 이미지 출처를 읽는다. 쉼표나 공백으로 여러 개를 적을 수 있고, 올바른 값이 없으면 기본값을 쓴다. */
export function resolveMediaSources(
  env: Readonly<Record<string, string | undefined>>,
): readonly string[] {
  const sources = (env.CSP_MEDIA_SOURCES ?? "")
    .split(/[\s,]+/)
    .filter((source) => MEDIA_SOURCE_PATTERN.test(source));
  return sources.length > 0 ? sources : DEFAULT_MEDIA_SOURCES;
}

export function buildContentSecurityPolicy(
  nonce: string,
  isDev: boolean,
  isHttpLoopback = false,
  mediaSources: readonly string[] = DEFAULT_MEDIA_SOURCES,
): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' ${TOSS_SCRIPT_SOURCES.join(" ")}${
      isDev ? " 'unsafe-eval'" : ""
    }`,
    // 개발 서버의 스타일 갱신은 nonce 없는 태그를 쓴다. 운영은 동일 출처 CSS와 nonce가 있는 스타일 태그만 허용한다.
    isDev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    // 표 가상화와 시각화가 런타임에 계산하는 CSS는 요소의 style 속성으로만 적용한다.
    ...(isDev ? [] : ["style-src-attr 'unsafe-inline'"]),
    `img-src 'self' blob: data: ${mediaSources.join(" ")}`,
    "font-src 'self'",
    `connect-src 'self' ${TOSS_CONNECT_SOURCES.join(" ")}`,
    `frame-src 'self' ${TOSS_FRAME_SOURCES.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev || isHttpLoopback ? [] : ["upgrade-insecure-requests"]),
  ];
  return directives.map((d) => d.replace(/\s+/g, " ").trim()).join("; ");
}

export function cspHeaderName(mode: CspMode): string {
  return mode === "enforce" ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only";
}

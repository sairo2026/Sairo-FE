/**
 * 사이로 앱이 업무 링크를 직접 열 수 있게 하는 연결 파일. 서명 지문과 팀 번호는 스토어 계정이 준비된 뒤 환경변수로 넣는다.
 * 값이 없거나 형식이 틀리면 null이며, 이때 주소는 404를 돌려주고 링크는 계속 웹으로 열린다.
 */
const ANDROID_PACKAGE = "agency.sairo.sairo_mobile";
const IOS_BUNDLE = "agency.sairo.sairoMobile";
const FINGERPRINT = /^[0-9A-F]{2}(?::[0-9A-F]{2}){31}$/;
const TEAM_ID = /^[A-Z0-9]{10}$/;

/** 중개사가 쓰는 화면만 앱으로 연다. 고객 방문 링크와 승인자 링크는 받는 사람이 중개사가 아니어서 넣지 않는다. */
export const APP_LINK_PATHS = [
  "/home",
  "/login",
  "/signup/verify-email",
  "/password/reset",
  "/customers*",
  "/properties*",
  "/coordinations*",
  "/contracts*",
  "/tasks*",
  "/notifications*",
] as const;

type Env = Record<string, string | undefined>;

/** 앱 서명 키가 바뀌는 동안 둘 이상을 함께 둘 수 있게 쉼표로 나눠 받는다. 하나라도 틀리면 모두 내보내지 않는다. */
export function androidAssetLinks(env: Env) {
  const fingerprints = (env.SAIRO_ANDROID_CERT_SHA256 ?? "")
    .split(",")
    .map((value) => value.trim().toUpperCase())
    .filter(Boolean);
  if (fingerprints.length === 0 || !fingerprints.every((value) => FINGERPRINT.test(value))) {
    return null;
  }
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: ANDROID_PACKAGE,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ];
}

export function appleAppSiteAssociation(env: Env) {
  const teamId = env.SAIRO_APPLE_TEAM_ID?.trim() ?? "";
  if (!TEAM_ID.test(teamId)) return null;
  return {
    applinks: {
      details: [
        {
          appIDs: [`${teamId}.${IOS_BUNDLE}`],
          components: APP_LINK_PATHS.map((path) => ({ "/": path })),
        },
      ],
    },
  };
}

export function appLinkResponse(body: unknown): Response {
  if (body === null) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  return Response.json(body, { headers: { "Cache-Control": "public, max-age=3600" } });
}

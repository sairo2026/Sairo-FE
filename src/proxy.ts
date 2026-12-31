import { NextResponse } from "next/server";
import { isolateHostedApi } from "@/shared/lib/hosted-api";
import type { NextRequest } from "next/server";
import { allowedTossRegistrationCode } from "@/features/billing/model/card-registration-error";
import { UNKNOWN_LEGAL_VERSION_PATH, legalVersionGate } from "@/shared/legal/version-gate";
import { WORK_HOME_PATH } from "@/shared/lib/app-paths";
import {
  BASELINE_CONTENT_SECURITY_POLICY,
  CSP_NONCE_HEADER,
  buildContentSecurityPolicy,
  createNonce,
  cspHeaderName,
  resolveCspMode,
  resolveMediaSources,
} from "@/shared/lib/csp";
import {
  COMING_SOON_PATH,
  MEMBER_SESSION_COOKIE,
  isComingSoonMode,
  isGateOpenPath,
  shouldSendToWorkHome,
} from "@/shared/lib/coming-soon-gate";

export const EDGE_TOKEN_HEADER = "x-sairo-edge-token";

function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

function isHttpLoopback(request: NextRequest): boolean {
  return (
    request.nextUrl.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(request.nextUrl.hostname)
  );
}

// The API origin trusts the client address header from this edge only when this token matches.
function nextWithEdgeToken(request: NextRequest, headers: Headers): NextResponse {
  if (!isApiPath(request.nextUrl.pathname)) {
    return NextResponse.next({ request: { headers } });
  }
  headers.delete(EDGE_TOKEN_HEADER);
  const token = process.env.SAIRO_EDGE_TOKEN;
  if (token) {
    headers.set(EDGE_TOKEN_HEADER, token);
  }
  return NextResponse.next({ request: { headers } });
}

function passOrSendToWorkHome(request: NextRequest, headers: Headers): NextResponse {
  const legalGate = legalVersionGate(request.nextUrl.pathname, request.nextUrl.searchParams);
  if (legalGate === "not-found") {
    return NextResponse.rewrite(new URL(UNKNOWN_LEGAL_VERSION_PATH, request.url), {
      request: { headers },
    });
  }
  if (legalGate === "to-legal-index") {
    return NextResponse.redirect(new URL("/legal", request.url));
  }
  const hasMemberSession = request.cookies.has(MEMBER_SESSION_COOKIE);
  if (!shouldSendToWorkHome(request.nextUrl.pathname, hasMemberSession)) {
    return nextWithEdgeToken(request, headers);
  }
  const response = NextResponse.redirect(new URL(WORK_HOME_PATH, request.url));
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function route(request: NextRequest, headers: Headers): NextResponse {
  if (!isComingSoonMode(process.env)) {
    return passOrSendToWorkHome(request, headers);
  }

  const { pathname } = request.nextUrl;
  if (isGateOpenPath(pathname, request.method, process.env)) {
    return passOrSendToWorkHome(request, headers);
  }
  if (isApiPath(pathname)) {
    return NextResponse.json(
      { message: "서비스 준비 중입니다." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const response =
    pathname === COMING_SOON_PATH
      ? NextResponse.next({ request: { headers } })
      : NextResponse.rewrite(new URL(COMING_SOON_PATH, request.url), { request: { headers } });
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  if (isApiPath(request.nextUrl.pathname)) {
    const apiResponse = isolateHostedApi(process.env)
      ? NextResponse.json(
          { message: "미리보기에서는 실제 서비스에 연결할 수 없습니다." },
          { status: 503, headers: { "Cache-Control": "no-store" } },
        )
      : route(request, headers);
    apiResponse.headers.set("Content-Security-Policy", BASELINE_CONTENT_SECURITY_POLICY);
    return apiResponse;
  }
  const nonce = createNonce();
  const policy = buildContentSecurityPolicy(
    nonce,
    process.env.NODE_ENV === "development",
    isHttpLoopback(request),
    resolveMediaSources(process.env),
  );
  headers.set(CSP_NONCE_HEADER, nonce);
  headers.set("Content-Security-Policy", policy);
  const response = route(request, headers);
  if (request.nextUrl.pathname === "/billing/card/result") {
    response.headers.set("Cache-Control", "no-store");
    const params = request.nextUrl.searchParams;
    if (
      process.env.VERCEL_ENV === "production" &&
      request.method === "GET" &&
      request.cookies.has(MEMBER_SESSION_COOKIE) &&
      params.has("code")
    ) {
      console.info(
        "billing_card_auth_callback_failure",
        allowedTossRegistrationCode(params.get("code")) ?? "UNCLASSIFIED",
      );
    }
  }
  const mode = resolveCspMode(process.env);
  // 응답마다 정책 헤더가 한 번씩만 나가도록 next.config가 아니라 여기서 모두 붙인다.
  response.headers.set(
    "Content-Security-Policy",
    mode === "enforce" ? policy : BASELINE_CONTENT_SECURITY_POLICY,
  );
  if (mode === "report-only") response.headers.set(cspHeaderName(mode), policy);
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|brand/|email/|sairo-pwa\\.js$).*)"],
};

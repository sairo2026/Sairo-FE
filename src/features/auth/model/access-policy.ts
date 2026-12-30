import type { AuthContextResponse } from "@/lib/api/contracts/common.schema";
import type { OfficeRole } from "@/shared/session/office-access-context";
import { isImportStaff } from "@/shared/session/import-access";
import { canJoinAfterResigning } from "@/shared/session/office-membership";
import { AUTH_ROUTES } from "./routes";

export type AccessCondition = AuthContextResponse["accessCondition"];
export type { OfficeRole };

/** 화면이 속한 접근 영역. 영역마다 허용되는 접근 상태가 다르다. */
export type RouteArea = "account" | "verification" | "billing" | "business";

const ROUTE_AREA_PREFIXES: ReadonlyArray<readonly [string, RouteArea]> = [
  [AUTH_ROUTES.account, "account"],
  [AUTH_ROUTES.settings, "account"],
  [AUTH_ROUTES.support, "account"],
  // 사용법 안내는 사무소 인증 전이나 심사 중인 로그인 사용자도 처음 시작하는 방법을 볼 수 있어야 한다.
  [AUTH_ROUTES.help, "account"],
  [AUTH_ROUTES.privacyRequests, "account"],
  [AUTH_ROUTES.officeVerification, "verification"],
  ["/office/start", "verification"],
  ["/office/register", "verification"],
  ["/office/review", "verification"],
  ["/office/join", "verification"],
  ["/office/membership", "verification"],
  ["/removed", "account"],
  [AUTH_ROUTES.billing, "billing"],
];

/** 대표만 열 수 있는 업무 화면과 권한이 제한된 직원에게 닫힌 업무 화면. */
const BUSINESS_ROUTE_ROLES: ReadonlyArray<readonly [string, readonly OfficeRole[]]> = [
  ["/office", ["OWNER"]],
  ["/import", ["OWNER"]],
  ["/exports", ["OWNER", "AGENT"]],
  ["/properties", ["OWNER", "AGENT"]],
  ["/customers", ["OWNER", "AGENT"]],
  ["/shared-customers", ["OWNER", "AGENT"]],
  ["/work-status", ["OWNER"]],
  ["/contracts", ["OWNER", "AGENT"]],
  ["/settlements", ["OWNER", "AGENT"]],
  ["/quick-records", ["OWNER", "AGENT"]],
  ["/tasks/open", ["OWNER", "AGENT"]],
  ["/members/delegations", ["OWNER"]],
];

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function routeAreaOf(pathname: string): RouteArea {
  const matched = ROUTE_AREA_PREFIXES.find(([prefix]) => matchesPrefix(pathname, prefix));
  return matched ? matched[1] : "business";
}

export function isOfficeRole(value: string | null | undefined): value is OfficeRole {
  return value === "OWNER" || value === "AGENT" || value === "DEPUTY";
}

export type AccessDecision =
  { kind: "allow"; isReadOnly: boolean } | { kind: "redirect"; to: string } | { kind: "forbidden" };

export function loginRedirect(pathname: string): AccessDecision {
  const isSafeNext = pathname.startsWith("/") && !pathname.startsWith("//");
  const query =
    isSafeNext && pathname !== "/" && pathname !== "/home"
      ? `?next=${encodeURIComponent(pathname)}`
      : "";
  return { kind: "redirect", to: `${AUTH_ROUTES.login}${query}` };
}

export function isStaffImportPath(pathname: string): boolean {
  return /^\/import(?:\/[1-9]\d*)?\/?$/.test(pathname);
}

function canUseBusinessRoute(pathname: string, role: OfficeRole | null): boolean {
  const restriction = BUSINESS_ROUTE_ROLES.find(([prefix]) => matchesPrefix(pathname, prefix));
  if (!restriction) return role !== null;
  return role !== null && restriction[1].includes(role);
}

/**
 * 접근 상태와 역할로 화면 접근을 판정한다.
 * 허용 범위는 기능명세서의 접근 제한별 허용 범위 표를 따른다.
 */
export function decideAccess(
  context: AuthContextResponse | null,
  pathname: string,
  canImport = false,
): AccessDecision {
  if (context === null) return loginRedirect(pathname);

  const area = routeAreaOf(pathname);
  if (area === "account") return { kind: "allow", isReadOnly: false };

  if (context.reconsentRequired) return { kind: "redirect", to: AUTH_ROUTES.reconsent };

  const role = isOfficeRole(context.role) ? context.role : null;
  const notice: AccessDecision = { kind: "redirect", to: AUTH_ROUTES.accessNotice };
  const { accessCondition } = context;

  switch (area) {
    case "verification":
      if (accessCondition === "PRE_VERIFICATION" || accessCondition === "OFFICE_UNDER_REVIEW") {
        return { kind: "allow", isReadOnly: false };
      }
      if (
        canJoinAfterResigning(context) &&
        (pathname === "/office/start" ||
          matchesPrefix(pathname, "/office/join") ||
          pathname === "/office/membership")
      ) {
        return { kind: "allow", isReadOnly: false };
      }
      if (accessCondition === "AUTH_REVOKED" && role === "OWNER") {
        return { kind: "allow", isReadOnly: false };
      }
      return notice;
    case "billing": {
      const canOpen =
        accessCondition === "VERIFIED_UNPAID" ||
        accessCondition === "ACTIVE" ||
        accessCondition === "PAYMENT_OVERDUE" ||
        accessCondition === "AUTH_REVOKED";
      if (!canOpen) return notice;
      if (role === "OWNER") return { kind: "allow", isReadOnly: false };
      if (accessCondition === "VERIFIED_UNPAID") return notice;
      if (accessCondition === "PAYMENT_OVERDUE") return { kind: "redirect", to: "/home" };
      return { kind: "forbidden" };
    }
    case "business":
      if (accessCondition === "ACTIVE" || accessCondition === "PAYMENT_OVERDUE") {
        const staffImport = canImport && isImportStaff(role) && isStaffImportPath(pathname);
        if (!staffImport && !canUseBusinessRoute(pathname, role)) return { kind: "forbidden" };
        return { kind: "allow", isReadOnly: accessCondition === "PAYMENT_OVERDUE" };
      }
      // 결제 전 대표는 직원 참여 요청을 미리 확인·승인할 수 있도록 구성원 화면 하나만 열어 둔다.
      // 업무 데이터 화면은 계속 닫혀 있고, 서버 권한은 이 판정과 별개로 서버가 판단한다.
      if (
        accessCondition === "VERIFIED_UNPAID" &&
        role === "OWNER" &&
        matchesPrefix(pathname, "/members")
      ) {
        return { kind: "allow", isReadOnly: false };
      }
      return notice;
  }
}

/** 운영 콘솔은 사무소 세션과 분리돼 있어 운영자 확인 결과만으로 판정한다. */
export function decideOpsAccess(isOperator: boolean): AccessDecision {
  if (isOperator) return { kind: "allow", isReadOnly: false };
  return { kind: "redirect", to: AUTH_ROUTES.opsLogin };
}

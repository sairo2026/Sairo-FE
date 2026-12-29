import { describe, expect, it } from "vitest";
import type { AuthContextResponse } from "@/lib/api/contracts/common.schema";
import type { AccessCondition, OfficeRole } from "./access-policy";
import { decideAccess } from "./access-policy";
import { getMobileMenu } from "./mobile-menu";
import { getOfficeMenu, resolveActiveMenu } from "./role-menu";

function context(accessCondition: AccessCondition, role: OfficeRole): AuthContextResponse {
  return {
    accessCondition,
    officeId: 1,
    role,
    pendingRegistrationId: null,
    pendingMembershipId: null,
    unresolvedRejection: null,
    graceUntil: null,
    returnPeriodEndsAt: null,
    restrictionReason: null,
    removalReason: null,
    reconsentRequired: false,
  };
}

function mobileMenu(
  role: OfficeRole,
  pathname = "/home",
  condition: AccessCondition = "ACTIVE",
  canImport = false,
) {
  const canOpen = (href: string) =>
    decideAccess(context(condition, role), href, canImport).kind === "allow";
  const menu = getOfficeMenu(role, canOpen, canImport);
  return getMobileMenu(role, menu, pathname, resolveActiveMenu(pathname), canOpen);
}

const labels = (items: Array<{ label: string }>) => items.map((item) => item.label);
const keys = (items: Array<{ key: string }>) => items.map((item) => item.key);

describe("좁은 화면의 역할별 메뉴", () => {
  it("대표는 현장 업무 네 개를 하단에서 열고 매출·사무소·데이터 관리는 관리 메뉴에 접힌다", () => {
    const menu = mobileMenu("OWNER");
    expect(labels(menu.tabs)).toEqual(["홈", "매물", "고객", "방문"]);
    expect(labels(menu.work)).toEqual(["업무 목록", "계약 관리", "업무 현황", "사용법"]);
    expect(labels(menu.manage)).toEqual([
      "가져오기",
      "내보내기",
      "월말결산",
      "구성원",
      "사무소 정보",
      "인증 상태",
      "구독·결제",
    ]);
  });

  it("소속공인중개사는 같은 하단 탭을 쓰고 대표 전용 메뉴는 보지 않는다", () => {
    const menu = mobileMenu("AGENT");
    expect(labels(menu.tabs)).toEqual(["홈", "매물", "고객", "방문"]);
    expect(labels(menu.work)).toEqual(["업무 목록", "계약 관리", "사용법"]);
    expect(labels(menu.manage)).toEqual(["내보내기", "월말결산", "구성원"]);
  });

  it("가져오기를 허용받은 소속공인중개사에게만 가져오기가 보인다", () => {
    expect(keys(mobileMenu("AGENT", "/home", "ACTIVE", true).manage)).toContain("import");
    expect(keys(mobileMenu("AGENT").manage)).not.toContain("import");
  });

  it("중개보조원은 매물·고객 대신 업무를 하단에서 연다", () => {
    const menu = mobileMenu("DEPUTY");
    expect(labels(menu.tabs)).toEqual(["홈", "업무", "방문"]);
    expect(labels(menu.work)).toEqual(["사용법"]);
    expect(labels(menu.manage)).toEqual(["구성원"]);
  });

  it.each<[AccessCondition, boolean]>([
    ["ACTIVE", true],
    ["PAYMENT_OVERDUE", true],
    ["VERIFIED_UNPAID", false],
    ["AUTH_REVOKED", false],
  ])("중개보조원의 업무 탭은 %s에서 열 수 있을 때만 보인다", (condition, isShown) => {
    const menu = mobileMenu("DEPUTY", "/help", condition);
    expect(keys(menu.tabs).includes("tasks")).toBe(isShown);
    expect(keys(menu.work)).not.toContain("tasks");
  });

  it("결제 전 대표의 더보기에는 지금 열 수 있는 화면만 나온다", () => {
    const menu = mobileMenu("OWNER", "/billing", "VERIFIED_UNPAID");
    expect(keys(menu.work)).toEqual(["help"]);
    expect(keys(menu.manage)).toEqual(["members", "verification", "billing"]);
  });

  it.each<OfficeRole>(["OWNER", "AGENT", "DEPUTY"])(
    "%s의 하단 탭과 더보기를 합치면 왼쪽 메뉴의 모든 화면이 남는다",
    (role) => {
      const menu = mobileMenu(role);
      const reachable = new Set([...menu.tabs, ...menu.work, ...menu.manage].map((i) => i.href));
      for (const item of getOfficeMenu(role)) expect(reachable).toContain(item.href);
      for (const href of reachable) {
        expect(decideAccess(context("ACTIVE", role), href).kind).toBe("allow");
      }
    },
  );

  const active: Array<[OfficeRole, string, string | null]> = [
    ["OWNER", "/home", "home"],
    ["OWNER", "/tasks", "tasks"],
    ["DEPUTY", "/tasks", "tasks"],
    ["OWNER", "/properties/12", "properties"],
    ["OWNER", "/customers/3", "customers"],
    ["OWNER", "/shared-customers", "customers"],
    ["OWNER", "/contracts/7", "contracts"],
    ["OWNER", "/work-status", "work-status"],
    ["OWNER", "/billing/plans", "billing"],
    ["AGENT", "/settlements", "settlements"],
    ["AGENT", "/account", null],
  ];
  it.each(active)("%s가 %s를 열면 %s가 현재 메뉴다", (role, pathname, expected) => {
    expect(mobileMenu(role, pathname).activeKey).toBe(expected);
  });
});

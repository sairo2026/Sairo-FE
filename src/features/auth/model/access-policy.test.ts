import { describe, expect, it } from "vitest";
import type { AuthContextResponse } from "@/lib/api/contracts/common.schema";
import { describeAccess, describeGrace, describeOverdueBanner } from "./access-notice";
import type { AccessCondition, OfficeRole } from "./access-policy";
import { decideAccess, decideOpsAccess, loginRedirect, routeAreaOf } from "./access-policy";

function context(
  accessCondition: AccessCondition,
  overrides: Partial<AuthContextResponse> = {},
): AuthContextResponse {
  return {
    accessCondition,
    officeId: 1,
    role: "OWNER",
    pendingRegistrationId: null,
    pendingMembershipId: null,
    unresolvedRejection: null,
    graceUntil: null,
    returnPeriodEndsAt: null,
    restrictionReason: null,
    removalReason: null,
    reconsentRequired: false,
    ...overrides,
  };
}

const NOTICE = { kind: "redirect", to: "/access" } as const;

describe("화면 영역 분류", () => {
  it("계정·지원·개인정보는 계정 영역이다", () => {
    expect(routeAreaOf("/account")).toBe("account");
    expect(routeAreaOf("/account/withdrawal")).toBe("account");
    expect(routeAreaOf("/support")).toBe("account");
    expect(routeAreaOf("/help")).toBe("account");
    expect(routeAreaOf("/privacy-requests")).toBe("account");
    expect(routeAreaOf("/settings/login-methods")).toBe("account");
    expect(routeAreaOf("/settings/contact/verify-email")).toBe("account");
  });

  it("인증 신청과 결제는 각자의 영역이고 나머지는 업무 영역이다", () => {
    expect(routeAreaOf("/office/verification")).toBe("verification");
    expect(routeAreaOf("/billing/invoices")).toBe("billing");
    expect(routeAreaOf("/properties")).toBe("business");
    expect(routeAreaOf("/")).toBe("business");
    expect(routeAreaOf("/accounting")).toBe("business");
  });
});

describe("미로그인", () => {
  it("로그인 화면으로 보내고 원래 주소를 넘긴다", () => {
    expect(decideAccess(null, "/properties")).toEqual({
      kind: "redirect",
      to: "/login?next=%2Fproperties",
    });
    expect(decideAccess(null, "/")).toEqual({ kind: "redirect", to: "/login" });
  });

  it("바깥 주소로 이어지는 next는 붙이지 않는다", () => {
    expect(loginRedirect("//evil.example")).toEqual({ kind: "redirect", to: "/login" });
  });
});

describe("접근 상태별 허용 범위", () => {
  it("활성 상태에서 대표와 공인중개사는 업무 화면을 연다", () => {
    expect(decideAccess(context("ACTIVE"), "/properties")).toEqual({
      kind: "allow",
      isReadOnly: false,
    });
    expect(decideAccess(context("ACTIVE", { role: "AGENT" }), "/contracts")).toEqual({
      kind: "allow",
      isReadOnly: false,
    });
  });

  it("미납 유예 중인 활성 상태는 그대로 연다", () => {
    expect(
      decideAccess(context("ACTIVE", { graceUntil: "2026-12-01T00:00:00+09:00" }), "/"),
    ).toEqual({ kind: "allow", isReadOnly: false });
  });

  it("미납이 길어지면 업무 화면은 읽기 전용으로 연다", () => {
    expect(decideAccess(context("PAYMENT_OVERDUE"), "/properties")).toEqual({
      kind: "allow",
      isReadOnly: true,
    });
  });

  it.each<AccessCondition>([
    "PRE_VERIFICATION",
    "OFFICE_UNDER_REVIEW",
    "VERIFIED_UNPAID",
    "AUTH_REVOKED",
    "REMOVED",
    "RETURN_EXPIRED",
  ])("%s 상태에서는 업무 화면 대신 안내 화면으로 보낸다", (condition) => {
    expect(decideAccess(context(condition), "/properties")).toEqual(NOTICE);
  });

  it("결제 전 대표에게는 구성원 화면 하나만 열고 업무 데이터 화면은 계속 닫는다", () => {
    const owner = context("VERIFIED_UNPAID", { role: "OWNER" });
    expect(decideAccess(owner, "/members").kind).toBe("allow");
    expect(decideAccess(owner, "/members/requests").kind).toBe("allow");
    for (const path of ["/office", "/import", "/customers", "/properties", "/contracts", "/home"]) {
      expect(decideAccess(owner, path)).toEqual(NOTICE);
    }
  });

  it("결제 전 직원은 구성원 화면을 열 수 없다", () => {
    expect(decideAccess(context("VERIFIED_UNPAID", { role: "AGENT" }), "/members")).toEqual(NOTICE);
    expect(decideAccess(context("VERIFIED_UNPAID", { role: "DEPUTY" }), "/members")).toEqual(
      NOTICE,
    );
  });

  it("결제 전이 아닌 다른 제한 상태에서는 구성원 화면을 열지 않는다", () => {
    for (const condition of ["PRE_VERIFICATION", "OFFICE_UNDER_REVIEW", "AUTH_REVOKED"] as const) {
      expect(decideAccess(context(condition, { role: "OWNER" }), "/members")).toEqual(NOTICE);
    }
  });

  it("사무소 인증 신청 화면은 작성 중과 심사 중에만 열린다", () => {
    const path = "/office/verification";
    expect(decideAccess(context("PRE_VERIFICATION", { role: null }), path).kind).toBe("allow");
    expect(decideAccess(context("OFFICE_UNDER_REVIEW"), path).kind).toBe("allow");
    expect(decideAccess(context("ACTIVE"), path)).toEqual(NOTICE);
    expect(decideAccess(context("VERIFIED_UNPAID"), path)).toEqual(NOTICE);
  });

  it("인증 회수 상태에서는 대표에게만 인증 소명 화면을 연다", () => {
    const path = "/office/verification";
    expect(decideAccess(context("AUTH_REVOKED", { role: "OWNER" }), path).kind).toBe("allow");
    expect(decideAccess(context("AUTH_REVOKED", { role: "AGENT" }), path)).toEqual(NOTICE);
  });

  it("결제 화면은 대표만 열 수 있다", () => {
    expect(decideAccess(context("VERIFIED_UNPAID"), "/billing").kind).toBe("allow");
    expect(decideAccess(context("PAYMENT_OVERDUE"), "/billing").kind).toBe("allow");
    expect(decideAccess(context("AUTH_REVOKED"), "/billing").kind).toBe("allow");
    expect(decideAccess(context("ACTIVE", { role: "AGENT" }), "/billing")).toEqual({
      kind: "forbidden",
    });
  });

  it("직원이 결제 화면으로 오면 결제 전에는 안내 화면으로, 미납 읽기 전용에서는 홈으로 보낸다", () => {
    expect(decideAccess(context("VERIFIED_UNPAID", { role: "AGENT" }), "/billing")).toEqual(NOTICE);
    expect(decideAccess(context("VERIFIED_UNPAID", { role: "DEPUTY" }), "/billing")).toEqual(
      NOTICE,
    );
    expect(decideAccess(context("PAYMENT_OVERDUE", { role: "AGENT" }), "/billing")).toEqual({
      kind: "redirect",
      to: "/home",
    });
  });

  it("인증 전이나 반환 기간이 끝난 뒤에는 결제 화면도 닫힌다", () => {
    expect(decideAccess(context("PRE_VERIFICATION", { role: null }), "/billing")).toEqual(NOTICE);
    expect(decideAccess(context("RETURN_EXPIRED"), "/billing")).toEqual(NOTICE);
    expect(decideAccess(context("REMOVED"), "/billing")).toEqual(NOTICE);
  });

  it("자진 종료 계정에는 새 참여 경로만 열고 이전 업무는 막는다", () => {
    const resigned = context("REMOVED", { officeId: null, role: null, removalReason: "RESIGNED" });
    for (const path of ["/office/start", "/office/join", "/office/join/5", "/office/membership"]) {
      expect(decideAccess(resigned, path).kind).toBe("allow");
      expect(decideAccess({ ...resigned, removalReason: "REMOVED" }, path)).toEqual(NOTICE);
      expect(decideAccess({ ...resigned, removalReason: "SUSPENDED" }, path)).toEqual(NOTICE);
    }
    for (const path of ["/office/register", "/office/verification", "/properties", "/billing"]) {
      expect(decideAccess(resigned, path)).toEqual(NOTICE);
    }
    expect(describeAccess(resigned)?.actions).toContainEqual({
      label: "다른 사무소에 참여하기",
      href: "/office/join",
    });
  });

  it("계정·지원·개인정보 화면은 어떤 접근 상태에서도 열린다", () => {
    const conditions: AccessCondition[] = [
      "PRE_VERIFICATION",
      "OFFICE_UNDER_REVIEW",
      "VERIFIED_UNPAID",
      "ACTIVE",
      "PAYMENT_OVERDUE",
      "AUTH_REVOKED",
      "REMOVED",
      "RETURN_EXPIRED",
    ];
    for (const condition of conditions) {
      expect(decideAccess(context(condition), "/account")).toEqual({
        kind: "allow",
        isReadOnly: false,
      });
      expect(decideAccess(context(condition), "/support").kind).toBe("allow");
      expect(decideAccess(context(condition), "/help").kind).toBe("allow");
    }
  });
});

describe("역할별 화면 접근", () => {
  const cases: Array<[OfficeRole, string, "allow" | "forbidden"]> = [
    ["OWNER", "/office", "allow"],
    ["AGENT", "/office", "forbidden"],
    ["DEPUTY", "/office", "forbidden"],
    ["OWNER", "/import", "allow"],
    ["OWNER", "/import/301", "allow"],
    ["AGENT", "/import", "forbidden"],
    ["OWNER", "/exports", "allow"],
    ["AGENT", "/exports", "allow"],
    ["DEPUTY", "/exports", "forbidden"],
    ["DEPUTY", "/import", "forbidden"],
    ["AGENT", "/customers", "allow"],
    ["DEPUTY", "/customers", "forbidden"],
    ["DEPUTY", "/properties", "forbidden"],
    ["DEPUTY", "/contracts", "forbidden"],
    ["DEPUTY", "/settlements", "forbidden"],
    ["DEPUTY", "/coordinations", "allow"],
    ["DEPUTY", "/", "allow"],
  ];
  it.each(cases)("%s의 %s 접근은 %s", (role, path, expected) => {
    expect(decideAccess(context("ACTIVE", { role }), path).kind).toBe(expected);
  });
});

describe("가져오기 권한이 확인된 직원의 접근", () => {
  it.each<OfficeRole>(["AGENT", "DEPUTY"])(
    "%s에게 가져오기 화면만 더 열고 다른 화면은 그대로 막는다",
    (role) => {
      const decide = (path: string, canImport: boolean) =>
        decideAccess(context("ACTIVE", { role }), path, canImport).kind;
      for (const path of ["/import", "/import/301"]) {
        expect(decide(path, true)).toBe("allow");
        expect(decide(path, false)).toBe("forbidden");
      }
      for (const path of ["/import/scan", "/office", "/billing"]) {
        expect(decide(path, true)).toBe("forbidden");
      }
      for (const path of ["/exports", "/customers", "/properties", "/contracts"]) {
        expect(decide(path, true)).toBe(decide(path, false));
      }
    },
  );
});

describe("약관 재동의", () => {
  it("재동의가 필요하면 업무·인증 신청·결제 화면은 재동의 화면으로 보낸다", () => {
    const needsConsent = context("ACTIVE", { reconsentRequired: true });
    const expected = { kind: "redirect", to: "/reconsent" };
    expect(decideAccess(needsConsent, "/properties")).toEqual(expected);
    expect(decideAccess(needsConsent, "/billing")).toEqual(expected);
    expect(
      decideAccess(
        context("OFFICE_UNDER_REVIEW", { reconsentRequired: true }),
        "/office/verification",
      ),
    ).toEqual(expected);
  });

  it("재동의 중에도 계정·지원 화면은 열린다", () => {
    const needsConsent = context("ACTIVE", { reconsentRequired: true });
    expect(decideAccess(needsConsent, "/account").kind).toBe("allow");
    expect(decideAccess(needsConsent, "/support").kind).toBe("allow");
  });
});

describe("운영 콘솔", () => {
  it("운영자로 확인되면 열고 아니면 운영자 로그인으로 보낸다", () => {
    expect(decideOpsAccess(true).kind).toBe("allow");
    expect(decideOpsAccess(false)).toEqual({ kind: "redirect", to: "/ops/login" });
  });
});

describe("접근 안내 문구", () => {
  it("활성 상태에는 안내가 없다", () => {
    expect(describeAccess(context("ACTIVE"))).toBeNull();
  });

  it("참여 대기와 인증 신청 작성 중을 구분한다", () => {
    const waiting = describeAccess(context("PRE_VERIFICATION", { pendingMembershipId: 3 }));
    const drafting = describeAccess(context("PRE_VERIFICATION", { pendingRegistrationId: 4 }));
    expect(waiting?.title).toBe("사무소 참여 승인을 기다리고 있습니다");
    expect(drafting?.title).toBe("사무소 인증이 필요합니다");
    expect(drafting?.actions[0]?.href).toBe("/office/verification");
  });

  it("사무소도 신청도 없는 새 계정은 사무소 만들기·참여하기로 바로 안내한다", () => {
    const fresh = describeAccess(context("PRE_VERIFICATION"));
    expect(fresh?.title).toBe("사무소를 만들거나 참여해 주세요");
    expect(fresh?.actions[0]).toEqual({ label: "사무소 만들기·참여하기", href: "/office/start" });
  });

  it("인증 회수와 재인증 중단, 퇴사·내보냄·접근 정지를 다른 문구로 안내한다", () => {
    const revoked = describeAccess(context("AUTH_REVOKED", { restrictionReason: "REVOKED" }));
    const suspended = describeAccess(
      context("AUTH_REVOKED", { restrictionReason: "REVERIFICATION_SUSPENDED" }),
    );
    expect(revoked?.title).not.toBe(suspended?.title);
    const titles = (["RESIGNED", "REMOVED", "SUSPENDED"] as const).map(
      (reason) => describeAccess(context("REMOVED", { removalReason: reason }))?.title,
    );
    expect(new Set(titles).size).toBe(3);
  });

  it("인증 회수 중 대표에게만 소명과 결제 동작을 준다", () => {
    const owner = describeAccess(context("AUTH_REVOKED", { role: "OWNER" }));
    const agent = describeAccess(context("AUTH_REVOKED", { role: "AGENT" }));
    expect(owner?.actions.map((action) => action.href)).toContain("/office/verification");
    expect(agent?.actions.map((action) => action.href)).not.toContain("/office/verification");
  });

  it("결제 전에는 대표에게 결제 동작을 직원에게 대기 안내를 준다", () => {
    const owner = describeAccess(context("VERIFIED_UNPAID", { role: "OWNER" }));
    const agent = describeAccess(context("VERIFIED_UNPAID", { role: "AGENT" }));
    expect(owner?.actions.map((action) => action.href)).toContain("/billing");
    expect(owner?.actions[0]).toEqual({ label: "구독·결제 시작", href: "/billing" });
    // 결제 시작만 앞에 두고 직원 승인·계정·문의는 접힌 목록으로 옮긴다. 경로는 그대로 남는다.
    expect(owner?.actions).toHaveLength(1);
    expect(owner?.moreActions?.map((action) => action.href)).toEqual([
      "/members/requests",
      "/account",
      "/support",
    ]);
    expect(agent?.moreActions).toBeUndefined();
    expect(agent?.actions.map((action) => action.href)).not.toContain("/billing");
    expect(agent?.actions.some((action) => action.href.startsWith("/members"))).toBe(false);
    expect(agent?.description).toContain("대표가 사무소 이용을 시작하면");
  });

  it("이용 시작 전에는 직원에게 대표의 이용 시작을 기다린다고 안내한다", () => {
    const agent = describeAccess(context("VERIFIED_UNPAID", { role: "AGENT" }));
    const owner = describeAccess(context("VERIFIED_UNPAID", { role: "OWNER" }));
    expect(agent?.title).toBe("대표의 이용 시작을 기다리고 있습니다");
    expect(owner?.title).toBe("사무소 인증을 완료했습니다");
    expect(owner?.description).toContain("아직 사무소 업무 화면을 사용할 수 없습니다.");
  });

  it("참여 승인을 기다리는 사용자에게는 참여 요청 상태 화면으로 가는 동작을 첫 번째로 준다", () => {
    const waiting = describeAccess(context("PRE_VERIFICATION", { pendingMembershipId: 3 }));
    expect(waiting?.actions[0]).toEqual({
      label: "참여 요청 상태 확인",
      href: "/office/membership",
    });
    const drafting = describeAccess(context("PRE_VERIFICATION", { pendingRegistrationId: 4 }));
    expect(drafting?.actions[0]?.href).toBe("/office/verification");
  });

  it("미납 읽기 전용에서는 반환 기간 종료일을 보여준다", () => {
    const notice = describeAccess(
      context("PAYMENT_OVERDUE", { returnPeriodEndsAt: "2026-12-31T00:00:00+09:00" }),
    );
    expect(notice?.details[0]).toContain("2026");
  });

  it("거절 사유가 있으면 함께 보여준다", () => {
    const notice = describeAccess(
      context("PRE_VERIFICATION", {
        unresolvedRejection: { type: "MEMBERSHIP", reason: "서류 불일치" },
      }),
    );
    expect(notice?.details).toEqual(["거절 사유: 서류 불일치"]);
  });

  it("읽기 전용이 된 까닭을 미납과 구독 종료로 나누고 모르면 단정하지 않는다", () => {
    const unpaid = context("PAYMENT_OVERDUE", { overdueReason: "UNPAID" });
    const ended = context("PAYMENT_OVERDUE", { overdueReason: "SUBSCRIPTION_ENDED" });
    const unknown = context("PAYMENT_OVERDUE");
    expect(describeAccess(unpaid)?.title).toContain("결제하지 못한 이용료");
    expect(describeOverdueBanner(unpaid)).toContain("미납 금액");
    expect(describeAccess(ended)?.title).toContain("구독이 끝나");
    expect(describeOverdueBanner(ended)).not.toMatch(/미납|결제하지 못한/);
    expect(describeOverdueBanner(unknown)).not.toMatch(/미납|구독이 끝나/);
  });

  it("유예 종료 시각이 있는 활성 상태에만 유예 안내를 준다", () => {
    expect(describeGrace(context("ACTIVE"))).toBeNull();
    expect(describeGrace(context("ACTIVE", { graceUntil: "2026-12-01T00:00:00+09:00" }))).toContain(
      "결제",
    );
  });
});

describe("사무소 신청과 소속 화면 접근", () => {
  const verificationPaths = [
    "/office/start",
    "/office/register",
    "/office/register/evidence",
    "/office/review",
    "/office/join",
    "/office/join/5",
    "/office/membership",
    "/office/verification",
  ];

  it("신청과 참여 화면은 인증 신청 영역이다", () => {
    for (const path of verificationPaths) expect(routeAreaOf(path)).toBe("verification");
    expect(routeAreaOf("/removed")).toBe("account");
    expect(routeAreaOf("/members")).toBe("business");
    expect(routeAreaOf("/office")).toBe("business");
  });

  it("인증 전과 심사 중에는 신청과 참여 화면이 열리고 정상 이용 중에는 안내로 보낸다", () => {
    for (const path of verificationPaths) {
      expect(decideAccess(context("PRE_VERIFICATION", { role: null }), path).kind).toBe("allow");
      expect(decideAccess(context("OFFICE_UNDER_REVIEW"), path).kind).toBe("allow");
      expect(decideAccess(context("ACTIVE"), path)).toEqual(NOTICE);
    }
  });

  it("소속 해제 안내는 소속 해제 상태에서도 열린다", () => {
    expect(decideAccess(context("REMOVED", { role: null }), "/removed").kind).toBe("allow");
  });

  it("구성원 화면은 모든 역할이 열고 사무소 관리는 대표만 연다", () => {
    for (const role of ["OWNER", "AGENT", "DEPUTY"] as const) {
      expect(decideAccess(context("ACTIVE", { role }), "/members").kind).toBe("allow");
      expect(decideAccess(context("ACTIVE", { role }), "/members/owner-transfer").kind).toBe(
        "allow",
      );
    }
    expect(decideAccess(context("ACTIVE", { role: "AGENT" }), "/office").kind).toBe("forbidden");
    expect(decideAccess(context("ACTIVE", { role: "OWNER" }), "/office").kind).toBe("allow");
  });

  it("휴가 위임은 대표만, 올린 업무는 대표와 직원만 주소로 연다", () => {
    const kindsOf = (path: string) =>
      (["OWNER", "AGENT", "DEPUTY"] as const).map(
        (role) => decideAccess(context("ACTIVE", { role }), path).kind,
      );
    expect(kindsOf("/members/delegations")).toEqual(["allow", "forbidden", "forbidden"]);
    expect(kindsOf("/tasks/open")).toEqual(["allow", "allow", "forbidden"]);
    expect(kindsOf("/tasks")).toEqual(["allow", "allow", "allow"]);
  });

  it("BE가 대표 전용으로 정한 구독·결제, 사무소 정보, 자료 이전은 두 직원 모두 주소로도 열 수 없다", () => {
    const ownerOnly = [
      "/billing",
      "/billing/card",
      "/billing/subscription",
      "/office",
      "/office/change-requests",
      "/import",
      "/import/batches/1",
    ];
    for (const role of ["AGENT", "DEPUTY"] as const) {
      for (const path of ownerOnly) {
        expect(decideAccess(context("ACTIVE", { role }), path).kind, `${role} ${path}`).not.toBe(
          "allow",
        );
      }
    }
    for (const path of ownerOnly) {
      expect(decideAccess(context("ACTIVE", { role: "OWNER" }), path).kind, path).toBe("allow");
    }
  });

  it("재동의가 필요하면 구성원 화면은 재동의로 보낸다", () => {
    expect(decideAccess(context("ACTIVE", { reconsentRequired: true }), "/members")).toEqual({
      kind: "redirect",
      to: "/reconsent",
    });
  });
});

describe("권한이 제한된 직원(DEPUTY)의 사용 범위", () => {
  // 서버가 DEPUTY로 내려주는 기존 구성원은 화면에서는 직원으로 보이고 접근 범위는 이전과 같다.
  const deputy = (path: string) => decideAccess(context("ACTIVE", { role: "DEPUTY" }), path).kind;

  it("홈·방문 조율·알림·구성원 목록은 열 수 있다", () => {
    for (const path of ["/home", "/coordinations", "/notifications", "/members"]) {
      expect(deputy(path), path).toBe("allow");
    }
  });

  it("고객·매물·계약 화면은 열 수 없다", () => {
    for (const path of ["/customers", "/properties", "/contracts"]) {
      expect(deputy(path), path).toBe("forbidden");
    }
  });
});

import { describe, expect, it } from "vitest";
import { AuthContextResponseSchema } from "./common.schema";
import {
  MembershipApproveResponseSchema,
  MembershipRoleUpdateResponseSchema,
  MembershipStatusResponseSchema,
} from "./office.schema";

const baseContext = {
  accessCondition: "ACTIVE",
  officeId: 7,
  officeName: "시험 사무소",
  reconsentRequired: false,
} as const;

describe("서버 역할 값 해석", () => {
  it("알려진 역할은 그대로 읽는다", () => {
    for (const role of ["OWNER", "AGENT", "DEPUTY"] as const) {
      expect(AuthContextResponseSchema.parse({ ...baseContext, role }).role).toBe(role);
    }
  });

  it("서버가 모르는 역할 값을 내려도 세션 해석이 실패하지 않고 대표가 아닌 직원으로 본다", () => {
    const parsed = AuthContextResponseSchema.parse({ ...baseContext, role: "STAFF" });
    expect(parsed.role).toBe("AGENT");
    expect(parsed.role).not.toBe("OWNER");
  });

  it("역할이 비어 있거나 없으면 그대로 비워 둔다", () => {
    expect(AuthContextResponseSchema.parse({ ...baseContext, role: null }).role).toBeNull();
    expect(AuthContextResponseSchema.parse(baseContext).role).toBeUndefined();
  });

  it("구성원 상태 응답도 모르는 역할 값에서 실패하지 않는다", () => {
    const parsed = MembershipStatusResponseSchema.parse({
      membershipId: 1,
      officeId: 7,
      officeName: "시험 사무소",
      role: "MEMBER",
      status: "APPROVED",
      requestSource: "REQUEST",
      createdAt: "2026-12-22T00:00:00+09:00",
      updatedAt: "2026-12-22T00:00:00+09:00",
      version: 1,
    });
    expect(parsed.role).toBe("AGENT");
  });

  it("승인·역할 변경 응답이 모르는 역할 값을 내려도 대표가 아닌 직원으로 읽는다", () => {
    const shared = {
      membershipId: 1,
      status: "APPROVED",
      officeId: 7,
      createdAt: "2026-12-22T00:00:00+09:00",
      updatedAt: "2026-12-22T00:00:00+09:00",
      version: 2,
      role: "MEMBER",
    };
    expect(MembershipApproveResponseSchema.parse(shared).role).toBe("AGENT");
    expect(MembershipRoleUpdateResponseSchema.parse(shared).role).toBe("AGENT");
  });
});

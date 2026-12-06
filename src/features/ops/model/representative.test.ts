import { describe, expect, it } from "vitest";
import { ApiError } from "@/shared/api/client";
import {
  REPRESENTATIVE_REFUSED_COPY,
  isRepresentative,
  isRepresentativeSoleApproval,
  representativeRefusal,
} from "./representative";

describe("대표 단독 결정 힌트", () => {
  it("세션 역할에 대표가 있을 때만 대표로 본다", () => {
    expect(isRepresentative(["OPS", "REPRESENTATIVE"])).toBe(true);
    expect(isRepresentative(["OPS", "BILLING", "SECURITY_ADMIN"])).toBe(false);
  });

  it("응답의 제안자와 승인자가 같은 승인 기록만 대표 단독 확정으로 본다", () => {
    const approvedAt = "2026-12-07T00:00:00Z";
    expect(
      isRepresentativeSoleApproval({
        approvedAt,
        proposedByOperatorId: 1,
        approvedByOperatorId: 1,
      }),
    ).toBe(true);
    expect(
      isRepresentativeSoleApproval({
        approvedAt,
        proposedByOperatorId: 1,
        approvedByOperatorId: 2,
      }),
    ).toBe(false);
    expect(
      isRepresentativeSoleApproval({
        approvedAt: null,
        proposedByOperatorId: 1,
        approvedByOperatorId: null,
      }),
    ).toBe(false);
    expect(
      isRepresentativeSoleApproval({
        approvedAt,
        proposedByOperatorId: null,
        approvedByOperatorId: null,
      }),
    ).toBe(false);
  });

  it("대표가 본인 승인 거절을 받으면 대표 권한 재확인 문구를 고르고 그 밖에는 고르지 않는다", () => {
    const self = new ApiError(403, { code: "SELF_APPROVAL_FORBIDDEN", message: "x" });
    const forbidden = new ApiError(403, { code: "FORBIDDEN", message: "x" });
    expect(representativeRefusal(self, true)).toBe(REPRESENTATIVE_REFUSED_COPY);
    expect(representativeRefusal(self, false)).toBeNull();
    expect(representativeRefusal(forbidden, true)).toBeNull();
    expect(representativeRefusal(new Error("x"), true)).toBeNull();
  });
});

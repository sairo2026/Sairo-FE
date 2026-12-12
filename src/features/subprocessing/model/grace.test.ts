import { describe, expect, it } from "vitest";
import { describeGraceLevel, describePostGracePolicy, describeRestriction } from "./grace";

describe("이행 기간 날짜 계산(서울 날짜 기준)", () => {
  it("남은 날수로 일반·7일 전·1일 전·종료를 가른다", () => {
    expect(describeGraceLevel("2026-12-31", "2026-12-12")?.level).toBe("normal");
    expect(describeGraceLevel("2026-12-31", "2026-12-24")?.level).toBe("soon");
    expect(describeGraceLevel("2026-12-31", "2026-12-30")?.level).toBe("final");
    expect(describeGraceLevel("2026-12-31", "2026-12-31")?.daysLeft).toBe(0);
    expect(describeGraceLevel("2026-12-31", "2027-01-01")?.level).toBe("ended");
  });

  it("월과 해가 바뀌어도 날수를 맞게 센다", () => {
    expect(describeGraceLevel("2027-01-02", "2026-12-26")?.daysLeft).toBe(7);
  });

  it("종료일이 없거나 형식이 틀리면 안내하지 않는다", () => {
    expect(describeGraceLevel(null, "2026-12-12")).toBeNull();
    expect(describeGraceLevel("내일", "2026-12-12")).toBeNull();
  });
});

describe("종료 뒤 방침과 제한 문구", () => {
  it("알려진 방침 값만 풀어 쓴다", () => {
    expect(describePostGracePolicy("UNDECIDED")).toContain("정해지지 않았습니다");
    expect(describePostGracePolicy("RESTRICT_NEW_CUSTOMER_DATA_WRITES")).toContain("방침 설정값");
    expect(describePostGracePolicy("OTHER")).toBeNull();
  });

  it("종료와 제한 방침을 서버가 모두 알려 줄 때만 제한됩니다로 쓴다", () => {
    const base = { graceEndsOn: "2026-12-31", graceActive: false };
    expect(
      describeRestriction({ ...base, postGracePolicy: "RESTRICT_NEW_CUSTOMER_DATA_WRITES" }),
    ).toContain("제한됩니다");
    expect(describeRestriction({ ...base, postGracePolicy: "UNDECIDED" })).toContain(
      "제한될 수 있습니다",
    );
    expect(
      describeRestriction({
        graceEndsOn: "2026-12-31",
        graceActive: true,
        postGracePolicy: "RESTRICT_NEW_CUSTOMER_DATA_WRITES",
      }),
    ).toContain("제한될 수 있습니다");
  });
});

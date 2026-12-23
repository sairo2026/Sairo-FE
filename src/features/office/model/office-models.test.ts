import { describe, expect, it } from "vitest";
import { ApiError } from "@/shared/api/client";
import { describeOfficeError, describeRemaining, fieldErrorMap } from "./messages";
import {
  formatBusinessNumber,
  hasFinalConsonant,
  missingEvidence,
  objectParticle,
  qualificationBody,
  requiredEvidenceTypes,
  validateChangeRequest,
  evidenceTotalProblem,
  validateEvidenceFile,
  validateInvite,
  validateLookup,
  validateQualification,
  normalizeQualificationNumber,
  validateQualificationNumber,
  validateReason,
  validateRegistration,
  validateRoster,
  isValidPhone,
} from "./validation";

const VALID_REGISTRATION = {
  entityType: "INDIVIDUAL" as const,
  registrationAuthority: "서울특별시 종로구",
  realEstateLicenseNumber: "11110-2026-00001",
  businessRegistrationNumber: "123-45-67890",
  requestedOfficeName: "새사무소",
  requestedRepresentativeName: "김대표",
  requestedRepresentativePhone: "010-1111-2222",
  requestedAddress: "서울시 종로구 1",
  applicantRegistrationRelation: "대표 본인",
};

describe("조사와 형식", () => {
  it("받침에 따라 을과 를을 고른다", () => {
    expect(objectParticle("개설등록번호")).toBe("개설등록번호를");
    expect(objectParticle("등록관청")).toBe("등록관청을");
    expect(hasFinalConsonant("")).toBe(false);
    expect(hasFinalConsonant("abc")).toBe(false);
  });

  it("사업자등록번호는 하이픈을 넣어 10자리까지만 받는다", () => {
    expect(formatBusinessNumber("12345678901")).toBe("123-45-67890");
    expect(formatBusinessNumber("1234")).toBe("123-4");
  });
});

describe("사무소 등록 검증", () => {
  it("올바른 입력은 오류가 없다", () => {
    expect(validateRegistration(VALID_REGISTRATION)).toEqual({});
  });

  it("글자 수 상한과 형식을 검사한다", () => {
    const errors = validateRegistration({
      ...VALID_REGISTRATION,
      requestedOfficeName: "가".repeat(101),
      businessRegistrationNumber: "123",
      requestedRepresentativePhone: "1234",
      applicantRegistrationRelation: "",
    });
    expect(errors.requestedOfficeName).toBe("사무소명은 100자 이하로 입력해 주세요.");
    expect(errors.businessRegistrationNumber).toBeDefined();
    expect(errors.requestedRepresentativePhone).toBeDefined();
    expect(errors.applicantRegistrationRelation).toBeDefined();
  });

  it("등록번호 조회는 두 값이 모두 필요하다", () => {
    expect(validateLookup({ registrationAuthority: "", realEstateLicenseNumber: "" })).toEqual({
      registrationAuthority: "등록관청을 입력해 주세요.",
      realEstateLicenseNumber: "개설등록번호를 입력해 주세요.",
    });
  });
});

describe("증빙 검증", () => {
  it("이미지와 PDF만 4MB 이하로 받는다", () => {
    expect(validateEvidenceFile(new File(["a"], "a.pdf", { type: "application/pdf" }))).toBeNull();
    expect(validateEvidenceFile(new File(["a"], "a.jpg", { type: "" }))).toBeNull();
    expect(validateEvidenceFile(new File(["a"], "a.txt", { type: "text/plain" }))).toContain(
      "PDF, JPG, PNG만",
    );
    expect(validateEvidenceFile(new File([], "a.png", { type: "image/png" }))).toContain("비어");
  });

  it("한 요청에 함께 보내는 증빙은 합계도 4MB 이하여야 한다", () => {
    const sized = (name: string, size: number) =>
      new File([new Uint8Array(size)], name, { type: "application/pdf" });
    expect(
      evidenceTotalProblem({
        BROKERAGE_LICENSE: sized("a.pdf", 1_500_000),
        BUSINESS_CERTIFICATE: sized("b.pdf", 1_500_000),
        REPRESENTATIVE_QUALIFICATION: sized("c.pdf", 1_000_000),
      }),
    ).toBeNull();
    expect(
      evidenceTotalProblem({
        BROKERAGE_LICENSE: sized("a.pdf", 1_500_000),
        BUSINESS_CERTIFICATE: sized("b.pdf", 1_500_000),
        REPRESENTATIVE_QUALIFICATION: sized("c.pdf", 1_000_001),
      }),
    ).toContain("모두 합해 4MB");
    expect(evidenceTotalProblem({})).toBeNull();
  });

  it("법인은 두 종류를 더 요구한다", () => {
    expect(requiredEvidenceTypes("INDIVIDUAL")).toHaveLength(3);
    expect(requiredEvidenceTypes("CORPORATION")).toHaveLength(5);
    expect(missingEvidence("CORPORATION", {})).toHaveLength(5);
  });
});

describe("참여 입력 검증", () => {
  const base = {
    qualificationNumber: "",
    employmentReportConfirmed: true,
    trainingConfirmed: true,
  };

  it("앞뒤 공백을 제외한 자격증 번호의 30자 경계를 검사한다", () => {
    const agent = { ...base, role: "AGENT" as const };
    const limit = "1".repeat(30);
    expect(validateQualification({ ...agent, qualificationNumber: ` ${limit} ` })).toEqual({});
    expect(validateQualification({ ...agent, qualificationNumber: `${limit}2` })).toEqual({
      qualificationNumber: "자격증 번호는 30자 이하로 입력해 주세요.",
    });
  });

  it("자격증 번호는 한글·영문·숫자로 시작하고 -, ., /, 공백만 쓸 수 있다", () => {
    expect(validateQualificationNumber("서울-2024.1/가 2")).toBeUndefined();
    expect(validateQualificationNumber("A1")).toBeUndefined();
    expect(validateQualificationNumber("")).toBe("자격증 번호를 입력해 주세요.");
    // 완성형 한글만 허용한다(자모·한자는 서버가 거절). 분해형 입력은 NFC로 합쳐 통과시킨다.
    expect(validateQualificationNumber("ㄱㄴ12")).toContain("형식이 올바르지 않습니다");
    expect(validateQualificationNumber("漢字12")).toContain("형식이 올바르지 않습니다");
    expect(validateQualificationNumber("서울".normalize("NFD"))).toBeUndefined();
    expect(normalizeQualificationNumber(` ${"서울".normalize("NFD")} `)).toBe("서울");
    for (const bad of ["-12", ".12", "/12", "12_34", "12#", "12(3)"]) {
      const problem = validateQualificationNumber(bad);
      expect(problem).toContain("형식이 올바르지 않습니다");
      expect(problem).toContain("최대 30자");
    }
  });

  it("중개보조원으로 역할을 바꾸면 이전 자격증 번호 입력을 사용하지 않는다", () => {
    const deputy = { ...base, role: "DEPUTY" as const, qualificationNumber: "1".repeat(51) };
    expect(validateQualification(deputy)).toEqual({});
    expect(qualificationBody(deputy)).not.toHaveProperty("qualificationNumber");
  });

  it("소속공인중개사는 자격번호가 필요하고 중개보조원은 필요 없다", () => {
    expect(validateQualification({ ...base, role: "AGENT" }).qualificationNumber).toBeDefined();
    expect(validateQualification({ ...base, role: "DEPUTY" })).toEqual({});
    expect(qualificationBody({ ...base, role: "DEPUTY" })).not.toHaveProperty(
      "qualificationNumber",
    );
    expect(
      qualificationBody({ ...base, role: "AGENT", qualificationNumber: " A1 " }),
    ).toMatchObject({ qualificationNumber: "A1" });
  });

  it("초대는 이메일 형식만 검사한다", () => {
    expect(validateInvite({ email: "a" })).toEqual({
      email: "이메일 주소를 올바르게 입력해 주세요.",
    });
    expect(validateInvite({ email: "a@b.co" })).toEqual({});
  });

  it("사유는 비어 있거나 500자를 넘으면 안 된다", () => {
    expect(validateReason("")).toBe("사유를 입력해 주세요.");
    expect(validateReason("가".repeat(501))).toBe("사유는 500자 이하로 입력해 주세요.");
    expect(validateReason("충분")).toBeUndefined();
    expect(validateReason("", "거절 사유")).toBe("거절 사유를 입력해 주세요.");
  });

  it("고용명부 항목과 변경 신청을 검사한다", () => {
    expect(
      validateRoster({
        personName: "",
        legalQualification: "",
        employmentStartDate: "",
        confirmationSource: "",
      }),
    ).toHaveProperty("personName");
    expect(validateChangeRequest("ADDRESS", {})).toHaveProperty("address");
    expect(validateChangeRequest("REGISTRATION_INFO", {})).toHaveProperty("registrationAuthority");
    expect(
      validateChangeRequest("REGISTRATION_INFO", { businessRegistrationNumber: "12" }),
    ).toHaveProperty("businessRegistrationNumber");
    expect(validateChangeRequest("", {})).toHaveProperty("changeType");
  });
});

describe("오류 문구", () => {
  const apiError = (status: number, code: string, extra = {}) =>
    new ApiError(status, { code, message: "m", ...extra });

  it("사무소 오류 코드를 안내 문구로 바꾼다", () => {
    expect(describeOfficeError(apiError(409, "LAST_OWNER"), "x")).toContain("유일한 대표");
    expect(describeOfficeError(apiError(409, "DEPUTY_QUOTA_EXCEEDED"), "x")).toContain("5배");
    expect(describeOfficeError(apiError(403, "FORBIDDEN"), "x")).toContain("권한");
  });

  it("429와 5xx는 공통 문구를 쓰고 모르는 코드는 기본 문구를 쓴다", () => {
    expect(
      describeOfficeError(apiError(429, "RATE_LIMITED", { retryAfterSeconds: 60 }), "x"),
    ).toContain("1분");
    expect(describeOfficeError(apiError(500, "INTERNAL_ERROR"), "x")).toContain(
      "서버에서 요청을 처리하지 못했습니다",
    );
    expect(describeOfficeError(apiError(400, "WHATEVER"), "기본")).toBe("기본");
    expect(describeOfficeError(new Error("x"), "기본")).toBe("기본");
  });

  it("필드 오류를 필드명 기준으로 모은다", () => {
    const error = apiError(400, "INVALID_REQUEST", {
      fieldErrors: [
        { field: "a", code: "REQUIRED", message: "첫째" },
        { field: "a", code: "TOO_LONG", message: "둘째" },
        { field: "b", code: "INVALID_FORMAT", message: "셋째" },
      ],
    });
    expect(fieldErrorMap(error)).toEqual({
      a: "필수 입력입니다.",
      b: "형식이 올바르지 않습니다. 입력한 내용을 확인해 주세요.",
    });
    expect(fieldErrorMap(new Error("x"))).toEqual({});
  });

  it("남은 시간을 일, 시간, 분으로 나눠 말한다", () => {
    const now = new Date("2026-11-10T00:00:00Z");
    expect(describeRemaining(null, now)).toBeNull();
    expect(describeRemaining("2026-11-09T00:00:00Z", now)).toBe("기한이 지났습니다");
    expect(describeRemaining("2026-11-12T05:00:00Z", now)).toBe("2일 5시간 남음");
    expect(describeRemaining("2026-11-10T03:30:00Z", now)).toBe("3시간 30분 남음");
    expect(describeRemaining("2026-11-10T00:10:00Z", now)).toBe("10분 남음");
  });
});

describe("사무소 대표 연락처 규칙", () => {
  it.each([
    "010-1234-5678",
    "01012345678",
    "02-123-4567",
    "050712345678",
    "0507-1234-5678",
    "1588-1234",
    "+82 10-1234-5678",
    "(02) 1234-5678",
  ])("서버가 받는 %s 형식을 막지 않는다", (value) => {
    expect(isValidPhone(value)).toBe(true);
  });

  it.each(["", "0101", "123456", "전화번호", "1234567890123456", "010-1234-5678 #3"])(
    "서버가 거절하는 %j 는 막는다",
    (value) => {
      expect(isValidPhone(value)).toBe(false);
    },
  );
});

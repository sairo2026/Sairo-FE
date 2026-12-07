import { describe, expect, it } from "vitest";
import { ApiError } from "@/shared/api/client";
import {
  EMPTY_CONTACT_FORM,
  buildContactRequest,
  contactFieldErrors,
  contactVisitDateRange,
  describeContactSaveError,
  validateContactForm,
} from "./contact-record";
import type { ContactFormValues } from "./contact-record";

const NOW = Date.parse("2026-12-07T03:00:00Z"); // 서울 12:00
const DAY = 86_400_000;

const VALID: ContactFormValues = {
  ...EMPTY_CONTACT_FORM,
  recordKind: "WALK_IN",
  contactParty: "CUSTOMER",
  contactMethod: "IN_PERSON",
  visitDate: "2026-12-08",
  visitTime: "10:00",
};

describe("방문 연락 기록 입력 검증", () => {
  it("필수 값이 있으면 오류가 없다", () => {
    expect(validateContactForm(VALID, NOW)).toEqual({});
  });

  it("방문 예정 일시의 경계는 지금부터 7일 전과 30일 뒤다", () => {
    const at = (offset: number) => {
      const date = new Date(NOW + offset);
      const kst = new Date(date.getTime() + 9 * 3_600_000).toISOString();
      return { visitDate: kst.slice(0, 10), visitTime: kst.slice(11, 16) };
    };
    expect(
      validateContactForm({ ...VALID, ...at(-7 * DAY + 60_000) }, NOW).visitStartsAt,
    ).toBeUndefined();
    expect(
      validateContactForm({ ...VALID, ...at(-7 * DAY - 120_000) }, NOW).visitStartsAt,
    ).toContain("7일 전");
    expect(
      validateContactForm({ ...VALID, ...at(30 * DAY - 60_000) }, NOW).visitStartsAt,
    ).toBeUndefined();
    expect(
      validateContactForm({ ...VALID, ...at(30 * DAY + 120_000) }, NOW).visitStartsAt,
    ).toContain("30일 이내");
  });

  it("시간 밖이면 동의 방법과 일시가 필수이고 미래 일시는 안 된다", () => {
    const outside = { ...VALID, outsideApprovedTime: true };
    expect(validateContactForm(outside, NOW)).toMatchObject({
      approverConsentMethod: expect.any(String),
      approverConsentedAt: expect.any(String),
    });
    const future = {
      ...outside,
      consentMethod: "PHONE",
      consentDate: "2026-12-07",
      consentTime: "13:00",
    };
    expect(validateContactForm(future, NOW).approverConsentedAt).toContain("뒤일 수 없습니다");
    const past = { ...future, consentTime: "11:59" };
    expect(validateContactForm(past, NOW)).toEqual({});
  });

  it("날짜 입력 범위는 서울 날짜 기준이다", () => {
    expect(contactVisitDateRange(NOW)).toEqual({ min: "2026-11-30", max: "2027-01-06" });
  });
});

describe("방문 연락 기록 요청 본문", () => {
  it("outsideApprovedTime을 항상 담고 시간 밖이 아니면 동의 정보를 뺀다", () => {
    const body = buildContactRequest({
      ...VALID,
      consentMethod: "PHONE",
      consentDate: "2026-12-06",
      consentTime: "09:00",
      memo: "   ",
    });
    expect(body).toEqual({
      recordKind: "WALK_IN",
      contactParty: "CUSTOMER",
      contactMethod: "IN_PERSON",
      visitStartsAt: "2026-12-08T10:00:00+09:00",
      outsideApprovedTime: false,
    });
  });

  it("시간 밖이면 동의 정보와 선택 항목을 함께 담는다", () => {
    const body = buildContactRequest({
      ...VALID,
      outsideApprovedTime: true,
      consentMethod: "MESSAGE",
      consentDate: "2026-12-06",
      consentTime: "09:00",
      propertyId: "501",
      memo: " 메모 ",
    });
    expect(body).toMatchObject({
      outsideApprovedTime: true,
      approverConsentMethod: "MESSAGE",
      approverConsentedAt: "2026-12-06T09:00:00+09:00",
      propertyId: 501,
      memo: "메모",
    });
  });
});

describe("방문 연락 기록 서버 오류", () => {
  function invalid(fieldErrors: Array<{ field: string; code?: string }>) {
    return new ApiError(400, {
      code: "INVALID_REQUEST",
      message: "x",
      fieldErrors: fieldErrors.map((item) => ({ ...item, message: "x" })),
    });
  }

  it("필드 오류를 이 기능의 문구로 바꾸고 화면에 없는 필드는 버린다", () => {
    const result = contactFieldErrors(
      invalid([
        { field: "memo", code: "INVALID_VALUE" },
        { field: "approverConsentedAt", code: "OUT_OF_RANGE" },
        { field: "unknownField", code: "REQUIRED" },
        { field: "propertyId", code: "TYPE_MISMATCH" },
      ]),
    );
    expect(Object.keys(result).sort()).toEqual(["approverConsentedAt", "memo", "propertyId"]);
    expect(result.memo).toContain("전화번호");
    expect(result.approverConsentedAt).toContain("뒤일 수 없습니다");
    expect(result.propertyId).toContain("입력 형식");
  });

  it("409는 취소된 조율 안내로 바꾼다", () => {
    const conflict = new ApiError(409, { code: "INVALID_TRANSITION", message: "x" });
    expect(describeContactSaveError(conflict)).toContain("취소된 조율에는 기록을 남길 수 없습니다");
  });
});

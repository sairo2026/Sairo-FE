import { describe, expect, it } from "vitest";
import { normalizeDialNumber, toTelHref } from "./phone";

describe("toTelHref", () => {
  it("하이픈과 공백을 지우고 숫자만 남긴다", () => {
    expect(toTelHref("010-1234-5678")).toBe("tel:01012345678");
    expect(toTelHref(" 010 1234 5678 ")).toBe("tel:01012345678");
    expect(toTelHref("010.1234.5678")).toBe("tel:01012345678");
    expect(toTelHref("01012345678")).toBe("tel:01012345678");
    expect(toTelHref("011-123-4567")).toBe("tel:0111234567");
  });

  it("지역번호와 서울 번호와 인터넷전화를 허용한다", () => {
    expect(toTelHref("02-123-4567")).toBe("tel:021234567");
    expect(toTelHref("02-1234-5678")).toBe("tel:0212345678");
    expect(toTelHref("(02) 1234-5678")).toBe("tel:0212345678");
    expect(toTelHref("031-123-4567")).toBe("tel:0311234567");
    expect(toTelHref("051-1234-5678")).toBe("tel:05112345678");
    expect(toTelHref("070-1234-5678")).toBe("tel:07012345678");
    expect(toTelHref("080-123-4567")).toBe("tel:0801234567");
  });

  it("1588 같은 대표번호를 허용한다", () => {
    expect(toTelHref("1588-1234")).toBe("tel:15881234");
    expect(toTelHref("1566 1234")).toBe("tel:15661234");
    expect(toTelHref("1600-1234")).toBe("tel:16001234");
    expect(toTelHref("1800-1234")).toBe("tel:18001234");
  });

  it("+82 국가번호는 국내 형식으로 바꾼다", () => {
    expect(toTelHref("+82 10-1234-5678")).toBe("tel:01012345678");
    expect(toTelHref("+82-10-1234-5678")).toBe("tel:01012345678");
    expect(toTelHref("+82 (0)10-1234-5678")).toBe("tel:01012345678");
    expect(toTelHref("+82 2-123-4567")).toBe("tel:021234567");
  });

  it("다른 나라 번호는 +를 붙여 연결한다", () => {
    expect(toTelHref("+1 (415) 555-0132")).toBe("tel:+14155550132");
  });

  it("값이 없거나 비어 있으면 null이다", () => {
    expect(toTelHref(null)).toBeNull();
    expect(toTelHref(undefined)).toBeNull();
    expect(toTelHref("")).toBeNull();
    expect(toTelHref("   ")).toBeNull();
  });

  it("형식이 맞지 않으면 null이다", () => {
    expect(toTelHref("010-1234")).toBeNull();
    expect(toTelHref("010-1234-56789")).toBeNull();
    expect(toTelHref("abcd-efgh")).toBeNull();
    expect(toTelHref("010-1234-5678 내선 12")).toBeNull();
    expect(toTelHref("010-1234-5678,12")).toBeNull();
    expect(toTelHref("01012345678;rm")).toBeNull();
    expect(toTelHref("javascript:alert(1)")).toBeNull();
    expect(toTelHref("tel:01012345678")).toBeNull();
    expect(toTelHref("0000000000")).toBeNull();
    expect(toTelHref("010+1234+5678")).toBeNull();
    expect(toTelHref("+82 1234")).toBeNull();
    expect(toTelHref("+0 123456789")).toBeNull();
    expect(toTelHref("-")).toBeNull();
    expect(toTelHref("연락처 없음")).toBeNull();
  });
});

describe("normalizeDialNumber", () => {
  it("전화 연결에 쓰는 숫자열만 돌려준다", () => {
    expect(normalizeDialNumber("010-1234-5678")).toBe("01012345678");
    expect(normalizeDialNumber("잘못된 값")).toBeNull();
  });
});

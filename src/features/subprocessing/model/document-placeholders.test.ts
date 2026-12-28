import { describe, expect, it } from "vitest";
import {
  fillDocumentPlaceholders,
  PROVIDER_LIST_URL,
  UNKNOWN_EFFECTIVE_DATE_TEXT,
} from "./document-placeholders";

describe("정책 문서 자리표시자 채우기", () => {
  it("{버전}과 {시행일}을 문서의 값으로 채운다", () => {
    expect(
      fillDocumentPlaceholders("시행 버전 {버전}·{시행일}\n본문", {
        version: "1.1",
        effectiveDate: "2026년 12월 22일",
      }),
    ).toBe("시행 버전 1.1·2026년 12월 22일\n본문");
  });

  it("같은 자리가 여러 번 나와도 모두 채운다", () => {
    expect(
      fillDocumentPlaceholders("{버전} 그리고 {버전}", { version: "2.0", effectiveDate: null }),
    ).toBe("2.0 그리고 2.0");
  });

  it("시행일을 모르면 날짜를 지어내지 않는다", () => {
    expect(fillDocumentPlaceholders("시행 {시행일}", { version: "1.0", effectiveDate: null })).toBe(
      `시행 ${UNKNOWN_EFFECTIVE_DATE_TEXT}`,
    );
  });

  it("위탁 공개 문안의 운영사 상호와 수탁사 목록 주소를 채운다", () => {
    expect(PROVIDER_LIST_URL).toMatch(/^https:\/\/.+\/legal\/processing-outsourcing$/);
    expect(
      fillDocumentPlaceholders(
        "{운영사 상호}에 위탁합니다. {운영사 상호}는 {위탁업무 목록 링크}에 공개합니다.",
        { version: "1.1", effectiveDate: null, businessName: "주식회사 시험" },
      ),
    ).toBe(`주식회사 시험에 위탁합니다. 주식회사 시험는 ${PROVIDER_LIST_URL}에 공개합니다.`);
  });

  it("상호를 읽지 못했으면 다른 이름을 지어내지 않는다", () => {
    expect(
      fillDocumentPlaceholders("{운영사 상호}에 위탁", { version: "1.1", effectiveDate: null }),
    ).toBe("{운영사 상호}에 위탁");
  });

  it("자리표시자가 없으면 본문을 그대로 둔다", () => {
    const body = "| 수탁사 | 업무 |\n| A | 발송 |";
    expect(fillDocumentPlaceholders(body, { version: "1.1", effectiveDate: "x" })).toBe(body);
  });
});

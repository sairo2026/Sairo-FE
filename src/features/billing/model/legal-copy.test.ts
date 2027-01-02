import { describe, expect, it } from "vitest";
import { billingDayLabel, consentSummaryLine } from "./legal-copy";

describe("구독 구매 동의 요약 줄", () => {
  const base = {
    officeName: "새봄공인중개사사무소",
    memberCount: 3,
    monthlyAmount: 59900,
    firstBillingAt: "2027-01-09T00:00:00+09:00",
    cardIssuer: "신한카드",
    cardLast4: "1234",
  };

  it("문서의 요약 박스 문장대로 이어 붙인다", () => {
    expect(consentSummaryLine(base)).toBe(
      "새봄공인중개사사무소 · 사이로 월 구독 · 이용 인원 3명 · 월 59,900원(부가가치세 포함) · 첫 결제 2027-01-09 · 이후 매월 9일 자동 결제 · 결제수단 신한카드(끝자리 1234)",
    );
  });

  it("값이 없는 항목은 만들어 내지 않는다", () => {
    const line = consentSummaryLine({
      ...base,
      officeName: null,
      firstBillingAt: null,
      cardIssuer: null,
      cardLast4: null,
    });
    expect(line).toBe(
      "사이로 월 구독 · 이용 인원 3명 · 월 59,900원(부가가치세 포함) · 이후 매월 자동 결제 · 결제수단 등록 전",
    );
  });

  it("매월 결제일의 기준을 모르면 날짜를 말하지 않는다", () => {
    const line = consentSummaryLine({ ...base, firstBillingAt: null });
    expect(line).toContain("이후 매월 자동 결제");
    expect(line).not.toMatch(/매월 \d+일/);
  });

  it("발급사와 번호를 모르는 카드도 등록 전이라고 적지 않는다", () => {
    const line = consentSummaryLine({ ...base, cardIssuer: null, cardLast4: null, hasCard: true });
    expect(line).toContain("결제수단 등록한 카드");
    expect(line).not.toContain("등록 전");
  });

  it("청구일은 서울 기준 일자로 만든다", () => {
    expect(billingDayLabel("2027-01-31T15:30:00Z")).toBe("1일");
  });
});

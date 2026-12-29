import { describe, expect, it } from "vitest";
import { cardIssuerName, cardLabel, currentCardSentence } from "./card-issuer";

describe("cardIssuerName", () => {
  it("토스 발급사 코드를 이름으로 바꾼다", () => {
    expect(cardIssuerName("24")).toBe("토스뱅크");
    expect(cardIssuerName("11")).toBe("KB국민카드");
    expect(cardIssuerName("3A")).toBe("케이뱅크");
    expect(cardIssuerName("3a")).toBe("케이뱅크");
    expect(cardIssuerName("91")).toBe("NH농협카드");
  });

  it("코드표에 없는 코드나 빈 값은 카드로 표시한다", () => {
    expect(cardIssuerName("99")).toBe("카드");
    expect(cardIssuerName("")).toBe("카드");
    expect(cardIssuerName(null)).toBe("카드");
  });

  it("이미 이름이면 그대로 둔다", () => {
    expect(cardIssuerName("신한카드")).toBe("신한카드");
  });
});

describe("cardLabel", () => {
  it("발급사 이름과 끝자리를 함께 보여준다", () => {
    expect(cardLabel("24", "0000")).toBe("토스뱅크 끝자리 0000");
  });

  it("서버가 번호를 모르면 끝자리를 지어내지 않고, 발급사도 모르면 등록한 카드라고 한다", () => {
    expect(cardLabel("24", null)).toBe("토스뱅크");
    expect(cardLabel(null, null)).toBe("등록한 카드");
    expect(cardLabel("ZZ", undefined)).toBe("등록한 카드");
    expect(currentCardSentence("24", null)).toBe("현재 등록된 카드 토스뱅크.");
    expect(currentCardSentence(null, null)).toBe("현재 카드가 등록되어 있습니다.");
  });

  it("결제대행사가 끝자리를 가린 번호는 아는 자리만 말하고 별표를 그대로 보이지 않는다", () => {
    expect(cardLabel("41", "123*")).toBe("신한카드 끝 4자리 중 앞 3자리 123");
    expect(cardLabel("41", "12**")).toBe("신한카드 끝 4자리 중 앞 2자리 12");
    expect(cardLabel("41", "*123")).toBe("신한카드 끝자리 123");
    expect(cardLabel("41", "****")).toBe("신한카드");
    expect(cardLabel("41", "12*4")).toBe("신한카드");
  });
});

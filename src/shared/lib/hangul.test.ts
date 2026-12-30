import { describe, expect, it } from "vitest";
import { includesHangul } from "./hangul";

describe("입력 순서로 견주는 한글 검색", () => {
  it("이름을 조합하는 모든 단계에서 같은 후보를 유지한다", () => {
    for (const typed of ["ㅇ", "이", "잏", "이하", "이한", "이하나"]) {
      expect(includesHangul("이하나", typed), typed).toBe(true);
    }
    for (const typed of ["고", "과", "곽", "곽ㅇ", "곽여", "곽영"]) {
      expect(includesHangul("곽영수", typed), typed).toBe(true);
    }
  });

  it("다른 이름과 한글이 아닌 글자는 그대로 구분한다", () => {
    expect(includesHangul("김민수", "박")).toBe(false);
    expect(includesHangul("김민수", "민주")).toBe(false);
    expect(includesHangul("직원10", "10")).toBe(true);
    expect(includesHangul("직원10", "11")).toBe(false);
  });
});

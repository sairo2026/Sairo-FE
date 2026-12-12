import { describe, expect, it } from "vitest";
import {
  effectiveLegalVersion,
  findLegalDocument,
  findPreviousLegalDocument,
  legalVersionPeriods,
  publishedLegalVersionPath,
} from "./registry";
import { buildLegalValues } from "./use-legal-values";

function doc(slug: string) {
  const found = findLegalDocument(slug);
  if (!found) throw new Error(`약관 ${slug}이 없습니다.`);
  return found;
}

describe("공개 약관의 한국시간 시행일", () => {
  it("처리방침 정정본 1.1.2는 12월 12일 한국시간 자정부터 기본이고 이전 판의 적용 기간이 드러난다", () => {
    const document = doc("privacy");
    expect(effectiveLegalVersion(document, Date.parse("2026-12-11T14:59:59.999Z"))).toBe("1.1");
    expect(effectiveLegalVersion(document, Date.parse("2026-12-11T15:00:00.000Z"))).toBe("1.1.2");
    expect(legalVersionPeriods(document).map((item) => [item.version, item.period])).toEqual([
      ["1.1.2", "2026년 12월 12일부터"],
      ["1.1.1", "2026년 12월 12일부터 같은 날 다음 정정본이 게시되기 전까지"],
      ["1.1", "2026년 12월 1일부터 2026년 12월 11일까지"],
      ["1.0", "2026년 11월 10일부터 2026년 11월 30일까지"],
    ]);
  });
  it.each(["terms", "subscription-terms"])(
    "%s는 공고 중인 다음 버전을 명시적으로 열 수 있고 자정에 전환된다",
    (slug) => {
      const document = doc(slug);
      expect(effectiveLegalVersion(document, Date.parse("2026-11-30T14:59:59.999Z"))).toBe("1.0");
      expect(effectiveLegalVersion(document, Date.parse("2026-11-30T15:00:00.000Z"))).toBe("1.1");
      expect(publishedLegalVersionPath(document.slug, "1.1")).toBe(`/legal/${slug}?version=1.1`);
    },
  );
  it("환불정책은 11월 23일 자정부터 1.1이고 단일 버전 문서는 유지된다", () => {
    const now = Date.parse("2026-11-29T00:00:00+09:00");
    expect(effectiveLegalVersion(doc("refund-policy"), now)).toBe("1.1");
    expect(effectiveLegalVersion(doc("marketing"), now)).toBe("1.0");
  });
  it.each(["terms", "privacy", "refund-policy", "subscription-terms"])(
    "%s 직전 시행 버전 1.0은 서버 약관 카탈로그와 같은 시행일을 본문에 채운다",
    (slug) => {
      const previous = findPreviousLegalDocument(slug, "1.0");
      expect(previous?.effectiveDate).toBe("2026년 11월 10일");
      expect(previous?.body).toContain("{시행일}");
      expect(buildLegalValues("1.0", undefined, previous?.effectiveDate).시행일).toBe(
        "2026년 11월 10일",
      );
    },
  );
});

import { describe, expect, it } from "vitest";
import { effectiveLegalVersion, findLegalDocument, publishedLegalVersionPath } from "./registry";

function doc(slug: string) {
  const found = findLegalDocument(slug);
  if (!found) throw new Error(`약관 ${slug}이 없습니다.`);
  return found;
}

describe("공개 약관의 한국시간 시행일", () => {
  it.each(["terms", "privacy", "subscription-terms"])(
    "%s는 공고 중인 다음 버전을 명시적으로 열 수 있고 자정에 전환된다",
    (slug) => {
      const document = doc(slug);
      expect(effectiveLegalVersion(document, Date.parse("2026-12-15T14:59:59.999Z"))).toBe("1.0");
      expect(effectiveLegalVersion(document, Date.parse("2026-12-15T15:00:00.000Z"))).toBe("1.1");
      expect(publishedLegalVersionPath(document.slug, "1.1")).toBe(`/legal/${slug}?version=1.1`);
    },
  );
  it("환불정책은 11월 23일 자정부터 1.1이고 단일 버전 문서는 유지된다", () => {
    const now = Date.parse("2026-11-29T00:00:00+09:00");
    expect(effectiveLegalVersion(doc("refund-policy"), now)).toBe("1.1");
    expect(effectiveLegalVersion(doc("marketing"), now)).toBe("1.0");
  });
});

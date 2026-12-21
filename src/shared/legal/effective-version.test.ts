import { describe, expect, it } from "vitest";
import {
  effectiveLegalVersion,
  findLegalDocument,
  findPreviousLegalDocument,
  legalVersionPeriods,
  isPublishedLegalVersion,
  publishedLegalVersionPath,
} from "./registry";
import { buildLegalValues } from "./use-legal-values";

function doc(slug: string) {
  const found = findLegalDocument(slug);
  if (!found) throw new Error(`약관 ${slug}이 없습니다.`);
  return found;
}

describe("공개 약관의 한국시간 시행일", () => {
  it("처리방침 1.1.2는 실제 게시 시각에 시행하고 이전 판은 그 직전까지 적용한다", () => {
    const document = doc("privacy");
    const publishedAt = Date.parse("2026-12-12T16:28:20.479+09:00");
    expect(effectiveLegalVersion(document, publishedAt - 1)).toBe("1.1.1");
    expect(isPublishedLegalVersion(document, "1.1.2", publishedAt - 1)).toBe(false);
    expect(effectiveLegalVersion(document, publishedAt)).toBe("1.1.2");
    expect(isPublishedLegalVersion(document, "1.1.2", publishedAt)).toBe(true);
    expect(legalVersionPeriods(document, publishedAt)[0]).toMatchObject({
      version: "1.1.2",
      period: "2026년 12월 12일 16:28:20.479 (한국시간)부터",
      isCurrent: true,
    });
    expect(legalVersionPeriods(document, publishedAt)[1]).toMatchObject({
      version: "1.1.1",
      period: expect.stringContaining("2026년 12월 12일 16:28:20.479 (한국시간) 직전까지"),
      isCurrent: false,
    });
  });

  it("공개한 예정판은 실제 시행 전까지 현재 판을 바꾸지 않는다", () => {
    const current = doc("refund-policy");
    if (!current?.effectiveDate) throw new Error("Missing current terms date");
    const next = {
      ...current,
      version: "1.2",
      effectiveDate: "2026년 12월 18일",
      publishedAt: "2026-12-17T09:30:00+09:00",
      effectiveAt: "2026-12-18T10:30:00+09:00",
      previous: {
        version: current.version,
        body: current.body,
        effectiveDate: current.effectiveDate,
      },
    };
    const publication = Date.parse(next.publishedAt);
    const activation = Date.parse(next.effectiveAt);

    expect(isPublishedLegalVersion(next, "1.2", publication - 1)).toBe(false);
    expect(legalVersionPeriods(next, publication - 1)[0]?.version).toBe("1.1");
    expect(isPublishedLegalVersion(next, "1.2", publication)).toBe(true);
    expect(effectiveLegalVersion(next, activation - 1)).toBe("1.1");
    expect(legalVersionPeriods(next, publication)[0]).toMatchObject({
      version: "1.2",
      isUpcoming: true,
      isCurrent: false,
    });
    expect(effectiveLegalVersion(next, activation)).toBe("1.2");
    expect(legalVersionPeriods(next, activation)[0]).toMatchObject({
      version: "1.2",
      isUpcoming: false,
      isCurrent: true,
    });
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

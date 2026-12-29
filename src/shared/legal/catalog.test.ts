import { describe, expect, it } from "vitest";
import {
  LEGAL_TERMS_CATALOG,
  hasLegalCatalogVersion,
  isKnownLegalTermsCode,
  legalCatalogTitle,
} from "./catalog";
import { LEGAL_DOCUMENTS, findCatalogLegalDocument, legalPreviousVersions } from "./registry";

describe("약관 본문 없는 목록(catalog)", () => {
  it("registry의 약관 종류·제목·버전과 같다", () => {
    const fromRegistry = Object.fromEntries(
      LEGAL_DOCUMENTS.filter((document) => document.termsCode !== undefined).map((document) => [
        document.termsCode,
        {
          title: document.title,
          versions: [
            document.version,
            ...(document.formerLabels ?? []).map((v) => v.version),
            ...legalPreviousVersions(document).map((v) => v.version),
          ],
        },
      ]),
    );
    expect(LEGAL_TERMS_CATALOG).toEqual(fromRegistry);
  });

  it("본문이 있는 버전만 있다고 답하고 registry의 조회와 일치한다", () => {
    for (const [code, entry] of Object.entries(LEGAL_TERMS_CATALOG)) {
      for (const version of entry.versions) {
        expect(hasLegalCatalogVersion(code, version)).toBe(true);
        expect(findCatalogLegalDocument(code, version)).toBeDefined();
      }
      expect(hasLegalCatalogVersion(code, "9.9")).toBe(false);
      expect(findCatalogLegalDocument(code, "9.9")).toBeUndefined();
    }
    expect(hasLegalCatalogVersion("UNKNOWN", "1.0")).toBe(false);
  });

  it.each(["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"])(
    "서버가 준 코드가 객체의 상속 키(%s)여도 등록된 약관으로 읽지 않고 오류 없이 답한다",
    (code) => {
      expect(isKnownLegalTermsCode(code)).toBe(false);
      expect(legalCatalogTitle(code)).toBeUndefined();
      expect(() => hasLegalCatalogVersion(code, "1.0")).not.toThrow();
      expect(hasLegalCatalogVersion(code, "1.0")).toBe(false);
    },
  );
});

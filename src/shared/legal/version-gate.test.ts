import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findLegalDocument, LEGAL_DOCUMENTS } from "./registry";
import { legalVersionGate } from "./version-gate";

function gate(url: string) {
  const parsed = new URL(url, "https://app.sairo.agency");
  return legalVersionGate(parsed.pathname, parsed.searchParams);
}

describe("약관 버전 주소 판정", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-01T00:00:00+09:00"));
  });
  afterEach(() => vi.useRealTimers());

  it.each(LEGAL_DOCUMENTS.map((document) => [document.slug, document.version]))(
    "%s 문서의 현재 버전 %s 주소는 그대로 보여준다",
    (slug, version) => {
      expect(gate(`/legal/${slug}?version=${version}`)).toBe("pass");
    },
  );

  it("직전 시행 버전 주소는 그대로 보여준다", () => {
    expect(gate("/legal/terms?version=1.0")).toBe("pass");
    expect(gate("/legal/previous/terms/1.0")).toBe("pass");
    expect(gate("/legal/previous/terms/1.1")).toBe("pass");
    expect(gate("/legal/policies/TERMS/1.0")).toBe("pass");
    expect(gate("/legal/policies/terms/1.1")).toBe("pass");
  });

  it("처리방침은 현재 1.2와 정정본 1.1.3 및 이전 판의 주소를 보존한다", () => {
    for (const version of ["1.2", "1.1.3", "1.1.2", "1.1.1", "1.1", "1.0"]) {
      expect(gate(`/legal/privacy?version=${version}`)).toBe("pass");
      expect(gate(`/legal/policies/PRIVACY/${version}`)).toBe("pass");
    }
    expect(gate("/legal/previous/privacy/1.1")).toBe("pass");
    expect(gate("/legal/previous/privacy/1.0")).toBe("pass");
    expect(gate("/legal/previous/privacy/1.1.1")).toBe("pass");
    expect(gate("/legal/previous/privacy/1.1.2")).toBe("pass");
    expect(gate("/legal/previous/privacy/1.1.3")).toBe("pass");
    // 현재 판은 이전 판 주소로 열리지 않고 약관 목록으로 돌아간다.
    expect(gate("/legal/previous/privacy/1.2")).toBe("to-legal-index");
    expect(gate("/legal/privacy?version=1.3")).toBe("not-found");
  });

  it("서버에 게시한 표기 1.2.1의 주소를 열고 현재 판이므로 이전 판 주소로는 열지 않는다", () => {
    expect(gate("/legal/privacy?version=1.2.1")).toBe("pass");
    expect(gate("/legal/policies/PRIVACY/1.2.1")).toBe("pass");
    expect(gate("/legal/previous/privacy/1.2.1")).toBe("to-legal-index");
    expect(gate("/legal/privacy?version=1.2.2")).toBe("not-found");
  });

  it("버전을 지정하지 않은 약관 주소와 약관 외 주소는 판정하지 않는다", () => {
    expect(gate("/legal/terms")).toBe("pass");
    expect(gate("/legal")).toBe("pass");
    expect(gate("/pricing?version=9.9")).toBe("pass");
    expect(gate("/legal/unknown-slug?version=9.9")).toBe("pass");
  });

  it.each([
    "/legal/terms?version=9.9",
    "/legal/terms?version=",
    "/legal/privacy?version=1.0&version=1.1",
    "/legal/policies/TERMS/9.9",
    "/legal/policies/UNKNOWN/1.0",
    "/legal/policies/%E0%A4%A/1.0",
  ])("게시하지 않은 버전 주소 %s 는 404로 보낸다", (url) => {
    expect(gate(url)).toBe("not-found");
  });

  it("요금 정책 주소는 화면이 요금 안내로 이동시키므로 판정하지 않는다", () => {
    expect(gate("/legal/policies/PRICING/9.9")).toBe("pass");
  });

  it("개정판 1.2 주소는 등록된 게시 시각부터 열린다", () => {
    const publishedAt = Date.parse(findLegalDocument("terms")?.publishedAt ?? "");
    vi.setSystemTime(publishedAt - 1);
    expect(gate("/legal/terms?version=1.2")).toBe("not-found");
    expect(gate("/legal/notices/terms-1-2")).toBe("not-found");
    expect(gate("/legal/terms?version=1.1")).toBe("pass");
    vi.setSystemTime(publishedAt);
    expect(gate("/legal/terms?version=1.2")).toBe("pass");
    expect(gate("/legal/notices/terms-1-2")).toBe("pass");
  });

  it("없는 직전 버전 주소는 약관 목록으로 보낸다", () => {
    expect(gate("/legal/previous/terms/9.9")).toBe("to-legal-index");
    expect(gate("/legal/previous/terms/1.2")).toBe("to-legal-index");
    expect(gate("/legal/previous/unknown/1.0")).toBe("to-legal-index");
  });
});

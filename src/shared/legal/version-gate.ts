import {
  findLegalDocument,
  findLegalDocumentByPolicyKind,
  findPreviousLegalDocument,
  isPublishedLegalVersion,
} from "./registry";
import type { LegalDocument } from "./registry";

export type LegalVersionGate = "pass" | "not-found" | "to-legal-index";

/** 없는 약관 버전 주소를 고쳐 쓸 곳이다. 어느 화면에도 맞지 않아 404 상태로 응답된다. */
export const UNKNOWN_LEGAL_VERSION_PATH = "/legal/unknown-version";

function isPublishedVersion(document: LegalDocument, version: string): boolean {
  return isPublishedLegalVersion(document, version);
}

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/**
 * 약관 화면은 루트 로딩 화면 때문에 응답 머리를 먼저 보내므로 화면 안에서 404나 이동을 정하면 상태 코드가 200으로 나간다.
 * 게시하지 않은 버전 주소는 요청 단계에서 가려 404와 이동이 제 상태 코드로 나가게 한다. 판정 기준은 각 화면과 같다.
 */
export function legalVersionGate(
  pathname: string,
  searchParams: URLSearchParams,
): LegalVersionGate {
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] !== "legal") return "pass";

  if (pathname === "/legal/notices/terms-1-2") {
    const terms = findLegalDocument("terms");
    return terms && isPublishedVersion(terms, "1.2") ? "pass" : "not-found";
  }

  if (segments.length === 2) {
    const document = findLegalDocument(segments[1] ?? "");
    const versions = searchParams.getAll("version");
    if (!document || versions.length === 0) return "pass";
    return versions.length === 1 && isPublishedVersion(document, versions[0] ?? "")
      ? "pass"
      : "not-found";
  }

  if (segments.length === 4 && segments[1] === "previous") {
    const slug = decodeSegment(segments[2] ?? "");
    const version = decodeSegment(segments[3] ?? "");
    if (slug === null || version === null) return "to-legal-index";
    return findPreviousLegalDocument(slug, version) ? "pass" : "to-legal-index";
  }

  if (segments.length === 4 && segments[1] === "policies") {
    const kind = decodeSegment(segments[2] ?? "");
    const version = decodeSegment(segments[3] ?? "");
    if (kind === null || version === null) return "not-found";
    if (kind.toUpperCase() === "PRICING") return "pass";
    const document = findLegalDocumentByPolicyKind(kind);
    return document && isPublishedVersion(document, version) ? "pass" : "not-found";
  }

  return "pass";
}

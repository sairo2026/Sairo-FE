import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "@/app/legal/source/[termsCode]/[version]/route";
import { PRIVACY_BODY_1_2 } from "./documents/privacy-1-2";
import { PROCESSING_OUTSOURCING_BODY } from "./documents/processing-outsourcing";
import { canonicalLegalVersion, findLegalDocument, legalVersionPeriods } from "./registry";

const source = (termsCode: string, version: string) =>
  GET(new Request(`http://localhost/legal/source/${termsCode}/${version}`), {
    params: Promise.resolve({ termsCode, version }),
  });

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

afterEach(() => vi.useRealTimers());

it("처리방침 1.2 본문은 DOCS 확정본과 바이트가 같다(SHA-256 고정)", () => {
  expect(Buffer.byteLength(PRIVACY_BODY_1_2, "utf8")).toBe(36_587);
  expect(sha256(PRIVACY_BODY_1_2)).toBe(
    "d5f06c1463334e7c619e17b6ca2f90f45dc70b6e86bf65318186599031f4b7fb",
  );
  expect(PRIVACY_BODY_1_2.endsWith("\n")).toBe(true);
  expect(PRIVACY_BODY_1_2.endsWith("\n\n")).toBe(false);
  expect(PRIVACY_BODY_1_2).not.toContain("**");
  expect(PRIVACY_BODY_1_2).not.toContain("\r");
  expect(PRIVACY_BODY_1_2).not.toContain("[청구서 확인 후 확정]");
});

it("처리위탁 안내 1.1·수탁사 목록 1.1 합본은 DOCS 확정본과 바이트가 같다(SHA-256 고정)", () => {
  expect(Buffer.byteLength(PROCESSING_OUTSOURCING_BODY, "utf8")).toBe(16_161);
  expect(sha256(PROCESSING_OUTSOURCING_BODY)).toBe(
    "4b7ef495ddd97e7bac449befd22838c269afdadeaa8f73294b8c2c2afe864f83",
  );
});

it("처리위탁 안내 1.1·수탁사 목록 1.1 합본은 비지원 서식과 미확정 표기를 담지 않는다", () => {
  expect(PROCESSING_OUTSOURCING_BODY).not.toContain("**");
  expect(PROCESSING_OUTSOURCING_BODY).not.toContain("\r");
  expect(PROCESSING_OUTSOURCING_BODY).not.toContain("[청구서 확인 후 확정]");
  expect(PROCESSING_OUTSOURCING_BODY).toContain("수탁사 목록");
});

it("1.2 게시 시각은 서버 등록값(2026-12-22 00:00 KST)과 같고 시행일 표시도 같은 날이다", () => {
  const privacy = findLegalDocument("privacy");
  const outsourcing = findLegalDocument("processing-outsourcing");
  for (const document of [privacy, outsourcing]) {
    expect(Date.parse(document?.publishedAt ?? "")).toBe(Date.parse("2026-12-21T15:00:00Z"));
    expect(document?.effectiveAt).toBe(document?.publishedAt);
    expect(document?.effectiveDate).toBe("2026년 12월 22일");
  }
});

it("게시 시각 전에는 1.2를 열지 않고 1.1.3을 시행 본문으로 두며 게시부터 1.2를 원문으로 제공한다", async () => {
  const privacy = findLegalDocument("privacy");
  if (!privacy?.publishedAt) throw new Error("Privacy 1.2 publication time is missing");
  const publication = Date.parse(privacy.publishedAt);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(publication - 1);
  expect((await source("PRIVACY", "1.2")).status).toBe(404);
  expect(legalVersionPeriods(privacy, publication - 1)[0]).toMatchObject({
    version: "1.1.3",
    isCurrent: true,
  });
  vi.setSystemTime(publication);
  const response = await source("PRIVACY", "1.2");
  expect(response.status).toBe(200);
  expect(sha256(await response.text())).toBe(sha256(PRIVACY_BODY_1_2));
  expect(legalVersionPeriods(privacy, publication)[0]).toMatchObject({
    version: "1.2.1",
    isCurrent: true,
  });
});

it("서버 카탈로그 표기 1.2.1은 1.2와 같은 원문 바이트를 제공하고 구 1.2 주소도 같은 본문을 연다", async () => {
  const privacy = findLegalDocument("privacy");
  if (!privacy?.publishedAt) throw new Error("Privacy publication time is missing");
  const publication = Date.parse(privacy.publishedAt);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(publication - 1);
  expect((await source("PRIVACY", "1.2.1")).status).toBe(404);
  vi.setSystemTime(publication);
  for (const version of ["1.2.1", "1.2"]) {
    const response = await source("PRIVACY", version);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(sha256(text)).toBe("d5f06c1463334e7c619e17b6ca2f90f45dc70b6e86bf65318186599031f4b7fb");
    expect(text).toBe(PRIVACY_BODY_1_2);
  }
  expect(privacy.version).toBe("1.2.1");
  expect(canonicalLegalVersion("privacy", "1.2")).toBe("1.2.1");
  expect(canonicalLegalVersion("privacy", "1.1.3")).toBe("1.1.3");
  expect(canonicalLegalVersion("terms", "1.2")).toBe("1.2");
});

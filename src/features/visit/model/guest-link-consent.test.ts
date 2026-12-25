import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  GUEST_LINK_CONSENT_APPROVER_1_0,
  GUEST_LINK_CONSENT_APPROVER_1_0_SHA256,
  GUEST_LINK_CONSENT_CUSTOMER_1_0,
  GUEST_LINK_CONSENT_CUSTOMER_1_0_SHA256,
} from "@/shared/legal/documents/notices";
import { buildMockGuestLinkConsent } from "@/mocks/guest-link-consent-fixture";
import { buildConsentView, privacyConsentFields } from "./guest-link-consent";

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** BE 카탈로그(V124)에 등록된 content_hash. FE 게시 원문이 이 값과 한 글자도 다르면 약관 해시 점검이 MISMATCH다. */
const BE_CUSTOMER_HASH = "edcee8229218fa31a5ec467e25221fcc3788e0273d04d5d0b30cb0a30336d734";
const BE_APPROVER_HASH = "70aa3fecc09f3284aecdc51d9a13843d91624a092449f72158b44044ea782f74";

describe("필수 동의 원문 해시", () => {
  it("FE 게시 원문의 SHA-256은 서버 카탈로그 해시와 같다", () => {
    expect(sha256(GUEST_LINK_CONSENT_CUSTOMER_1_0)).toBe(BE_CUSTOMER_HASH);
    expect(sha256(GUEST_LINK_CONSENT_APPROVER_1_0)).toBe(BE_APPROVER_HASH);
    expect(GUEST_LINK_CONSENT_CUSTOMER_1_0_SHA256).toBe(BE_CUSTOMER_HASH);
    expect(GUEST_LINK_CONSENT_APPROVER_1_0_SHA256).toBe(BE_APPROVER_HASH);
  });

  it("원문은 LF 줄바꿈이고 끝에 줄바꿈이 없다", () => {
    for (const source of [GUEST_LINK_CONSENT_CUSTOMER_1_0, GUEST_LINK_CONSENT_APPROVER_1_0]) {
      expect(source).not.toContain("\r");
      expect(source.endsWith("\n")).toBe(false);
      expect(source.split("\n")).toHaveLength(6);
    }
  });
});

describe("동의 문구 대조", () => {
  it("고객 응답은 서버가 채운 문구를 그대로 보여 준다", () => {
    const view = buildConsentView("customer", buildMockGuestLinkConsent("customer"));
    expect(view.ok).toBe(true);
    if (!view.ok) return;
    expect(view.copyVersion).toBe("1.0");
    expect(view.items.find((item) => item.code === "RETENTION")?.text).toBe(
      "이 링크의 사용 기한이 끝나거나 링크가 폐기된 날부터 90일이 지나면 삭제합니다.",
    );
    expect(view.items.find((item) => item.code === "CONTROLLER")?.text).toContain(
      "새봄공인중개사사무소",
    );
  });

  it("승인자 사무소명 값이 없으면 DOCS 확정 대체 표현 '이 링크를 보낸 사무소'로 채운다", () => {
    const view = buildConsentView("approver", buildMockGuestLinkConsent("approver"));
    expect(view.ok).toBe(true);
    if (!view.ok) return;
    const joined = view.items.map((item) => item.text).join("\n");
    expect(joined).toContain("이 링크를 보낸 사무소");
    expect(joined).not.toContain("방문을 조율하는 사무소");
    expect(joined).not.toMatch(/\{[^}]+\}/);
  });

  it("승인자 응답의 남은 사무소명 변수는 FE가 채운다(연락처 변수는 문구에서 빠졌다)", () => {
    const view = buildConsentView("approver", buildMockGuestLinkConsent("approver"), {
      officeName: "정릉부동산, 새봄공인중개사사무소",
      officeContactPhone: null,
    });
    expect(view.ok).toBe(true);
    if (!view.ok) return;
    const joined = view.items.map((item) => item.text).join("\n");
    expect(joined).toContain("정릉부동산, 새봄공인중개사사무소이 관리하며");
    expect(joined).toContain("이 경우 링크를 보내 준 사무소에 문의해 주세요.");
    expect(joined).not.toMatch(/\{[^}]+\}/);
  });

  it("해시가 다르면 대조 실패다", () => {
    const consent = buildMockGuestLinkConsent("customer", { contentHash: "0".repeat(64) });
    expect(buildConsentView("customer", consent)).toEqual({ ok: false, reason: "MISMATCH" });
  });

  it("원문이 FE 게시 원문과 다르면 대조 실패다", () => {
    const base = buildMockGuestLinkConsent("customer");
    const changed = buildMockGuestLinkConsent("customer", {
      sourceText: `${base.sourceText}!`,
    });
    expect(buildConsentView("customer", changed)).toEqual({ ok: false, reason: "MISMATCH" });
  });

  it("체크 문구나 항목이 원문과 어긋나면 대조 실패다", () => {
    const base = buildMockGuestLinkConsent("customer");
    expect(buildConsentView("customer", { ...base, checkText: `${base.checkText} 추가` }).ok).toBe(
      false,
    );
    const items = base.items.map((item, index) =>
      index === 1 ? { ...item, text: "다른 문구" } : item,
    );
    expect(buildConsentView("customer", { ...base, items }).ok).toBe(false);
    expect(buildConsentView("customer", { ...base, items: base.items.slice(1) }).ok).toBe(false);
  });

  it("목적 코드가 다르거나 대상이 바뀌면 대조 실패다", () => {
    const approver = buildMockGuestLinkConsent("approver");
    expect(buildConsentView("customer", approver).ok).toBe(false);
    expect(
      buildConsentView("approver", { ...approver, purposeCode: "GUEST_LINK_CONSENT_CUSTOMER" }).ok,
    ).toBe(false);
  });

  it("모르는 변수가 남으면 채우지 못해 막는다", () => {
    const base = buildMockGuestLinkConsent("customer");
    const items = base.items.map((item) =>
      item.code === "RETENTION"
        ? {
            ...item,
            text: "이 링크의 사용 기한이 끝나거나 링크가 폐기된 날부터 {알 수 없음}일이 지나면 삭제합니다.",
          }
        : item,
    );
    // 원문 줄 모양({보관 일수}일 자리)과는 맞지만 값이 자리 표시 그대로라 화면에 낼 수 없다.
    expect(buildConsentView("customer", { ...base, items })).toEqual({
      ok: false,
      reason: "UNRESOLVED",
    });
  });
});

describe("제출 본문 필드", () => {
  it("동의 문구 버전과 accepted만 보낸다", () => {
    const view = buildConsentView("customer", buildMockGuestLinkConsent("customer"));
    expect(privacyConsentFields(view)).toEqual({
      privacyConsent: { copyVersion: "1.0", accepted: true },
    });
  });

  it("동의 객체가 없거나 대조에 실패하면 필드를 만들지 않는다", () => {
    expect(privacyConsentFields(null)).toEqual({});
    expect(privacyConsentFields({ ok: false, reason: "MISMATCH" })).toEqual({});
  });
});

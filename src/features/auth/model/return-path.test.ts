// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  RETURN_PATH_TTL_MS,
  consumeReturnPath,
  sanitizeReturnPath,
  saveReturnPath,
} from "./return-path";

const PRINCIPAL = { userId: 7, officeId: 12 };

beforeEach(() => window.sessionStorage.clear());
afterEach(() => window.sessionStorage.clear());

describe("로그인 복귀 경로 검증", () => {
  it("사이로 안의 회원 업무 화면 경로만 허용하고 쿼리·해시는 버린다", () => {
    expect(sanitizeReturnPath("/customers/12")).toBe("/customers/12");
    expect(sanitizeReturnPath("/customers/12?token=secret#frag")).toBe("/customers/12");
    expect(sanitizeReturnPath("/home")).toBe("/home");
  });

  it("인증 확인·외부 서비스 복귀·결제 카드 하위 경로는 허용 영역 아래에 있어도 거부한다", () => {
    for (const path of [
      "/settings/contact/verify-email",
      "/settings/login-methods/verify-email",
      "/settings/login-methods/kakao-callback",
      "/billing/card",
      "/billing/card/result",
      "/billing/card/anything",
      "/import/scan",
      "/settings/unknown",
      "/customers//12",
    ]) {
      expect(sanitizeReturnPath(path)).toBeNull();
    }
    // 정확히 허용한 설정 화면과 상세·하위 업무 화면은 허용한다.
    for (const path of [
      "/settings",
      "/settings/contact",
      "/settings/login-methods",
      "/billing/invoices/5",
      "/contracts/7/documents",
      "/properties/3/access-approvals/9/grants",
      "/customers/12/",
    ]) {
      expect(sanitizeReturnPath(path)).not.toBeNull();
    }
    expect(sanitizeReturnPath("/customers/12/")).toBe("/customers/12");
  });

  it("외부 주소·스킴·역슬래시·제어문자·프로토콜 상대 주소는 거부한다", () => {
    for (const bad of [
      "https://evil.example/home",
      "//evil.example/home",
      "/\\evil.example",
      "javascript:alert(1)",
      "/home\r\nSet-Cookie: x=1",
      "customers/1",
      "",
    ]) {
      expect(sanitizeReturnPath(bad)).toBeNull();
    }
    expect(sanitizeReturnPath(null)).toBeNull();
    expect(sanitizeReturnPath(undefined)).toBeNull();
  });

  it("길이 상한을 넘으면 거부한다", () => {
    expect(sanitizeReturnPath(`/customers/${"1".repeat(300)}`)).toBeNull();
  });

  it("링크 토큰 화면과 로그인·가입·인증 화면은 복귀 경로로 저장하지 않는다", () => {
    for (const path of [
      "/approver/one-time-token",
      "/visit-responses/one-time-token",
      "/unsubscribe/abc",
      "/password/reset",
      "/login",
      "/login/email",
      "/signup/email",
      "/reconsent",
      "/office/start",
      "/ops/login",
      "/legal/terms",
    ]) {
      expect(sanitizeReturnPath(path)).toBeNull();
    }
  });
});

describe("로그인 복귀 경로 저장", () => {
  it("저장한 경로는 한 번만 꺼내고 바로 지운다", () => {
    saveReturnPath("/contracts/7", PRINCIPAL);
    expect(consumeReturnPath()).toEqual({ path: "/contracts/7", principal: PRINCIPAL });
    expect(consumeReturnPath()).toBeNull();
  });

  it("세션이 끝난 주체를 모르면 저장하지 않고 이전 값도 지운다", () => {
    saveReturnPath("/contracts/7", PRINCIPAL);
    saveReturnPath("/contracts/8", null);
    expect(window.sessionStorage.getItem("sairo.login.return")).toBeNull();
  });

  it("저장소에는 경로와 사용자·사무소 번호만 남고 개인정보는 없다", () => {
    saveReturnPath("/contracts/7", PRINCIPAL);
    const stored = JSON.parse(window.sessionStorage.getItem("sairo.login.return") ?? "{}");
    expect(Object.keys(stored).sort()).toEqual(["officeId", "path", "savedAt", "userId"]);
  });

  it("주체 정보가 없는 옛 형식 값은 쓰지 않고 지운다", () => {
    window.sessionStorage.setItem(
      "sairo.login.return",
      JSON.stringify({ path: "/home", savedAt: new Date().getTime() }),
    );
    expect(consumeReturnPath()).toBeNull();
    expect(window.sessionStorage.getItem("sairo.login.return")).toBeNull();
  });

  it("허용되지 않는 경로를 저장하려 하면 이전 값도 지운다", () => {
    saveReturnPath("/contracts/7", PRINCIPAL);
    saveReturnPath("/approver/token", PRINCIPAL);
    expect(consumeReturnPath()).toBeNull();
  });

  it("쿼리의 값은 저장소에 남지 않는다", () => {
    saveReturnPath("/customers/12?phone=01012345678#x", PRINCIPAL);
    const raw = window.sessionStorage.getItem("sairo.login.return") ?? "";
    expect(raw).not.toContain("01012345678");
    expect(raw).not.toContain("?");
  });

  it("정해진 시간이 지났거나 손상된 값은 쓰지 않고 지운다", () => {
    saveReturnPath("/home", PRINCIPAL);
    expect(consumeReturnPath(new Date().getTime() + RETURN_PATH_TTL_MS + 1000)).toBeNull();
    window.sessionStorage.setItem("sairo.login.return", "{broken");
    expect(consumeReturnPath()).toBeNull();
    expect(window.sessionStorage.getItem("sairo.login.return")).toBeNull();
    window.sessionStorage.setItem(
      "sairo.login.return",
      JSON.stringify({
        path: "https://evil.example",
        savedAt: new Date().getTime(),
        userId: 7,
        officeId: 12,
      }),
    );
    expect(consumeReturnPath()).toBeNull();
  });
});

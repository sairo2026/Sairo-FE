// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, ApiNetworkError } from "@/shared/api/client";
import { describeAuthError, formatWait } from "@/shared/lib/api-messages";
import { landingPathFor, safeNextPath } from "./landing";
import { passwordStrength, validatePasswordInput } from "./password-policy";
import {
  clearSignupDraft,
  loadPendingContactEmail,
  loadSignupDraft,
  resetSignupDraftMemory,
  saveSignupDraft,
  savePendingContactEmail,
  SIGNUP_DRAFT_TTL_MS,
  usePendingContactEmail,
  useSignupDraft,
} from "./signup-draft";
import { areRequiredTermsAgreed, visibleTerms } from "../components/terms-agreement-section";
import type { TermsCatalogItem } from "../components/terms-agreement-section";

describe("접근 상태별 이동 화면", () => {
  it.each([
    ["ACTIVE", "/home"],
    ["PRE_VERIFICATION", "/office/start"],
    ["OFFICE_UNDER_REVIEW", "/office/review"],
    ["VERIFIED_UNPAID", "/billing"],
    ["PAYMENT_OVERDUE", "/billing"],
    ["AUTH_REVOKED", "/office/verification"],
    ["REMOVED", "/removed"],
    ["RETURN_EXPIRED", "/return"],
  ])("%s는 %s로 보낸다", (accessCondition, path) => {
    expect(landingPathFor({ accessCondition })).toBe(path);
  });

  it("대기 중인 요청이 있으면 선택 화면을 거치지 않고 상태 화면으로 보낸다", () => {
    expect(landingPathFor({ accessCondition: "PRE_VERIFICATION", pendingMembershipId: 3 })).toBe(
      "/office/membership",
    );
    expect(landingPathFor({ accessCondition: "PRE_VERIFICATION", pendingRegistrationId: 4 })).toBe(
      "/office/review",
    );
    expect(
      landingPathFor({
        accessCondition: "PRE_VERIFICATION",
        pendingRegistrationId: null,
        pendingMembershipId: null,
      }),
    ).toBe("/office/start");
  });

  it("결제 전에는 대표만 결제 화면으로 보내고 직원은 안내 화면으로 보낸다", () => {
    expect(landingPathFor({ accessCondition: "VERIFIED_UNPAID", role: "OWNER" })).toBe("/billing");
    expect(landingPathFor({ accessCondition: "VERIFIED_UNPAID", role: "AGENT" })).toBe("/access");
    expect(landingPathFor({ accessCondition: "VERIFIED_UNPAID", role: "DEPUTY" })).toBe("/access");
  });

  it("미납 읽기 전용에서는 대표만 결제 화면으로 보내고 직원은 홈으로 보낸다", () => {
    expect(landingPathFor({ accessCondition: "PAYMENT_OVERDUE", role: "OWNER" })).toBe("/billing");
    expect(landingPathFor({ accessCondition: "PAYMENT_OVERDUE", role: "AGENT" })).toBe("/home");
  });

  it("활성 상태는 역할과 관계없이 홈으로 보내 카카오 로그인과 도착 경로가 같다", () => {
    expect(landingPathFor({ accessCondition: "ACTIVE", role: "OWNER" })).toBe("/home");
    expect(landingPathFor({ accessCondition: "ACTIVE", role: "AGENT" })).toBe("/home");
  });
});

describe("돌아갈 주소", () => {
  it("같은 사이트 안의 경로만 허용한다", () => {
    expect(safeNextPath("/properties?page=2")).toBe("/properties?page=2");
    expect(safeNextPath("//evil.example")).toBeNull();
    expect(safeNextPath("https://evil.example")).toBeNull();
    expect(safeNextPath("/\\evil")).toBeNull();
    expect(safeNextPath("/login")).toBeNull();
    expect(safeNextPath("/signup/email")).toBeNull();
    expect(safeNextPath(undefined)).toBeNull();
    expect(safeNextPath("")).toBeNull();
  });
});

describe("비밀번호 규칙", () => {
  it("코드 포인트 기준 8자 이상 12자 이하를 허용하고 공백을 거절한다", () => {
    expect(validatePasswordInput("")).toBe("비밀번호를 입력해 주세요.");
    expect(validatePasswordInput("        ")).toBe("비밀번호를 입력해 주세요.");
    expect(validatePasswordInput("a".repeat(7))).toBe("8~12자 이내로 설정해 주세요.");
    expect(validatePasswordInput("a".repeat(13))).toBe("8~12자 이내로 설정해 주세요.");
    expect(validatePasswordInput("ab cd ef1")).toBe("비밀번호에 공백을 사용할 수 없습니다.");
    expect(validatePasswordInput("Abcd1234\u00a0")).toBe("비밀번호에 공백을 사용할 수 없습니다.");
    expect(validatePasswordInput("Abcd1234\uFEFF")).toBe("비밀번호에 공백을 사용할 수 없습니다.");
    expect(validatePasswordInput("Abcd1234\u001C")).toBe("비밀번호에 공백을 사용할 수 없습니다.");
    expect(validatePasswordInput("\u001C".repeat(8))).toBe("비밀번호를 입력해 주세요.");
    expect(validatePasswordInput("가나다라마바사아")).toBeNull();
    expect(validatePasswordInput("😀".repeat(8))).toBeNull();
    expect(validatePasswordInput("😀".repeat(13))).toBe("8~12자 이내로 설정해 주세요.");
  });

  it("흔한 비밀번호는 거부한다", () => {
    expect(validatePasswordInput("12345678")).toContain("안전성이 낮은");
    expect(validatePasswordInput("PASSWORD1")).toContain("안전성이 낮은");
  });

  it("강도를 세 단계로 나눈다", () => {
    expect(passwordStrength("abc")).toBe("weak");
    expect(passwordStrength("abcdefgh")).toBe("weak");
    expect(passwordStrength("abcd1234")).toBe("fair");
    expect(passwordStrength("Abcd1234!x")).toBe("strong");
  });
});

describe("오류 문구", () => {
  it("대기 시간을 분과 초로 보여준다", () => {
    expect(formatWait(45)).toBe("45초");
    expect(formatWait(120)).toBe("2분");
    expect(formatWait(90)).toBe("1분 30초");
    expect(formatWait(0.2)).toBe("1초");
  });

  it("코드로 문구를 고르고 서버 메시지는 그대로 보이지 않는다", () => {
    const conflict = new ApiError(409, { code: "EMAIL_ALREADY_REGISTERED", message: "서버 문구" });
    expect(describeAuthError(conflict, "기본")).toBe("이미 가입된 이메일입니다.");
    const unknown = new ApiError(400, { code: "OTHER", message: "서버 문구" });
    expect(describeAuthError(unknown, "기본")).toBe("기본");
    expect(describeAuthError(new Error("x"), "기본")).toBe("기본");
  });

  it("429는 응답이 알려준 대기 시간을 쓰고 없으면 일반 문구를 쓴다", () => {
    const limited = new ApiError(429, {
      code: "RATE_LIMITED",
      message: "m",
      retryAfterSeconds: 61,
    });
    expect(describeAuthError(limited, "기본")).toContain("1분 1초");
    const noWait = new ApiError(429, { code: "RATE_LIMITED", message: "m" });
    expect(describeAuthError(noWait, "기본")).toContain("잠시 뒤에");
  });

  it("서버 오류와 연결 실패를 구분한다", () => {
    expect(describeAuthError(new ApiError(503, { code: "X", message: "m" }), "기본")).toContain(
      "서비스가 일시적으로 응답하지 못하고 있습니다",
    );
    expect(describeAuthError(new ApiNetworkError("offline"), "기본")).toContain("인터넷 연결");
    expect(describeAuthError(new ApiNetworkError("timeout"), "기본")).toContain(
      "이미 처리되었을 수 있으니",
    );
  });
});

describe("약관 선택", () => {
  const items: TermsCatalogItem[] = [
    item("MARKETING", false),
    item("PRIVACY", true),
    item("TOS", true),
  ];

  function item(termsCode: string, required: boolean): TermsCatalogItem {
    return {
      termsCode,
      version: "1.0",
      required,
      title: termsCode,
      documentUrl: "/x",
      category: "C",
      reconsentRequired: false,
      changeSummary: null,
    };
  }

  it("필수 항목을 앞에 두고 이메일이 없으면 마케팅을 숨긴다", () => {
    expect(visibleTerms([...items], true).map((i) => i.termsCode)).toEqual([
      "TOS",
      "PRIVACY",
      "MARKETING",
    ]);
    expect(visibleTerms([...items], false).map((i) => i.termsCode)).toEqual(["TOS", "PRIVACY"]);
  });

  it("필수 항목이 모두 체크돼야 통과한다", () => {
    expect(areRequiredTermsAgreed(items, { PRIVACY: true, TOS: true })).toBe(true);
    expect(areRequiredTermsAgreed(items, { PRIVACY: true })).toBe(false);
  });
});

/** setup.ts가 대체한 localStorage 인스턴스의 프로토타입(전역 Storage.prototype과 다를 수 있다). */
function storagePrototype(): Storage {
  return Object.getPrototypeOf(window.localStorage) as Storage;
}

describe("가입 입력 보관", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetSignupDraftMemory();
  });

  it("이름과 이메일과 번호만 보관하고 지울 수 있다", () => {
    saveSignupDraft({ name: "김중개", email: "a@b.co", phone: "010-1234-5678" });
    expect(loadSignupDraft()).toEqual({ name: "김중개", email: "a@b.co", phone: "010-1234-5678" });
    clearSignupDraft();
    expect(loadSignupDraft()).toEqual({ name: "", email: "", phone: "" });
  });

  it("가입 입력을 localStorage·sessionStorage에 쓰지 않고 메모리에만 둔다", () => {
    const setItem = vi.spyOn(storagePrototype(), "setItem");
    try {
      saveSignupDraft({ name: "김중개", email: "a@b.co", phone: "010-1234-5678" });
      savePendingContactEmail("next@example.com");
      expect(setItem).not.toHaveBeenCalled();
      expect(window.localStorage.length).toBe(0);
      expect(window.sessionStorage.length).toBe(0);
      expect(loadSignupDraft().name).toBe("김중개");
      expect(loadPendingContactEmail()).toBe("next@example.com");
    } finally {
      setItem.mockRestore();
    }
  });

  it("같은 탭에서 화면을 다시 열면 입력이 복원되고 새로고침한 것처럼 비우면 비어 있다", () => {
    const stored = { name: "김중개", email: "a@b.co", phone: "010-1234-5678" };
    saveSignupDraft(stored);
    const first = renderHook(() => useSignupDraft());
    expect(first.result.current).toEqual(stored);
    first.unmount();
    const second = renderHook(() => useSignupDraft());
    expect(second.result.current).toEqual(stored);
    second.unmount();
    resetSignupDraftMemory();
    const afterReload = renderHook(() => useSignupDraft());
    expect(afterReload.result.current).toEqual({ name: "", email: "", phone: "" });
    afterReload.unmount();
  });

  it("보관 시간이 지난 가입 입력은 같은 탭에서도 읽지 않고 지운다", () => {
    const stored = { name: "김중개", email: "a@b.co", phone: "010-1234-5678" };
    const now = new Date().getTime();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    try {
      saveSignupDraft(stored);
      vi.setSystemTime(now + SIGNUP_DRAFT_TTL_MS - 1);
      expect(loadSignupDraft()).toEqual(stored);
      vi.setSystemTime(now + SIGNUP_DRAFT_TTL_MS);
      expect(loadSignupDraft()).toEqual({ name: "", email: "", phone: "" });
      vi.setSystemTime(now + SIGNUP_DRAFT_TTL_MS + 1000);
      expect(loadSignupDraft()).toEqual({ name: "", email: "", phone: "" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("같은 탭에서 읽어 둔 초안도 시간이 지난 뒤 훅으로 다시 읽으면 복원하지 않는다", () => {
    const stored = { name: "김중개", email: "a@b.co", phone: "010-1234-5678" };
    const savedAt = new Date().getTime();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(savedAt);
    try {
      saveSignupDraft(stored);
      const first = renderHook(() => useSignupDraft());
      expect(first.result.current).toEqual(stored);
      first.unmount();
      vi.setSystemTime(savedAt + SIGNUP_DRAFT_TTL_MS + 1000);
      const second = renderHook(() => useSignupDraft());
      expect(second.result.current).toEqual({ name: "", email: "", phone: "" });
      second.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("예전 버전이 localStorage에 남긴 가입 입력과 새 이메일은 처음 읽을 때 한 번 지운다", () => {
    window.localStorage.setItem(
      "sairo.signup.draft",
      JSON.stringify({
        name: "김중개",
        email: "a@b.co",
        phone: "010-1234-5678",
        savedAt: new Date().getTime(),
      }),
    );
    window.localStorage.setItem("sairo.contact.pendingEmail", "next@example.com");
    window.localStorage.setItem("sairo.other", "keep");
    resetSignupDraftMemory();
    expect(loadSignupDraft()).toEqual({ name: "", email: "", phone: "" });
    expect(window.localStorage.getItem("sairo.signup.draft")).toBeNull();
    expect(window.localStorage.getItem("sairo.contact.pendingEmail")).toBeNull();
    expect(window.localStorage.getItem("sairo.other")).toBe("keep");
  });

  it("훅을 처음 마운트할 때도 예전 값을 지우고 옛 값을 복원하지 않는다", () => {
    window.localStorage.setItem(
      "sairo.signup.draft",
      JSON.stringify({ name: "김중개", email: "a@b.co", phone: "", savedAt: new Date().getTime() }),
    );
    window.localStorage.setItem("sairo.contact.pendingEmail", "next@example.com");
    resetSignupDraftMemory();
    const draft = renderHook(() => useSignupDraft());
    const pending = renderHook(() => usePendingContactEmail());
    expect(draft.result.current).toEqual({ name: "", email: "", phone: "" });
    expect(pending.result.current).toBe("");
    expect(window.localStorage.getItem("sairo.signup.draft")).toBeNull();
    expect(window.localStorage.getItem("sairo.contact.pendingEmail")).toBeNull();
    draft.unmount();
    pending.unmount();
  });

  it("예전 값 정리는 한 번만 하고 localStorage를 사용할 수 없어도 오류 없이 넘어간다", () => {
    const removeItem = vi.spyOn(storagePrototype(), "removeItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    try {
      resetSignupDraftMemory();
      expect(() => loadSignupDraft()).not.toThrow();
      expect(() => saveSignupDraft({ name: "김", email: "", phone: "" })).not.toThrow();
      expect(removeItem).toHaveBeenCalledTimes(2);
    } finally {
      removeItem.mockRestore();
    }
  });

  it("이메일 변경 중인 새 이메일도 메모리에만 두고 비우면 사라진다", () => {
    expect(loadPendingContactEmail()).toBe("");
    savePendingContactEmail("next@example.com");
    const hook = renderHook(() => usePendingContactEmail());
    expect(hook.result.current).toBe("next@example.com");
    act(() => savePendingContactEmail(""));
    expect(hook.result.current).toBe("");
    expect(loadPendingContactEmail()).toBe("");
    hook.unmount();
  });
});

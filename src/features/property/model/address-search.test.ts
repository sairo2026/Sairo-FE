import { describe, expect, it } from "vitest";
import { ApiContractError, ApiError, ApiNetworkError } from "@/shared/api/api-error";
import {
  checkAddressQuery,
  describeAddressSearchFailure,
  splitAddressHighlights,
} from "./address-search";

function apiError(status: number, extra: { retryAfterSeconds?: number } = {}) {
  return new ApiError(status, { code: "X", message: "서버 내부 사유", ...extra });
}

describe("주소 검색어 확인", () => {
  it("2자 미만은 묻지 않고 100자 초과·허용되지 않는 글자·글자 없는 입력은 따로 알린다", () => {
    expect(checkAddressQuery(" 가 ")).toBe("short");
    expect(checkAddressQuery("한누리대로 1811")).toBe("ok");
    expect(checkAddressQuery("서울 강남구 (역삼동)-1")).toBe("ok");
    expect(checkAddressQuery("가".repeat(101))).toBe("too-long");
    expect(checkAddressQuery("한누리대로, 1811")).toBe("format");
    expect(checkAddressQuery("한누리대로 1811.")).toBe("format");
    expect(checkAddressQuery("1811")).toBe("format");
    expect(checkAddressQuery("12 34")).toBe("format");
  });

  it("전각 문자는 서버처럼 정규화해 판단한다", () => {
    expect(checkAddressQuery("한누리대로 １８１１")).toBe("ok");
  });
});

describe("주소 검색 실패 문구", () => {
  it("400은 입력 형식, 429는 서버가 알려 준 대기 시간을 담는다", () => {
    const format = describeAddressSearchFailure(apiError(400));
    expect(format?.kind).toBe("format");
    expect(format?.retryable).toBe(false);
    const limited = describeAddressSearchFailure(apiError(429, { retryAfterSeconds: 60 }));
    expect(limited).toMatchObject({ kind: "rate-limited", retryAfterSeconds: 60, retryable: true });
    expect(limited?.message).toContain("1분");
    expect(describeAddressSearchFailure(apiError(429))?.message).toContain("잠시 뒤에");
  });

  it("네트워크 실패는 원인별로 나누고 호출자의 취소는 실패로 보지 않는다", () => {
    expect(describeAddressSearchFailure(new ApiNetworkError("aborted"))).toBeNull();
    expect(describeAddressSearchFailure(new ApiNetworkError("timeout"))?.kind).toBe("timeout");
    expect(describeAddressSearchFailure(new ApiNetworkError("offline"))?.kind).toBe("offline");
    expect(describeAddressSearchFailure(new ApiNetworkError("network"))?.kind).toBe("network");
  });

  it("원인을 모르는 실패는 인터넷이나 서버 장애로 단정하지 않는다", () => {
    for (const failure of [
      describeAddressSearchFailure(apiError(500)),
      describeAddressSearchFailure(apiError(503)),
      describeAddressSearchFailure(apiError(404)),
      describeAddressSearchFailure(new ApiContractError("/api/addresses/search", ["x"])),
      describeAddressSearchFailure(new Error("boom")),
    ]) {
      expect(failure?.message).not.toMatch(/인터넷|서버가 (다운|중단)|점검|장애/);
      expect(failure?.message).toContain("직접 입력");
      expect(failure?.message).not.toContain("서버 내부 사유");
    }
    expect(describeAddressSearchFailure(apiError(500))?.kind).toBe("server");
    expect(describeAddressSearchFailure(apiError(403))?.kind).toBe("forbidden");
    expect(describeAddressSearchFailure(apiError(408))?.kind).toBe("timeout");
  });
});

describe("검색어 강조", () => {
  it("검색어와 겹치는 낱말을 조각으로 나누고 마크업으로 해석하지 않는다", () => {
    expect(splitAddressHighlights("서울특별시 강남구 테헤란로 152", "강남 테헤란")).toEqual([
      { text: "서울특별시 ", match: false },
      { text: "강남", match: true },
      { text: "구 ", match: false },
      { text: "테헤란", match: true },
      { text: "로 152", match: false },
    ]);
    expect(splitAddressHighlights("<b>가나</b>", "가나")).toEqual([
      { text: "<b>", match: false },
      { text: "가나", match: true },
      { text: "</b>", match: false },
    ]);
  });

  it("짧은 낱말이나 빈 검색어, 정규식 기호는 안전하게 처리한다", () => {
    expect(splitAddressHighlights("정릉로 77", "7")).toEqual([{ text: "정릉로 77", match: false }]);
    expect(splitAddressHighlights("정릉로 77", "")).toEqual([{ text: "정릉로 77", match: false }]);
    expect(splitAddressHighlights("정릉로 77", "(정릉)")).toEqual([
      { text: "정릉", match: true },
      { text: "로 77", match: false },
    ]);
  });
});

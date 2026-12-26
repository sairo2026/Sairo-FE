import { describe, expect, it } from "vitest";
import { ApiContractError, ApiError, ApiNetworkError } from "@/shared/api/api-error";
import {
  describeWriteOutcomeUnknown,
  isWriteOutcomeUnknown,
  withWriteReference,
} from "./write-outcome";

function apiError(status: number, code: string, traceId?: string) {
  return new ApiError(status, { code, message: "서버 문장", traceId });
}

describe("저장 결과 미확정 판정", () => {
  it("연결 끊김·시간 초과·오프라인·응답 해석 실패·서버 오류는 미확정이다", () => {
    expect(isWriteOutcomeUnknown(new ApiNetworkError("network"))).toBe(true);
    expect(isWriteOutcomeUnknown(new ApiNetworkError("timeout"))).toBe(true);
    expect(isWriteOutcomeUnknown(new ApiNetworkError("offline"))).toBe(true);
    expect(isWriteOutcomeUnknown(new ApiContractError("/api/tasks", ["x"]))).toBe(true);
    expect(isWriteOutcomeUnknown(apiError(408, "TEMPORARY_ERROR"))).toBe(true);
    expect(isWriteOutcomeUnknown(apiError(500, "INTERNAL_ERROR"))).toBe(true);
    expect(isWriteOutcomeUnknown(apiError(502, "X"))).toBe(true);
    expect(isWriteOutcomeUnknown(apiError(503, "SERVICE_UNAVAILABLE"))).toBe(true);
    expect(isWriteOutcomeUnknown(apiError(504, "X"))).toBe(true);
  });

  it("서버가 분명히 거절한 4xx는 미확정이 아니다", () => {
    for (const status of [400, 401, 403, 404, 409, 413, 422, 429]) {
      expect(isWriteOutcomeUnknown(apiError(status, "ANY"))).toBe(false);
    }
  });

  it("API 오류가 아닌 값은 미확정으로 보지 않는다", () => {
    expect(isWriteOutcomeUnknown(new Error("내부"))).toBe(false);
    expect(isWriteOutcomeUnknown(undefined)).toBe(false);
  });
});

describe("저장 결과 미확정 안내", () => {
  it("확인할 곳을 알려 주고 원인을 단정하거나 개발용 문구를 쓰지 않는다", () => {
    const copy = describeWriteOutcomeUnknown("업무 목록", new ApiNetworkError("network"));
    expect(copy).toBe(
      "저장 결과를 확인하지 못했습니다. 같은 내용을 다시 저장하기 전에 업무 목록에서 이미 저장되었는지 먼저 확인해 주세요.",
    );
    expect(copy).not.toMatch(/Failed to fetch|서버에 연결하지 못했습니다|인터넷|점검|장애/);
  });

  it("형식이 맞는 추적 번호만 참조번호로 붙인다", () => {
    const reference = "00000000-0000-4000-8000-000000000004";
    expect(withWriteReference("안내입니다.", apiError(503, "X", reference))).toBe(
      `안내입니다. (오류 참조번호: ${reference})`,
    );
    expect(withWriteReference("안내입니다.", apiError(503, "X", "진단 문구"))).toBe("안내입니다.");
    expect(withWriteReference("안내입니다.", new ApiNetworkError("network"))).toBe("안내입니다.");
  });
});

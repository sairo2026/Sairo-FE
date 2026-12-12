import { describe, expect, it } from "vitest";
import {
  DEFAULT_ALLOWED_TASKS,
  SERVER_ALLOWED_TASK_CODES,
  allowedTaskLabels,
  describeRestrictionDates,
  isRestricted,
} from "./restriction";
import type { SubprocessingStatus } from "../api/subprocessing-consent.api";

const BASE = {
  enabled: true,
  open: true,
  customerEmailGateEnforced: false,
  graceActive: true,
  restricted: true,
  canManage: true,
  copy: { version: "C", status: "INTERNAL_CONFIRMED" },
  purposes: [],
} satisfies SubprocessingStatus;

describe("제한 중에도 쓸 수 있는 업무", () => {
  it("서버 코드가 없으면 기본 안내를 쓴다", () => {
    expect(allowedTaskLabels(undefined)).toBe(DEFAULT_ALLOWED_TASKS);
    expect(allowedTaskLabels([])).toBe(DEFAULT_ALLOWED_TASKS);
    expect(allowedTaskLabels(["UNKNOWN"])).toBe(DEFAULT_ALLOWED_TASKS);
  });

  it("서버 코드는 같은 업무끼리 묶어 한국어로 바꾸고 모르는 코드는 건너뛴다", () => {
    expect(
      allowedTaskLabels([
        "VIEW",
        "PRIVACY_REQUEST",
        "CORRECTION",
        "DELETION",
        "LINK_REVOKE",
        "LINK_REISSUE",
        "NEW_THING",
      ]),
    ).toEqual(["조회", "권리 요청·정정·삭제", "링크 폐기·재발급"]);
  });

  it("서버 허용 코드 전체를 바꾼 결과가 곧 기본 표시 목록이고 서버가 허용하지 않는 연장은 없다", () => {
    expect(allowedTaskLabels(SERVER_ALLOWED_TASK_CODES)).toEqual(DEFAULT_ALLOWED_TASKS);
    expect(DEFAULT_ALLOWED_TASKS).toEqual([
      "조회",
      "자료 내보내기",
      "권리 요청·정정·삭제",
      "링크 폐기·재발급",
      "방문 취소",
      "동의 철회",
      "구독·결제·해지",
      "지원 문의",
      "기존 링크로 받은 고객·승인자 응답",
    ]);
    expect(DEFAULT_ALLOWED_TASKS.join(" ")).not.toContain("연장");
  });

  it("서버 코드 14개는 모두 표시 규칙이 있거나 안내 항목에 없어 일부러 숨기는 코드다", () => {
    const hidden = SERVER_ALLOWED_TASK_CODES.filter(
      (code) => allowedTaskLabels([code]) === DEFAULT_ALLOWED_TASKS,
    );
    expect(hidden).toEqual(["RETURN", "CONSENT_SCREEN"]);
  });
});

describe("제한 여부와 날짜 문장", () => {
  it("서버가 restricted=true로 알려 준 경우에만 제한이다", () => {
    expect(isRestricted(BASE)).toBe(true);
    expect(isRestricted({ ...BASE, restricted: false })).toBe(false);
    expect(isRestricted({ ...BASE, enabled: false })).toBe(false);
    expect(isRestricted(undefined)).toBe(false);
  });

  it("시행일은 서버 값이 있을 때만 쓴다", () => {
    expect(describeRestrictionDates({ ...BASE, effectiveOn: "2026-12-10" })).toEqual([
      "신규 승인 사무소 제한 시행일은 2026-12-10입니다.",
    ]);
    expect(describeRestrictionDates({ ...BASE, effectiveOn: null })).toEqual([]);
  });
});

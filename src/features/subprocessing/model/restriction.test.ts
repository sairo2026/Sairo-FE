import { describe, expect, it } from "vitest";
import {
  DEFAULT_ALLOWED_TASKS,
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

  it("기본 안내는 문서 17의 허용 업무를 모두 담는다", () => {
    expect(DEFAULT_ALLOWED_TASKS).toEqual([
      "조회",
      "자료 내보내기",
      "권리 요청·정정·삭제",
      "링크 폐기·재발급·연장",
      "방문 취소",
      "동의 철회",
      "구독 결제 해지",
      "지원 문의",
      "기존 링크로 받은 고객·승인자 응답",
    ]);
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
      "2026-12-10 이후 승인된 사무소는 필수 동의 전까지 제한됩니다.",
    ]);
    expect(describeRestrictionDates({ ...BASE, effectiveOn: null })).toEqual([]);
  });
});

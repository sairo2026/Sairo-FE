import { describe, expect, it } from "vitest";
import type { ImportPreview } from "../api/wire";
import { needsRecoveryManager } from "./recovery-manager";
import workbook from "./workbook.json";

const old = [
  ...workbook.매물,
  "매물건물명",
  "거래유형",
  "매매가(원)",
  "보증금(원)",
  "월세(원)",
  "담당자",
];
function preview(flag?: boolean, code?: string): ImportPreview {
  return {
    rows: [
      {
        sourceRowNumber: 2,
        sourceValues: {},
        normalizedValues: {},
        duplicateJudgement: "NEW",
        warnings: code
          ? [{ severity: "WARN", field: "propertyManagerName", code, message: "확인" }]
          : [],
      },
    ],
    page: 0,
    size: 1,
    totalElements: 2,
    summary: {
      rowCount: 2,
      duplicateCount: 0,
      newCount: 2,
      warningCount: 1,
      errorRowCount: 0,
      relationMatchCount: 0,
      recoveryManagerRequired: flag,
    },
  };
}
describe("회수본 담당자 확인", () => {
  it("개별 경고는 다른 집계와 모순돼도 대표 확인을 우선한다", () => {
    expect(needsRecoveryManager(preview(false, "RECOVERY_MANAGER_REQUIRED"), [])).toBe(true);
  });
  it("중복 제외나 오류 행만 남은 경우에는 담당자를 요구하지 않는다", () => {
    const excluded = preview(false, "RECOVERY_MANAGER_REQUIRED");
    if (!excluded.rows[0]) throw new Error("중복 행 누락");
    excluded.rows[0].duplicateJudgement = "ALREADY_IMPORTED";
    expect(needsRecoveryManager(excluded, old)).toBe(false);
    const invalid = preview(false, "RECOVERY_MANAGER_REQUIRED");
    if (!invalid.rows[0]) throw new Error("오류 행 누락");
    invalid.rows[0].warnings?.push({
      severity: "ERROR",
      field: "propertyName",
      code: "REQUIRED",
      message: "확인",
    });
    expect(needsRecoveryManager(invalid, old)).toBe(false);
  });
  it("구판에서 모든 경고가 현재 쪽의 중복 행이면 다른 쪽의 선택을 강제하지 않는다", () => {
    const partial = preview(undefined, "RECOVERY_MANAGER_REQUIRED");
    if (!partial.rows[0]) throw new Error("행 누락");
    partial.rows[0].duplicateJudgement = "ALREADY_IMPORTED";
    partial.summary.newCount = 1;
    partial.summary.duplicateCount = 1;
    expect(needsRecoveryManager(partial, old)).toBe(false);
    partial.summary.warningCount = 2;
    expect(needsRecoveryManager(partial, old)).toBe(true);
    partial.summary.newCount = 0;
    expect(needsRecoveryManager(partial, old)).toBe(false);
  });
  it("다른 페이지의 경고도 집계로 확인한다", () => {
    expect(needsRecoveryManager(preview(true), [])).toBe(true);
    expect(needsRecoveryManager(preview(false), old)).toBe(false);
  });
  it("전체 표시가 없는 서버는 화면 밖 경고와 회수본 열 구성을 함께 확인한다", () => {
    expect(needsRecoveryManager(preview(), old)).toBe(true);
    expect(needsRecoveryManager(preview(), ["회수V2매물번호"])).toBe(true);
    expect(needsRecoveryManager(preview(), workbook.매물)).toBe(false);
    const clean = preview();
    clean.summary.warningCount = 0;
    expect(needsRecoveryManager(clean, old)).toBe(false);
  });
});

import { describe, expect, it, vi } from "vitest";
import type { ImportPreview } from "../api/wire";
import { needsRecoveryManager, checkLegacyRecoveryPages } from "./recovery-manager";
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

describe("구판의 회수본 경고 위치 확인", () => {
  function page(index: number, size: number, reason?: string): ImportPreview {
    const basis = preview();
    const row = basis.rows[0];
    if (!row) throw new Error("행 누락");
    return {
      ...basis,
      page: index,
      size,
      totalElements: 201,
      summary: { ...basis.summary, rowCount: 201, newCount: 200, duplicateCount: 1 },
      rows: Array.from({ length: Math.min(size, 201 - index * size) }, (_, n) => {
        const pos = index * size + n;
        const warning = pos === 100 && reason;
        return {
          ...row,
          sourceRowNumber: pos + 2,
          duplicateJudgement: warning && reason === "중복" ? "ALREADY_IMPORTED" : "NEW",
          warnings: warning
            ? [
                {
                  severity: "WARNING",
                  code: "RECOVERY_MANAGER_REQUIRED",
                  field: "propertyManagerName",
                  message: "확인",
                },
                ...(reason === "오류"
                  ? [
                      {
                        severity: "ERROR",
                        code: "REQUIRED",
                        field: "propertyName",
                        message: "확인",
                      },
                    ]
                  : []),
              ]
            : [],
        };
      }),
    };
  }
  it.each(["중복", "오류", "신규"])(
    "화면 밖에만 있는 %s 행의 경고를 확인한 뒤 멈춘다",
    async (reason) => {
      const read = vi.fn(async (i: number, s: number) => page(i, s, reason));
      const target = page(0, 25);
      const checked = await checkLegacyRecoveryPages(target, old, read);
      expect(checked.summary.recoveryManagerRequired).toBe(reason === "신규");
      expect(checked.rows).toBe(target.rows);
      expect(read.mock.calls).toEqual([
        [0, 100],
        [1, 100],
      ]);
    },
  );
  it("신판과 보통 양식에서는 다시 읽지 않는다", async () => {
    const read = vi.fn(async () => page(0, 100));
    for (const flag of [false, true]) await checkLegacyRecoveryPages(preview(flag), old, read);
    await checkLegacyRecoveryPages(page(0, 25), workbook.매물, read);
    expect(read).not.toHaveBeenCalled();
  });
  it("페이지가 바뀌거나 확인이 중단되면 선택 불필요로 넘기지 않는다", async () => {
    const first = page(0, 100);
    await expect(checkLegacyRecoveryPages(first, old, async () => page(0, 100))).rejects.toThrow();
    await expect(
      checkLegacyRecoveryPages(first, old, async () => {
        throw new Error("취소");
      }),
    ).rejects.toThrow("취소");
  });
});

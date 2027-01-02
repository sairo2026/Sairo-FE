import { describe, expect, it } from "vitest";
import type { ImportRow } from "../api/wire";
import { contractEndProblem, contractTermDate, needsContractEnd } from "./contract-end";

function row(values: Record<string, string | null>, change: Partial<ImportRow> = {}): ImportRow {
  return {
    rowNumber: 8,
    outcome: "FAILED",
    issues: [
      {
        code: "CONTRACT_END_DATE_REQUIRED",
        field: "contractEndedDate",
        message: "",
        fix: "",
        correctable: true,
      },
    ],
    fields: Object.entries(values).map(([field, value]) => ({
      field,
      label: field,
      value,
      corrected: false,
    })),
    readyToRetry: false,
    ...change,
  };
}

const dates = { contractBalanceDueDate: "2026-03-31", contractLeaseEndDate: "2026-04-01" };

describe("끝난 계약의 종료일", () => {
  it("매매는 잔금일을, 임대는 만기일을 쓴다", () => {
    expect(contractTermDate(row({ contractDealType: "매매", ...dates }))).toEqual({
      label: "잔금일",
      value: "2026-03-31",
    });
    expect(contractTermDate(row({ contractDealType: "반전세", ...dates }))).toEqual({
      label: "만기일",
      value: "2026-04-01",
    });
  });

  it("날짜가 없으면 다른 날짜로 대신하지 않는다", () => {
    expect(
      contractTermDate(row({ contractDealType: "월세", ...dates, contractLeaseEndDate: null })),
    ).toBeNull();
    expect(contractTermDate(row({ contractDealType: "매매" }))).toBeNull();
  });

  it("고침을 저장한 줄과 다른 이유로 실패한 줄은 고르게 하지 않는다", () => {
    expect(needsContractEnd(row({}))).toBe(true);
    expect(needsContractEnd(row({}, { readyToRetry: true }))).toBe(false);
    expect(needsContractEnd(row({}, { issues: [] }))).toBe(false);
  });

  it("종료 여부와 실제 종료일이 맞지 않으면 알린다", () => {
    expect(contractEndProblem("예", " ")).toMatch(/실제 종료일을 함께/);
    expect(contractEndProblem("아니오", "2026-05-01")).toMatch(/비워 주세요/);
    expect(contractEndProblem("예", "2026-05-01")).toBeUndefined();
    expect(contractEndProblem("아니오", "")).toBeUndefined();
    expect(contractEndProblem("", "2026-05-01")).toBeUndefined();
  });
});

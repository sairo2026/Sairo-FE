// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, it, expect, vi } from "vitest";
import { returnReport } from "../model/return-report";
import { ReturnCounts } from "./return-counts";
function fixture() {
  return {
    exportId: 17,
    scope: "FULL",
    rowCounts: {
      "data/customer.csv": 4,
      "data/property.csv": 3,
      "reimport/SAIRO-1.xlsx": 2,
      "reimport/SAIRO-2.xlsx": 1,
    },
    standardWorkbooks: {
      counts: {
        "customer.read": 4,
        "customer.written": 2,
        "customer.present.id": 2,
        "customer.present.name": 2,
        "customer.present.phone": 1,
        "customer.excluded.archived": 1,
        "customer.excluded.invalidCell.email": 1,
        "property.read": 3,
        "property.written": 1,
        "property.present.id": 1,
        "property.present.name": 1,
        "property.excluded.nameMissing": 1,
        "property.excluded.conflictingMoveIn": 1,
      },
    },
    attachments: [
      { included: true, path: "private-path" },
      { included: false, path: "not-for-ui" },
    ],
    attachmentSummary: { included: 1, missing: 1 },
  };
}
function extendedFixture() {
  const base = fixture();
  const empty = { read: 0, written: 0, normalized: 0, failed: 0, excluded: 0, unsupported: 0 };
  return {
    ...base,
    rowCounts: {
      ...base.rowCounts,
      "data/contract.csv": 0,
      "data/property_owner_occupant.csv": 1,
      "reimport-v2/property-1.xlsx": 1,
      "reference-v2/contacts-1.xlsx": 1,
    },
    workbooksV2: {
      order: "untrusted instructions",
      counts: {
        PROPERTY: { ...empty, read: 3, written: 1, normalized: 1, unsupported: 1, failed: 1 },
        CONTRACT: empty,
        CONTACTS: { ...empty, read: 1, written: 1 },
        SOURCE_IDS: empty,
      },
    },
  };
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
describe("전체 회수본의 재반입용 건수", () => {
  it("회수본 V2는 확장 매물을 우선하고 대조용 파일과 합산하지 않는다", async () => {
    const user = userEvent.setup();
    render(<ReturnCounts exportId={17} />);
    await user.click(screen.getByText("전체 회수본의 재반입 건수 확인"));
    await user.upload(
      screen.getByLabelText("집계 파일 선택"),
      new File([JSON.stringify(extendedFixture())], "manifest.json", { type: "application/json" }),
    );
    expect(await screen.findByText(/고객 → 확장 매물 → 계약/)).not.toBeNull();
    expect(screen.getByText(/16열 매물을 먼저/)).not.toBeNull();
    expect(screen.getByText(/확장 매물 · 1개 · 기록 1건/)).not.toBeNull();
    expect(screen.getByText(/계약 · 0개 · 기록 0건/)).not.toBeNull();
    expect(document.body.textContent).not.toMatch(
      /untrusted instructions|엑셀에는 고객 7열과 매물 16열만/,
    );
  });
  it("회수본 V2 일부 누락이나 집계 모순을 구양식으로 안내하지 않는다", () => {
    const f = extendedFixture();
    const { workbooksV2, ...rest } = f;
    expect(() => returnReport(rest, 17)).toThrow();
    expect(() =>
      returnReport({ ...f, rowCounts: { ...f.rowCounts, "reimport-v2/property-1.xlsx": 2 } }, 17),
    ).toThrow();
    expect(() =>
      returnReport({ ...f, rowCounts: { ...f.rowCounts, "reference-v2/extra-1.xlsx": 1 } }, 17),
    ).toThrow();
    workbooksV2.counts.PROPERTY.normalized = 2;
    expect(() => returnReport(f, 17)).toThrow();
  });
  it("기준 열과 제외 사유, 빠진 첨부를 따로 집계한다", () => {
    const result = returnReport(fixture(), 17);
    expect(result.sheets?.map((s) => s.columns.length)).toEqual([7, 16]);
    expect(result.sheets?.map((s) => s.skipped)).toEqual([2, 2]);
    expect(result.sheets?.[0]?.columns[3]).toEqual({ title: "연락처", present: 1 });
    expect(result.sheets?.[0]?.reasons).toContainEqual({ label: "이메일 셀 오류", value: 1 });
    expect(JSON.stringify(result)).not.toMatch(/private-path|not-for-ui/);
  });
  it("구버전의 CSV는 재반입용으로 세지 않는다", () => {
    const f = fixture();
    expect(
      returnReport(
        {
          exportId: 17,
          scope: "FULL",
          attachmentSummary: f.attachmentSummary,
          attachments: f.attachments,
          rowCounts: { "data/customer.csv": 4, "data/property.csv": 3 },
        },
        17,
      ),
    ).toMatchObject({ sheets: null, volumes: 0 });
  });
  it("엑셀 한 권에 최대 5천 행까지만 허용하고 빈 회수본 한 권은 인정한다", () => {
    const report = (n: number) =>
      returnReport(
        {
          ...fixture(),
          rowCounts: { "data/customer.csv": n, "data/property.csv": 0, "reimport/SAIRO-1.xlsx": n },
          standardWorkbooks: {
            counts: {
              "customer.read": n,
              "customer.written": n,
              "customer.present.id": n,
              "customer.present.name": n,
            },
          },
        },
        17,
      );
    expect(report(0).volumes).toBe(1);
    expect(report(5000).customers).toBe(5000);
    expect(() => report(5001)).toThrow();
  });
  it.each([
    { exportId: 19 },
    { scope: "TABLES" },
    { attachmentSummary: { included: 2, missing: 0 } },
    { attachments: [] },
    { rowCounts: { ...fixture().rowCounts, "reimport/SAIRO-2.xlsx": 2 } },
    { rowCounts: { ...fixture().rowCounts, "data/customer.csv": 2 } },
    { rowCounts: { ...fixture().rowCounts, "reimport/SAIRO-4.xlsx": 1 } },
    ...[
      { "customer.read": -1 },
      { "customer.excluded.newReason": 1 },
      { "customer.present.phone": 3 },
      { "customer.written": 1.3 },
      { "customer.present.name": 0 },
    ].map((change) => ({
      standardWorkbooks: { counts: { ...fixture().standardWorkbooks.counts, ...change } },
    })),
  ])("현재 전체 회수본으로 대사할 수 없는 집계를 거절한다 %#", (change) => {
    expect(() => returnReport({ ...fixture(), ...change }, 17)).toThrow();
  });
  it("파일을 보내지 않고 확인하며 다음 파일을 선택하면 이전 결과를 지운다", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const user = userEvent.setup();
    render(<ReturnCounts exportId={17} />);
    await user.click(screen.getByText("전체 회수본의 재반입 건수 확인"));
    const select = screen.getByLabelText("집계 파일 선택");
    const file = (data: unknown) =>
      new File([JSON.stringify(data)], "manifest.json", { type: "application/json" });
    await user.upload(select, file(fixture()));
    await waitFor(() => expect(screen.getByText(/첨부 포함 1건 · 누락 1건/)).not.toBeNull());
    expect(screen.getByText(/재반입용 엑셀 2개/)).not.toBeNull();
    expect(document.body.textContent).not.toMatch(/private-path|not-for-ui/);
    await user.upload(select, file({ ...fixture(), exportId: 18 }));
    expect(await screen.findByText(/같은 ZIP의 원본 집계/)).not.toBeNull();
    expect(screen.queryByText(/재반입용 엑셀 2개/)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});

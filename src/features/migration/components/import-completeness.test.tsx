// @vitest-environment jsdom
import { focusManager, onlineManager } from "@tanstack/react-query";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, delay, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { migrationState, resetMigrationState } from "@/mocks/handlers/migration";
import { migrationKeys } from "../hooks/migration-queries";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { ImportBatchScreen } from "./import-batch-screen";
import {
  completedWithSkippedRows,
  hasUnmigratedInfo,
  notPreservedTotal,
  skippedDuplicateCount,
} from "./preservation-summary";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/import/301",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMigrationState();
  vi.restoreAllMocks();
  server.events.removeAllListeners();
  onlineManager.setOnline(true);
  focusManager.setFocused(undefined);
});

afterAll(() => stopServer());

const NAME_LINE = "성명: 고객명 항목에 연결";
const UNMIGRATED_NOTICE =
  "아직 가져오지 않은 정보가 남아 있어 전체 가져오기가 끝난 것이 아닙니다. 실패한 줄은 아래에서 고친 뒤 '실패한 줄만 다시 처리'로 이어서 가져올 수 있습니다.";
const CHECK_FAILED_NOTICE =
  "가져오기 결과를 확인하지 못했습니다. 모든 값을 가져왔다고 확인된 것은 아닙니다. '다시 확인'을 눌러 주세요.";
const FILE_DELETED_NOTICE =
  "원본 파일 보관 기간이 지나 보존 여부를 확인할 수 없습니다. 모든 값을 가져왔다고 확인된 것은 아닙니다.";
const notPreservedNotice = (count: number) =>
  `제외한 열을 뺀 열 중 ${count}건의 값이 아직 보존되지 않아 전체 가져오기가 끝난 것이 아닙니다. 중복으로 건너뛴 줄 등이 원인일 수 있으니 열별 현황을 확인해 주세요.`;

function batchWith(
  counts: { succeeded: number; failed: number; skippedDuplicate: number; unprocessed: number },
  status: "COMPLETED" | "FAILED" | "CANCELLED" | "EXECUTING" | "PREVIEW" = "COMPLETED",
) {
  const batch = migrationState.batches.find((item) => item.detail.batchId === 301);
  if (!batch) throw new Error("모의 배치 301이 없습니다.");
  batch.detail.status = status;
  batch.detail.counts = { total: 60, ...counts };
  batch.failedRows = [];
  return batch;
}

function completeWithoutFailures(skippedDuplicate = 0) {
  return batchWith({
    succeeded: 60 - skippedDuplicate,
    failed: 0,
    skippedDuplicate,
    unprocessed: 0,
  });
}

function column(overrides: Record<string, unknown> = {}) {
  return {
    sourceColumn: "성명",
    disposition: "MAPPED",
    targetField: "customerName",
    nonEmptyRows: 60,
    preservedRows: 60,
    notPreservedRows: 0,
    excludedReason: null,
    ...overrides,
  };
}

/** BE ImportPreservationResponse와 같은 모양. */
function serve(completeness: string, columns: unknown[], skippedRows = 0) {
  server.use(
    http.get("/api/import-batches/:batchId/preservation", () =>
      HttpResponse.json({
        executed: true,
        completeness,
        totalRows: 60,
        succeededRows: 60 - skippedRows,
        failedRows: 0,
        skippedRows,
        unprocessedRows: 0,
        columns,
      }),
    ),
  );
}

/** 열별 현황 목록에서 원본 열 이름으로 한 줄을 찾아 전체 글자를 돌려준다(부분 일치로 넘어가지 않게). */
function columnLine(name: string): string {
  const item = screen
    .getAllByRole("listitem")
    .find((li) => li.querySelector("span.font-semibold")?.textContent === name);
  if (!item) throw new Error(`열 '${name}' 항목이 없습니다.`);
  return item.textContent ?? "";
}

/** 모의 서버의 보존 응답 본문(스키마를 거치지 않은 원본). */
async function mockPreservationBody(): Promise<Record<string, unknown>> {
  const response = await fetch(
    new URL("/api/import-batches/301/preservation", window.location.href),
  );
  return (await response.json()) as Record<string, unknown>;
}

function open() {
  return renderOffice(<ImportBatchScreen batchId={301} />, { role: "OWNER" });
}

describe("완료 판정 보조 함수", () => {
  it("중복으로 건너뛴 줄만 있는 완료는 미이전 정보로 보지 않는다", () => {
    expect(hasUnmigratedInfo(null, "COMPLETE_WITH_SKIPPED_DUPLICATES", null)).toBe(false);
    expect(hasUnmigratedInfo(null, "COMPLETE_WITH_EXCLUDED_COLUMNS", null)).toBe(false);
    expect(hasUnmigratedInfo(null, "COMPLETE", null)).toBe(false);
  });

  it("실패 줄·값 손실·옛 이전은 계속 미이전으로 본다", () => {
    for (const completeness of [
      "INCOMPLETE_FAILED_ROWS",
      "INCOMPLETE_UNPROCESSED",
      "INCOMPLETE_VALUES_NOT_PRESERVED",
      "INCOMPLETE_LEGACY_UNVERIFIED",
    ]) {
      expect(hasUnmigratedInfo(null, completeness, null)).toBe(true);
    }
    expect(
      hasUnmigratedInfo(null, "COMPLETE_WITH_SKIPPED_DUPLICATES", { failed: 1, unprocessed: 0 }),
    ).toBe(true);
  });

  it("건너뛴 줄 수까지의 notPreservedRows만 허용하고 수를 모르거나 넘는 건수는 경고로 센다", () => {
    const preservation = { columns: [column({ preservedRows: 58, notPreservedRows: 2 })] };
    expect(notPreservedTotal(preservation, "COMPLETE_WITH_SKIPPED_DUPLICATES", 2)).toBe(0);
    expect(notPreservedTotal(preservation, "COMPLETE_WITH_EXCLUDED_COLUMNS", 2)).toBe(0);
    // 건너뛴 줄보다 많이 남으면 그 차이는 값 손실일 수 있어 경고한다.
    expect(notPreservedTotal(preservation, "COMPLETE_WITH_SKIPPED_DUPLICATES", 1)).toBe(1);
    // 건너뛴 줄 수를 모르면 어느 완료 판정에서도 안전하게 전부 경고한다.
    expect(notPreservedTotal(preservation, "COMPLETE_WITH_SKIPPED_DUPLICATES", null)).toBe(2);
    expect(notPreservedTotal(preservation, "COMPLETE_WITH_EXCLUDED_COLUMNS", null)).toBe(2);
    expect(notPreservedTotal(preservation, "COMPLETE_WITH_EXCLUDED_COLUMNS", 0)).toBe(2);
    // 순수 COMPLETE와 판정 없음은 건너뛴 줄이 있어도 허용하지 않는다.
    expect(notPreservedTotal(preservation, "COMPLETE", 2)).toBe(2);
    expect(notPreservedTotal(preservation, null, 2)).toBe(2);
    expect(notPreservedTotal(preservation)).toBe(2);
  });

  it("제외한 열의 건수는 경고에 세지 않는다", () => {
    const preservation = {
      columns: [column({ disposition: "EXCLUDED", preservedRows: 0, notPreservedRows: 60 })],
    };
    expect(notPreservedTotal(preservation, null)).toBe(0);
  });

  it("건너뛴 줄 수는 보존 응답을 우선하고 없으면 배치 건수를 쓴다", () => {
    const counts = { failed: 0, unprocessed: 0, skippedDuplicate: 3 };
    expect(skippedDuplicateCount({ skippedRows: 2 }, counts)).toBe(2);
    expect(skippedDuplicateCount(null, counts)).toBe(3);
    expect(skippedDuplicateCount(null, null)).toBeNull();
  });

  it("건너뜀 완료 표시는 중복 건너뜀 판정이거나 제외 열 판정에 건너뛴 줄이 있을 때다", () => {
    expect(completedWithSkippedRows("COMPLETE_WITH_SKIPPED_DUPLICATES", null)).toBe(true);
    expect(completedWithSkippedRows("COMPLETE_WITH_EXCLUDED_COLUMNS", 2)).toBe(true);
    expect(completedWithSkippedRows("COMPLETE_WITH_EXCLUDED_COLUMNS", 0)).toBe(false);
    expect(completedWithSkippedRows("COMPLETE_WITH_EXCLUDED_COLUMNS", null)).toBe(false);
    expect(completedWithSkippedRows("COMPLETE", 2)).toBe(false);
  });
});

describe("COMPLETE_WITH_SKIPPED_DUPLICATES", () => {
  it("완료(중복 N줄은 건너뜀)로 보이고 열마다 건너뛴 줄 몫만 설명하며 경고를 중복하지 않는다", async () => {
    completeWithoutFailures(2);
    serve(
      "COMPLETE_WITH_SKIPPED_DUPLICATES",
      [
        column({ preservedRows: 58, notPreservedRows: 2 }),
        column({
          sourceColumn: "메모",
          disposition: "EXTRA_INFO",
          targetField: null,
          nonEmptyRows: 40,
          preservedRows: 39,
          notPreservedRows: 1,
        }),
      ],
      2,
    );
    open();
    expect(await screen.findByText("완료(중복 2줄은 건너뜀)")).not.toBeNull();
    expect(
      screen.getByText(
        "건너뛴 줄을 뺀 원본의 업무정보를 모두 가져왔습니다. 중복으로 확인된 2줄은 새로 만들지 않고 건너뛰었습니다.",
      ),
    ).not.toBeNull();
    expect(screen.queryByText(UNMIGRATED_NOTICE)).toBeNull();
    expect(screen.queryByText(/값이 아직 보존되지 않아/)).toBeNull();
    expect(screen.queryByText("일부 확인 필요")).toBeNull();
    expect(columnLine("성명")).toBe(
      `${NAME_LINE} — 값이 있는 60행 중 58행 보존, 2행은 중복으로 건너뛴 줄이라 새로 만들지 않음`,
    );
    expect(columnLine("메모")).toBe(
      "메모: 추가 정보로 보존 — 값이 있는 40행 중 39행 보존, 1행은 중복으로 건너뛴 줄이라 새로 만들지 않음",
    );
  });

  it("응답이 건너뛴 줄 수를 주지 않아도 배치 건수로 같은 근거를 쓴다", async () => {
    completeWithoutFailures(4);
    server.use(
      http.get("/api/import-batches/:batchId/preservation", () =>
        HttpResponse.json({
          completeness: "COMPLETE_WITH_SKIPPED_DUPLICATES",
          columns: [column({ preservedRows: 56, notPreservedRows: 4 })],
        }),
      ),
    );
    open();
    expect(await screen.findByText("완료(중복 4줄은 건너뜀)")).not.toBeNull();
    expect(columnLine("성명")).toBe(
      `${NAME_LINE} — 값이 있는 60행 중 56행 보존, 4행은 중복으로 건너뛴 줄이라 새로 만들지 않음`,
    );
  });

  it("건너뛴 줄 수를 알 수 없으면 남는 건수를 안전하게 경고한다", async () => {
    completeWithoutFailures(0);
    server.use(
      http.get("/api/import-batches/:batchId/preservation", () =>
        HttpResponse.json({
          completeness: "COMPLETE_WITH_SKIPPED_DUPLICATES",
          columns: [column({ preservedRows: 58, notPreservedRows: 2 })],
        }),
      ),
    );
    open();
    expect(await screen.findByText(notPreservedNotice(2))).not.toBeNull();
    expect(screen.getByText("일부 확인 필요")).not.toBeNull();
    expect(columnLine("성명")).toBe(
      `${NAME_LINE} — 값이 있는 60행 중 58행 보존, 2행은 아직 보존되지 않음`,
    );
  });

  it("한 열에서 건너뛴 줄 수를 넘게 남은 건수는 초과분만 경고한다", async () => {
    completeWithoutFailures(2);
    serve(
      "COMPLETE_WITH_SKIPPED_DUPLICATES",
      [column({ preservedRows: 55, notPreservedRows: 5 })],
      2,
    );
    open();
    expect(await screen.findByText(notPreservedNotice(3))).not.toBeNull();
    expect(screen.getByText("일부 확인 필요")).not.toBeNull();
    expect(screen.queryByText("완료(중복 2줄은 건너뜀)")).toBeNull();
    // 열별 안내도 요약과 같은 기준: 건너뛴 줄 몫 2행과 그 초과분 3행을 나눠 보인다.
    expect(columnLine("성명")).toBe(
      `${NAME_LINE} — 값이 있는 60행 중 55행 보존, 2행은 중복으로 건너뛴 줄이라 새로 만들지 않음, 3행은 아직 보존되지 않음`,
    );
  });
});

describe("COMPLETE_WITH_EXCLUDED_COLUMNS와 중복 건너뜀이 함께 있을 때", () => {
  const excluded = column({
    sourceColumn: "주민번호",
    disposition: "EXCLUDED",
    targetField: null,
    preservedRows: 0,
    notPreservedRows: 60,
    excludedReason: "NOT_NEEDED",
  });

  it("요약·열별 문구·배지가 모두 건너뛴 줄을 함께 알린다", async () => {
    completeWithoutFailures(2);
    serve(
      "COMPLETE_WITH_EXCLUDED_COLUMNS",
      [column({ preservedRows: 58, notPreservedRows: 2 }), excluded],
      2,
    );
    open();
    expect(
      await screen.findByText(
        "제외한 열과 중복으로 건너뛴 2줄을 뺀 나머지 업무정보는 모두 가져왔습니다. 제외한 열의 내용은 가져오지 않았고, 건너뛴 줄은 새로 만들지 않았습니다.",
      ),
    ).not.toBeNull();
    expect(screen.getByText("완료(중복 2줄은 건너뜀)")).not.toBeNull();
    expect(screen.queryByText(/값이 아직 보존되지 않아/)).toBeNull();
    expect(screen.queryByText("일부 확인 필요")).toBeNull();
    expect(columnLine("성명")).toBe(
      `${NAME_LINE} — 값이 있는 60행 중 58행 보존, 2행은 중복으로 건너뛴 줄이라 새로 만들지 않음`,
    );
    expect(columnLine("주민번호")).toBe("주민번호: 제외 — 사유: 가져올 필요 없음");
  });

  it("건너뛴 줄이 없으면 기존 문구와 '완료' 배지를 그대로 쓴다", async () => {
    completeWithoutFailures(0);
    serve("COMPLETE_WITH_EXCLUDED_COLUMNS", [column(), excluded], 0);
    open();
    expect(
      await screen.findByText(
        "제외한 열을 뺀 나머지 업무정보는 모두 가져왔습니다. 제외한 열의 내용은 가져오지 않았습니다.",
      ),
    ).not.toBeNull();
    expect(screen.getByText("완료")).not.toBeNull();
  });

  it("건너뛴 줄 수를 알 수 없는데 남는 건수가 있으면 경고한다", async () => {
    completeWithoutFailures(0);
    serve(
      "COMPLETE_WITH_EXCLUDED_COLUMNS",
      [column({ preservedRows: 58, notPreservedRows: 2 }), excluded],
      0,
    );
    open();
    expect(await screen.findByText(notPreservedNotice(2))).not.toBeNull();
    expect(screen.getByText("일부 확인 필요")).not.toBeNull();
  });
});

describe("실패 줄과 중복 건너뜀이 함께 있을 때", () => {
  it("INCOMPLETE_FAILED_ROWS가 우선해 완료 문구 없이 미완료 안내를 보인다", async () => {
    batchWith({ succeeded: 53, failed: 5, skippedDuplicate: 2, unprocessed: 0 });
    serve("INCOMPLETE_FAILED_ROWS", [column({ preservedRows: 53, notPreservedRows: 7 })], 2);
    open();
    expect(await screen.findByText(UNMIGRATED_NOTICE)).not.toBeNull();
    expect(screen.getByText("일부 확인 필요")).not.toBeNull();
    expect(screen.queryByText(/건너뛴 줄을 뺀/)).toBeNull();
    expect(screen.queryByText(/완료\(중복/)).toBeNull();
    expect(columnLine("성명")).toBe(
      `${NAME_LINE} — 값이 있는 60행 중 53행 보존, 7행은 아직 보존되지 않음`,
    );
  });
});

describe("INCOMPLETE_LEGACY_UNVERIFIED", () => {
  it("실패 줄 고치기 안내 대신 보존 여부를 확인할 수 없다는 전용 안내를 보인다", async () => {
    completeWithoutFailures();
    serve("INCOMPLETE_LEGACY_UNVERIFIED", [column({ preservedRows: 0, notPreservedRows: 60 })]);
    open();
    expect(
      await screen.findByText(
        "원본과 대조하는 기능이 생기기 전에 가져온 자료라 원본의 값이 모두 옮겨졌는지 확인할 수 없습니다. 모두 가져왔다고 확인된 것은 아니니, 중요한 값은 원본 파일과 비교해 주세요.",
      ),
    ).not.toBeNull();
    expect(screen.getByText("보존 여부 확인 불가")).not.toBeNull();
    expect(screen.queryByText(/실패한 줄은 아래에서/)).toBeNull();
    expect(screen.queryByText(UNMIGRATED_NOTICE)).toBeNull();
    expect(screen.queryByText("일부 확인 필요")).toBeNull();
    expect(screen.queryByText("완료")).toBeNull();
    // 서버가 보존 건수를 확인하지 못한 이전이므로 열별로 '보존 0행'이라고 단정하지 않는다.
    expect(columnLine("성명")).toBe(`${NAME_LINE} — 값이 있는 60행(보존 여부는 확인할 수 없음)`);
  });
});

describe("NOT_PRESERVED 열", () => {
  it("'확인 필요' 대신 보존되지 않음과 옮겨지지 않은 행 수를 보인다", async () => {
    completeWithoutFailures();
    serve("INCOMPLETE_VALUES_NOT_PRESERVED", [
      column({
        sourceColumn: "비고",
        disposition: "NOT_PRESERVED",
        targetField: null,
        nonEmptyRows: 12,
        preservedRows: 0,
        notPreservedRows: 12,
      }),
      column({
        sourceColumn: "빈열",
        disposition: "NOT_PRESERVED",
        targetField: null,
        nonEmptyRows: 0,
        preservedRows: 0,
        notPreservedRows: 0,
      }),
    ]);
    open();
    expect(await screen.findByText("일부 확인 필요")).not.toBeNull();
    expect(columnLine("비고")).toBe(
      "비고: 보존되지 않음 — 가져올 항목에 연결되지 않아 값이 있는 12행의 내용이 옮겨지지 않았습니다",
    );
    expect(columnLine("빈열")).toBe("빈열: 보존되지 않음 — 값이 있는 행이 없습니다");
  });
});

describe("이미 확인한 결과를 다시 읽는 동안", () => {
  function serveSecondSlow(second: () => Response | Promise<Response>) {
    let calls = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/import-batches/:batchId/preservation", async () => {
        calls += 1;
        if (calls === 1) {
          return HttpResponse.json({ completeness: "COMPLETE", columns: [column()] });
        }
        await gate;
        return second();
      }),
    );
    return { release: () => release(), calls: () => calls };
  }

  it("캐시된 완료 판정과 완료 문구를 숨기고 '결과 확인 중'을 보이다가 새 응답으로 바뀐다", async () => {
    completeWithoutFailures();
    const slow = serveSecondSlow(() =>
      HttpResponse.json({ completeness: "COMPLETE", columns: [column()] }),
    );
    const { queryClient } = open();
    expect(await screen.findByText("원본의 업무정보를 모두 가져왔습니다.")).not.toBeNull();
    expect(screen.getByText("완료")).not.toBeNull();

    void queryClient.invalidateQueries({ queryKey: migrationKeys.preservation(301) });
    expect(await screen.findByText("결과 확인 중")).not.toBeNull();
    expect(screen.queryByText("완료")).toBeNull();
    expect(screen.queryByText("원본의 업무정보를 모두 가져왔습니다.")).toBeNull();
    expect(screen.queryByText(/원본 열별 가져오기 현황입니다/)).toBeNull();

    slow.release();
    expect(await screen.findByText("원본의 업무정보를 모두 가져왔습니다.")).not.toBeNull();
    expect(screen.getByText("완료")).not.toBeNull();
    expect(slow.calls()).toBe(2);
  });

  it("다시 읽기가 실패하면 캐시된 완료로 돌아가지 않고 확인 실패로 바뀐다", async () => {
    completeWithoutFailures();
    const slow = serveSecondSlow(() =>
      HttpResponse.json({ code: "INTERNAL_ERROR", message: "x", traceId: "t" }, { status: 500 }),
    );
    const { queryClient } = open();
    expect(await screen.findByText("원본의 업무정보를 모두 가져왔습니다.")).not.toBeNull();

    void queryClient.invalidateQueries({ queryKey: migrationKeys.preservation(301) });
    expect(await screen.findByText("결과 확인 중")).not.toBeNull();
    slow.release();
    expect(await screen.findByText("결과 확인 실패")).not.toBeNull();
    expect(screen.getByText(CHECK_FAILED_NOTICE)).not.toBeNull();
    expect(screen.queryByText("완료")).toBeNull();
    expect(screen.queryByText("원본의 업무정보를 모두 가져왔습니다.")).toBeNull();
  });
});

describe("모의 서버가 BE 계산대로 만든 판정과 열별 건수", () => {
  function withMapping(batch: { mapping: unknown }) {
    batch.mapping = { mappings: [{ sourceColumn: "성명", targetField: "customerName" }] };
  }

  it("미처리 줄은 보존 건수에서 빠지고 INCOMPLETE_UNPROCESSED 판정으로 안내한다", async () => {
    const batch = batchWith({ succeeded: 55, failed: 0, skippedDuplicate: 0, unprocessed: 5 });
    withMapping(batch);
    expect(await mockPreservationBody()).toMatchObject({ completeness: "INCOMPLETE_UNPROCESSED" });
    open();
    expect(await screen.findByText("일부 확인 필요")).not.toBeNull();
    expect(
      screen.getByText(
        "아직 가져오지 않은 정보가 남아 있어 전체 가져오기가 끝난 것이 아닙니다. '남은 줄 이어서 처리'로 이어서 가져올 수 있습니다.",
      ),
    ).not.toBeNull();
    expect(columnLine("성명")).toBe(
      `${NAME_LINE} — 값이 있는 60행 중 55행 보존, 5행은 아직 보존되지 않음`,
    );
  });

  it("실패·중복 건너뜀·미처리가 겹치면 BE 순서대로 실패 판정이 우선하고 건수는 모두 빠진다", async () => {
    const batch = batchWith({ succeeded: 50, failed: 3, skippedDuplicate: 2, unprocessed: 5 });
    withMapping(batch);
    expect(await mockPreservationBody()).toMatchObject({ completeness: "INCOMPLETE_FAILED_ROWS" });
    open();
    expect(await screen.findByText("일부 확인 필요")).not.toBeNull();
    expect(
      screen.getByText(
        UNMIGRATED_NOTICE.replace("실패한 줄만 다시 처리", "실패한 줄과 남은 줄 처리"),
      ),
    ).not.toBeNull();
    expect(screen.queryByText(/완료\(중복/)).toBeNull();
    expect(columnLine("성명")).toBe(
      `${NAME_LINE} — 값이 있는 60행 중 50행 보존, 10행은 아직 보존되지 않음`,
    );
  });

  it("중복 건너뜀만 있으면 건너뜀 완료 판정과 열별 건수가 함께 맞는다", async () => {
    const batch = batchWith({ succeeded: 58, failed: 0, skippedDuplicate: 2, unprocessed: 0 });
    withMapping(batch);
    expect(await mockPreservationBody()).toMatchObject({
      completeness: "COMPLETE_WITH_SKIPPED_DUPLICATES",
    });
    open();
    expect(await screen.findByText("완료(중복 2줄은 건너뜀)")).not.toBeNull();
    expect(columnLine("성명")).toBe(
      `${NAME_LINE} — 값이 있는 60행 중 58행 보존, 2행은 중복으로 건너뛴 줄이라 새로 만들지 않음`,
    );
  });

  it("값 손실 판정은 실패·미처리가 없을 때 나온다", async () => {
    const batch = completeWithoutFailures();
    withMapping(batch);
    migrationState.incompleteValues = true;
    expect(await mockPreservationBody()).toMatchObject({
      completeness: "INCOMPLETE_VALUES_NOT_PRESERVED",
    });
    open();
    expect(await screen.findByText("일부 확인 필요")).not.toBeNull();
    expect(
      screen.getByText(
        "일부 값이 비워져 보존되지 않았습니다. 해당 줄을 확인해 주세요. 전체 가져오기가 끝난 것이 아닙니다.",
      ),
    ).not.toBeNull();
  });
});

describe("모의 응답 계약", () => {
  it("미처리와 실패가 같이 있으면 실패 판정이 우선하고 미처리만 있으면 미처리 판정이다", async () => {
    const batch = batchWith({ succeeded: 55, failed: 0, skippedDuplicate: 0, unprocessed: 5 });
    batch.mapping = { mappings: [{ sourceColumn: "성명", targetField: "customerName" }] };
    expect(await mockPreservationBody()).toMatchObject({ completeness: "INCOMPLETE_UNPROCESSED" });
    batchWith({ succeeded: 50, failed: 5, skippedDuplicate: 0, unprocessed: 5 });
    expect(await mockPreservationBody()).toMatchObject({ completeness: "INCOMPLETE_FAILED_ROWS" });
  });

  it("운영 BE 보존 응답에 없는 extraInfoRows·reviewRows를 만들지 않는다", async () => {
    const batch = batchWith({ succeeded: 55, failed: 0, skippedDuplicate: 0, unprocessed: 5 });
    batch.mapping = { mappings: [{ sourceColumn: "성명", targetField: "customerName" }] };
    const body = await mockPreservationBody();
    expect(body).not.toHaveProperty("extraInfoRows");
    expect(body).not.toHaveProperty("reviewRows");
  });
});

describe("배치 상세에 completeness가 있어도 보존 조회 상태가 우선한다", () => {
  function withDetailVerdict() {
    const batch = completeWithoutFailures();
    batch.detail.completeness = "COMPLETE";
    batch.detail.preservation = { columns: [column()] };
    return batch;
  }

  it("처음 조회하는 동안 상세의 완료 판정으로 '완료'를 보이지 않는다", async () => {
    withDetailVerdict();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/import-batches/:batchId/preservation", async () => {
        await gate;
        return HttpResponse.json({ completeness: "COMPLETE", columns: [column()] });
      }),
    );
    open();
    expect(await screen.findByText("결과 확인 중")).not.toBeNull();
    expect(screen.queryByText("완료")).toBeNull();
    expect(screen.queryByText("원본의 업무정보를 모두 가져왔습니다.")).toBeNull();
    release();
    expect(await screen.findByText("원본의 업무정보를 모두 가져왔습니다.")).not.toBeNull();
    expect(screen.getByText("완료")).not.toBeNull();
  });

  it("조회가 실패하면 상세의 완료 판정이 있어도 확인 실패로 보이고 다시 확인 중에는 확인 중이다", async () => {
    withDetailVerdict();
    let calls = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/import-batches/:batchId/preservation", async () => {
        calls += 1;
        if (calls === 1) {
          return HttpResponse.json(
            { code: "INTERNAL_ERROR", message: "x", traceId: "t" },
            { status: 500 },
          );
        }
        await gate;
        return HttpResponse.json({ completeness: "COMPLETE", columns: [column()] });
      }),
    );
    open();
    expect(await screen.findByText("결과 확인 실패")).not.toBeNull();
    expect(screen.getByText(CHECK_FAILED_NOTICE)).not.toBeNull();
    expect(screen.queryByText("완료")).toBeNull();
    expect(screen.queryByText("원본의 업무정보를 모두 가져왔습니다.")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "다시 확인" }));
    expect(await screen.findByText("결과 확인 중")).not.toBeNull();
    expect(screen.queryByText("완료")).toBeNull();
    expect(screen.queryByText("원본의 업무정보를 모두 가져왔습니다.")).toBeNull();
    release();
    expect(await screen.findByText("원본의 업무정보를 모두 가져왔습니다.")).not.toBeNull();
  });
});

describe("다시 확인 버튼의 키보드 초점", () => {
  it("키보드로 연속해서 다시 확인해도 같은 버튼이 초점을 유지하고 처리 중에는 눌러도 요청이 늘지 않는다", async () => {
    completeWithoutFailures();
    let calls = 0;
    let release: () => void = () => {};
    let gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/import-batches/:batchId/preservation", async () => {
        calls += 1;
        if (calls === 1) {
          return HttpResponse.json(
            { code: "INTERNAL_ERROR", message: "x", traceId: "t" },
            { status: 500 },
          );
        }
        await gate;
        if (calls === 2) {
          return HttpResponse.json(
            { code: "INTERNAL_ERROR", message: "x", traceId: "t" },
            { status: 500 },
          );
        }
        return HttpResponse.json({ completeness: "COMPLETE", columns: [column()] });
      }),
    );
    open();
    expect(await screen.findByText(CHECK_FAILED_NOTICE)).not.toBeNull();
    const button = screen.getByRole("button", { name: "다시 확인" });
    button.focus();
    expect(document.activeElement).toBe(button);

    // 1차 재확인(키보드): 처리 중에도 같은 버튼이 초점을 유지하고, 다시 눌러도 요청이 늘지 않는다.
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("결과 확인 중")).not.toBeNull();
    expect(document.activeElement).toBe(button);
    expect(screen.getByRole("button", { name: "다시 확인" })).toBe(button);
    await userEvent.keyboard("{Enter}");
    expect(calls).toBe(2);
    release();

    // 다시 실패하면 같은 버튼으로 실패 안내와 함께 돌아오고 초점도 그대로다.
    expect(await screen.findByText(CHECK_FAILED_NOTICE)).not.toBeNull();
    expect(screen.getByRole("button", { name: "다시 확인" })).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute("aria-busy")).toBeNull();

    // 2차 재확인(키보드): 이번에는 성공해 결과가 나온다.
    gate = Promise.resolve();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("원본의 업무정보를 모두 가져왔습니다.")).not.toBeNull();
    expect(calls).toBe(3);
    // 버튼이 사라지는 성공 전환 뒤에는 초점이 문서로 떨어지지 않고 결과 상태 제목으로 옮겨진다.
    expect(button.isConnected).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: /^가져오기 상태/ }));
  });

  it("다시 확인 결과가 IMPORT_FILE_DELETED(확인 불가)여도 초점이 결과 상태 제목으로 옮겨진다", async () => {
    completeWithoutFailures();
    let calls = 0;
    server.use(
      http.get("/api/import-batches/:batchId/preservation", () => {
        calls += 1;
        return calls === 1
          ? HttpResponse.json(
              { code: "INTERNAL_ERROR", message: "x", traceId: "t" },
              { status: 500 },
            )
          : HttpResponse.json(
              { code: "IMPORT_FILE_DELETED", message: "x", traceId: "t" },
              { status: 409 },
            );
      }),
    );
    open();
    expect(await screen.findByText(CHECK_FAILED_NOTICE)).not.toBeNull();
    const button = screen.getByRole("button", { name: "다시 확인" });
    button.focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText(FILE_DELETED_NOTICE)).not.toBeNull();
    expect(button.isConnected).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: /^가져오기 상태/ }));
  });

  it("사용자가 다른 곳으로 초점을 옮겼으면 결과가 와도 초점을 가로채지 않는다", async () => {
    completeWithoutFailures();
    let calls = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/import-batches/:batchId/preservation", async () => {
        calls += 1;
        if (calls === 1) {
          return HttpResponse.json(
            { code: "INTERNAL_ERROR", message: "x", traceId: "t" },
            { status: 500 },
          );
        }
        await gate;
        return HttpResponse.json({ completeness: "COMPLETE", columns: [column()] });
      }),
    );
    open();
    expect(await screen.findByText(CHECK_FAILED_NOTICE)).not.toBeNull();
    const button = screen.getByRole("button", { name: "다시 확인" });
    button.focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("결과 확인 중")).not.toBeNull();
    // 처리 중에 사용자가 가져오기 이력 링크로 초점을 옮긴다.
    const history = screen.getByRole("link", { name: "가져오기 이력" });
    history.focus();
    release();
    expect(await screen.findByText("원본의 업무정보를 모두 가져왔습니다.")).not.toBeNull();
    expect(document.activeElement).toBe(history);
  });

  it("빈 곳을 눌러 초점을 내려놓았으면 결과가 와도 초점을 새로 가져가지 않는다", async () => {
    completeWithoutFailures();
    let calls = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/import-batches/:batchId/preservation", async () => {
        calls += 1;
        if (calls === 1) {
          return HttpResponse.json(
            { code: "INTERNAL_ERROR", message: "x", traceId: "t" },
            { status: 500 },
          );
        }
        await gate;
        return HttpResponse.json({ completeness: "COMPLETE", columns: [column()] });
      }),
    );
    open();
    expect(await screen.findByText(CHECK_FAILED_NOTICE)).not.toBeNull();
    const button = screen.getByRole("button", { name: "다시 확인" });
    button.focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByText("결과 확인 중")).not.toBeNull();
    button.blur();
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    expect(await screen.findByText("원본의 업무정보를 모두 가져왔습니다.")).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
  });
});

describe("재연결·창 포커스로 원본 파일을 다시 읽지 않는다", () => {
  function countRequests(pathPart: string) {
    const urls: string[] = [];
    server.events.on("request:start", ({ request }) => {
      if (new URL(request.url).pathname.includes(pathPart)) urls.push(request.url);
    });
    return urls;
  }

  it("보존 조회가 실패한 채 오래된 결과가 되어도 네트워크가 돌아오거나 창이 다시 보여도 요청은 1회다", async () => {
    completeWithoutFailures();
    const requests = countRequests("/preservation");
    server.use(
      http.get("/api/import-batches/:batchId/preservation", () =>
        HttpResponse.json({ code: "INTERNAL_ERROR", message: "x", traceId: "t" }, { status: 500 }),
      ),
    );
    const { queryClient } = open();
    expect(await screen.findByText("결과 확인 실패")).not.toBeNull();
    expect(requests).toHaveLength(1);

    // 30초가 지난 것처럼 오래된 결과로 만든 뒤(다시 읽지는 않음) 연결 복구·포커스를 일으킨다.
    await queryClient.invalidateQueries({
      queryKey: migrationKeys.preservation(301),
      refetchType: "none",
    });
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    window.dispatchEvent(new Event("online"));
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(requests).toHaveLength(1);
    expect(screen.getByText("결과 확인 실패")).not.toBeNull();
  });

  it("줄별 결과 목록도 같은 조건에서 다시 읽지 않는다", async () => {
    const batch = batchWith({ succeeded: 55, failed: 5, skippedDuplicate: 0, unprocessed: 0 });
    batch.failedRows = [8, 15, 22, 29, 36];
    const requests = countRequests("/rows");
    const { queryClient } = open();
    expect(await screen.findByRole("list", { name: "실패한 줄" })).not.toBeNull();
    const before = requests.length;
    expect(before).toBeGreaterThan(0);

    await queryClient.invalidateQueries({ queryKey: ["migration", "rows"], refetchType: "none" });
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(requests).toHaveLength(before);
  });
});

describe("배치 상태 x 보존 조회 상태 조합", () => {
  const FAILED_CHECKING =
    "일부만 옮겨졌을 수 있어 가져오기 결과를 확인하고 있습니다. 잠시만 기다려 주세요.";
  const FAILED_FILE_DELETED =
    "원본 파일 보관 기간이 지나 어디까지 옮겨졌는지 확인할 수 없습니다. 가져온 항목은 고객·매물 목록에서 직접 확인해 주세요.";
  const failedBatch = () =>
    batchWith({ succeeded: 50, failed: 10, skippedDuplicate: 0, unprocessed: 0 }, "FAILED");
  const fileDeleted = () =>
    http.get("/api/import-batches/:batchId/preservation", () =>
      HttpResponse.json(
        { code: "IMPORT_FILE_DELETED", message: "x", traceId: "t" },
        { status: 409 },
      ),
    );
  const serverError = () =>
    http.get("/api/import-batches/:batchId/preservation", () =>
      HttpResponse.json({ code: "INTERNAL_ERROR", message: "x", traceId: "t" }, { status: 500 }),
    );

  it("FAILED: 첫 조회 중에는 '실패' 배지를 두고 보이는 확인 중 안내를 함께 보인다", async () => {
    failedBatch();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/import-batches/:batchId/preservation", async () => {
        await gate;
        return HttpResponse.json({ completeness: "INCOMPLETE_FAILED_ROWS", columns: [column()] });
      }),
    );
    open();
    const notice = await screen.findByText(FAILED_CHECKING);
    expect(notice.className).not.toContain("sr-only");
    expect(screen.getByText("실패", { selector: "span:not(.sr-only)" })).not.toBeNull();
    release();
    await waitFor(() => expect(screen.queryByText(FAILED_CHECKING)).toBeNull());
  });

  it("FAILED: 500 뒤 다시 확인(키보드)에서 409 삭제 응답을 받으면 보이는 안내가 뜨고 초점이 제목으로 옮겨진다", async () => {
    failedBatch();
    let calls = 0;
    server.use(
      http.get("/api/import-batches/:batchId/preservation", () => {
        calls += 1;
        return calls === 1
          ? HttpResponse.json(
              { code: "INTERNAL_ERROR", message: "x", traceId: "t" },
              { status: 500 },
            )
          : HttpResponse.json(
              { code: "IMPORT_FILE_DELETED", message: "x", traceId: "t" },
              { status: 409 },
            );
      }),
    );
    open();
    expect(await screen.findByText(CHECK_FAILED_NOTICE)).not.toBeNull();
    const button = screen.getByRole("button", { name: "다시 확인" });
    button.focus();
    await userEvent.keyboard("{Enter}");
    const notice = await screen.findByText(FAILED_FILE_DELETED);
    expect(notice.className).not.toContain("sr-only");
    expect(button.isConnected).toBe(false);
    expect(screen.queryByRole("button", { name: "다시 확인" })).toBeNull();
    expect(screen.queryByText(CHECK_FAILED_NOTICE)).toBeNull();
    // 배지는 '실패' 그대로다.
    expect(screen.getByText("실패", { selector: "span:not(.sr-only)" })).not.toBeNull();
    // 초점이 옮겨진 제목도 배지 글자뿐 아니라 안내까지 함께 전달한다(의도 변경: 제목에 안내를 덧붙임).
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: `가져오기 상태: 실패. ${FAILED_FILE_DELETED}` }),
    );
  });

  it("FAILED: 처음부터 409면 안내만 보이고 다시 확인 버튼은 없다", async () => {
    failedBatch();
    server.use(fileDeleted());
    open();
    expect(await screen.findByText(FAILED_FILE_DELETED)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "다시 확인" })).toBeNull();
    expect(screen.queryByText("결과 확인 실패")).toBeNull();
  });

  it.each([404, 405, 500])("FAILED: %i는 조회 실패 안내와 다시 확인 버튼이다", async (status) => {
    failedBatch();
    server.use(
      http.get("/api/import-batches/:batchId/preservation", () =>
        HttpResponse.json({ code: "X", message: "x", traceId: "t" }, { status }),
      ),
    );
    open();
    expect(await screen.findByText(CHECK_FAILED_NOTICE)).not.toBeNull();
    expect(screen.getByRole("button", { name: "다시 확인" })).not.toBeNull();
    expect(screen.queryByText(FAILED_FILE_DELETED)).toBeNull();
  });

  it("COMPLETED: 409 삭제 응답은 기존 확인 불가 안내이고 실패 배치용 안내는 나오지 않는다", async () => {
    completeWithoutFailures();
    server.use(fileDeleted());
    open();
    expect(await screen.findByText(FILE_DELETED_NOTICE)).not.toBeNull();
    expect(screen.queryByText(FAILED_FILE_DELETED)).toBeNull();
    expect(screen.queryByText(FAILED_CHECKING)).toBeNull();
  });

  const RECHECKING =
    "가져오기 결과를 다시 확인하고 있습니다. 확인되기 전에는 완료라고 할 수 없습니다.";
  const regionText = (region: Element) => (region.textContent ?? "").replace(/\s+/g, " ").trim();

  /** 처음부터 마운트된 하나의 상태 영역. 보존 조회 안내는 이 영역의 글만 바뀌어야 한다. */
  const liveRegion = () => {
    const region = screen
      .getAllByRole("status")
      .find((element) => element.tagName === "DIV" && element.className.includes("empty:absolute"));
    if (!region) throw new Error("보존 조회 상태 영역이 없습니다.");
    return region;
  };

  const errorReply = (status: number, code: string) => () =>
    HttpResponse.json({ code, message: "x", traceId: "t" }, { status });
  const okReply = () => HttpResponse.json({ completeness: "COMPLETE", columns: [column()] });

  /** 요청마다 응답을 보류하고, 테스트가 풀어 줄 때만 돌려준다. 조회 중·재확인 중 상태를 관찰하게 한다. */
  function deferredPreservation(replies: Array<() => Response>) {
    const gates = replies.map(() => Promise.withResolvers<void>());
    let calls = 0;
    const gateAt = (index: number) => {
      const gate = gates[index];
      if (!gate) throw new Error(`보류 응답 ${index}번이 없습니다.`);
      return gate;
    };
    server.use(
      http.get("/api/import-batches/:batchId/preservation", async () => {
        const index = Math.min(calls, replies.length - 1);
        calls += 1;
        await gateAt(index).promise;
        const reply = replies[index];
        if (!reply) throw new Error(`모의 응답 ${index}번이 없습니다.`);
        return reply();
      }),
    );
    return {
      calls: () => calls,
      release: (index: number) => gateAt(index).resolve(),
    };
  }

  /** 조회 요청이 실제로 나가 응답을 기다리는 중임을 확인하고, 그때의 상태 영역을 돌려준다. */
  async function regionWhileRequestPending(
    server_: { calls: () => number },
    expectedCalls: number,
  ) {
    const region = await waitFor(() => liveRegion());
    await waitFor(() => expect(server_.calls()).toBe(expectedCalls));
    return region;
  }

  it("FAILED: 처음 조회 중에는 확인 중 안내, 응답이 즉시 409면 같은 상태 영역의 글이 삭제 안내로 갱신된다", async () => {
    failedBatch();
    const gate = deferredPreservation([errorReply(409, "IMPORT_FILE_DELETED")]);
    open();
    const region = await regionWhileRequestPending(gate, 1);
    expect(regionText(region)).toBe(FAILED_CHECKING);
    expect(screen.queryByText(FAILED_FILE_DELETED)).toBeNull();
    gate.release(0);
    await screen.findByText(FAILED_FILE_DELETED);
    expect(liveRegion()).toBe(region);
    expect(regionText(region)).toBe(FAILED_FILE_DELETED);
    expect(region.querySelector('[role="status"]')).toBeNull();
  });

  it("COMPLETED: 처음 조회 중에는 영역이 비어 있고(배지가 확인 중), 응답이 409면 같은 영역의 글이 삭제 안내로 갱신된다", async () => {
    completeWithoutFailures();
    const gate = deferredPreservation([errorReply(409, "IMPORT_FILE_DELETED")]);
    open();
    const region = await regionWhileRequestPending(gate, 1);
    expect(regionText(region)).toBe("");
    expect(screen.getByText("결과 확인 중")).not.toBeNull();
    gate.release(0);
    await screen.findByText(FILE_DELETED_NOTICE);
    expect(liveRegion()).toBe(region);
    expect(regionText(region)).toBe(FILE_DELETED_NOTICE);
    expect(region.querySelector('[role="status"]')).toBeNull();
  });

  it.each([
    ["FAILED", FAILED_CHECKING, FAILED_FILE_DELETED],
    ["COMPLETED", "", FILE_DELETED_NOTICE],
  ] as const)(
    "%s: 500 뒤 다시 확인으로 409를 받는 동안 같은 상태 영역이 조회 중 -> 실패 -> 재확인 중 -> 삭제 안내로 갱신된다",
    async (status, firstPendingText, deletedNotice) => {
      if (status === "FAILED") failedBatch();
      else completeWithoutFailures();
      const gate = deferredPreservation([
        errorReply(500, "INTERNAL_ERROR"),
        errorReply(409, "IMPORT_FILE_DELETED"),
      ]);
      open();
      // 1) 첫 조회 중
      const region = await regionWhileRequestPending(gate, 1);
      expect(regionText(region)).toBe(firstPendingText);
      gate.release(0);
      // 2) 실패 안내와 다시 확인 버튼
      await screen.findByText(CHECK_FAILED_NOTICE);
      expect(liveRegion()).toBe(region);
      expect(regionText(region)).toContain(CHECK_FAILED_NOTICE);
      const button = screen.getByRole("button", { name: "다시 확인" });
      expect(region.contains(button)).toBe(true);
      // 3) 다시 확인 중: 같은 영역, 재확인 안내, 같은 버튼(처리 중)
      await userEvent.click(button);
      await waitFor(() => expect(gate.calls()).toBe(2));
      expect(liveRegion()).toBe(region);
      await waitFor(() => expect(regionText(region)).toContain(RECHECKING));
      expect(regionText(region)).not.toContain(CHECK_FAILED_NOTICE);
      expect(screen.getByRole("button", { name: "다시 확인" })).toBe(button);
      expect(button.getAttribute("aria-busy")).toBe("true");
      // 4) 409 응답: 같은 영역의 글이 삭제 안내로 바뀌고 버튼이 사라진다
      gate.release(1);
      await screen.findByText(deletedNotice);
      expect(liveRegion()).toBe(region);
      expect(regionText(region)).toContain(deletedNotice);
      expect(regionText(region)).not.toContain(RECHECKING);
      expect(region.querySelector("button")).toBeNull();
      expect(region.querySelector('[role="status"]')).toBeNull();
    },
  );

  it.each([
    ["FAILED", FAILED_CHECKING, UNMIGRATED_NOTICE],
    ["COMPLETED", "", "원본의 업무정보를 모두 가져왔습니다."],
  ] as const)(
    "%s: 조회 중 -> 성공에서 같은 상태 영역이 유지되고 안내가 비어 자리를 차지하지 않는다",
    async (status, pendingText, finalNotice) => {
      if (status === "FAILED") failedBatch();
      else completeWithoutFailures();
      const gate = deferredPreservation([
        status === "FAILED"
          ? () => HttpResponse.json({ completeness: "INCOMPLETE_FAILED_ROWS", columns: [column()] })
          : okReply,
      ]);
      open();
      const region = await regionWhileRequestPending(gate, 1);
      expect(regionText(region)).toBe(pendingText);
      gate.release(0);
      await screen.findByText(finalNotice);
      expect(liveRegion()).toBe(region);
      expect(regionText(region)).toBe("");
      expect(region.className).toContain("empty:absolute");
    },
  );

  it("COMPLETED: 500 뒤 다시 확인이 성공해도 같은 상태 영역이 실패 -> 재확인 중 -> 빈 안내로 갱신된다", async () => {
    completeWithoutFailures();
    const gate = deferredPreservation([errorReply(500, "INTERNAL_ERROR"), okReply]);
    open();
    const region = await regionWhileRequestPending(gate, 1);
    gate.release(0);
    await screen.findByText(CHECK_FAILED_NOTICE);
    const button = screen.getByRole("button", { name: "다시 확인" });
    await userEvent.click(button);
    await waitFor(() => expect(gate.calls()).toBe(2));
    await waitFor(() => expect(regionText(region)).toContain(RECHECKING));
    expect(liveRegion()).toBe(region);
    expect(screen.getByRole("button", { name: "다시 확인" })).toBe(button);
    gate.release(1);
    await screen.findByText("원본의 업무정보를 모두 가져왔습니다.");
    expect(liveRegion()).toBe(region);
    expect(regionText(region)).toBe("");
  });

  it.each(["CANCELLED", "EXECUTING", "PREVIEW"] as const)(
    "%s 배치는 보존 현황을 조회하지 않고 보존 안내도 보이지 않는다",
    async (status) => {
      batchWith({ succeeded: 0, failed: 0, skippedDuplicate: 0, unprocessed: 0 }, status);
      const urls: string[] = [];
      server.events.on("request:start", ({ request }) => {
        urls.push(new URL(request.url).pathname);
      });
      server.use(serverError());
      open();
      expect(await screen.findByRole("heading", { name: /^가져오기 상태/ })).not.toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(urls.some((path) => path.includes("/preservation"))).toBe(false);
      expect(screen.queryByText(CHECK_FAILED_NOTICE)).toBeNull();
      expect(screen.queryByText(FAILED_CHECKING)).toBeNull();
      expect(screen.queryByText(FAILED_FILE_DELETED)).toBeNull();
    },
  );
});

describe("보존 현황 조회 실패", () => {
  const notFound = () =>
    HttpResponse.json(
      { code: "RESOURCE_NOT_FOUND", message: "요청한 리소스를 찾을 수 없습니다.", traceId: "t" },
      { status: 404 },
    );

  it.each([
    [
      "500",
      () =>
        HttpResponse.json({ code: "INTERNAL_ERROR", message: "x", traceId: "t" }, { status: 500 }),
    ],
    [
      "403",
      () =>
        HttpResponse.json({ code: "ACCESS_DENIED", message: "x", traceId: "t" }, { status: 403 }),
    ],
    // 구 서버 폴백 없음: 경로 없음 404와 배치 없음 404는 BE에서 같은 RESOURCE_NOT_FOUND 응답이라 구별하지 않고 모두 실패로 본다.
    ["404", notFound],
    [
      "405",
      () =>
        HttpResponse.json({ code: "INVALID_REQUEST", message: "x", traceId: "t" }, { status: 405 }),
    ],
    ["네트워크 끊김", () => HttpResponse.error()],
    // 판정(completeness)이 빠진 200 응답은 완료인지 알 수 없다.
    ["판정 없는 200", () => HttpResponse.json({ columns: [column()] })],
  ])("%s이면 완료로 보이지 않고 다시 확인할 수 있다", async (_name, respond) => {
    completeWithoutFailures();
    let failing = true;
    server.use(
      http.get("/api/import-batches/:batchId/preservation", () =>
        failing ? respond() : HttpResponse.json({ completeness: "COMPLETE", columns: [column()] }),
      ),
    );
    open();
    expect(await screen.findByText("결과 확인 실패")).not.toBeNull();
    expect(
      screen.getByText(
        "가져오기 결과를 확인하지 못했습니다. 모든 값을 가져왔다고 확인된 것은 아닙니다. '다시 확인'을 눌러 주세요.",
      ),
    ).not.toBeNull();
    expect(screen.queryByText("완료")).toBeNull();
    expect(screen.queryByText("원본의 업무정보를 모두 가져왔습니다.")).toBeNull();
    // 배지는 조회 상태를 보조 기기에 알리는 상태 영역 안에 있다.
    expect(screen.getByText("결과 확인 실패").closest('[role="status"]')).not.toBeNull();

    failing = false;
    await userEvent.click(screen.getByRole("button", { name: "다시 확인" }));
    expect(await screen.findByText("원본의 업무정보를 모두 가져왔습니다.")).not.toBeNull();
    await waitFor(() => expect(screen.queryByText("결과 확인 실패")).toBeNull());
    expect(screen.getByText("완료")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "다시 확인" })).toBeNull();
  });

  it("처음 조회하는 동안과 '다시 확인' 진행 중에는 '결과 확인 중'을 보인다", async () => {
    completeWithoutFailures();
    let calls = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/import-batches/:batchId/preservation", async () => {
        calls += 1;
        if (calls === 1) {
          return HttpResponse.json(
            { code: "INTERNAL_ERROR", message: "x", traceId: "t" },
            { status: 500 },
          );
        }
        await gate;
        return HttpResponse.json({ completeness: "COMPLETE", columns: [column()] });
      }),
    );
    open();
    expect(await screen.findByText("결과 확인 실패")).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "다시 확인" }));
    expect(await screen.findByText("결과 확인 중")).not.toBeNull();
    expect(screen.queryByText("결과 확인 실패")).toBeNull();
    expect(screen.getByText("결과 확인 중").closest('[role="status"]')).not.toBeNull();
    // 다시 읽는 동안에는 지난 실패 안내를 숨기고 확인 중 안내만 보인다. 버튼은 같은 자리에 두되 누를 수 없게
    // (aria-disabled·aria-busy) 해 키보드 초점을 잃지 않게 한다(의도 변경: 사라지던 버튼을 처리 중 표시로 바꿈).
    expect(screen.queryByText(CHECK_FAILED_NOTICE)).toBeNull();
    const recheckButton = screen.getByRole("button", { name: "다시 확인" });
    expect(recheckButton.getAttribute("aria-busy")).toBe("true");
    expect(recheckButton.getAttribute("aria-disabled")).toBe("true");
    expect(
      screen.getByText(
        "가져오기 결과를 다시 확인하고 있습니다. 확인되기 전에는 완료라고 할 수 없습니다.",
      ),
    ).not.toBeNull();
    release();
    expect(await screen.findByText("원본의 업무정보를 모두 가져왔습니다.")).not.toBeNull();
    expect(screen.getByText("완료")).not.toBeNull();
    expect(calls).toBe(2);
  });

  it("응답이 오기 전에는 녹색 '완료' 대신 '결과 확인 중'을 보인다", async () => {
    completeWithoutFailures();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/import-batches/:batchId/preservation", async () => {
        await gate;
        return HttpResponse.json({ completeness: "COMPLETE", columns: [column()] });
      }),
    );
    open();
    expect(await screen.findByText("결과 확인 중")).not.toBeNull();
    expect(screen.queryByText("완료")).toBeNull();
    release();
    expect(await screen.findByText("원본의 업무정보를 모두 가져왔습니다.")).not.toBeNull();
    expect(screen.getByText("완료")).not.toBeNull();
    expect(screen.queryByText("결과 확인 중")).toBeNull();
  });

  it("실행 실패(FAILED) 배치도 조회 실패 안내와 다시 확인 버튼을 보이고, 조회 상태는 상태 영역에 전달하며 '실패' 배지는 그대로 둔다", async () => {
    batchWith({ succeeded: 50, failed: 10, skippedDuplicate: 0, unprocessed: 0 }, "FAILED");
    let calls = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/import-batches/:batchId/preservation", async () => {
        calls += 1;
        if (calls === 1) {
          return HttpResponse.json(
            { code: "INTERNAL_ERROR", message: "x", traceId: "t" },
            { status: 500 },
          );
        }
        await gate;
        return HttpResponse.json({ completeness: "INCOMPLETE_FAILED_ROWS", columns: [column()] });
      }),
    );
    open();
    expect(await screen.findByText(CHECK_FAILED_NOTICE)).not.toBeNull();
    const inStatus = (text: string) =>
      screen.queryAllByText(text).some((element) => element.closest('[role="status"]') !== null);
    // 보이는 배지는 '실패' 그대로이고, 조회 실패는 보조 기기용 글자로만 상태 영역에 전달된다.
    expect(inStatus("실패")).toBe(true);
    expect(inStatus("결과 확인 실패")).toBe(true);
    expect(screen.getByText("결과 확인 실패").className).toContain("sr-only");

    await userEvent.click(screen.getByRole("button", { name: "다시 확인" }));
    expect(await screen.findByText("결과 확인 중")).not.toBeNull();
    expect(inStatus("결과 확인 중")).toBe(true);
    expect(screen.queryByText("결과 확인 실패")).toBeNull();
    expect(screen.queryByText(CHECK_FAILED_NOTICE)).toBeNull();
    expect(inStatus("실패")).toBe(true);

    release();
    expect(await screen.findByText(UNMIGRATED_NOTICE)).not.toBeNull();
    expect(screen.queryByText("결과 확인 중")).toBeNull();
  });

  it("502여도 자동으로 다시 보내지 않고 한 번만 요청한 뒤 확인 실패로 바뀐다", async () => {
    completeWithoutFailures();
    let calls = 0;
    server.use(
      http.get("/api/import-batches/:batchId/preservation", () => {
        calls += 1;
        return HttpResponse.json(
          { code: "BAD_GATEWAY", message: "x", traceId: "t" },
          { status: 502 },
        );
      }),
    );
    open();
    expect(await screen.findByText("결과 확인 실패")).not.toBeNull();
    // 공통 클라이언트의 재시도 간격(300ms, 600ms)보다 길게 기다려도 요청이 늘지 않는다.
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(calls).toBe(1);
  });

  it("연결이 끊겨도 한 번만 요청한다", async () => {
    completeWithoutFailures();
    let calls = 0;
    server.use(
      http.get("/api/import-batches/:batchId/preservation", () => {
        calls += 1;
        return HttpResponse.error();
      }),
    );
    open();
    expect(await screen.findByText("결과 확인 실패")).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(calls).toBe(1);
  });

  it("30초 제한에 걸린 시간 초과도 다시 보내지 않고 확인 실패로 바뀐다", async () => {
    completeWithoutFailures();
    const requested: number[] = [];
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    // 30초 제한만 80ms로 줄여 시간 초과 경로를 빠르게 지난다(다른 제한은 그대로).
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
      requested.push(ms);
      return realTimeout(ms === 30_000 ? 80 : ms);
    });
    let calls = 0;
    server.use(
      http.get("/api/import-batches/:batchId/preservation", async () => {
        calls += 1;
        await delay("infinite");
        return HttpResponse.json({});
      }),
    );
    open();
    expect(await screen.findByText("결과 확인 실패")).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(requested).toContain(30_000);
    expect(calls).toBe(1);
    expect(screen.queryByText("완료")).toBeNull();
  });

  it("원본 보관 기간 경과(IMPORT_FILE_DELETED 409)는 조회 실패가 아니라 기존 확인 불가 안내다", async () => {
    completeWithoutFailures();
    server.use(
      http.get("/api/import-batches/:batchId/preservation", () =>
        HttpResponse.json(
          { code: "IMPORT_FILE_DELETED", message: "x", traceId: "t" },
          { status: 409 },
        ),
      ),
    );
    open();
    expect(await screen.findByText("보존 여부 확인 불가")).not.toBeNull();
    expect(screen.getByText(FILE_DELETED_NOTICE)).not.toBeNull();
    expect(screen.queryByText("결과 확인 실패")).toBeNull();
    expect(screen.queryByRole("button", { name: "다시 확인" })).toBeNull();
  });
});

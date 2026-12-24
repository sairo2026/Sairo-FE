// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { migrationState, resetMigrationState } from "@/mocks/handlers/migration";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { ImportBatchScreen } from "./import-batch-screen";
import {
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
});

afterAll(() => stopServer());

function completeWithoutFailures(skippedDuplicate = 0) {
  const batch = migrationState.batches.find((item) => item.detail.batchId === 301);
  if (!batch) throw new Error("모의 배치 301이 없습니다.");
  batch.detail.counts = {
    total: 60,
    succeeded: 60 - skippedDuplicate,
    failed: 0,
    skippedDuplicate,
    unprocessed: 0,
  };
  return batch;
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

  it("건너뛴 줄 수까지의 notPreservedRows는 완료 판정에서 경고하지 않고, 그 밖의 건수는 센다", () => {
    const preservation = { columns: [column({ preservedRows: 58, notPreservedRows: 2 })] };
    expect(notPreservedTotal(preservation, "COMPLETE_WITH_SKIPPED_DUPLICATES", 2)).toBe(0);
    expect(notPreservedTotal(preservation, "COMPLETE_WITH_SKIPPED_DUPLICATES", null)).toBe(0);
    expect(notPreservedTotal(preservation, "COMPLETE_WITH_EXCLUDED_COLUMNS", 2)).toBe(0);
    // 건너뛴 줄보다 많이 남으면 그 차이는 값 손실일 수 있어 경고한다.
    expect(notPreservedTotal(preservation, "COMPLETE_WITH_SKIPPED_DUPLICATES", 1)).toBe(1);
    // 건너뛴 줄이 없는데 남는 건수, 판정 없음, 순수 COMPLETE는 그대로 센다.
    expect(notPreservedTotal(preservation, "COMPLETE_WITH_EXCLUDED_COLUMNS", 0)).toBe(2);
    expect(notPreservedTotal(preservation, "COMPLETE_WITH_EXCLUDED_COLUMNS", null)).toBe(2);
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
});

describe("COMPLETE_WITH_SKIPPED_DUPLICATES", () => {
  it("완료(중복 N줄은 건너뜀)로 보이고 미이전 경고를 중복으로 띄우지 않는다", async () => {
    completeWithoutFailures(2);
    serve(
      "COMPLETE_WITH_SKIPPED_DUPLICATES",
      [column({ preservedRows: 58, notPreservedRows: 2 })],
      2,
    );
    open();
    expect(await screen.findByText("완료(중복 2줄은 건너뜀)")).not.toBeNull();
    expect(
      screen.getByText(
        "건너뛴 줄을 뺀 원본의 업무정보를 모두 이전했습니다. 중복으로 확인된 2줄은 새로 만들지 않고 건너뛰었습니다.",
      ),
    ).not.toBeNull();
    expect(screen.queryByText(/아직 이전되지 않은 정보가 남아 있어/)).toBeNull();
    expect(screen.queryByText(/아직 보존되지 않아/)).toBeNull();
    expect(screen.queryByText("일부 확인 필요")).toBeNull();
    expect(screen.getByText(/2행은 중복으로 건너뛴 줄이라 새로 만들지 않음/)).not.toBeNull();
    expect(screen.queryByText(/아직 보존되지 않음/)).toBeNull();
  });

  it("건너뛴 줄 수를 응답이 주지 않아도 배치 건수로 보여 준다", async () => {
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
  });

  it("제외한 열이 있어도 건너뛴 줄 때문에 남는 건수로 경고하지 않는다", async () => {
    completeWithoutFailures(2);
    serve(
      "COMPLETE_WITH_EXCLUDED_COLUMNS",
      [
        column({ preservedRows: 58, notPreservedRows: 2 }),
        column({
          sourceColumn: "주민번호",
          disposition: "EXCLUDED",
          targetField: null,
          preservedRows: 0,
          notPreservedRows: 60,
          excludedReason: "NOT_NEEDED",
        }),
      ],
      2,
    );
    open();
    expect(await screen.findByText(/나머지 업무정보는 모두 이전했습니다/)).not.toBeNull();
    expect(screen.queryByText(/아직 보존되지 않아/)).toBeNull();
    expect(screen.queryByText("일부 확인 필요")).toBeNull();
    expect(screen.getByText("완료")).not.toBeNull();
  });
});

describe("INCOMPLETE_LEGACY_UNVERIFIED", () => {
  it("실패 줄 고치기 안내 대신 보존 여부를 확인할 수 없다는 전용 안내를 보인다", async () => {
    completeWithoutFailures();
    serve("INCOMPLETE_LEGACY_UNVERIFIED", [column({ preservedRows: 0, notPreservedRows: 60 })]);
    open();
    expect(
      await screen.findByText(
        /원본과 대조하는 기능이 생기기 전에 만든 이전이라 원본의 값이 모두 옮겨졌는지 확인할 수 없습니다/,
      ),
    ).not.toBeNull();
    expect(screen.getByText("보존 여부 확인 불가")).not.toBeNull();
    expect(screen.queryByText(/실패한 줄은 아래에서/)).toBeNull();
    expect(screen.queryByText(/아직 이전되지 않은 정보가 남아 있어/)).toBeNull();
    expect(screen.queryByText("일부 확인 필요")).toBeNull();
    expect(screen.queryByText("완료")).toBeNull();
    // 서버가 보존 건수를 확인하지 못한 이전이므로 열별로 '보존 0행'이라고 단정하지 않는다.
    expect(screen.getByText(/값이 있는 60행\(보존 여부는 확인할 수 없음\)/)).not.toBeNull();
    expect(screen.queryByText(/0행 보존/)).toBeNull();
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
    expect(
      await screen.findByText(
        /보존되지 않음 — 이전할 항목에 연결되지 않아 값이 있는 12행의 내용이 옮겨지지 않았습니다/,
      ),
    ).not.toBeNull();
    expect(screen.getByText(/값이 있는 행이 없습니다/)).not.toBeNull();
    expect(screen.queryByText(/확인 필요:/)).toBeNull();
    expect(screen.getByText("일부 확인 필요")).not.toBeNull();
  });
});

describe("보존 현황 조회 실패", () => {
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
    ["네트워크 끊김", () => HttpResponse.error()],
  ])("%s로 실패하면 완료로 보이지 않고 다시 확인할 수 있다", async (_name, respond) => {
    completeWithoutFailures();
    let failing = true;
    server.use(
      http.get("/api/import-batches/:batchId/preservation", ({ request }) => {
        if (failing) return respond();
        void request;
        return HttpResponse.json({ completeness: "COMPLETE", columns: [column()] });
      }),
    );
    open();
    expect(await screen.findByText("결과 확인 실패")).not.toBeNull();
    expect(screen.getByText(/이전 결과를 확인하지 못했습니다/)).not.toBeNull();
    expect(screen.queryByText("완료")).toBeNull();
    expect(screen.queryByText("원본의 업무정보를 모두 이전했습니다.")).toBeNull();

    failing = false;
    await userEvent.click(screen.getByRole("button", { name: "다시 확인" }));
    expect(await screen.findByText("원본의 업무정보를 모두 이전했습니다.")).not.toBeNull();
    await waitFor(() => expect(screen.queryByText("결과 확인 실패")).toBeNull());
    expect(screen.getByText("완료")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "다시 확인" })).toBeNull();
  });

  it("보존 기능이 없는 구버전 서버(경로 없음 404)만 기존 완료 표시로 되돌아간다", async () => {
    completeWithoutFailures();
    migrationState.extraInfoSupported = false;
    open();
    expect(await screen.findByText("완료")).not.toBeNull();
    expect(screen.queryByText("결과 확인 실패")).toBeNull();
    expect(screen.queryByRole("button", { name: "다시 확인" })).toBeNull();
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
    expect(screen.getByText(/원본 파일 보관 기간이 지나/)).not.toBeNull();
    expect(screen.queryByText("결과 확인 실패")).toBeNull();
    expect(screen.queryByRole("button", { name: "다시 확인" })).toBeNull();
  });
});

describe("보존 현황 응답을 기다리는 동안", () => {
  it("응답이 오기 전에는 녹색 '완료' 대신 '결과 확인 중'을 보이고 응답 뒤 완료로 바뀐다", async () => {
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
    expect(await screen.findByText("원본의 업무정보를 모두 이전했습니다.")).not.toBeNull();
    expect(screen.getByText("완료")).not.toBeNull();
    expect(screen.queryByText("결과 확인 중")).toBeNull();
  });
});

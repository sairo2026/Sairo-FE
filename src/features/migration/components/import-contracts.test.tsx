// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import { buildMockBatch, migrationState, resetMigrationState } from "@/mocks/handlers/migration";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { ImportBatchScreen } from "./import-batch-screen";
import { ImportUploadScreen } from "./import-upload-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/import",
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

const ALL_TYPES = ["CUSTOMER", "PROPERTY", "CONTRACT"];

function openBatch(batchId: number) {
  return renderOffice(<ImportBatchScreen batchId={batchId} />, { role: "OWNER" });
}

async function fillSourceSystem(user: ReturnType<typeof userEvent.setup>) {
  const source = await screen.findByLabelText(/원본 시스템 이름/);
  await waitFor(() => expect(source.hasAttribute("disabled")).toBe(false));
  await user.type(source, "사무소 장부");
}

function captureMapping() {
  const seen: Array<{ mappings: Array<{ sourceColumn: string; targetField: string }> }> = [];
  server.use(
    http.put("/api/import-batches/:batchId/mapping", async ({ request }) => {
      seen.push((await request.clone().json()) as (typeof seen)[number]);
      return undefined;
    }),
  );
  return seen;
}

describe("계약 가져오기", () => {
  it.each([
    ["자료 종류를 보내지 않는 서버", null],
    ["계약을 받지 않는 서버", ["CUSTOMER", "PROPERTY"]],
  ])("%s에서는 계약을 고를 수 없고 지금 안내를 그대로 보인다", async (_, targetTypes) => {
    migrationState.targetTypes = targetTypes;
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    const select = await screen.findByLabelText("가져올 자료");
    expect(within(select).queryByRole("option", { name: "계약" })).toBeNull();
    expect(screen.getByText("고객과 매물 자료를 파일로 옮깁니다.")).not.toBeNull();
    expect(screen.getByText("계약·사진·PDF는 표 파일로 가져올 수 없습니다.")).not.toBeNull();
  });

  it("계약을 받는 서버에서만 계약을 고르고 가져올 순서와 열 구성을 안내한다", async () => {
    migrationState.targetTypes = ALL_TYPES;
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await user.selectOptions(await screen.findByLabelText("가져올 자료"), "계약");
    expect(
      await screen.findByText(/^고객, 매물, 계약 순서로 가져와 주세요/, { selector: "p" }),
    ).not.toBeNull();
    expect(screen.getByText("계약 파일 예시")).not.toBeNull();
    expect(screen.queryByText("계약·사진·PDF는 표 파일로 가져올 수 없습니다.")).toBeNull();
  });

  it("이을 매물과 고객, 오류를 푸는 방법을 보여 주고 고른 담당자로 실행한다", async () => {
    migrationState.targetTypes = ALL_TYPES;
    migrationState.batches.unshift(
      buildMockBatch({ batchId: 330, fileName: "계약.csv", targetType: "CONTRACT" }),
    );
    const execute = vi.fn();
    server.use(
      http.post("/api/import-batches/:batchId/execute", async ({ request }) => {
        execute(await request.clone().text());
        return undefined;
      }),
    );
    const user = userEvent.setup();
    openBatch(330);
    expect(await screen.findByText(/원본 열 이름과 함께 계약 메모에 남습니다/)).not.toBeNull();
    await fillSourceSystem(user);
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    const table = await screen.findByRole("table", { name: "미리보기 행" });
    expect(within(table).getByText("매물 501번")).not.toBeNull();
    expect(within(table).getByText("고객 701번")).not.toBeNull();
    expect(within(table).getAllByText("10,000,000원").length).toBeGreaterThan(0);
    expect(within(table).queryByText("MONTHLY")).toBeNull();
    expect(within(table).getAllByText(/매물을 먼저 가져왔는지/).length).toBeGreaterThan(0);
    expect(within(table).getAllByText(/종료 여부 칸에 아니오라고/).length).toBeGreaterThan(0);
    expect(await screen.findByText(/매물에 등록된 거래 조건은 바꾸지 않습니다/)).not.toBeNull();
    const run = screen.getByRole("button", { name: "가져오기 실행" });
    await waitFor(() => expect(run.hasAttribute("disabled")).toBe(false));
    await user.click(run);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "실행" }));
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    // 담당자를 바꾸지 않으면 서버가 실행한 사람으로 저장하므로 번호를 보내지 않는다.
    expect(execute.mock.calls[0]?.[0]).not.toContain("managingMembershipId");
  });
});

describe("원본과 저장 결과 대조", () => {
  function completed(targetType: string) {
    migrationState.batches.unshift(
      buildMockBatch({
        batchId: 331,
        targetType,
        status: "COMPLETED",
        counts: { total: 10, succeeded: 10, failed: 0, skippedDuplicate: 0, unprocessed: 0 },
        executedAt: "2026-11-09T10:30:00+09:00",
      }),
    );
  }

  it("자료 종류를 보내지 않는 서버에는 대조를 요청하지 않는다", async () => {
    completed("CUSTOMER");
    const requested = vi.fn();
    server.use(http.get("/api/import-batches/:batchId/reconciliation", requested));
    openBatch(331);
    expect(await screen.findByText("실행 결과")).not.toBeNull();
    await screen.findByRole("button", { name: "가져오기 취소" });
    expect(screen.queryByText("원본과 저장 결과 대조")).toBeNull();
    expect(requested).not.toHaveBeenCalled();
  });

  it("계약의 건수와 금액을 원본과 나란히 보인다", async () => {
    migrationState.targetTypes = ALL_TYPES;
    completed("CONTRACT");
    openBatch(331);
    expect(await screen.findByText(/원본 파일과 저장 결과가 같습니다/)).not.toBeNull();
    const table = screen.getByRole("table", { name: "계약 대조" });
    expect(within(table).getByRole("rowheader", { name: "월세" })).not.toBeNull();
    expect(within(table).getAllByText("100,000,000원")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "계약 목록 보기" }).getAttribute("href")).toBe(
      "/contracts",
    );
  });

  it("다르면 다르다고 알리고 실패한 줄로 이어 준다", async () => {
    migrationState.targetTypes = ALL_TYPES;
    completed("CUSTOMER");
    server.use(
      http.get("/api/import-batches/:batchId/reconciliation", () =>
        HttpResponse.json({ executed: true, matched: false, savedRecords: 9, contracts: [] }),
      ),
    );
    openBatch(331);
    expect(await screen.findByText(/원본과 저장 결과가 다릅니다/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "실패한 줄 확인하기" }).getAttribute("href")).toBe(
      "#import-row-results",
    );
  });

  it("파일이 지워졌거나 조회가 실패하면 같다고 말하지 않는다", async () => {
    migrationState.targetTypes = ALL_TYPES;
    completed("CUSTOMER");
    let isDeleted = false;
    server.use(
      http.get("/api/import-batches/:batchId/reconciliation", () =>
        isDeleted
          ? errorResponse(409, "IMPORT_FILE_DELETED", "파일을 지웠습니다.")
          : errorResponse(503, "SERVICE_UNAVAILABLE", "잠시 뒤 다시 시도해 주세요."),
      ),
    );
    const user = userEvent.setup();
    openBatch(331);
    const again = await screen.findByRole("button", { name: "다시 비교" });
    expect(screen.queryByText(/저장 결과가 같습니다/)).toBeNull();
    isDeleted = true;
    await user.click(again);
    expect(await screen.findByText(/저장 결과와 비교할 수 없습니다/)).not.toBeNull();
  });
});

describe("매물의 거래 조건과 담당자", () => {
  it("항목을 주지 않는 서버에서는 제안을 보이지 않는다", async () => {
    openBatch(302);
    await screen.findByRole("rowheader", { name: "급매" });
    expect(screen.queryByRole("heading", { name: "거래 조건과 담당자 연결" })).toBeNull();
  });

  it("고르지 않으면 연결하지 않고 원본 값을 메모에 남긴다", async () => {
    migrationState.dealFieldsSupported = true;
    const seen = captureMapping();
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    expect(
      (screen.getByLabelText("거래유형 열에 연결할 사이로 항목") as HTMLSelectElement).value,
    ).toBe("EXTRA_INFO");
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]?.mappings).toEqual(
      expect.arrayContaining([
        { sourceColumn: "거래유형", targetField: "EXTRA_INFO" },
        { sourceColumn: "담당자", targetField: "EXTRA_INFO" },
      ]),
    );
  });

  it("바뀔 값을 보여 주고 고른 항목만 연결한다", async () => {
    migrationState.dealFieldsSupported = true;
    const seen = captureMapping();
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    const table = screen.getByRole("table", { name: "거래 조건으로 연결할 열" });
    expect(within(table).getByText("보증금 10,000,000원")).not.toBeNull();
    const apply = screen.getByRole("button", { name: "고른 항목 연결" });
    expect(apply.hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByLabelText("위 내용대로 거래 조건을 연결합니다"));
    await user.click(apply);
    expect(await screen.findByText(/고른 열을 연결했습니다/)).not.toBeNull();
    expect(seen).toHaveLength(0);
    expect(screen.getByRole("table", { name: "담당자로 연결할 열" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]?.mappings).toEqual(
      expect.arrayContaining([
        { sourceColumn: "거래유형", targetField: "propertyDealType" },
        { sourceColumn: "보증금(만원)", targetField: "propertyDepositAmount" },
        { sourceColumn: "월세(만원)", targetField: "propertyMonthlyRentAmount" },
        { sourceColumn: "담당자", targetField: "EXTRA_INFO" },
      ]),
    );
  });

  it("거래유형 없이 금액만 연결하면 오류가 된다고 알린다", async () => {
    migrationState.dealFieldsSupported = true;
    const user = userEvent.setup();
    openBatch(302);
    const select = await screen.findByLabelText("보증금(만원) 열에 연결할 사이로 항목");
    await waitFor(() => expect(select.hasAttribute("disabled")).toBe(false));
    await user.selectOptions(select, "propertyDepositAmount");
    expect(await screen.findByText(/거래유형 없이 금액만 연결하면/)).not.toBeNull();
  });
});

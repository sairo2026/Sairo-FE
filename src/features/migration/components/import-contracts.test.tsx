// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import {
  addMockSession,
  addMockSessionFile,
  enableMockImportSessions,
  resetImportSessionState,
} from "@/mocks/handlers/import-sessions";
import { buildMockBatch, migrationState, resetMigrationState } from "@/mocks/handlers/migration";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { ToastProvider } from "@/shared/components/ui/toast";
import { OfficeAccessProvider } from "@/shared/session/office-access-context";
import { accessContext, renderOffice } from "@/shared/testing/office-render";
import { migrationKeys } from "../hooks/migration-queries";
import { supportsContractImport } from "../model/contract-import";
import { ImportBatchScreen } from "./import-batch-screen";
import { ImportSessionScreen } from "./import-session-screen";
import { ImportUploadScreen } from "./import-upload-screen";
import { ReconciliationPanel } from "./reconciliation-panel";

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
  resetImportSessionState();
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

  it("실제 종료일 열을 연결할 수 있고, 만기가 지났다고 끝난 계약으로 저장한다고 말하지 않는다", async () => {
    migrationState.targetTypes = ALL_TYPES;
    const user = userEvent.setup();
    const { unmount } = renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await user.selectOptions(await screen.findByLabelText("가져올 자료"), "계약");
    expect(await screen.findByText("실제 종료일")).not.toBeNull();
    expect(screen.queryByText(/종료된 계약으로 저장합니다/)).toBeNull();
    unmount();
    migrationState.batches.unshift(
      buildMockBatch({ batchId: 332, fileName: "계약.csv", targetType: "CONTRACT" }),
    );
    openBatch(332);
    const select =
      await screen.findByLabelText<HTMLSelectElement>("해지일 열에 연결할 사이로 항목");
    expect(select.value).toBe("contractEndedDate");
    expect(within(select).getByRole("option", { name: /^실제 종료일/ })).not.toBeNull();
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
    expect(within(table).getAllByText(/실제로 끝난 날짜를 적어/).length).toBeGreaterThan(0);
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

describe("중개보조원과 계약 자료", () => {
  // 대표가 가져오기를 허용했고, 서버가 계약까지 내려 준 경우에도 화면이 스스로 막는지 본다.
  function openAsDeputy(ui: ReactNode) {
    return render(
      <QueryClientProvider client={createQueryClient()}>
        <OfficeAccessProvider
          value={{
            role: "DEPUTY",
            canImport: true,
            isReadOnly: false,
            context: accessContext({ role: "DEPUTY", officeId: 12, accessCondition: "ACTIVE" }),
          }}
        >
          <ToastProvider>{ui}</ToastProvider>
        </OfficeAccessProvider>
      </QueryClientProvider>,
    );
  }
  const forbidden = () => screen.queryByText("접근 권한이 없습니다");

  it("서버가 계약을 받아도 대표와 소속공인중개사에게만 계약을 연다", () => {
    const list = { targetTypes: ALL_TYPES };
    expect(supportsContractImport(list, "OWNER")).toBe(true);
    expect(supportsContractImport(list, "AGENT")).toBe(true);
    expect(supportsContractImport(list, "DEPUTY")).toBe(false);
    expect(supportsContractImport(list, null)).toBe(false);
  });

  it("파일 올리기와 이력에 계약이 보이지 않는다", async () => {
    migrationState.targetTypes = ALL_TYPES;
    enableMockImportSessions();
    migrationState.batches.unshift(
      buildMockBatch({ batchId: 333, fileName: "예전 계약.csv", targetType: "CONTRACT" }),
    );
    openAsDeputy(<ImportUploadScreen />);
    // 가져오기가 아직 열리지 않은 화면이면 막힘을, 열린 화면이면 자료 종류를 기다린다.
    await waitFor(() =>
      expect(forbidden() ?? screen.queryByLabelText("가져올 자료")).not.toBeNull(),
    );
    expect(screen.queryByRole("option", { name: "계약" })).toBeNull();
    expect(screen.queryByText("예전 계약.csv")).toBeNull();
    expect(document.body.textContent).not.toMatch(/고객, 매물, 계약/);
  });

  it("계약 파일 주소로 들어와도 내용을 보이지 않는다", async () => {
    migrationState.targetTypes = ALL_TYPES;
    migrationState.batches.unshift(
      buildMockBatch({ batchId: 334, fileName: "예전 계약.csv", targetType: "CONTRACT" }),
    );
    openAsDeputy(<ImportBatchScreen batchId={334} />);
    await waitFor(() => expect(forbidden()).not.toBeNull());
    expect(screen.queryByText("예전 계약.csv")).toBeNull();
  });

  it("계약 파일이 든 묶음은 열지 않고, 다른 묶음에서도 계약을 고를 수 없다", async () => {
    migrationState.targetTypes = ALL_TYPES;
    enableMockImportSessions();
    const mixed = addMockSession({ name: "계약이 든 묶음" });
    addMockSessionFile(mixed, { fileName: "예전 계약.csv", targetType: "CONTRACT" });
    const plain = addMockSession({ name: "고객 묶음" });
    addMockSessionFile(plain, { fileName: "고객.csv", targetType: "CUSTOMER" });
    const { unmount } = openAsDeputy(<ImportSessionScreen sessionId={mixed.sessionId} />);
    await waitFor(() => expect(forbidden()).not.toBeNull());
    expect(screen.queryByText("예전 계약.csv")).toBeNull();
    unmount();
    openAsDeputy(<ImportSessionScreen sessionId={plain.sessionId} />);
    await waitFor(() => expect(forbidden() ?? screen.queryByText("고객.csv")).not.toBeNull());
    expect(screen.queryByRole("option", { name: "계약" })).toBeNull();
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

  it("묶음을 받지 않는 서버에는 대조를 요청하지 않는다", async () => {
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
    migrationState.sessions = true;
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

  it.each([2, 0])(
    "다르면 까닭을 알리고 실패한 줄이 있을 때만 이어 준다 (실패 %i줄)",
    async (failed) => {
      migrationState.sessions = true;
      completed("CUSTOMER");
      server.use(
        http.get("/api/import-batches/:batchId/reconciliation", () =>
          HttpResponse.json({
            executed: true,
            matched: false,
            savedRecords: 9,
            rows: { total: 12, succeeded: 10, failed, skipped: 0, unprocessed: 2 - failed },
            contracts: [],
          }),
        ),
      );
      openBatch(331);
      expect(
        await screen.findByText(/가져온 뒤 완전히 삭제한 자료가 있으면 다를 수 있습니다/),
      ).not.toBeNull();
      const link = screen.queryByRole("link", { name: "실패한 줄 확인하기" });
      expect(link?.getAttribute("href")).toBe(failed ? "#import-row-results" : undefined);
    },
  );

  it("같다고 확인한 뒤 다시 비교하지 못하면 앞선 결과를 거둔다", async () => {
    let isDown = false;
    server.use(
      http.get("/api/import-batches/:batchId/reconciliation", () =>
        isDown
          ? errorResponse(503, "SERVICE_UNAVAILABLE", "잠시 뒤 다시 시도해 주세요.")
          : HttpResponse.json({ executed: true, matched: true, savedRecords: 10, contracts: [] }),
      ),
    );
    const client = createQueryClient();
    client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } });
    render(
      <QueryClientProvider client={client}>
        <OfficeAccessProvider
          value={{
            role: "OWNER",
            canImport: true,
            isReadOnly: false,
            context: accessContext({ role: "OWNER", officeId: 12, accessCondition: "ACTIVE" }),
          }}
        >
          <ReconciliationPanel batchId={331} />
        </OfficeAccessProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/원본 파일과 저장 결과가 같습니다/)).not.toBeNull();
    isDown = true;
    await act(() => client.invalidateQueries({ queryKey: migrationKeys.reconciliation(331) }));
    expect(await screen.findByText(/같은지 아직 알 수 없습니다/)).not.toBeNull();
    expect(screen.queryByText(/원본 파일과 저장 결과가 같습니다/)).toBeNull();
  });

  it("파일이 지워졌거나 조회가 실패하면 같다고 말하지 않는다", async () => {
    migrationState.sessions = true;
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

describe("전화번호의 앞자리 0과 내선", () => {
  it("실행 전에는 고칠 값을 보이기만 하고, 내선 경고는 실행을 막지 않는다", async () => {
    migrationState.phoneSuggestion = true;
    migrationState.batches.unshift(buildMockBatch({ batchId: 340, fileName: "고객.csv" }));
    const correct = vi.fn();
    server.use(
      http.put("/api/import-batches/:batchId/rows/:rowNumber/correction", () => void correct()),
    );
    const user = userEvent.setup();
    openBatch(340);
    await fillSourceSystem(user);
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    const table = await screen.findByRole("table", { name: "미리보기 행" });
    expect(
      within(table).getByText(/실행한 뒤 실패한 줄에서 010-1234-5678로 고칠지 확인/),
    ).not.toBeNull();
    expect(within(table).getByText("02-1234-5678 내선 123")).not.toBeNull();
    expect(within(table).getByText(/내선을 뺀 번호로 저장하고, 원본 값은 메모에/)).not.toBeNull();
    expect(within(table).queryByRole("button", { name: /고치기/ })).toBeNull();
    const run = screen.getByRole("button", { name: "가져오기 실행" });
    await waitFor(() => expect(run.hasAttribute("disabled")).toBe(false));
    expect(correct).not.toHaveBeenCalled();
  });

  it("실패한 줄마다 전후 값을 보여 주고, 확인한 한 줄만 저장한다", async () => {
    migrationState.phoneSuggestion = true;
    const sent: Array<{ row: string; body: unknown }> = [];
    server.use(
      http.put(
        "/api/import-batches/:batchId/rows/:rowNumber/correction",
        async ({ params, request }) => {
          sent.push({ row: String(params.rowNumber), body: await request.clone().json() });
          return undefined;
        },
      ),
    );
    const user = userEvent.setup();
    openBatch(301);
    const name = "파일 15행 연락처 이 값으로 고치기";
    const apply = await screen.findByRole("button", { name });
    const row = apply.closest("li") as HTMLElement;
    expect(within(row).getByText("1015345678")).not.toBeNull();
    expect(within(row).getByText("010-1534-5678")).not.toBeNull();
    // 줄마다 따로 확인한다. 한꺼번에 고치는 버튼은 없다.
    expect(screen.getAllByRole("button", { name: /이 값으로 고치기$/ })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /모두|한꺼번에|전체/ })).toBeNull();
    expect(sent).toHaveLength(0);
    await user.click(apply);
    expect(await screen.findByText("고침 저장됨")).not.toBeNull();
    expect(sent).toEqual([{ row: "15", body: { values: { customerPhone: "010-1534-5678" } } }]);
    expect(screen.queryByRole("button", { name })).toBeNull();
    expect(
      screen.getByRole("button", { name: "파일 36행 연락처 이 값으로 고치기" }),
    ).not.toBeNull();
  });

  it("제안을 저장해도 같은 줄의 다른 칸에 입력하던 값은 지우지 않는다", async () => {
    server.use(
      http.get("/api/import-batches/:batchId/rows", () =>
        HttpResponse.json({
          rows: [
            {
              rowNumber: 15,
              outcome: "FAILED",
              label: "고객15",
              sourceId: null,
              issues: ["customerPhone", "customerEmail"].map((field) => ({
                code: "MOCK",
                field,
                fieldLabel: null,
                message: "값을 확인해 주세요.",
                fix: "고쳐 주세요.",
                correctable: true,
              })),
              skipReason: null,
              targetId: null,
              fields: [
                {
                  field: "customerPhone",
                  label: "연락처",
                  value: "1012345678",
                  corrected: false,
                  suggestedValue: "010-1234-5678",
                },
                {
                  field: "customerEmail",
                  label: "이메일",
                  value: "틀린값",
                  corrected: false,
                  suggestedValue: null,
                },
              ],
              readyToRetry: false,
            },
          ],
          summary: { succeeded: 55, failed: 5, skipped: 0 },
          page: 0,
          size: 50,
          totalElements: 1,
        }),
      ),
    );
    const user = userEvent.setup();
    openBatch(301);
    const email = (await screen.findByLabelText("이메일")) as HTMLInputElement;
    await user.clear(email);
    await user.type(email, "a@example.com");
    const apply = screen.getAllByRole("button", { name: /이 값으로 고치기$/ });
    expect(apply).toHaveLength(1);
    await user.click(apply[0] as HTMLElement);
    await waitFor(() => expect(apply[0]?.getAttribute("aria-busy")).not.toBe("true"));
    expect(email.value).toBe("a@example.com");
  });

  it("고칠 값을 보내지 않는 서버에서는 지금 화면 그대로다", async () => {
    openBatch(301);
    expect(await screen.findByRole("list", { name: "실패한 줄" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: /이 값으로 고치기$/ })).toBeNull();
    expect(screen.queryByText(/맨 앞 0이 빠진 번호로 보입니다/)).toBeNull();
  });
});

describe("다시 처리할 때의 담당자", () => {
  const failedContract = () =>
    buildMockBatch({
      batchId: 341,
      targetType: "CONTRACT",
      status: "COMPLETED",
      counts: { total: 10, succeeded: 9, failed: 1, skippedDuplicate: 0, unprocessed: 0 },
      executedAt: "2026-11-09T10:30:00+09:00",
    });

  it("고르지 않으면 처음 실행할 때의 담당자를 쓰도록 담당자를 보내지 않는다", async () => {
    migrationState.sessions = true;
    migrationState.batches.unshift(failedContract());
    const sent: string[] = [];
    server.use(
      http.post("/api/import-batches/:batchId/retry-failed", ({ request }) => {
        sent.push(new URL(request.url).search);
      }),
    );
    const user = userEvent.setup();
    openBatch(341);
    const manager = (await screen.findByLabelText("가져올 계약의 담당자")) as HTMLSelectElement;
    expect(manager.value).toBe("");
    expect(within(manager).getByRole("option", { name: "처음 실행할 때의 담당자" })).not.toBeNull();
    expect(within(manager).queryByRole("option", { name: /대표 \(기본\)/ })).toBeNull();
    const retry = screen.getByRole("button", { name: "실패한 줄만 다시 처리" });
    await waitFor(() => expect(retry.hasAttribute("disabled")).toBe(false));
    await user.click(retry);
    await waitFor(() => expect(sent).toEqual([""]));
  });
});

describe("끝난 계약의 실제 종료일", () => {
  /** 8·29행은 종료일이 없는 임대, 15행은 종료 여부가 없는 매매, 22행은 만기 전에 끝난 임대다. */
  function openFailed() {
    const batch = buildMockBatch({
      batchId: 344,
      targetType: "CONTRACT",
      status: "COMPLETED",
      counts: { total: 60, succeeded: 56, failed: 4, skippedDuplicate: 0, unprocessed: 0 },
      executedAt: "2026-11-09T10:30:00+09:00",
    });
    batch.failedRows = [8, 15, 22, 29];
    migrationState.batches.unshift(batch);
    const applied: unknown[] = [];
    const corrected: unknown[] = [];
    server.use(
      http.post("/api/import-batches/:batchId/rows/contract-end-dates", async ({ request }) => {
        applied.push(await request.clone().json());
      }),
      http.put("/api/import-batches/:batchId/rows/:rowNumber/correction", async ({ request }) => {
        corrected.push(await request.clone().json());
      }),
    );
    openBatch(344);
    return { applied, corrected };
  }

  const rowOf = async (rowNumber: number) =>
    within(await screen.findByRole("list", { name: "실패한 줄" }))
      .getByText(`파일 ${rowNumber}행`)
      .closest("li") as HTMLElement;

  it("만기일은 사용자가 고른 줄에만 종료일로 쓰고, 고르기 전에는 보내지 않는다", async () => {
    const { applied } = openFailed();
    const user = userEvent.setup();
    const first = await screen.findByRole<HTMLInputElement>("checkbox", {
      name: "파일 8행 · 만기일 2026-04-01",
    });
    const boxes = screen.getAllByRole<HTMLInputElement>("checkbox", { name: /^파일 \d+행/ });
    expect(boxes).toHaveLength(4);
    expect(boxes.some(({ checked }) => checked)).toBe(false);
    expect(screen.getByRole("checkbox", { name: "파일 15행 · 잔금일 2026-03-31" })).not.toBeNull();
    const save = screen.getByRole("button", { name: "고른 줄에 종료일 저장" });
    expect(save.hasAttribute("disabled")).toBe(true);
    expect(applied).toHaveLength(0);
    await user.click(first);
    await user.click(screen.getByRole("checkbox", { name: "파일 22행 · 만기일 2028-03-31" }));
    await user.click(save);
    expect(await screen.findByText(/1줄에 실제 종료일을 저장했습니다/)).not.toBeNull();
    expect(screen.getByText(/1줄은 날짜가 오늘보다 늦거나/)).not.toBeNull();
    expect(applied).toEqual([{ source: "TERM", rowNumbers: [8, 22] }]);
    await waitFor(async () =>
      expect(within(await rowOf(8)).getByText("고침 저장됨")).not.toBeNull(),
    );
    // 적어 둔 날짜는 다시 처리하기 전에 보고 바꿀 수 있다.
    expect(within(await rowOf(8)).getByLabelText<HTMLInputElement>("실제 종료일").value).toBe(
      "2026-04-01",
    );
    expect(within(await rowOf(15)).queryByText("고침 저장됨")).toBeNull();
    expect(within(await rowOf(22)).queryByText("고침 저장됨")).toBeNull();
  });

  it("한 줄씩 고칠 때 종료 여부와 실제 종료일을 함께 받고, 서로 맞지 않으면 보내지 않는다", async () => {
    const { applied, corrected } = openFailed();
    const user = userEvent.setup();
    const row = within(await rowOf(15));
    await user.selectOptions(row.getByLabelText("종료 여부"), "예");
    await user.click(row.getByRole("button", { name: "고친 값 저장" }));
    expect(row.getByText(/실제 종료일을 함께 적어 주세요/)).not.toBeNull();
    expect(corrected).toHaveLength(0);
    await user.type(row.getByLabelText("실제 종료일"), "2026-02-10");
    await user.click(row.getByRole("button", { name: "고친 값 저장" }));
    expect(await row.findByText("고침 저장됨")).not.toBeNull();
    expect(corrected).toEqual([
      { values: { contractEnded: "예", contractEndedDate: "2026-02-10" } },
    ]);
    expect(applied).toHaveLength(0);
  });

  it("계속되는 계약이면 종료일 없이 아니오만 저장한다", async () => {
    const { corrected } = openFailed();
    const user = userEvent.setup();
    const row = within(await rowOf(15));
    await user.selectOptions(row.getByLabelText("종료 여부"), "아니오");
    await user.click(row.getByRole("button", { name: "고친 값 저장" }));
    expect(await row.findByText("고침 저장됨")).not.toBeNull();
    expect(corrected).toEqual([{ values: { contractEnded: "아니오" } }]);
  });
});

describe("옮기지 않는 열과 취소되지 않은 계약", () => {
  function excludedColumn(nonEmptyRows: number) {
    server.use(
      http.get("/api/import-batches/:batchId/preservation", () =>
        HttpResponse.json({
          completeness: "INCOMPLETE_UNPROCESSED",
          columns: [
            {
              sourceColumn: "계좌번호",
              disposition: "EXCLUDED",
              nonEmptyRows,
              excludedReason: "SENSITIVE",
            },
            { sourceColumn: "특이사항", disposition: "EXTRA_INFO", nonEmptyRows: 60 },
          ],
        }),
      ),
    );
  }

  async function openPreview(user: ReturnType<typeof userEvent.setup>) {
    migrationState.batches.unshift(buildMockBatch({ batchId: 342, fileName: "고객.csv" }));
    openBatch(342);
    await fillSourceSystem(user);
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    const run = await screen.findByRole("button", { name: "가져오기 실행" });
    await waitFor(() => expect(run.hasAttribute("disabled")).toBe(false));
    return run;
  }

  it("값이 있는데 남지 않는 열을 실행 전에 알린다", async () => {
    migrationState.sessions = true;
    excludedColumn(12);
    const user = userEvent.setup();
    const run = await openPreview(user);
    expect(screen.getByText(/값이 있지만 사이로에 남지 않는 열이 있습니다/)).not.toBeNull();
    expect(screen.getByText(/계좌번호 · 값이 있는 12행 · 민감한 개인정보 열/)).not.toBeNull();
    await user.click(run);
    expect(
      within(screen.getByRole("dialog")).getByText(/값이 있는 열 1개는 옮기지 않습니다/),
    ).not.toBeNull();
  });

  it("제외한 열이 비어 있으면 알리지 않는다", async () => {
    migrationState.sessions = true;
    excludedColumn(0);
    await openPreview(userEvent.setup());
    expect(screen.queryByText(/사이로에 남지 않는 열이 있습니다/)).toBeNull();
  });

  it("취소되지 않은 계약은 계약에 맞는 이유를 보인다", async () => {
    const batch = buildMockBatch({ batchId: 343, targetType: "CONTRACT", status: "CANCELLED" });
    batch.detail.cancelSummary = {
      cancelledCount: 8,
      notCancelled: [
        { entityType: "CONTRACT", entityId: 21, reason: "LEGAL_RETENTION" },
        { entityType: "CONTRACT", entityId: 22, reason: "FOLLOW_UP_EDIT" },
      ],
    };
    migrationState.batches.unshift(batch);
    openBatch(343);
    expect(await screen.findByText(/계약 21: 서류가 등록된 계약/)).not.toBeNull();
    expect(screen.getByText(/계약 22: 가져온 뒤 고쳤거나 보수, 잔금, 업무/)).not.toBeNull();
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

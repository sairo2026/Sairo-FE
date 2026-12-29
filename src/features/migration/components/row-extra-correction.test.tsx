// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MOCK_HIDDEN_VALUE, migrationState, resetMigrationState } from "@/mocks/handlers/migration";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { ImportBatchScreen } from "./import-batch-screen";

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

async function firstFailedRow(): Promise<HTMLElement> {
  const list = await screen.findByRole("list", { name: "실패한 줄" });
  return within(list).getAllByRole("listitem")[0] as HTMLElement;
}

/** 서버 응답 스키마(ImportRowSchema)에 맞는 실패 줄. */
function wireRow(overrides: Record<string, unknown> = {}) {
  return {
    rowNumber: 8,
    outcome: "FAILED",
    label: "고객8",
    sourceId: "C-8",
    issues: [],
    skipReason: null,
    targetId: null,
    fields: [],
    readyToRetry: true,
    ...overrides,
  };
}

function rowsPayload(rows: unknown[]) {
  return {
    rows,
    summary: { succeeded: 55, failed: rows.length, skipped: 0 },
    page: 0,
    size: 25,
    totalElements: rows.length,
  };
}

function open() {
  return renderOffice(<ImportBatchScreen batchId={301} />, { role: "OWNER" });
}

describe("보존 열 실패 줄 열 단위 수정", () => {
  it("보존 열은 원본 열 이름 라벨로 보이고 가려진 문구는 입력칸에 올리지 않는다", async () => {
    migrationState.extraFailure = "SENSITIVE";
    open();
    const row = await firstFailedRow();
    const input = within(row).getByLabelText("증빙 메모(추가 정보)") as HTMLInputElement;
    expect(input.value).toBe("");
    expect(input.value).not.toContain(MOCK_HIDDEN_VALUE);
    expect(within(row).getByText(/저장할 수 없는 정보로 보여 값을 가렸습니다/)).not.toBeNull();
    expect(
      within(row).getByText(/주민등록번호·카드·계좌번호처럼 저장할 수 없는 정보/),
    ).not.toBeNull();
  });

  it("고친 값은 extra:열이름 키로 서버에 보낸다", async () => {
    migrationState.extraFailure = "SENSITIVE";
    let sent: unknown;
    server.use(
      http.put("/api/import-batches/:batchId/rows/:rowNumber/correction", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json(wireRow());
      }),
    );
    const user = userEvent.setup();
    open();
    const row = await firstFailedRow();
    await user.type(within(row).getByLabelText("증빙 메모(추가 정보)"), "확인 완료");
    await user.click(within(row).getByRole("button", { name: "고친 값 저장" }));
    await waitFor(() => expect(sent).toEqual({ values: { "extra:증빙 메모": "확인 완료" } }));
  });

  it("마스킹 문구를 값으로 저장하려 하면 서버에 보내지 않고 막는다", async () => {
    migrationState.extraFailure = "SENSITIVE";
    let called = false;
    server.use(
      http.put("/api/import-batches/:batchId/rows/:rowNumber/correction", () => {
        called = true;
        return HttpResponse.json(wireRow());
      }),
    );
    const user = userEvent.setup();
    open();
    const row = await firstFailedRow();
    await user.click(within(row).getByLabelText("증빙 메모(추가 정보)"));
    await user.paste(`앞 ${MOCK_HIDDEN_VALUE}`);
    await user.click(within(row).getByRole("button", { name: "고친 값 저장" }));
    expect(await within(row).findByText(/가려진 문구는 값으로 저장할 수 없습니다/)).not.toBeNull();
    expect(called).toBe(false);
  });

  it("'이 칸 비우기'는 칸을 비우는 값으로 저장한다", async () => {
    migrationState.extraFailure = "SENSITIVE";
    let sent: unknown;
    server.use(
      http.put("/api/import-batches/:batchId/rows/:rowNumber/correction", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json(wireRow());
      }),
    );
    const user = userEvent.setup();
    open();
    const row = await firstFailedRow();
    await user.click(within(row).getByRole("button", { name: "이 칸 비우기" }));
    await user.click(within(row).getByRole("button", { name: "고친 값 저장" }));
    await waitFor(() => expect(sent).toEqual({ values: { "extra:증빙 메모": "" } }));
  });

  it("너무 긴 메모 오류는 서버 문장 대신 줄이거나 제외하라는 안내를 보인다", async () => {
    migrationState.extraFailure = "TOO_LONG";
    open();
    const row = await firstFailedRow();
    expect(within(row).getByText(/값이 긴 열의 내용을 줄이거나/)).not.toBeNull();
    expect(within(row).getByText(/'제외'로 바꿔 주세요/)).not.toBeNull();
    expect(within(row).queryByText(/서버가 주는 고치는 방법/)).toBeNull();
  });

  it("합친 메모를 통째로 고치는 요청이 거절되면 열별 수정 안내를 보인다", async () => {
    server.use(
      http.put("/api/import-batches/:batchId/rows/:rowNumber/correction", () =>
        HttpResponse.json(
          {
            code: "INVALID_REQUEST",
            message: "서버 문장",
            fieldErrors: [{ field: "values.customerMemo", code: "NOT_ALLOWED", message: "x" }],
          },
          { status: 400 },
        ),
      ),
    );
    const user = userEvent.setup();
    open();
    const row = await firstFailedRow();
    const input = within(row).getByLabelText("이메일");
    await user.clear(input);
    await user.type(input, "a@b.com");
    await user.click(within(row).getByRole("button", { name: "고친 값 저장" }));
    expect(
      await within(row).findByText(/여러 열을 합친 메모라 통째로 고칠 수 없습니다/),
    ).not.toBeNull();
    expect(within(row).queryByText("서버 문장")).toBeNull();
  });

  it("그 밖의 NOT_ALLOWED 거절은 고칠 수 없는 칸이라는 일반 안내를 보인다", async () => {
    server.use(
      http.put("/api/import-batches/:batchId/rows/:rowNumber/correction", () =>
        HttpResponse.json(
          {
            code: "INVALID_REQUEST",
            message: "서버 문장",
            fieldErrors: [{ field: "values.customerEmail", code: "NOT_ALLOWED", message: "x" }],
          },
          { status: 400 },
        ),
      ),
    );
    const user = userEvent.setup();
    open();
    const row = await firstFailedRow();
    const input = within(row).getByLabelText("이메일");
    await user.clear(input);
    await user.type(input, "a@b.com");
    await user.click(within(row).getByRole("button", { name: "고친 값 저장" }));
    expect(await within(row).findByText(/이 칸은 앱에서 고칠 수 없습니다/)).not.toBeNull();
  });

  it("보존 열 오류가 없는 줄에는 extra: 칸이 나오지 않아 기존 동작을 유지한다", async () => {
    open();
    const row = await firstFailedRow();
    expect(within(row).queryByText(/추가 정보\)/)).toBeNull();
    expect(within(row).getByLabelText("이메일")).not.toBeNull();
  });
});

describe("여러 줄 보존 값과 오류 코드별 열 수정", () => {
  const EXTRA_FIELD = {
    field: "extra:방문 메모",
    label: "방문 메모",
    value: "1층 방문\n2층 확인",
    corrected: false,
  };

  it("줄바꿈이 있는 보존 값은 여러 줄 입력으로 고치고 개행을 그대로 보낸다", async () => {
    let sent: unknown;
    server.use(
      http.get("/api/import-batches/:batchId/rows", () =>
        HttpResponse.json(
          rowsPayload([
            wireRow({
              readyToRetry: false,
              issues: [
                {
                  code: "EXTRA_INFO_SENSITIVE",
                  field: "customerMemo",
                  fieldLabel: "고객 메모",
                  message: "m",
                  fix: "f",
                  correctable: true,
                },
              ],
              fields: [EXTRA_FIELD],
            }),
          ]),
        ),
      ),
      http.put("/api/import-batches/:batchId/rows/:rowNumber/correction", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json(wireRow());
      }),
    );
    const user = userEvent.setup();
    open();
    const row = await firstFailedRow();
    const input = within(row).getByLabelText("방문 메모(추가 정보)") as HTMLTextAreaElement;
    expect(input.tagName).toBe("TEXTAREA");
    expect(input.value).toBe("1층 방문\n2층 확인");
    await user.type(input, "!");
    await user.click(within(row).getByRole("button", { name: "고친 값 저장" }));
    await waitFor(() =>
      expect(sent).toEqual({ values: { "extra:방문 메모": "1층 방문\n2층 확인!" } }),
    );
  });

  it.each(["HTML_NOT_ALLOWED", "VALUE_TOO_LONG"])(
    "합친 메모의 %s 오류도 서버가 준 보존 열을 열별로 고치게 하고 합친 메모 칸은 없다",
    async (code) => {
      server.use(
        http.get("/api/import-batches/:batchId/rows", () =>
          HttpResponse.json(
            rowsPayload([
              wireRow({
                readyToRetry: false,
                issues: [
                  {
                    code,
                    field: "customerMemo",
                    fieldLabel: "고객 메모",
                    message: "m",
                    fix: "f",
                    correctable: true,
                  },
                ],
                fields: [EXTRA_FIELD],
              }),
            ]),
          ),
        ),
      );
      open();
      const row = await firstFailedRow();
      expect(within(row).getByLabelText("방문 메모(추가 정보)")).not.toBeNull();
      expect(within(row).queryByLabelText("고객 메모")).toBeNull();
      expect(within(row).getByRole("button", { name: "고친 값 저장" })).not.toBeNull();
    },
  );
});

describe("보존 판정을 얻지 못한 완료 배치", () => {
  function completeWithoutFailures() {
    const batch = migrationState.batches.find((item) => item.detail.batchId === 301);
    if (!batch) throw new Error("모의 배치 301이 없습니다.");
    batch.detail.counts = {
      total: 60,
      succeeded: 60,
      failed: 0,
      skippedDuplicate: 0,
      unprocessed: 0,
    };
    return batch;
  }

  it("원본 보관 기간이 지나(IMPORT_FILE_DELETED) 판정을 못 얻으면 완료 대신 확인 불가로 알린다", async () => {
    completeWithoutFailures();
    server.use(
      http.get("/api/import-batches/:batchId/preservation", () =>
        HttpResponse.json(
          { code: "IMPORT_FILE_DELETED", message: "서버 문장", traceId: "t" },
          { status: 409 },
        ),
      ),
    );
    open();
    expect(await screen.findByText("보존 여부 확인 불가")).not.toBeNull();
    expect(
      screen.getByText(
        "원본 파일 보관 기간이 지나 보존 여부를 확인할 수 없습니다. 모든 값이 이전됐다고 확인된 것은 아닙니다.",
      ),
    ).not.toBeNull();
    expect(screen.queryByText("완료")).toBeNull();
    expect(screen.queryByText("서버 문장")).toBeNull();
  });

  // 의도된 변경(PR #939): 구 서버 폴백 없음. 보존 현황 404는 '경로 없음'과 '배치 없음'에서 같은 응답이라
  // 404를 구버전으로 보고 완료/확인 불가로 처리하던 단언을 '결과 확인 실패 + 다시 확인'으로 바꾼다.
  it("구 서버 폴백 없음: 보존 현황이 404여도 완료 대신 결과 확인 실패로 알리고 다시 확인할 수 있다", async () => {
    const batch = completeWithoutFailures();
    batch.detail.preservation = { columns: [] };
    server.use(
      http.get("/api/import-batches/:batchId/preservation", () =>
        HttpResponse.json(
          { code: "RESOURCE_NOT_FOUND", message: "x", traceId: "t" },
          { status: 404 },
        ),
      ),
    );
    open();
    expect(await screen.findByText("결과 확인 실패")).not.toBeNull();
    expect(
      screen.getByText(
        "가져오기 결과를 확인하지 못했습니다. 모든 값이 이전됐다고 확인된 것은 아닙니다. '다시 확인'을 눌러 주세요.",
      ),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "다시 확인" })).not.toBeNull();
    expect(screen.queryByText("완료")).toBeNull();
  });

  // 의도된 변경(PR #939): 구 서버 호환을 종료했다. 구버전과 구별할 수 없는 404에서 '기존 완료 유지'를 없앤다.
  it("구 서버 폴백 없음: 보존 현황을 못 받는 서버(모의 구버전)도 녹색 완료로 보이지 않는다", async () => {
    completeWithoutFailures();
    migrationState.extraInfoSupported = false;
    open();
    expect(await screen.findByText("결과 확인 실패")).not.toBeNull();
    expect(screen.queryByText("완료")).toBeNull();
    expect(screen.queryByText("원본의 업무정보를 모두 이전했습니다.")).toBeNull();
  });
});

describe("값이 비워져 보존되지 않은 이전 결과", () => {
  it("INCOMPLETE_VALUES_NOT_PRESERVED는 전체 완료 문구 없이 줄 확인 안내를 보인다", async () => {
    migrationState.incompleteValues = true;
    const batch = migrationState.batches.find((item) => item.detail.batchId === 301);
    if (!batch) throw new Error("모의 배치 301이 없습니다.");
    batch.detail.counts = {
      total: 60,
      succeeded: 60,
      failed: 0,
      skippedDuplicate: 0,
      unprocessed: 0,
    };
    batch.mapping = { mappings: [{ sourceColumn: "성명", targetField: "customerName" }] };
    open();
    expect(await screen.findByText(/일부 값이 비워져 보존되지 않았습니다/)).not.toBeNull();
    expect(screen.queryByText("원본의 업무정보를 모두 이전했습니다.")).toBeNull();
    expect(screen.queryByText(/나머지 업무정보는 모두 이전했습니다/)).toBeNull();
    // 상단 배지도 녹색 '완료'가 아니라 중립 '일부 확인 필요'여야 한다.
    expect(screen.getByText("일부 확인 필요")).not.toBeNull();
    expect(screen.queryByText("완료")).toBeNull();
  });

  it("completeness가 COMPLETE이면 '완료' 배지를 유지한다", async () => {
    const batch = migrationState.batches.find((item) => item.detail.batchId === 301);
    if (!batch) throw new Error("모의 배치 301이 없습니다.");
    batch.detail.counts = {
      total: 60,
      succeeded: 60,
      failed: 0,
      skippedDuplicate: 0,
      unprocessed: 0,
    };
    batch.mapping = { mappings: [{ sourceColumn: "성명", targetField: "customerName" }] };
    open();
    expect(await screen.findByText("원본의 업무정보를 모두 이전했습니다.")).not.toBeNull();
    expect(screen.getByText("완료")).not.toBeNull();
    expect(screen.queryByText("일부 확인 필요")).toBeNull();
  });
});

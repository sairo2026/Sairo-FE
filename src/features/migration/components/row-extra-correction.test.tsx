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
        return HttpResponse.json({ ok: true });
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
        return HttpResponse.json({});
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
        return HttpResponse.json({});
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
  });
});

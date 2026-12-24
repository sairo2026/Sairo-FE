// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  buildMockBatch,
  migrationState,
  mockSuggestion,
  resetMigrationState,
} from "@/mocks/handlers/migration";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { ImportBatchScreen } from "./import-batch-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/import/302",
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

function openBatch(batchId: number) {
  return renderOffice(<ImportBatchScreen batchId={batchId} />, { role: "OWNER" });
}

async function fillSourceSystem(user: ReturnType<typeof userEvent.setup>) {
  const source = await screen.findByLabelText(/원본 시스템 이름/);
  await waitFor(() => expect(source.hasAttribute("disabled")).toBe(false));
  await user.type(source, "양셀-2026");
}

function captureMapping() {
  const seen: Array<Record<string, unknown>> = [];
  server.use(
    http.put("/api/import-batches/:batchId/mapping", async ({ request }) => {
      seen.push((await request.clone().json()) as Record<string, unknown>);
      return undefined;
    }),
  );
  return seen;
}

describe("미연결 열 보존(서버가 지원할 때)", () => {
  it("급매·주차·수리 상태를 기본으로 추가 정보로 보내고 비고는 메모에 연결한다", async () => {
    const seen = captureMapping();
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    await screen.findByRole("rowheader", { name: "급매" });
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toMatchObject({
      sourceSystem: "양셀-2026",
      mappings: [
        { sourceColumn: "번호", targetField: "propertySourceId" },
        { sourceColumn: "건물명", targetField: "propertyName" },
        { sourceColumn: "비고", targetField: "propertyMemo" },
        { sourceColumn: "급매", targetField: "EXTRA_INFO" },
        { sourceColumn: "주차", targetField: "EXTRA_INFO" },
        { sourceColumn: "수리 상태", targetField: "EXTRA_INFO" },
      ],
    });
    expect(seen[0]).not.toHaveProperty("excluded");
  });

  it("제외를 고르면 사유를 고르게 하고 EXCLUDED:사유코드로 보낸다", async () => {
    const seen = captureMapping();
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    await user.selectOptions(
      await screen.findByLabelText("주차 열에 연결할 사이로 항목"),
      "__EXCLUDE__",
    );
    await user.selectOptions(screen.getByLabelText("주차 열 제외 사유"), "DUPLICATE");
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).not.toHaveProperty("excluded");
    expect(seen[0]?.mappings).toEqual(
      expect.arrayContaining([{ sourceColumn: "주차", targetField: "EXCLUDED:DUPLICATE" }]),
    );
  });

  it("민감한 제목의 열은 기본으로 제외(민감 사유)하고 보존으로 바꾸면 저장을 막는다", async () => {
    const suggestion = mockSuggestion("PROPERTY");
    suggestion.sourceColumns.push({
      name: "주민등록번호",
      sampleValues: ["-"],
      mappedTargetField: null,
    });
    server.use(
      http.get("/api/import-batches/:batchId/mapping-suggestion", () =>
        HttpResponse.json(suggestion),
      ),
    );
    const seen = captureMapping();
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    const select = (await screen.findByLabelText(
      "주민등록번호 열에 연결할 사이로 항목",
    )) as HTMLSelectElement;
    expect(select.value).toBe("__EXCLUDE__");
    expect((screen.getByLabelText("주민등록번호 열 제외 사유") as HTMLSelectElement).value).toBe(
      "SENSITIVE",
    );
    await user.selectOptions(select, "EXTRA_INFO");
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    expect(screen.getByText(/주민등록번호 열은 .*보존할 수 없습니다/)).not.toBeNull();
    expect(seen).toHaveLength(0);
    await user.selectOptions(select, "__EXCLUDE__");
    // 저장 버튼은 연속 클릭 보호가 있어 첫 클릭 직후 잠시 받지 않는다.
    await new Promise((resolve) => setTimeout(resolve, 700));
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]?.mappings).toEqual(
      expect.arrayContaining([{ sourceColumn: "주민등록번호", targetField: "EXCLUDED:SENSITIVE" }]),
    );
  });

  it("추천 항목을 바꾸면 이전 추천 표시가 남지 않는다", async () => {
    const user = userEvent.setup();
    openBatch(302);
    const row = (await screen.findByRole("rowheader", { name: "건물명" })).closest(
      "tr",
    ) as HTMLElement;
    expect(within(row).getByText("직접 확인 필요")).not.toBeNull();
    expect(within(row).getByText(/주소·동·호수/)).not.toBeNull();
    await user.selectOptions(
      screen.getByLabelText("건물명 열에 연결할 사이로 항목"),
      "propertyMemo",
    );
    expect(within(row).queryByText("직접 확인 필요")).toBeNull();
    expect(within(row).getByText("메모로 보존")).not.toBeNull();
    expect(screen.queryByText(/주소·동·호수/)).toBeNull();
  });
});

describe("구버전 서버(보존 미지원)", () => {
  it("보존한다고 표시하지 않고 보내지도 않으며 이전되지 않는다고 알린다", async () => {
    migrationState.extraInfoSupported = false;
    const seen = captureMapping();
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    const select = (await screen.findByLabelText(
      "급매 열에 연결할 사이로 항목",
    )) as HTMLSelectElement;
    expect(select.value).toBe("");
    expect(within(select).queryByRole("option", { name: "추가 정보로 보존" })).toBeNull();
    expect(within(select).queryByRole("option", { name: /제외/ })).toBeNull();
    expect(screen.getAllByText("연결되지 않은 열은 이전되지 않습니다.").length).toBeGreaterThan(0);
    expect(
      screen.getByText(/이 서버 버전에서는 연결하지 않은 열의 내용이 사이로에 저장되지 않습니다/),
    ).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(JSON.stringify(seen[0])).not.toMatch(/EXTRA_INFO|EXCLUDED/);
  });
});

describe("이전 결과의 보존 현황", () => {
  function completedBatch(counts: { failed: number; unprocessed: number }, withExcluded = true) {
    const batch = buildMockBatch({
      batchId: 310,
      fileName: "매물목록.xlsx",
      targetType: "PROPERTY",
      status: "COMPLETED",
      counts: {
        total: 60,
        succeeded: 60 - counts.failed,
        failed: counts.failed,
        skippedDuplicate: 0,
        unprocessed: counts.unprocessed,
      },
      executedAt: "2026-11-09T10:30:00+09:00",
      version: 4,
    });
    batch.mapping = {
      mappings: [
        { sourceColumn: "건물명", targetField: "propertyName" },
        { sourceColumn: "급매", targetField: "EXTRA_INFO" },
        ...(withExcluded ? [{ sourceColumn: "주차", targetField: "EXCLUDED:NOT_NEEDED" }] : []),
      ],
    };
    migrationState.batches.push(batch);
  }

  it("실패가 남으면 전체 이전이 끝난 것이 아니라고 알리고 열별 현황과 제외 사유를 보인다", async () => {
    completedBatch({ failed: 5, unprocessed: 0 });
    openBatch(310);
    await screen.findByText(/전체 이전이 끝난 것이 아닙니다/);
    expect(screen.queryByText("원본의 업무정보를 모두 이전했습니다.")).toBeNull();
    expect(screen.getByText(/사유: 이전할 필요 없음/)).not.toBeNull();
    expect(screen.getByText("확인이 필요한 행")).not.toBeNull();
    expect(screen.getByRole("button", { name: "실패한 줄만 다시 처리" })).not.toBeNull();
  });

  it("모두 이전됐고 서버가 COMPLETE라고 할 때만 완료라고 알린다", async () => {
    completedBatch({ failed: 0, unprocessed: 0 }, false);
    openBatch(310);
    await screen.findByText("원본의 업무정보를 모두 이전했습니다.");
    expect(screen.queryByText(/전체 이전이 끝난 것이 아닙니다/)).toBeNull();
  });

  it("제외한 열이 있으면 전체 완료라 하지 않고 제외 사유와 함께 알린다", async () => {
    completedBatch({ failed: 0, unprocessed: 0 });
    openBatch(310);
    await screen.findByText(/제외한 열을 뺀 나머지 업무정보는 모두 이전했습니다/);
    expect(screen.queryByText("원본의 업무정보를 모두 이전했습니다.")).toBeNull();
    expect(screen.getByText(/사유: 이전할 필요 없음/)).not.toBeNull();
  });

  it("보존 현황을 읽지 못하면(대표 아님·404) 완료나 보존을 주장하지 않는다", async () => {
    completedBatch({ failed: 0, unprocessed: 0 }, false);
    server.use(
      http.get("/api/import-batches/:batchId/preservation", () =>
        HttpResponse.json(
          { code: "RESOURCE_NOT_FOUND", message: "없음", status: 404 },
          { status: 404 },
        ),
      ),
    );
    openBatch(310);
    await screen.findByText("실행 결과");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByText("원본의 업무정보를 모두 이전했습니다.")).toBeNull();
    expect(screen.queryByText("추가 정보 보존 현황")).toBeNull();
  });

  it("구버전 서버 응답에는 완료나 보존을 주장하지 않는다", async () => {
    completedBatch({ failed: 0, unprocessed: 0 });
    migrationState.extraInfoSupported = false;
    openBatch(310);
    await screen.findByText("실행 결과");
    expect(screen.queryByText("원본의 업무정보를 모두 이전했습니다.")).toBeNull();
    expect(screen.queryByText("추가 정보 보존 현황")).toBeNull();
  });
});

void HttpResponse;

// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  buildMockBatch,
  withMockSensitiveFlags,
  migrationState,
  mockSuggestion,
  resetMigrationState,
} from "@/mocks/handlers/migration";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import workbook from "../model/workbook.json";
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
  it("표준 제목에서 사용자가 빈 연결을 채워도 확정 전에는 저장하지 않는다", async () => {
    const data = mockSuggestion("PROPERTY");
    const fields = [
      "propertySourceId",
      "propertyName",
      "propertyAddress",
      "propertyAddressDetail",
      "exclusiveAreaSqm",
      "commonAreaSqm",
      "supplyAreaSqm",
      "landAreaSqm",
      "grossFloorAreaSqm",
      "moveInDate",
      "moveInNegotiable",
      "maintenanceFeeAmount",
      "maintenanceFeeItems",
      "occupancyStatus",
      "propertyDescription",
      "propertyMemo",
    ];
    const response = {
      ...data,
      sourceColumns: workbook.매물.map((name) => ({
        name,
        sampleValues: [],
        mappedTargetField: null,
      })),
      availableTargetFields: fields.map((field, i) => ({
        field,
        label: workbook.매물[i],
        type: "string",
        required: field === "propertyName",
      })),
      suggestedMappings: [],
    };
    server.use(
      http.get("/api/import-batches/:batchId/mapping-suggestion", () =>
        HttpResponse.json(response),
      ),
    );
    const seen = captureMapping();
    const user = userEvent.setup();
    openBatch(302);
    const fill = await screen.findByRole("button", { name: "표준 양식의 미연결 열 채우기" });
    expect(screen.getByText(/기본주소에 연결한 열이 없습니다/)).toBeTruthy();
    await user.click(fill);
    expect(screen.queryByText(/기본주소에 연결한 열이 없습니다/)).toBeNull();
    expect(
      (screen.getByLabelText("매물번호 열에 연결할 사이로 항목") as HTMLSelectElement).value,
    ).toBe("propertySourceId");
    expect(screen.queryByText("표준 양식의 미연결 열 채우기")).toBeNull();
    expect(seen).toHaveLength(0);
  });

  it("열 연결 조회가 실패하면 저장된 미리보기가 있어도 실행을 막는다", async () => {
    const batch = buildMockBatch({
      batchId: 380,
      targetType: "PROPERTY",
      status: "MAPPING",
      version: 2,
    });
    batch.mappingSaved = true;
    migrationState.batches.push(batch);
    server.use(
      http.get(
        "/api/import-batches/380/mapping-suggestion",
        () => new HttpResponse(null, { status: 503 }),
      ),
    );
    openBatch(380);
    const run = await screen.findByRole("button", { name: "가져오기 실행" });
    await screen.findByText(/열 연결과 출처를 확인하고/);
    expect(run.hasAttribute("disabled")).toBe(true);
  });

  it("미리보기 후 연결을 바꾸면 이전 내용으로 실행할 수 없다", async () => {
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    const run = await screen.findByRole("button", { name: "가져오기 실행" });
    await waitFor(() => expect(run.hasAttribute("disabled")).toBe(false));
    await user.selectOptions(screen.getByLabelText("건물명 열에 연결할 사이로 항목"), "EXTRA_INFO");
    expect(run.hasAttribute("disabled")).toBe(true);
  });

  it("모든 열이 보존인 경우 시트와 헤더를 안내하고 전송하지 않는다", async () => {
    const data = mockSuggestion("PROPERTY");
    data.sourceColumns.forEach((col) => {
      col.mappedTargetField = null;
    });
    data.suggestedMappings = [];
    server.use(
      http.get("/api/import-batches/:batchId/mapping-suggestion", () => HttpResponse.json(data)),
    );
    const seen = captureMapping();
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    expect(await screen.findByText(/매물 시트와 첫 행/)).toBeTruthy();
    const save = screen.getByRole("button", { name: "매핑 확정하고 미리보기" });
    expect(save.hasAttribute("disabled")).toBe(true);
    await user.click(save);
    expect(seen).toHaveLength(0);
    await user.selectOptions(
      screen.getByLabelText("건물명 열에 연결할 사이로 항목"),
      "propertyName",
    );
    expect(save.hasAttribute("disabled")).toBe(false);
  });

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

  it("매물 파일이면 연결할 수 없는 거래 항목을 알리고 서버가 준 항목만 안내에서 뺀다", async () => {
    const { unmount } = openBatch(302);
    expect(
      (await screen.findByText(/거래유형, 매매가, 보증금, 월세, 담당자는 따로 저장할 항목이 없어/))
        .textContent,
    ).toMatch(/메모에만 남고[\s\S]*검색에는 나오지 않습니다[\s\S]*매물 수정에서/);
    unmount();
    const suggestion = mockSuggestion("PROPERTY");
    const offer = (field: string, label: string) =>
      suggestion.availableTargetFields.push({ field, label, type: "string", required: false });
    offer("salePrice", "매매가");
    server.use(
      http.get("/api/import-batches/:batchId/mapping-suggestion", () =>
        HttpResponse.json(suggestion),
      ),
    );
    // 매매가 하나만 생겨도 나머지 안내는 남아야 한다.
    const second = openBatch(302);
    expect(
      await screen.findByText(/^거래유형, 보증금, 월세, 담당자는 따로 저장할 항목이 없어/),
    ).not.toBeNull();
    second.unmount();
    offer("dealType", "거래유형");
    offer("deposit", "보증금");
    offer("monthlyRent", "월세");
    offer("manager", "담당자");
    openBatch(302);
    await screen.findByRole("rowheader", { name: "급매" });
    expect(screen.queryByText(/따로 저장할 항목이 없어/)).toBeNull();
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

  it("모의 서버가 SENSITIVE로 내려 준 열(주민등록번호)은 제외만 고를 수 있다", async () => {
    const suggestion = mockSuggestion("PROPERTY");
    suggestion.sourceColumns.push({
      name: "주민등록번호",
      sampleValues: ["-"],
      mappedTargetField: null,
    });
    const flagged = withMockSensitiveFlags(suggestion);
    server.use(
      http.get("/api/import-batches/:batchId/mapping-suggestion", () => HttpResponse.json(flagged)),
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
    const enabled = Array.from(select.options)
      .filter((option) => !option.disabled)
      .map((option) => option.value);
    expect(enabled).toEqual(["__EXCLUDE__"]);
    expect(screen.getByText(/제외만 할 수 있습니다/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]?.mappings).toEqual(
      expect.arrayContaining([{ sourceColumn: "주민등록번호", targetField: "EXCLUDED:SENSITIVE" }]),
    );
  });

  it("서버가 민감하다고 하지 않은 '매물등록번호' 열은 잠기지 않고 연결·보존할 수 있다", async () => {
    const suggestion = mockSuggestion("PROPERTY");
    suggestion.sourceColumns.push({
      name: "매물등록번호",
      sampleValues: ["R-1"],
      mappedTargetField: null,
    });
    server.use(
      http.get("/api/import-batches/:batchId/mapping-suggestion", () =>
        HttpResponse.json(withMockSensitiveFlags(suggestion)),
      ),
    );
    const seen = captureMapping();
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    const select = (await screen.findByLabelText(
      "매물등록번호 열에 연결할 사이로 항목",
    )) as HTMLSelectElement;
    expect(select.value).toBe("EXTRA_INFO");
    expect(Array.from(select.options).every((option) => !option.disabled)).toBe(true);
    await user.selectOptions(select, "propertyMemo");
    expect(screen.queryByText(/제외만 할 수 있습니다|어떤 항목에도 연결하거나/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]?.mappings).toEqual(
      expect.arrayContaining([{ sourceColumn: "매물등록번호", targetField: "propertyMemo" }]),
    );
  });

  it("서버가 EXCLUDED/SENSITIVE로 준 열은 화면에서도 제외만 고를 수 있다", async () => {
    const suggestion = mockSuggestion("PROPERTY");
    suggestion.sourceColumns.push({
      name: "증빙 서류",
      sampleValues: ["-"],
      mappedTargetField: null,
      disposition: "EXCLUDED",
      excludedReason: "SENSITIVE",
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
      "증빙 서류 열에 연결할 사이로 항목",
    )) as HTMLSelectElement;
    expect(select.value).toBe("__EXCLUDE__");
    expect(
      Array.from(select.options)
        .filter((option) => !option.disabled)
        .map((option) => option.value),
    ).toEqual(["__EXCLUDE__"]);
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]?.mappings).toEqual(
      expect.arrayContaining([{ sourceColumn: "증빙 서류", targetField: "EXCLUDED:SENSITIVE" }]),
    );
  });

  it("저장이 보존 불가로 400이면 어떤 열을 제외로 바꿔야 하는지 안내한다", async () => {
    server.use(
      http.put("/api/import-batches/:batchId/mapping", () =>
        HttpResponse.json(
          {
            code: "INVALID_REQUEST",
            message: "ERROR raw",
            fieldErrors: [
              {
                field: "mappings[].targetField",
                code: "NOT_ALLOWED",
                message: "서버 원문 문장",
              },
            ],
          },
          { status: 400 },
        ),
      ),
    );
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    await screen.findByRole("rowheader", { name: "급매" });
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    const alert = await screen.findByText(
      /저장할 수 없는 정보로 보이는 열이 있어 저장하지 못했습니다/,
    );
    expect(alert.textContent).toMatch(/급매/);
    expect(alert.textContent).toMatch(/제외/);
    expect(screen.queryByText(/ERROR raw|서버 원문 문장/)).toBeNull();
  });

  it("모의 서버는 서버 목록과 같은 범위의 민감한 열 제목을 400으로 거절한다", async () => {
    for (const sourceColumn of ["여권번호", "외국인등록번호", "CVV", "OTP", "SSN"]) {
      const version = migrationState.batches.find((item) => item.detail.batchId === 302)?.detail
        .version;
      const response = await fetch("/api/import-batches/302/mapping", {
        method: "PUT",
        headers: { "Content-Type": "application/json", "If-Match": String(version) },
        body: JSON.stringify({
          sourceSystem: "양셀",
          mappings: [{ sourceColumn, targetField: "propertyDescription" }],
        }),
      });
      expect(response.status, sourceColumn).toBe(400);
    }
  });

  it("모의 서버도 민감한 제목의 열을 메모·설명·보존에 연결하면 400으로 거절한다", async () => {
    for (const targetField of ["propertyMemo", "propertyDescription", "EXTRA_INFO"]) {
      const version = migrationState.batches.find((item) => item.detail.batchId === 302)?.detail
        .version;
      const response = await fetch("/api/import-batches/302/mapping", {
        method: "PUT",
        headers: { "Content-Type": "application/json", "If-Match": String(version) },
        body: JSON.stringify({
          sourceSystem: "양셀",
          mappings: [{ sourceColumn: "카드번호", targetField }],
        }),
      });
      expect(response.status).toBe(400);
    }
  });

  it("추천 항목을 바꾸면 이전 추천 표시가 남지 않는다", async () => {
    const user = userEvent.setup();
    openBatch(302);
    const name = (await screen.findByRole("rowheader", { name: "건물명" })).closest(
      "tr",
    ) as HTMLElement;
    // 건물명 0.95 EXACT: 확인 요청 없이 자동 추천, 매물명 사용 가능 여부 안내는 항상 보인다.
    expect(within(name).getByText("자동 추천")).not.toBeNull();
    expect(within(name).getByText(/주소·동·호수/)).not.toBeNull();
    await user.selectOptions(
      screen.getByLabelText("건물명 열에 연결할 사이로 항목"),
      "propertyMemo",
    );
    expect(within(name).queryByText("자동 추천")).toBeNull();
    expect(within(name).getByText("메모로 보존")).not.toBeNull();
    expect(within(name).queryByText(/주소·동·호수/)).toBeNull();

    // 번호 0.60 WEAK_ALIAS(확인 필요): 추천에서 벗어나면 확인 필요 표시가 사라진다.
    const number = (await screen.findByRole("rowheader", { name: "번호" })).closest(
      "tr",
    ) as HTMLElement;
    expect(within(number).getByText("직접 확인 필요")).not.toBeNull();
    await user.selectOptions(screen.getByLabelText("번호 열에 연결할 사이로 항목"), "EXTRA_INFO");
    expect(within(number).queryByText("직접 확인 필요")).toBeNull();
    expect(within(number).getByText("추가 정보로 보존", { selector: "span" })).not.toBeNull();
  });
});

describe("구버전 서버(보존 미지원)", () => {
  it("보존한다고 표시하지 않고 보내지도 않으며 가져오지 않는다고 알린다", async () => {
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
    expect(screen.getAllByText("연결되지 않은 열은 가져오지 않습니다.").length).toBeGreaterThan(0);
    expect(
      screen.getByText(/이 서버 버전에서는 연결하지 않은 열의 내용이 사이로에 저장되지 않습니다/),
    ).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(JSON.stringify(seen[0])).not.toMatch(/EXTRA_INFO|EXCLUDED/);
  });

  it("서버 정보가 없으면 제목이 여권번호여도 잠그지 않는다", async () => {
    migrationState.extraInfoSupported = false;
    const suggestion = mockSuggestion("PROPERTY");
    suggestion.sourceColumns.push({
      name: "여권번호",
      sampleValues: ["-"],
      mappedTargetField: null,
    });
    server.use(
      http.get("/api/import-batches/:batchId/mapping-suggestion", () =>
        HttpResponse.json(suggestion),
      ),
    );
    openBatch(302);
    const select = (await screen.findByLabelText(
      "여권번호 열에 연결할 사이로 항목",
    )) as HTMLSelectElement;
    expect(select.value).toBe("");
    expect(Array.from(select.options).every((option) => !option.disabled)).toBe(true);
    expect(screen.queryByText(/제외만 할 수 있습니다|어떤 항목에도 연결하거나/)).toBeNull();
  });
});

describe("가져오기 결과의 보존 현황", () => {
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

  it("실패가 남으면 전체 가져오기가 끝난 것이 아니라고 알리고 열별 현황과 제외 사유를 보인다", async () => {
    completedBatch({ failed: 5, unprocessed: 0 });
    openBatch(310);
    await screen.findByText(/전체 가져오기가 끝난 것이 아닙니다/);
    expect(screen.queryByText("원본의 업무정보를 모두 가져왔습니다.")).toBeNull();
    expect(screen.getByText(/사유: 가져올 필요 없음/)).not.toBeNull();
    // 운영 BE 보존 응답에는 extraInfoRows·reviewRows가 없으므로 화면도 '확인이 필요한 행' 요약을 만들지 않는다(의도된 변경).
    expect(screen.queryByText("확인이 필요한 행")).toBeNull();
    expect(screen.queryByText("추가 정보를 남기는 행")).toBeNull();
    expect(screen.getByRole("button", { name: "실패한 줄만 다시 처리" })).not.toBeNull();
  });

  it("모두 가져왔고 서버가 COMPLETE라고 할 때만 완료라고 알린다", async () => {
    completedBatch({ failed: 0, unprocessed: 0 }, false);
    openBatch(310);
    await screen.findByText("원본의 업무정보를 모두 가져왔습니다.");
    expect(screen.queryByText(/전체 가져오기가 끝난 것이 아닙니다/)).toBeNull();
  });

  it("제외한 열이 있으면 전체 완료라 하지 않고 제외 사유와 함께 알린다", async () => {
    completedBatch({ failed: 0, unprocessed: 0 });
    openBatch(310);
    await screen.findByText(/제외한 열을 뺀 나머지 업무정보는 모두 가져왔습니다/);
    expect(screen.queryByText("원본의 업무정보를 모두 가져왔습니다.")).toBeNull();
    expect(screen.getByText(/사유: 가져올 필요 없음/)).not.toBeNull();
  });

  it("제외 열을 뺀 표준 매핑 열에 미보존 값이 있으면 COMPLETE_WITH_EXCLUDED_COLUMNS여도 완료라 하지 않고 건수를 알린다", async () => {
    completedBatch({ failed: 0, unprocessed: 0 });
    server.use(
      http.get("/api/import-batches/:batchId/preservation", () =>
        HttpResponse.json({
          completeness: "COMPLETE_WITH_EXCLUDED_COLUMNS",
          columns: [
            {
              sourceColumn: "건물명",
              disposition: "MAPPED",
              targetField: "propertyName",
              nonEmptyRows: 60,
              preservedRows: 57,
              notPreservedRows: 3,
            },
            {
              sourceColumn: "주차",
              disposition: "EXCLUDED",
              nonEmptyRows: 60,
              preservedRows: 0,
              notPreservedRows: 60,
              excludedReason: "NOT_NEEDED",
            },
          ],
        }),
      ),
    );
    openBatch(310);
    await screen.findByText(/3건의 값이 아직 보존되지 않아 전체 가져오기가 끝난 것이 아닙니다/);
    expect(screen.queryByText(/제외한 열을 뺀 나머지 업무정보는 모두 가져왔습니다/)).toBeNull();
    expect(screen.queryByText("원본의 업무정보를 모두 가져왔습니다.")).toBeNull();
    expect(screen.getByText(/3행은 아직 보존되지 않음/)).not.toBeNull();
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
    expect(screen.queryByText("원본의 업무정보를 모두 가져왔습니다.")).toBeNull();
    expect(screen.queryByText("추가 정보 보존 현황")).toBeNull();
  });

  it("구버전 서버 응답에는 완료나 보존을 주장하지 않는다", async () => {
    completedBatch({ failed: 0, unprocessed: 0 });
    migrationState.extraInfoSupported = false;
    openBatch(310);
    await screen.findByText("실행 결과");
    expect(screen.queryByText("원본의 업무정보를 모두 가져왔습니다.")).toBeNull();
    expect(screen.queryByText("추가 정보 보존 현황")).toBeNull();
  });
});

void HttpResponse;

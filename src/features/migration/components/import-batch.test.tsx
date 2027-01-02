// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { launchAvailabilityFixture } from "@/mocks/handlers";
import {
  buildMockBatch,
  migrationState,
  mockSuggestion,
  resetMigrationState,
} from "@/mocks/handlers/migration";
import { server, startMockServer } from "@/mocks/server";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { renderOffice } from "@/shared/testing/office-render";
import { migrationKeys } from "../hooks/migration-queries";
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

function openBatch(
  batchId: number,
  options: Parameters<typeof renderOffice>[1] = { role: "OWNER" },
) {
  return renderOffice(<ImportBatchScreen batchId={batchId} />, options);
}

async function fillSourceSystem(user: ReturnType<typeof userEvent.setup>) {
  const source = await screen.findByLabelText(/원본 시스템 이름/);
  await waitFor(() => expect(source.hasAttribute("disabled")).toBe(false));
  await user.type(source, "양셀-2026");
}

async function toPreviewWithUser(user: ReturnType<typeof userEvent.setup>) {
  openBatch(302);
  await fillSourceSystem(user);
  await user.click(await screen.findByRole("button", { name: "매핑 확정하고 미리보기" }));
  await screen.findByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.");
}

function closeCustomerIntake() {
  server.use(
    http.get("/api/public/launch-availability", () =>
      HttpResponse.json({ ...launchAvailabilityFixture, customerIntake: false }),
    ),
  );
}

describe("매핑 검토", () => {
  it("접수 제한 때에는 기존 시트와 매핑을 보여주고 저장만 막는다", async () => {
    closeCustomerIntake();
    openBatch(302);
    await screen.findByText(/데이터 가져오기도 제한됩니다/);
    const sheet = await screen.findByLabelText("가져올 시트");
    expect(sheet.hasAttribute("disabled")).toBe(true);
    const mapping = await screen.findByRole("button", { name: "매핑 확정하고 미리보기" });
    expect(mapping.hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("link", { name: "가져오기 이력" }).getAttribute("href")).toBe(
      "/import",
    );
  });
  it("추천 점수 퍼센트 대신 상태를 보여 주고, 연결 안 된 열은 추가 정보로 보존한다고 알린다", async () => {
    openBatch(302);
    const row = (await screen.findByRole("rowheader", { name: "번호" })).closest(
      "tr",
    ) as HTMLElement;
    expect(within(row).getByText("P-1, P-2")).not.toBeNull();
    // 의도된 변경: 규칙 기반 헤더 일치 점수(95% 등)는 성공 확률로 오해되므로 화면에 쓰지 않는다.
    expect(screen.queryByText(/\d+%/)).toBeNull();
    expect(within(row).getByText("직접 확인 필요")).not.toBeNull();
    expect((screen.getByLabelText("번호 열에 연결할 사이로 항목") as HTMLSelectElement).value).toBe(
      "propertySourceId",
    );
    expect((screen.getByLabelText("급매 열에 연결할 사이로 항목") as HTMLSelectElement).value).toBe(
      "EXTRA_INFO",
    );
    expect(screen.queryByText("연결되지 않은 열은 가져오지 않습니다.")).toBeNull();
    expect(
      screen.getByText(/AI가 맞다고 보증하는 것도, 가져오기가 성공할 확률도 아니니/),
    ).not.toBeNull();
  });

  it("행 수를 아직 모를 때에는 읽는 중이라고 하지 않고 확인 방법을 알려 준다", async () => {
    migrationState.batches.push(
      buildMockBatch({ batchId: 305, targetType: "CUSTOMER", rowCount: null }),
    );
    openBatch(305);
    await screen.findByText("행 수는 매핑을 확정한 뒤 미리보기에서 확인합니다.");
    expect(screen.queryByText("시트를 읽는 중입니다.")).toBeNull();
  });

  it("행 수를 알면 가져올 행 수를 보여준다", async () => {
    openBatch(302);
    await screen.findByText("60행을 가져올 대상으로 읽었습니다.");
  });

  it("원본 시스템 이름이 없으면 저장하지 않는다", async () => {
    const user = userEvent.setup();
    openBatch(302);
    const mapping = await screen.findByRole("button", { name: "매핑 확정하고 미리보기" });
    await waitFor(() => expect(mapping.hasAttribute("disabled")).toBe(false));
    await user.click(mapping);
    expect(screen.getByText("원본 시스템 이름을 입력해 주세요.")).not.toBeNull();
    expect(migrationState.batches[1]?.mappingSaved).toBe(false);
  });

  it("필수 항목을 연결하지 않으면 항목 이름과 함께 알려 준다", async () => {
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    // 의도된 변경: 보존을 지원하는 서버에는 '연결 안 함'이 없고 '추가 정보로 보존'이 대신 있다.
    await user.selectOptions(
      await screen.findByLabelText("건물명 열에 연결할 사이로 항목"),
      "EXTRA_INFO",
    );
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    expect(screen.getByText("매물명 항목을 한 열에 연결해 주세요.")).not.toBeNull();
  });

  it("같은 항목을 두 열에 연결하면 막는다", async () => {
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    await user.selectOptions(
      await screen.findByLabelText("비고 열에 연결할 사이로 항목"),
      "propertyName",
    );
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    expect(
      screen.getByText("매물명 항목이 여러 열에 연결되어 있습니다. 한 열만 연결해 주세요."),
    ).not.toBeNull();
  });

  it("고객 가져오기면 고객 항목을 고르게 한다", async () => {
    openBatch(302);
    expect(await screen.findByLabelText("번호 열에 연결할 사이로 항목")).not.toBeNull();
    cleanup();
    migrationState.batches.push(buildMockBatch({ batchId: 303, targetType: "CUSTOMER" }));
    openBatch(303);
    const select = (await screen.findByLabelText(
      "성명 열에 연결할 사이로 항목",
    )) as HTMLSelectElement;
    expect(within(select).getByRole("option", { name: "고객명 (필수)" })).not.toBeNull();
  });

  it("계약 종류는 연결할 항목이 없다는 안내를 보여준다", async () => {
    migrationState.batches.push(buildMockBatch({ batchId: 304, targetType: "CONTRACT" }));
    openBatch(304);
    expect(await screen.findByText(/연결할 수 있는 항목이 없습니다/)).not.toBeNull();
  });

  it("저장하면 미리보기 요약과 오류 행을 보여준다", async () => {
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    await user.click(await screen.findByRole("button", { name: "매핑 확정하고 미리보기" }));
    expect(
      await screen.findByText("매핑을 저장했습니다. 미리보기를 확인해 주세요."),
    ).not.toBeNull();
    const summary = await screen.findByText("오류 행");
    expect(summary.nextElementSibling?.textContent).toBe("8");
    expect(screen.getByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.")).not.toBeNull();
    expect(screen.getAllByText(/\[오류\] 고객명이 비어 있습니다./).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\[경고\]/).length).toBeGreaterThan(0);
    expect(screen.getByText(/오류가 있는 행은 실행할 때 가져오지 않고/)).not.toBeNull();
    expect(screen.getByText(/양셀-2026 C-11/)).not.toBeNull();
  });

  it("매핑 저장이 서버 검증에 실패하면 문구를 보여준다", async () => {
    server.use(
      http.put("/api/import-batches/:batchId/mapping", () => mockErrors.versionConflict(2)),
    );
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    await user.click(await screen.findByRole("button", { name: "매핑 확정하고 미리보기" }));
    expect(await screen.findAllByText(/다른 곳에서 먼저 바뀌었습니다/)).not.toHaveLength(0);
  });

  it("없는 파일이면 찾을 수 없음 화면을 보여준다", async () => {
    openBatch(9999);
    expect(await screen.findByText("페이지를 찾을 수 없습니다")).not.toBeNull();
  });

  it("조회가 실패하면 다시 시도를 보여준다", async () => {
    server.use(http.get("/api/import-batches/:batchId", () => mockErrors.server()));
    openBatch(302);
    expect(await screen.findByText("문제가 발생했습니다")).not.toBeNull();
  });

  it("동일 장부 예시는 비어 있을 때만 넣고 직접 입력을 덮어쓰지 않는다", async () => {
    const user = userEvent.setup();
    openBatch(302);
    const input = await screen.findByLabelText(/원본 시스템 이름/);
    const preset = screen.getByRole("button", { name: "사무소 매물 장부" });
    await user.click(preset);
    expect(input).toHaveProperty("value", "사무소 매물 장부");
    await user.type(input, " ABC");
    await user.click(preset);
    expect(input).toHaveProperty("value", "사무소 매물 장부 ABC");
    expect(screen.getByText(/원본 번호가 없거나 연결하지 않으면/)).not.toBeNull();
  });

  it("대표가 아니면 권한 없음을 보여준다", () => {
    openBatch(302, { role: "AGENT" });
    expect(screen.getByText("접근 권한이 없습니다")).not.toBeNull();
  });

  it("유료 지원에 연결된 파일은 매핑과 실행을 잠그고 안내한다", async () => {
    const batch = migrationState.batches[1];
    if (batch) {
      batch.supportRequestId = 41;
      batch.supportRequestStatus = "PAID";
    }
    openBatch(302);
    expect(
      await screen.findByText(
        /유료 이전 지원 신청에 연결된 파일입니다. 신청이 거절되거나 취소될 때까지 직접 매핑, 실행, 취소는 할 수 없고/,
      ),
    ).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "매핑 확정하고 미리보기" }).getAttribute("aria-disabled"),
    ).toBe("true");
    expect(
      (screen.getByLabelText("번호 열에 연결할 사이로 항목") as HTMLSelectElement).disabled,
    ).toBe(true);
  });

  it("지원 신청이 취소되면 다시 직접 작업할 수 있다", async () => {
    const batch = migrationState.batches[1];
    if (batch) {
      batch.supportRequestId = 41;
      batch.supportRequestStatus = "CANCELLED";
    }
    openBatch(302);
    await screen.findByLabelText("번호 열에 연결할 사이로 항목");
    expect(screen.queryByText(/유료 이전 지원 신청에 연결된 파일입니다/)).toBeNull();
  });

  it("읽기 전용이면 저장과 실행을 막고 안내한다", async () => {
    openBatch(302, { role: "OWNER", isReadOnly: true });
    expect(
      (await screen.findByRole("button", { name: "매핑 확정하고 미리보기" })).getAttribute(
        "aria-disabled",
      ),
    ).toBe("true");
    expect(screen.getByText(/읽기만 가능합니다/)).not.toBeNull();
  });
});

describe("시트 선택", () => {
  it("업로드 응답의 시트 목록으로 시트를 바꾸고 버전을 If-Match로 보낸다", async () => {
    const seen: Array<string | null> = [];
    server.use(
      http.put("/api/import-batches/:batchId/sheet", async ({ request }) => {
        seen.push(request.headers.get("If-Match"));
        return errorResponse(409, "VERSION_CONFLICT", "충돌", { currentVersion: 5 });
      }),
    );
    const user = userEvent.setup();
    const view = openBatch(302);
    view.queryClient.setQueryData(migrationKeys.sheets(302), {
      batchId: 302,
      status: "UPLOADED",
      fileName: "매물목록.csv",
      sheets: [
        { name: "고객", rowCount: 60, columnCount: 5 },
        { name: "메모", rowCount: 10, columnCount: 2 },
      ],
      selectedSheetName: "고객",
      officeId: 12,
      createdAt: "2026-11-10T09:00:00+09:00",
      updatedAt: "2026-11-10T09:00:00+09:00",
      version: 1,
    });
    const sheet = await screen.findByLabelText("가져올 시트");
    await waitFor(() => expect(sheet.hasAttribute("disabled")).toBe(false));
    await user.selectOptions(sheet, "메모");
    await waitFor(() => expect(seen).toEqual(["1"]));
    expect(await screen.findByText(/다른 곳에서 먼저 바뀌었습니다/)).not.toBeNull();
  });
});

/** 시트마다 열이 다른 서버를 흉내 낸다. '메모' 시트는 첫 열 이름이 다르다. */
function sheetAwareSuggestion() {
  server.use(
    http.get("/api/import-batches/:batchId/mapping-suggestion", () => {
      const batch = migrationState.batches.find((item) => item.detail.batchId === 302);
      const base = mockSuggestion("PROPERTY");
      if (batch?.selectedSheetName !== "메모") return HttpResponse.json(base);
      return HttpResponse.json({
        ...base,
        sourceColumns: base.sourceColumns.map((column) =>
          column.name === "번호" ? { ...column, name: "관리번호" } : column,
        ),
        suggestedMappings: base.suggestedMappings.map((item) =>
          item.sourceColumn === "번호" ? { ...item, sourceColumn: "관리번호" } : item,
        ),
      });
    }),
  );
}

/** 화면에 '최신 매핑 불러오기' 안내가 한 번이라도 나타났는지 DOM 변화를 지켜본다(잠깐 떴다 사라지는 것도 잡는다). */
function watchStaleBanner() {
  let seen = false;
  const check = () => {
    if (
      screen.queryByText(/최신 매핑을 불러와 열 연결을 확인해 주세요/) ||
      screen.queryByRole("button", { name: "최신 매핑 불러오기" })
    ) {
      seen = true;
    }
  };
  const observer = new MutationObserver(check);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  return {
    wasSeen: () => {
      check();
      return seen;
    },
    stop: () => observer.disconnect(),
  };
}

async function changeSheet(user: ReturnType<typeof userEvent.setup>, sheetName: string) {
  const sheet = await screen.findByLabelText("가져올 시트");
  await waitFor(() => expect(sheet.hasAttribute("disabled")).toBe(false));
  await user.selectOptions(sheet, sheetName);
  return sheet;
}

function batch302() {
  const batch = migrationState.batches.find((item) => item.detail.batchId === 302);
  if (!batch) throw new Error("배치 302가 없다");
  return batch;
}

describe("시트 변경 직후의 매핑 패널", () => {
  it("시트를 바꾸면 '다른 곳에서 먼저 바뀌었습니다' 안내 없이 새 시트의 열과 저장 버튼이 바로 나온다", async () => {
    sheetAwareSuggestion();
    const user = userEvent.setup();
    openBatch(302);
    await screen.findByRole("rowheader", { name: "번호" });
    const banner = watchStaleBanner();
    await changeSheet(user, "메모");
    await screen.findByRole("rowheader", { name: "관리번호" });
    expect(screen.queryByRole("rowheader", { name: "번호" })).toBeNull();
    expect(banner.wasSeen()).toBe(false);
    banner.stop();
    expect(screen.queryByText(/최신 매핑을 불러와/)).toBeNull();
    expect(screen.queryByRole("button", { name: "최신 매핑 불러오기" })).toBeNull();
    const confirm = screen.getByRole("button", { name: "매핑 확정하고 미리보기" });
    expect(confirm.hasAttribute("disabled")).toBe(false);
  });

  it("시트를 바꾼 뒤 저장하면 새 배치 버전과 새 시트의 열로 보낸다", async () => {
    sheetAwareSuggestion();
    const puts: Array<{ version: string | null; body: unknown }> = [];
    server.use(
      http.put("/api/import-batches/:batchId/mapping", async ({ request }) => {
        puts.push({ version: request.headers.get("If-Match"), body: await request.clone().json() });
        return undefined;
      }),
    );
    const user = userEvent.setup();
    openBatch(302);
    await screen.findByRole("rowheader", { name: "번호" });
    await changeSheet(user, "메모");
    await screen.findByRole("rowheader", { name: "관리번호" });
    await fillSourceSystem(user);
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]?.version).toBe("2");
    expect(puts[0]?.body).toMatchObject({
      mappings: expect.arrayContaining([
        { sourceColumn: "관리번호", targetField: "propertySourceId" },
      ]),
    });
    expect(JSON.stringify(puts[0]?.body)).not.toContain('"sourceColumn":"번호"');
    await screen.findByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.");
    expect(screen.queryByText(/최신 매핑을 불러와/)).toBeNull();
  });

  it("새 시트의 제안이 느리게 오는 동안에는 옛 열과 '최신 매핑 불러오기' 안내를 보이지 않고 불러오는 중이라고만 알린다", async () => {
    sheetAwareSuggestion();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/import-batches/:batchId/mapping-suggestion", async () => {
        if (batch302().selectedSheetName === "메모") await gate;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    openBatch(302);
    await screen.findByRole("rowheader", { name: "번호" });
    const banner = watchStaleBanner();
    await changeSheet(user, "메모");
    await screen.findByText("새 시트의 매핑 제안을 불러오는 중입니다.");
    // 배치 상세는 이미 새 버전으로 다시 읽혔지만 제안은 아직 오지 않았다. 이 사이에도 옛 열과 충돌 안내는 없다.
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(screen.getByText("새 시트의 매핑 제안을 불러오는 중입니다.")).not.toBeNull();
    expect(screen.queryByRole("rowheader", { name: "번호" })).toBeNull();
    expect(screen.queryByRole("button", { name: "매핑 확정하고 미리보기" })).toBeNull();
    expect(screen.queryByText(/최신 매핑을 불러와/)).toBeNull();
    expect(banner.wasSeen()).toBe(false);
    release();
    await screen.findByRole("rowheader", { name: "관리번호" });
    expect(screen.queryByText("새 시트의 매핑 제안을 불러오는 중입니다.")).toBeNull();
    expect(banner.wasSeen()).toBe(false);
    banner.stop();
    expect(
      screen.getByRole("button", { name: "매핑 확정하고 미리보기" }).hasAttribute("disabled"),
    ).toBe(false);
  });

  it.each([
    ["성공", false],
    ["실패", true],
  ])(
    "키보드로 시트를 바꾸는 동안(%s) 패널 전체가 잠기고 상태가 보이며, 초점은 상태 영역을 거쳐 시트 선택 상자로 돌아온다",
    async (_label, fails) => {
      sheetAwareSuggestion();
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      server.use(
        http.put("/api/import-batches/:batchId/sheet", async () => {
          await gate;
          return fails ? errorResponse(400, "BAD_REQUEST", "x") : undefined;
        }),
      );
      const user = userEvent.setup();
      openBatch(302);
      await fillSourceSystem(user);
      const source = screen.getByLabelText(/원본 시스템 이름/) as HTMLInputElement;
      const sheet = await screen.findByLabelText("가져올 시트");
      await user.selectOptions(sheet, "메모");
      const status = await screen.findByText(/시트를 바꾸는 중입니다/);
      expect(document.activeElement).toBe(status);
      expect(source.hasAttribute("disabled")).toBe(true);
      expect(
        screen.getByRole("button", { name: "매핑 확정하고 미리보기" }).hasAttribute("disabled"),
      ).toBe(true);
      expect(
        (screen.getByLabelText("번호 열에 연결할 사이로 항목") as HTMLSelectElement).disabled,
      ).toBe(true);
      release();
      if (fails) {
        await screen.findByText("시트를 바꾸지 못했습니다.");
        expect((screen.getByLabelText(/원본 시스템 이름/) as HTMLInputElement).value).toBe(
          "양셀-2026",
        );
      } else {
        await screen.findByRole("rowheader", { name: "관리번호" });
      }
      await waitFor(() => expect(screen.queryByText(/시트를 바꾸는 중입니다/)).toBeNull());
      await waitFor(() =>
        expect(document.activeElement).toBe(screen.getByLabelText("가져올 시트")),
      );
      expect(
        screen.getByRole("button", { name: "매핑 확정하고 미리보기" }).hasAttribute("disabled"),
      ).toBe(false);
    },
  );

  it("이전 시트의 저장 응답이 오기 전에는 시트를 바꾼 새 폼도 저장을 보내지 못한다", async () => {
    sheetAwareSuggestion();
    const puts: Array<string | null> = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.put("/api/import-batches/:batchId/mapping", async ({ request }) => {
        puts.push(request.headers.get("If-Match"));
        if (puts.length === 1) await gate;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    await user.click(await screen.findByRole("button", { name: "매핑 확정하고 미리보기" }));
    await waitFor(() => expect(puts).toEqual(["1"]));
    await changeSheet(user, "메모");
    await screen.findByRole("rowheader", { name: "관리번호" });
    const confirm = screen.getByRole("button", { name: "매핑 확정하고 미리보기" });
    expect(confirm.hasAttribute("disabled")).toBe(true);
    fireEvent.click(confirm);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(puts).toEqual(["1"]);
    release();
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "매핑 확정하고 미리보기" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    await waitFor(() => expect(puts).toEqual(["1", "2"]));
  });

  it("시트를 바꾸기 전에 보낸 '최신 매핑 불러오기'의 늦은 응답은 새 시트의 입력과 제안을 덮지 않는다", async () => {
    sheetAwareSuggestion();
    let phase: "idle" | "armed" | "afterSuggestion" | "held" = "idle";
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/import-batches/:batchId/mapping-suggestion", () => {
        if (phase === "armed") {
          phase = "afterSuggestion";
          return HttpResponse.json(mockSuggestion("PROPERTY"));
        }
        return undefined;
      }),
      http.get("/api/import-batches/:batchId", async () => {
        if (phase !== "afterSuggestion") return undefined;
        phase = "held";
        const batch = batch302();
        const body = {
          ...batch.detail,
          sheets: batch.sheets,
          selectedSheetName: batch.selectedSheetName,
        };
        await gate;
        return HttpResponse.json(body);
      }),
    );
    const user = userEvent.setup();
    const view = openBatch(302);
    await screen.findByRole("rowheader", { name: "번호" });
    // 다른 탭이 버전을 올려 이 탭은 충돌 안내와 '최신 매핑 불러오기'를 본다.
    batch302().detail.version = 2;
    await act(() => view.queryClient.invalidateQueries({ queryKey: migrationKeys.batch(302) }));
    const reload = await screen.findByRole("button", { name: "최신 매핑 불러오기" });
    phase = "armed";
    await user.click(reload);
    await waitFor(() => expect(phase).toBe("held"));
    await changeSheet(user, "메모");
    await screen.findByRole("rowheader", { name: "관리번호" });
    await user.type(screen.getByLabelText(/원본 시스템 이름/), "새시트입력");
    release();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((screen.getByLabelText(/원본 시스템 이름/) as HTMLInputElement).value).toBe(
      "새시트입력",
    );
    expect(screen.getByRole("rowheader", { name: "관리번호" })).not.toBeNull();
    expect(
      (
        view.queryClient.getQueryData(migrationKeys.suggestion(302)) as {
          batch: { version: number };
        }
      ).batch.version,
    ).toBe(3);
  });

  it("시트 변경 뒤 첫 제안을 받기 전에 다른 탭이 버전을 더 올리면 폼은 충돌 안내와 최신 매핑 불러오기 상태로 선다", async () => {
    sheetAwareSuggestion();
    server.use(
      http.put("/api/import-batches/:batchId/sheet", async ({ request }) => {
        const batch = batch302();
        if (Number(request.headers.get("If-Match")) !== batch.detail.version) {
          return mockErrors.versionConflict(batch.detail.version);
        }
        batch.selectedSheetName = "메모";
        batch.detail.version += 1;
        const body = {
          batchId: 302,
          status: batch.detail.status,
          fileName: batch.detail.fileName,
          sheets: batch.sheets,
          selectedSheetName: "메모",
          officeId: 12,
          createdAt: "2026-11-10T09:00:00+09:00",
          updatedAt: "2026-11-10T09:00:00+09:00",
          version: batch.detail.version,
        };
        // 응답을 보낸 직후, 이 탭이 상세와 제안을 읽기 전에 다른 탭이 같은 시트에서 버전을 올렸다.
        batch.detail.version += 1;
        return HttpResponse.json(body);
      }),
    );
    const user = userEvent.setup();
    openBatch(302);
    await screen.findByRole("rowheader", { name: "번호" });
    await changeSheet(user, "메모");
    await screen.findByRole("rowheader", { name: "관리번호" });
    expect(await screen.findByRole("button", { name: "최신 매핑 불러오기" })).not.toBeNull();
    expect(screen.getByText(/최신 매핑을 불러와 열 연결을 확인해 주세요/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "매핑 확정하고 미리보기" })).toBeNull();
  });

  it.each([false, true])(
    "첫 제안 도중 시트를 바꾸면 다시 읽어 새 시트로 이어진다 (상세 버전 충돌 %s)",
    async (conflict) => {
      sheetAwareSuggestion();
      let phase: "idle" | "afterSuggestion" | "held" = "idle";
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let suggestionGets = 0;
      server.use(
        http.get("/api/import-batches/:batchId/mapping-suggestion", () => {
          suggestionGets += 1;
          if (phase === "idle") phase = "afterSuggestion";
          return undefined;
        }),
        http.get("/api/import-batches/:batchId", async () => {
          if (phase !== "afterSuggestion") return undefined;
          phase = "held";
          const batch = batch302();
          const body = {
            ...batch.detail,
            sheets: batch.sheets,
            selectedSheetName: batch.selectedSheetName,
          };
          await gate;
          return HttpResponse.json(conflict ? { ...body, version: body.version + 1 } : body);
        }),
      );
      const user = userEvent.setup();
      openBatch(302);
      await waitFor(() => expect(phase).toBe("held"));
      const banner = watchStaleBanner();
      await changeSheet(user, "메모");
      release();
      await screen.findByRole("rowheader", { name: "관리번호" });
      expect(suggestionGets).toBeGreaterThanOrEqual(2);
      expect(banner.wasSeen()).toBe(false);
      banner.stop();
      expect(
        screen.getByRole("button", { name: "매핑 확정하고 미리보기" }).hasAttribute("disabled"),
      ).toBe(false);
    },
  );

  it("새 시트의 제안이 변경 버전에 못 미친 채 멈추면 로딩에 갇히지 않고 다시 불러오는 버튼을 보인다", async () => {
    const view = openBatch(302);
    await screen.findByRole("rowheader", { name: "번호" });
    let suggestionGets = 0;
    server.use(
      http.get("/api/import-batches/:batchId/mapping-suggestion", () => {
        suggestionGets += 1;
        return undefined;
      }),
    );
    // 이 화면이 시트를 바꿨다고 기록됐지만(버전 9) 서버의 제안은 계속 옛 버전이다.
    await act(async () => {
      view.queryClient.setQueryData(migrationKeys.sheets(302), {
        batchId: 302,
        status: "UPLOADED",
        fileName: "매물목록.csv",
        sheets: [
          { name: "고객", rowCount: 60, columnCount: 5 },
          { name: "메모", rowCount: 10, columnCount: 2 },
        ],
        selectedSheetName: "메모",
        officeId: 12,
        createdAt: "2026-11-10T09:00:00+09:00",
        updatedAt: "2026-11-10T09:00:00+09:00",
        version: 9,
      });
    });
    // 자동으로 한 번 다시 읽고, 그래도 못 미치면 버튼을 보인다.
    const retry = await screen.findByRole("button", { name: "새 시트 매핑 제안 다시 불러오기" });
    expect(suggestionGets).toBe(1);
    expect(screen.queryByRole("rowheader", { name: "번호" })).toBeNull();
    await userEvent.setup().click(retry);
    await waitFor(() => expect(suggestionGets).toBe(2));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "새 시트 매핑 제안 다시 불러오기" }),
      ),
    );
  });

  it.each([
    ["성공", false],
    ["실패", true],
  ])(
    "시트 변경 요청이 가 있는 동안 이전 '최신 매핑 불러오기' 응답이 먼저 와도(시트 변경 %s) 입력과 제안을 유지한다",
    async (_label, fails) => {
      sheetAwareSuggestion();
      let reloadGate: () => void = () => undefined;
      const reloadHeld = new Promise<void>((resolve) => {
        reloadGate = resolve;
      });
      let sheetGate: () => void = () => undefined;
      const sheetHeld = new Promise<void>((resolve) => {
        sheetGate = resolve;
      });
      let reloading = false;
      server.use(
        http.get("/api/import-batches/:batchId/mapping-suggestion", async () => {
          if (!reloading) return undefined;
          reloading = false;
          await reloadHeld;
          return HttpResponse.json(mockSuggestion("PROPERTY"));
        }),
        http.put("/api/import-batches/:batchId/sheet", async () => {
          await sheetHeld;
          return fails ? errorResponse(400, "BAD_REQUEST", "x") : undefined;
        }),
      );
      const user = userEvent.setup();
      const view = openBatch(302);
      await fillSourceSystem(user);
      batch302().detail.version = 2;
      await act(() => view.queryClient.invalidateQueries({ queryKey: migrationKeys.batch(302) }));
      const reload = await screen.findByRole("button", { name: "최신 매핑 불러오기" });
      reloading = true;
      await user.click(reload);
      const sheet = await screen.findByLabelText("가져올 시트");
      await user.selectOptions(sheet, "메모");
      await screen.findByText(/시트를 바꾸는 중입니다/);
      reloadGate();
      await new Promise((resolve) => setTimeout(resolve, 200));
      // 시트 변경이 끝나기 전에 도착한 이전 응답은 입력도 제안 캐시도 건드리지 않는다.
      expect(
        (
          view.queryClient.getQueryData(migrationKeys.suggestion(302)) as {
            batch: { version: number };
          }
        ).batch.version,
      ).toBe(1);
      sheetGate();
      if (fails) {
        await screen.findByText("시트를 바꾸지 못했습니다.");
        expect((screen.getByLabelText(/원본 시스템 이름/) as HTMLInputElement).value).toBe(
          "양셀-2026",
        );
        expect(screen.getByRole("rowheader", { name: "번호" })).not.toBeNull();
      } else {
        await screen.findByRole("rowheader", { name: "관리번호" });
        expect((screen.getByLabelText(/원본 시스템 이름/) as HTMLInputElement).value).toBe(
          "양셀-2026",
        );
      }
    },
  );

  it("열릴 때 캐시에 있던 업로드 응답의 버전이 상세보다 높아도 매핑 패널은 불러오는 중에 갇히지 않는다", async () => {
    const view = openBatch(302);
    view.queryClient.setQueryData(migrationKeys.sheets(302), {
      batchId: 302,
      status: "UPLOADED",
      fileName: "매물목록.csv",
      sheets: [
        { name: "고객", rowCount: 60, columnCount: 5 },
        { name: "메모", rowCount: 10, columnCount: 2 },
      ],
      selectedSheetName: "고객",
      officeId: 12,
      createdAt: "2026-11-10T09:00:00+09:00",
      updatedAt: "2026-11-10T09:00:00+09:00",
      version: 99,
    });
    await screen.findByRole("rowheader", { name: "번호" });
    expect(screen.queryByText("새 시트의 매핑 제안을 불러오는 중입니다.")).toBeNull();
    expect(screen.queryByText(/최신 매핑을 불러와/)).toBeNull();
    expect(
      screen.getByRole("button", { name: "매핑 확정하고 미리보기" }).hasAttribute("disabled"),
    ).toBe(false);
  });

  it("시트를 바꾸기 전에 입력한 원본 시스템 이름은 남고, 시트 선택 상자는 그대로 유지된다", async () => {
    sheetAwareSuggestion();
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    const sheet = await changeSheet(user, "메모");
    await screen.findByRole("rowheader", { name: "관리번호" });
    expect((screen.getByLabelText(/원본 시스템 이름/) as HTMLInputElement).value).toBe("양셀-2026");
    expect(screen.getByLabelText("가져올 시트")).toBe(sheet);
    expect((sheet as HTMLSelectElement).value).toBe("메모");
  });

  it("시트를 연달아 바꿔도 마지막 시트의 열로 안내 없이 맞춰진다", async () => {
    sheetAwareSuggestion();
    const puts: Array<string | null> = [];
    server.use(
      http.put("/api/import-batches/:batchId/sheet", ({ request }) => {
        puts.push(request.headers.get("If-Match"));
        return undefined;
      }),
    );
    const user = userEvent.setup();
    openBatch(302);
    await screen.findByRole("rowheader", { name: "번호" });
    const banner = watchStaleBanner();
    await changeSheet(user, "메모");
    await screen.findByRole("rowheader", { name: "관리번호" });
    await changeSheet(user, "고객");
    await screen.findByRole("rowheader", { name: "번호" });
    await waitFor(() => expect(screen.queryByRole("rowheader", { name: "관리번호" })).toBeNull());
    expect(puts).toEqual(["1", "2"]);
    expect(banner.wasSeen()).toBe(false);
    banner.stop();
    const confirm = screen.getByRole("button", { name: "매핑 확정하고 미리보기" });
    expect(confirm.hasAttribute("disabled")).toBe(false);
  });

  it("시트 변경이 실패하면 옛 시트의 열과 입력을 그대로 두고 안내도 띄우지 않는다", async () => {
    sheetAwareSuggestion();
    server.use(
      http.put("/api/import-batches/:batchId/sheet", () => errorResponse(400, "BAD_REQUEST", "x")),
    );
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    const banner = watchStaleBanner();
    await changeSheet(user, "메모");
    await screen.findByText("시트를 바꾸지 못했습니다.");
    expect(screen.getByRole("rowheader", { name: "번호" })).not.toBeNull();
    expect((screen.getByLabelText(/원본 시스템 이름/) as HTMLInputElement).value).toBe("양셀-2026");
    expect(banner.wasSeen()).toBe(false);
    banner.stop();
    expect(
      screen.getByRole("button", { name: "매핑 확정하고 미리보기" }).hasAttribute("disabled"),
    ).toBe(false);
  });

  it("시트 변경은 성공했지만 새 시트의 제안을 받지 못하면 옛 열을 보이지 않고, 다시 불러오면 새 열로 이어진다", async () => {
    sheetAwareSuggestion();
    let failures = 0;
    server.use(
      http.get("/api/import-batches/:batchId/mapping-suggestion", () => {
        if (batch302().selectedSheetName === "메모" && failures === 0) {
          failures += 1;
          return errorResponse(500, "INTERNAL_ERROR", "일시적인 오류");
        }
        return undefined;
      }),
    );
    const user = userEvent.setup();
    openBatch(302);
    await screen.findByRole("rowheader", { name: "번호" });
    const banner = watchStaleBanner();
    await changeSheet(user, "메모");
    await screen.findByText(/새 시트의 매핑 제안을 불러오지 못했습니다/);
    expect(screen.queryByRole("rowheader", { name: "번호" })).toBeNull();
    expect(screen.queryByRole("button", { name: "매핑 확정하고 미리보기" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "다시 불러오기" }));
    await screen.findByRole("rowheader", { name: "관리번호" });
    expect(banner.wasSeen()).toBe(false);
    banner.stop();
    expect(
      screen.getByRole("button", { name: "매핑 확정하고 미리보기" }).hasAttribute("disabled"),
    ).toBe(false);
  });

  it("시트를 바꾼 뒤에도 다른 탭이 매핑을 바꾼 진짜 충돌은 배너로 알리고 입력을 지키지 않고 덮지도 않는다", async () => {
    sheetAwareSuggestion();
    const user = userEvent.setup();
    const view = openBatch(302);
    await screen.findByRole("rowheader", { name: "번호" });
    await changeSheet(user, "메모");
    await screen.findByRole("rowheader", { name: "관리번호" });
    await user.type(await screen.findByLabelText(/원본 시스템 이름/), "입력중");
    // 다른 탭이 같은 시트에서 매핑을 저장해 서버 버전이 올라갔다.
    batch302().detail.version += 1;
    await act(() => view.queryClient.invalidateQueries({ queryKey: migrationKeys.batch(302) }));
    expect(await screen.findByRole("button", { name: "최신 매핑 불러오기" })).not.toBeNull();
    expect(screen.getByText(/다른 곳에서 먼저 바뀌었습니다/)).not.toBeNull();
    expect((screen.getByLabelText(/원본 시스템 이름/) as HTMLInputElement).value).toBe("입력중");
    expect(screen.getByRole("rowheader", { name: "관리번호" })).not.toBeNull();
  });

  it("시트를 바꾼 뒤 저장이 409 VERSION_CONFLICT로 거절되면 기존처럼 충돌을 알리고 최신 매핑 불러오기를 보인다", async () => {
    sheetAwareSuggestion();
    const puts: Array<string | null> = [];
    server.use(
      http.put("/api/import-batches/:batchId/mapping", ({ request }) => {
        puts.push(request.headers.get("If-Match"));
        return mockErrors.versionConflict(batch302().detail.version);
      }),
    );
    const user = userEvent.setup();
    openBatch(302);
    await screen.findByRole("rowheader", { name: "번호" });
    await changeSheet(user, "메모");
    await screen.findByRole("rowheader", { name: "관리번호" });
    await fillSourceSystem(user);
    batch302().detail.version += 1;
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    // 저장 요청이 새 시트의 버전(2)으로 나갔고 서버가 409로 거절한 결과여야 한다(상세 재조회로 뜬 배너가 아니다).
    await waitFor(() => expect(puts).toEqual(["2"]));
    expect(
      await screen.findByText(
        /다른 곳에서 먼저 바뀌었습니다\. 화면을 새로 고친 뒤 다시 시도해 주세요/,
      ),
    ).not.toBeNull();
    expect(await screen.findByRole("button", { name: "최신 매핑 불러오기" })).not.toBeNull();
  });

  it("매핑 저장 요청이 나가 있는 동안 시트를 바꾸면 늦게 온 저장 충돌이 새 시트 화면을 어지럽히지 않는다", async () => {
    sheetAwareSuggestion();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.put("/api/import-batches/:batchId/mapping", async () => {
        await gate;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    await user.click(await screen.findByRole("button", { name: "매핑 확정하고 미리보기" }));
    const banner = watchStaleBanner();
    await changeSheet(user, "메모");
    await screen.findByRole("rowheader", { name: "관리번호" });
    release();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByText("매핑을 저장하지 못했습니다.")).toBeNull();
    expect(screen.getByRole("rowheader", { name: "관리번호" })).not.toBeNull();
    expect(banner.wasSeen()).toBe(false);
    banner.stop();
  });
});

describe("시트 선택 다시 들어오기", () => {
  it("업로드 응답 없이 다시 열어도 상세 응답의 시트 목록으로 시트를 고를 수 있다", async () => {
    openBatch(302);
    const select = await screen.findByLabelText("가져올 시트");
    expect((select as HTMLSelectElement).value).toBe("고객");
  });

  it("매핑 확정 중에는 버튼이 로딩·비활성이고 빠르게 두 번 눌러도 PUT은 한 번, 미리보기를 기다리는 동안 로딩 안내를 보인다", async () => {
    let puts = 0;
    let releasePut = () => {};
    const putGate = new Promise<void>((resolve) => {
      releasePut = resolve;
    });
    let releasePreview = () => {};
    const previewGate = new Promise<void>((resolve) => {
      releasePreview = resolve;
    });
    server.use(
      http.put("/api/import-batches/:batchId/mapping", async () => {
        puts += 1;
        await putGate;
      }),
      http.get("/api/import-batches/:batchId/preview", async () => {
        await previewGate;
      }),
    );
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    const confirm = await screen.findByRole("button", { name: "매핑 확정하고 미리보기" });
    // 화면이 다시 그려지기 전(로딩 표시 전)에 두 번 눌린 경우다.
    act(() => {
      confirm.click();
      confirm.click();
    });
    await waitFor(() => expect(confirm.getAttribute("aria-busy")).toBe("true"));
    expect(confirm.getAttribute("aria-disabled")).toBe("true");
    await user.click(confirm);
    expect(puts).toBe(1);
    releasePut();
    expect(await screen.findByText("미리보기를 불러오는 중입니다.")).not.toBeNull();
    releasePreview();
    await screen.findByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.");
    expect(puts).toBe(1);
  });

  it("매핑 제안과 매핑 저장이 공용 10초를 넘겨 15초 안에 답하면 끊지 않고 미리보기로 넘어간다", async () => {
    // SD-088: 대량 반입은 서버 응답 15초까지 성공으로 본다. 실제 시간으로 10초를 넘겨 확인한다.
    const SLOW_MS = 10_500;
    const original = { suggestion: 0, put: 0 };
    server.use(
      http.get("/api/import-batches/:batchId/mapping-suggestion", async () => {
        original.suggestion += 1;
        await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
        return undefined;
      }),
      http.put("/api/import-batches/:batchId/mapping", async () => {
        original.put += 1;
        await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
        return undefined;
      }),
    );
    const user = userEvent.setup();
    openBatch(302);
    const source = await screen.findByLabelText(/원본 시스템 이름/, undefined, { timeout: 15_000 });
    await waitFor(() => expect(source.hasAttribute("disabled")).toBe(false), { timeout: 15_000 });
    await user.type(source, "양셀-2026");
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    expect(
      await screen.findByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.", undefined, {
        timeout: 15_000,
      }),
    ).not.toBeNull();
    expect(original).toEqual({ suggestion: 1, put: 1 });
  }, 40_000);

  it("매핑 저장이 빨리 끝나도 같은 더블 클릭의 두 번째 입력이 350ms 뒤에 와서 PUT을 다시 보내지 않는다", async () => {
    const seen: Array<string | null> = [];
    server.use(
      http.put("/api/import-batches/:batchId/mapping", ({ request }) => {
        seen.push(request.headers.get("If-Match"));
        return undefined;
      }),
    );
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    const confirm = await screen.findByRole("button", { name: "매핑 확정하고 미리보기" });
    const firstClickAt = Date.now();
    fireEvent.click(confirm, { detail: 1 });
    await screen.findByText("매핑을 저장했습니다. 미리보기를 확인해 주세요.");
    // 첫 저장과 버전 갱신이 끝난 뒤, Windows 기본 더블 클릭 간격(500ms) 안·시간 잠금(300ms) 뒤에
    // 같은 제스처의 두 번째 입력이 도착한 경우다.
    const now = vi.spyOn(Date, "now").mockReturnValue(firstClickAt + 350);
    const again = await screen.findByRole("button", { name: "매핑 확정하고 미리보기" });
    await waitFor(() => expect(again.getAttribute("aria-busy")).toBeNull());
    fireEvent.click(again, { detail: 2 });
    now.mockRestore();
    await screen.findByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.");
    expect(seen).toEqual(["1"]);
  });

  it("저장에 성공한 같은 매핑은 키보드(detail 0)로 시간 잠금 뒤에 다시 눌러도 다시 보내지 않는다", async () => {
    const seen: Array<string | null> = [];
    server.use(
      http.put("/api/import-batches/:batchId/mapping", ({ request }) => {
        seen.push(request.headers.get("If-Match"));
        return undefined;
      }),
    );
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    const confirm = await screen.findByRole("button", { name: "매핑 확정하고 미리보기" });
    const firstAt = Date.now();
    fireEvent.click(confirm, { detail: 0 });
    await screen.findByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.");
    // Enter 자동 반복처럼 시간 잠금(300ms)이 지난 뒤 들어온 detail 0 입력이다.
    const now = vi.spyOn(Date, "now").mockReturnValue(firstAt + 350);
    const again = await screen.findByRole("button", { name: "매핑 확정하고 미리보기" });
    await waitFor(() => expect(again.getAttribute("aria-busy")).toBeNull());
    fireEvent.click(again, { detail: 0 });
    now.mockRestore();
    // 서버 버전을 확인한 뒤(그대로) 다시 보내지 않고 저장 안내만 다시 보인다.
    expect(
      await screen.findByText("매핑을 저장했습니다. 미리보기를 확인해 주세요."),
    ).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(seen).toEqual(["1"]);
    // 다시 보내지 않아도 화면은 멈추지 않고 저장된 매핑의 미리보기 단계에 그대로 있다.
    expect(screen.getByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.")).not.toBeNull();
    const execute = screen.getByRole("button", { name: "가져오기 실행" });
    await waitFor(() => expect(execute.hasAttribute("disabled")).toBe(false));
    expect(execute.getAttribute("aria-busy")).toBeNull();
    expect(again.getAttribute("aria-busy")).toBeNull();
  });

  it("상세 갱신만으로 이전 초안을 저장하지 않고, 새 매핑을 확인한 뒤에만 다시 저장한다", async () => {
    const seen: Array<{ version: string | null; body: unknown }> = [];
    server.use(
      http.put("/api/import-batches/:batchId/mapping", async ({ request }) => {
        seen.push({ version: request.headers.get("If-Match"), body: await request.clone().json() });
        return undefined;
      }),
    );
    const user = userEvent.setup();
    const view = openBatch(302);
    await fillSourceSystem(user);
    const confirm = await screen.findByRole("button", { name: "매핑 확정하고 미리보기" });
    await user.click(confirm);
    await screen.findByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.");
    await waitFor(() => expect(seen.map(({ version }) => version)).toEqual(["1"]));
    const source = screen.getByLabelText(/원본 시스템 이름/) as HTMLInputElement;
    await user.type(source, "-미저장");
    const batch = migrationState.batches.find((item) => item.detail.batchId === 302);
    if (!batch) throw new Error("배치 302가 없다");
    expect(batch.detail.version).toBe(2);
    batch.detail.version = 3;
    const suggestion = mockSuggestion("PROPERTY");
    suggestion.sourceColumns = suggestion.sourceColumns.map((column) =>
      column.name === "비고" ? { ...column, mappedTargetField: "propertyAddress" } : column,
    );
    server.use(
      http.get("/api/import-batches/:batchId/mapping-suggestion", () =>
        HttpResponse.json(suggestion),
      ),
    );
    await act(() => view.queryClient.invalidateQueries({ queryKey: migrationKeys.batch(302) }));
    const reload = await screen.findByRole("button", { name: "최신 매핑 불러오기" });
    expect(source.value).toBe("양셀-2026-미저장");
    expect(screen.queryByRole("button", { name: "매핑 확정하고 미리보기" })).toBeNull();
    expect(seen).toHaveLength(1);

    await user.click(reload);
    await waitFor(() => expect(source.value).toBe(""));
    await fillSourceSystem(user);
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    await waitFor(() =>
      expect(seen[1]).toMatchObject({
        version: "3",
        body: {
          mappings: expect.arrayContaining([
            { sourceColumn: "비고", targetField: "propertyAddress" },
          ]),
        },
      }),
    );
  });

  it("같은 매핑의 서버 버전 확인에 실패해도 현재 초안과 미리보기를 보존한다", async () => {
    const user = userEvent.setup();
    await toPreviewWithUser(user);
    const source = screen.getByLabelText(/원본 시스템 이름/) as HTMLInputElement;
    const confirm = screen.getByRole("button", { name: "매핑 확정하고 미리보기" });
    await waitFor(() => expect(confirm.getAttribute("aria-busy")).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 350));
    server.use(
      http.get("/api/import-batches/:batchId", () =>
        errorResponse(400, "BAD_REQUEST", "조회 실패"),
      ),
    );
    await user.click(confirm);
    await screen.findByText("매핑 상태를 확인하지 못했습니다.");
    expect(source.value).toBe("양셀-2026");
    expect(screen.getByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.")).toBeTruthy();
  });

  it("다른 탭이 매핑을 바꾼 뒤 이 탭에서 같은 내용을 다시 확정하면 서버 버전을 확인해 충돌을 알리고 미리보기를 다시 받는다", async () => {
    const puts: Array<string | null> = [];
    let batchGets = 0;
    let previewGets = 0;
    server.use(
      http.put("/api/import-batches/:batchId/mapping", ({ request }) => {
        puts.push(request.headers.get("If-Match"));
        return undefined;
      }),
      http.get("/api/import-batches/:batchId", () => {
        batchGets += 1;
        return undefined;
      }),
      http.get("/api/import-batches/:batchId/preview", () => {
        previewGets += 1;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    const confirm = await screen.findByRole("button", { name: "매핑 확정하고 미리보기" });
    await user.click(confirm);
    await screen.findByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.");
    await waitFor(() => expect(puts).toEqual(["1"]));
    // 다른 탭이 매핑을 바꿔 서버 버전이 3이 됐다. 이 탭은 그 사실을 아직 모른다(버전 2를 보고 있다).
    const batch = migrationState.batches.find((item) => item.detail.batchId === 302);
    if (!batch) throw new Error("배치 302가 없다");
    expect(batch.detail.version).toBe(2);
    batch.detail.version = 3;
    const gets = { batch: batchGets, preview: previewGets };
    await waitFor(() => expect(confirm.getAttribute("aria-busy")).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 350));
    await user.click(confirm);
    expect(await screen.findByText(/다른 곳에서 먼저 바뀌었습니다/)).not.toBeNull();
    // 버전 조회가 충돌을 확인했으므로 같은 내용을 다시 쓰지 않는다.
    expect(screen.queryByText("매핑을 저장했습니다. 미리보기를 확인해 주세요.")).toBeNull();
    expect(puts).toEqual(["1"]);
    await waitFor(() => expect(batchGets).toBeGreaterThan(gets.batch));
    await waitFor(() => expect(previewGets).toBeGreaterThan(gets.preview));
  });

  it.each(["mapping-suggestion", "preview"])(
    "기존 데이터가 남은 %s 재조회 실패는 실행을 막는다",
    async (part) => {
      const user = userEvent.setup();
      const view = openBatch(302);
      await fillSourceSystem(user);
      const save = await screen.findByRole("button", { name: "매핑 확정하고 미리보기" });
      await user.click(save);
      const run = await screen.findByRole("button", { name: "가져오기 실행" });
      await waitFor(() => expect(run.hasAttribute("disabled")).toBe(false));
      let attempted = 0;
      server.use(
        http.get("/api/import-batches/:batchId/" + part, () => {
          attempted += 1;
          return new HttpResponse(null, { status: 503 });
        }),
      );
      const queryKey =
        part === "preview" ? ["migration", "preview", 302] : migrationKeys.suggestion(302);
      await act(() => view.queryClient.invalidateQueries({ queryKey }));
      expect(attempted).toBeGreaterThan(0);
      await waitFor(() => expect(run.hasAttribute("disabled")).toBe(true));
      expect(screen.queryByRole("button", { name: "실행" })).toBeNull();
      if (part === "mapping-suggestion") expect(save.hasAttribute("disabled")).toBe(true);
    },
  );

  it("상세가 바뀌면 열린 실행 확인창을 닫고 새 미리보기 확인 전에는 실행하지 않는다", async () => {
    const executes: Array<string | null> = [];
    const user = userEvent.setup();
    const view = openBatch(302);
    await fillSourceSystem(user);
    await user.click(screen.getByRole("button", { name: "매핑 확정하고 미리보기" }));
    await screen.findByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.");
    await user.click(screen.getByRole("button", { name: "가져오기 실행" }));
    expect(screen.getByRole("button", { name: "실행" })).toBeTruthy();

    const batch = migrationState.batches.find((item) => item.detail.batchId === 302);
    if (!batch) throw new Error("배치 302가 없다");
    batch.detail.version = 3;
    migrationState.previewRowCount = 10;
    server.use(
      http.post("/api/import-batches/:batchId/execute", ({ request }) => {
        executes.push(request.headers.get("If-Match"));
        return undefined;
      }),
    );
    await act(() => view.queryClient.invalidateQueries({ queryKey: migrationKeys.batch(302) }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "실행" })).toBeNull());
    const latestExecute = await screen.findByRole("button", { name: "가져오기 실행" });
    expect(screen.getByText("행 수", { exact: true }).parentElement?.textContent).toBe("행 수10");
    expect(latestExecute.hasAttribute("disabled")).toBe(true);
    await user.click(await screen.findByRole("button", { name: "최신 매핑 불러오기" }));
    await waitFor(() => expect(latestExecute.hasAttribute("disabled")).toBe(false));
    await user.click(latestExecute);
    const latestConfirm = screen.getByRole("dialog", { name: "가져오기를 실행하시겠습니까?" });
    expect(latestConfirm.textContent).toContain("8개");
    expect(executes).toEqual([]);
    expect(migrationState.remainingThisMonth).toBe(3);
  });

  it("가져오기 실행은 확인한 미리보기의 배치 버전을 If-Match로 보내고, 그 사이 바뀌었으면 충돌을 알리고 미리보기를 다시 받는다", async () => {
    const executes: Array<string | null> = [];
    let previewGets = 0;
    server.use(
      http.post("/api/import-batches/:batchId/execute", ({ request }) => {
        executes.push(request.headers.get("If-Match"));
        return undefined;
      }),
      http.get("/api/import-batches/:batchId/preview", () => {
        previewGets += 1;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    await toPreviewWithUser(user);
    const batch = migrationState.batches.find((item) => item.detail.batchId === 302);
    if (!batch) throw new Error("배치 302가 없다");
    expect(batch.detail.version).toBe(2);
    // 다른 탭이 매핑을 바꿔 서버 버전이 3이 됐다.
    batch.detail.version = 3;
    const before = previewGets;
    const execute = await screen.findByRole("button", { name: "가져오기 실행" });
    await waitFor(() => expect(execute.hasAttribute("disabled")).toBe(false));
    await user.click(execute);
    await user.click(screen.getByRole("button", { name: "실행" }));
    expect(await screen.findAllByText(/다른 곳에서 먼저 바뀌었습니다/)).not.toHaveLength(0);
    expect(executes).toEqual(["2"]);
    expect(migrationState.remainingThisMonth).toBe(3);
    await waitFor(() => expect(previewGets).toBeGreaterThan(before));
    // 최신 상세(버전 3)를 받은 뒤 다시 확인하고 실행하면 그 버전으로 보낸다.
    const again = await screen.findByRole("button", { name: "가져오기 실행" });
    expect(again.hasAttribute("disabled")).toBe(true);
    await user.click(await screen.findByRole("button", { name: "최신 매핑 불러오기" }));
    await waitFor(() => expect(again.hasAttribute("disabled")).toBe(false));
    await new Promise((resolve) => setTimeout(resolve, 350));
    await user.click(again);
    await user.click(screen.getByRole("button", { name: "실행" }));
    await screen.findByRole("progressbar", { name: "가져오기 진행률" });
    expect(executes).toEqual(["2", "3"]);
  });

  it("저장 뒤 입력을 바꾸면 새 버전으로 다시 저장한다", async () => {
    const seen: Array<string | null> = [];
    server.use(
      http.put("/api/import-batches/:batchId/mapping", ({ request }) => {
        seen.push(request.headers.get("If-Match"));
        return undefined;
      }),
    );
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    await user.click(await screen.findByRole("button", { name: "매핑 확정하고 미리보기" }));
    await screen.findByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.");
    await user.type(screen.getByLabelText(/원본 시스템 이름/), "-B");
    const again = screen.getByRole("button", { name: "매핑 확정하고 미리보기" });
    await waitFor(() => expect(again.getAttribute("aria-busy")).toBeNull());
    // 버튼의 이중 클릭 시간 잠금(300ms)과 겹치지 않는 별도의 클릭이다.
    await new Promise((resolve) => setTimeout(resolve, 350));
    await user.click(again);
    await waitFor(() => expect(seen).toEqual(["1", "2"]));
  });

  it("저장이 실패하면 같은 내용으로 다시 시도할 수 있다", async () => {
    let calls = 0;
    server.use(
      http.put("/api/import-batches/:batchId/mapping", () => {
        calls += 1;
        if (calls === 1) return mockErrors.versionConflict(1);
        return undefined;
      }),
    );
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    const confirm = await screen.findByRole("button", { name: "매핑 확정하고 미리보기" });
    await user.click(confirm);
    await screen.findByText(/다른 곳에서 먼저 바뀌었습니다/);
    await waitFor(() => expect(confirm.getAttribute("aria-busy")).toBeNull());
    // 버튼의 이중 클릭 시간 잠금(300ms)과 겹치지 않는 별도의 다시 시도다.
    await new Promise((resolve) => setTimeout(resolve, 350));
    await user.click(confirm);
    await screen.findByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.");
    expect(calls).toBe(2);
  });

  it("화면이 다시 그려지기 전에 시간 잠금 뒤의 키보드 입력이 또 와도 요청 중에는 보내지 않는다", async () => {
    let puts = 0;
    server.use(
      http.put("/api/import-batches/:batchId/mapping", () => {
        puts += 1;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    const confirm = await screen.findByRole("button", { name: "매핑 확정하고 미리보기" });
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000);
    act(() => {
      fireEvent.click(confirm, { detail: 0 });
      now.mockReturnValue(10_400);
      fireEvent.click(confirm, { detail: 0 });
    });
    now.mockRestore();
    await screen.findByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.");
    expect(puts).toBe(1);
  });

  it("매핑 확정에 상세 버전을 If-Match로 보낸다", async () => {
    const seen: Array<string | null> = [];
    server.use(
      http.put("/api/import-batches/:batchId/mapping", ({ request }) => {
        seen.push(request.headers.get("If-Match"));
        return errorResponse(409, "VERSION_CONFLICT", "충돌", { currentVersion: 5 });
      }),
    );
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    await user.click(await screen.findByRole("button", { name: "매핑 확정하고 미리보기" }));
    await waitFor(() => expect(seen).toEqual(["1"]));
  });
});

describe("미리보기와 실행", () => {
  async function toPreview(user: ReturnType<typeof userEvent.setup>) {
    openBatch(302);
    await fillSourceSystem(user);
    await user.click(await screen.findByRole("button", { name: "매핑 확정하고 미리보기" }));
    await screen.findByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.");
  }

  it("오류 행만 볼 수 있다", async () => {
    const user = userEvent.setup();
    await toPreview(user);
    const table = screen.getByRole("table", { name: "미리보기 행" });
    const before = within(table).getAllByRole("row").length;
    await user.click(screen.getByLabelText("오류 행만 보기 (현재 페이지)"));
    expect(within(table).getAllByRole("row").length).toBeLessThan(before);
    expect(within(table).queryByText(/\[경고\]/)).toBeNull();
  });

  it("페이지를 넘기면 다음 행을 불러온다", async () => {
    const user = userEvent.setup();
    await toPreview(user);
    expect(screen.getByText("2행")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: /다음/ }));
    expect(await screen.findByText("27행")).not.toBeNull();
  });

  it("오류 행만 보는 선택을 다음 페이지에도 유지한다", async () => {
    migrationState.previewRowCount = 26;
    const user = userEvent.setup();
    await toPreview(user);
    await user.click(screen.getByLabelText("오류 행만 보기 (현재 페이지)"));
    await user.click(screen.getByRole("button", { name: "다음" }));

    expect(await screen.findByText("이 페이지에 오류 행이 없습니다.")).not.toBeNull();
    const errorsOnly = screen.getByRole<HTMLInputElement>("checkbox", {
      name: "오류 행만 보기 (현재 페이지)",
    });
    expect(errorsOnly.checked).toBe(true);
    await user.click(errorsOnly);
    expect(screen.getByText("27행")).not.toBeNull();
  });

  it("미리보기 조회가 실패하면 다시 시도할 수 있다", async () => {
    const user = userEvent.setup();
    openBatch(302);
    await fillSourceSystem(user);
    server.use(http.get("/api/import-batches/:batchId/preview", () => mockErrors.server()));
    await user.click(await screen.findByRole("button", { name: "매핑 확정하고 미리보기" }));
    expect(await screen.findAllByText("문제가 발생했습니다")).not.toBeNull();
  });

  it("실행 전 확인을 거쳐 진행 상태가 갱신되고 완료 결과를 보여준다", async () => {
    const user = userEvent.setup();
    await toPreview(user);
    const execute = await screen.findByRole("button", { name: "가져오기 실행" });
    await waitFor(() => expect(execute.hasAttribute("disabled")).toBe(false));
    await user.click(execute);
    expect(
      screen.getByText(
        /51개 행을 새로 가져옵니다. 오류 행 8개와 중복으로 제외되는 행 1개는 가져오지 않습니다/,
      ),
    ).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "실행" }));
    const bar = await screen.findByRole("progressbar", { name: "가져오기 진행률" });
    expect(Number(bar.getAttribute("aria-valuenow"))).toBeLessThan(100);
    expect(
      await screen.findByText("실패한 줄만 다시 처리", undefined, { timeout: 8000 }),
    ).not.toBeNull();
    expect(screen.getByText("실행 결과")).not.toBeNull();
    expect(migrationState.remainingThisMonth).toBe(2);
  }, 15000);

  it("실행 확인을 빠르게 두 번 눌러도 실행 요청은 한 번이고 처리 중에는 로딩으로 막힌다", async () => {
    let executes = 0;
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post("/api/import-batches/:batchId/execute", async () => {
        executes += 1;
        await gate;
      }),
    );
    const user = userEvent.setup();
    await toPreview(user);
    const execute = await screen.findByRole("button", { name: "가져오기 실행" });
    await waitFor(() => expect(execute.hasAttribute("disabled")).toBe(false));
    await user.click(execute);
    const confirm = screen.getByRole("button", { name: "실행" });
    // 화면이 다시 그려지기 전(로딩 표시 전)에 두 번 눌린 경우다.
    act(() => {
      confirm.click();
      confirm.click();
    });
    await waitFor(() => expect(confirm.getAttribute("aria-busy")).toBe("true"));
    await user.click(confirm);
    expect(executes).toBe(1);
    release();
    await screen.findByRole("progressbar", { name: "가져오기 진행률" });
    expect(executes).toBe(1);
  });

  it("미리보기가 중복 제외 건수와 행별 중복 판정을 보여준다", async () => {
    const user = userEvent.setup();
    await toPreview(user);
    expect(screen.getByText("새로 만들 행").nextElementSibling?.textContent).toBe("51");
    expect(screen.getByText("중복 제외").nextElementSibling?.textContent).toBe("1");
    expect(screen.getByText("기존 자료와 중복")).not.toBeNull();
    expect(screen.getByText(/겹쳐 새로 만들지 않습니다/)).not.toBeNull();
  });

  it("새로 만들 행이 없으면 실행을 막고 이유를 안내한다", async () => {
    server.use(
      http.get("/api/import-batches/:batchId/preview", () =>
        HttpResponse.json({
          rows: [],
          duplicateWarnings: [],
          summary: {
            rowCount: 3,
            errorRowCount: 1,
            warningCount: 0,
            duplicateCount: 2,
            relationMatchCount: 0,
            newCount: 0,
            alreadyImportedCount: 2,
            duplicateInFileCount: 0,
            duplicateExistingCount: 0,
          },
          page: 0,
          size: 25,
          totalElements: 3,
        }),
      ),
    );
    const user = userEvent.setup();
    await toPreview(user);
    expect(await screen.findByText(/새로 가져올 행이 없어 실행할 수 없습니다/)).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "가져오기 실행" }).getAttribute("aria-disabled"),
    ).toBe("true");
  });

  it("횟수가 없으면 실행을 막고 안내한다", async () => {
    migrationState.remainingThisMonth = 0;
    const user = userEvent.setup();
    await toPreview(user);
    expect(await screen.findByText(/직접 실행 횟수를 모두 사용했습니다/)).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "가져오기 실행" }).getAttribute("aria-disabled"),
    ).toBe("true");
  });

  it("서버가 월 제한이 없다고 알리면 잔여 횟수가 0이어도 실행할 수 있고 횟수를 말하지 않는다", async () => {
    migrationState.remainingThisMonth = 0;
    migrationState.monthlyLimitUnlimited = true;
    const user = userEvent.setup();
    await toPreview(user);
    const execute = await screen.findByRole("button", { name: "가져오기 실행" });
    await waitFor(() => expect(execute.hasAttribute("disabled")).toBe(false));
    await user.click(execute);
    expect(await screen.findByText(/새로 가져옵니다/)).not.toBeNull();
    expect(document.body.textContent).not.toMatch(/회 남음|이번 달/);
    await user.click(screen.getByRole("button", { name: "실행" }));
    await waitFor(() =>
      expect(migrationState.batches.some((item) => item.detail.status === "EXECUTING")).toBe(true),
    );
  });

  it("실행 자리가 없으면 월 한도 초과와 구분해 가져오기 이력을 안내한다", async () => {
    server.use(
      http.post("/api/import-batches/:batchId/execute", () =>
        errorResponse(429, "RATE_LIMITED", "요청 제한"),
      ),
    );
    const user = userEvent.setup();
    await toPreview(user);
    const execute = await screen.findByRole("button", { name: "가져오기 실행" });
    await waitFor(() => expect(execute.hasAttribute("disabled")).toBe(false));
    await user.click(execute);
    await user.click(screen.getByRole("button", { name: "실행" }));
    expect(await screen.findByText(/가져오기 이력에서 진행 중인 작업을 확인/)).not.toBeNull();
    expect(screen.queryByText(/이번 달 직접 실행 횟수를 모두 사용했습니다/)).toBeNull();
  });

  it("실행 요청이 한도 초과로 거절되면 문구를 보여준다", async () => {
    server.use(
      http.post("/api/import-batches/:batchId/execute", () =>
        errorResponse(429, "IMPORT_QUOTA_EXCEEDED", "한도"),
      ),
    );
    const user = userEvent.setup();
    await toPreview(user);
    const execute = await screen.findByRole("button", { name: "가져오기 실행" });
    await waitFor(() => expect(execute.hasAttribute("disabled")).toBe(false));
    await user.click(execute);
    await user.click(screen.getByRole("button", { name: "실행" }));
    expect(await screen.findByText(/이번 달 직접 실행 횟수를 모두 사용했습니다/)).not.toBeNull();
  });

  it("실행 응답을 받지 못하면 결과를 알 수 없다고 알리고 서버 상태를 다시 읽는다", async () => {
    let batchReads = 0;
    server.use(
      http.get("/api/import-batches/:batchId", ({ params }) => {
        batchReads += 1;
        return HttpResponse.json(
          migrationState.batches.find((item) => item.detail.batchId === Number(params.batchId))
            ?.detail,
        );
      }),
      http.post("/api/import-batches/:batchId/execute", () => HttpResponse.error()),
    );
    const user = userEvent.setup();
    await toPreview(user);
    const execute = await screen.findByRole("button", { name: "가져오기 실행" });
    await waitFor(() => expect(execute.hasAttribute("disabled")).toBe(false));
    await user.click(execute);
    const readsBefore = batchReads;
    await user.click(screen.getByRole("button", { name: "실행" }));
    expect(
      await screen.findByText(/가져오기 실행 요청의 처리 결과를 확인하지 못했습니다/),
    ).not.toBeNull();
    expect(screen.queryByText(/시작하지 못했습니다/)).toBeNull();
    await waitFor(() => expect(batchReads).toBeGreaterThan(readsBefore));
  });

  it("지원에 연결돼 거절되면 연결 안내를 보여준다", async () => {
    server.use(
      http.post("/api/import-batches/:batchId/execute", () =>
        errorResponse(409, "IMPORT_MANAGED_BY_SUPPORT", "지원"),
      ),
    );
    const user = userEvent.setup();
    await toPreview(user);
    const execute = await screen.findByRole("button", { name: "가져오기 실행" });
    await waitFor(() => expect(execute.hasAttribute("disabled")).toBe(false));
    await user.click(execute);
    await user.click(screen.getByRole("button", { name: "실행" }));
    expect(
      await screen.findByText(
        /유료 이전 지원에 연결된 파일이라 이 화면에서 매핑, 실행, 취소를 할 수 없습니다/,
      ),
    ).not.toBeNull();
  });
});

describe("실행 결과", () => {
  it("접수 제한 때에도 실패 CSV와 전체 취소를 유지하고 행 수정과 재처리를 막는다", async () => {
    closeCustomerIntake();
    openBatch(301);
    await screen.findByText(/데이터 가져오기도 제한됩니다/);
    const report = await screen.findByRole("button", { name: "실패한 줄 내려받기 (CSV)" });
    expect(report.hasAttribute("disabled")).toBe(false);
    expect(screen.queryByRole("button", { name: "고친 값 저장" })).toBeNull();
    const retry = screen.getByRole("button", { name: "실패한 줄만 다시 처리" });
    expect(retry.hasAttribute("disabled")).toBe(true);
    const cancel = screen.getByRole("button", { name: "가져오기 취소" });
    expect(cancel.hasAttribute("disabled")).toBe(false);
  });
  it("완료된 가져오기의 건수와 실패 사유를 보여준다", async () => {
    openBatch(301);
    expect(await screen.findByText("실행 결과")).not.toBeNull();
    expect(screen.getByText("55건")).not.toBeNull();
    expect(screen.getByText("5건이 형식 오류로 실패했습니다.")).not.toBeNull();
  });

  it("중복 제외 건수와 사유를 보여주고 완료 뒤 고객 목록으로 이어진다", async () => {
    migrationState.batches.push(
      buildMockBatch({
        batchId: 303,
        status: "COMPLETED",
        counts: {
          total: 100,
          succeeded: 60,
          failed: 5,
          skippedDuplicate: 30,
          skippedByReason: { alreadyImported: 20, duplicateInFile: 4, duplicateExisting: 6 },
          unprocessed: 5,
        },
        executedAt: "2026-11-09T10:30:00+09:00",
        cancellableUntil: "2026-11-09T10:30:00+09:00",
      }),
    );
    openBatch(303);
    const reasons = await screen.findByRole("region", { name: "제외된 건수의 사유" });
    expect(within(reasons).getByText("이미 가져온 자료")).not.toBeNull();
    expect(within(reasons).getByText("20건")).not.toBeNull();
    expect(within(reasons).getByText("기존 고객과 겹침")).not.toBeNull();
    expect(screen.getByText("30건")).not.toBeNull();
    expect(screen.getByRole("link", { name: "고객 목록 보기" }).getAttribute("href")).toBe(
      "/customers",
    );
  });

  it("실행 중 진행 건수가 오래 바뀌지 않으면 멈췄을 수 있다고 알린다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const executing = buildMockBatch({
        batchId: 305,
        status: "EXECUTING",
        counts: { total: 100, succeeded: 30, failed: 0, skippedDuplicate: 0, unprocessed: 70 },
      });
      server.use(
        http.get("/api/import-batches/:batchId", () => HttpResponse.json(executing.detail)),
      );
      openBatch(305);
      await screen.findByRole("progressbar", { name: "가져오기 진행률" });
      expect(screen.queryByText(/한동안 진행 상황이 바뀌지 않고 있습니다/)).toBeNull();
      // 정상적으로 오래 걸리는 구간에서는 아직 알리지 않는다.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5 * 60_000 + 31_000);
      });
      expect(screen.queryByText(/한동안 진행 상황이 바뀌지 않고 있습니다/)).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5 * 60_000);
      });
      expect(screen.getByText(/한동안 진행 상황이 바뀌지 않고 있습니다/)).not.toBeNull();
      expect(screen.getByText(/진행 건수가 마지막으로 바뀐 것을 확인한 시각은/)).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  }, 20000);

  it("탭을 잠깐 가렸다 돌아와도 정체 시간과 마지막 변화 시각을 처음부터 다시 세지 않는다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let visibility: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    });
    try {
      const executing = buildMockBatch({
        batchId: 306,
        status: "EXECUTING",
        counts: { total: 100, succeeded: 30, failed: 0, skippedDuplicate: 0, unprocessed: 70 },
      });
      server.use(
        http.get("/api/import-batches/:batchId", () => HttpResponse.json(executing.detail)),
      );
      openBatch(306);
      await screen.findByRole("progressbar", { name: "가져오기 진행률" });
      const openedAt = new Date().getTime();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(9 * 60_000);
      });
      // 탭을 가린 3분은 조회가 멈춰 있던 시간이라 멈춘 시간으로 세지 않지만, 돌아온 시각을 변화 시각으로 쓰지도 않는다.
      visibility = "hidden";
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(3 * 60_000);
      });
      visibility = "visible";
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(31_000);
      });
      // 화면을 본 시간은 9분 31초라 아직 10분이 되지 않았다(복귀로 0이 되어 있다면 이 값도 0분대).
      expect(screen.queryByText(/한동안 진행 상황이 바뀌지 않고 있습니다/)).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      // 화면을 본 시간이 10분을 넘으면 알린다. 복귀 시각으로 덮어썼다면 아직 1분 31초라 알리지 못한다.
      expect(screen.getByText(/한동안 진행 상황이 바뀌지 않고 있습니다/)).not.toBeNull();
      // 표시된 마지막 변화 시각도 처음 화면을 연 시각 그대로다(복귀 시각이 아니다).
      const shown = screen.getByText(/진행 건수가 마지막으로 바뀐 것을 확인한 시각은/).textContent;
      expect(shown).toContain(formatSeoulDateTime(new Date(openedAt).toISOString()));
    } finally {
      Reflect.deleteProperty(document, "visibilityState");
      vi.useRealTimers();
    }
  }, 30000);

  it("실행 중 진행률은 중복 제외 건수까지 처리로 센다", async () => {
    const executing = buildMockBatch({
      batchId: 304,
      status: "EXECUTING",
      counts: { total: 100, succeeded: 30, failed: 10, skippedDuplicate: 10, unprocessed: 50 },
    });
    server.use(http.get("/api/import-batches/:batchId", () => HttpResponse.json(executing.detail)));
    openBatch(304);
    const bar = await screen.findByRole("progressbar", { name: "가져오기 진행률" });
    expect(bar.getAttribute("aria-valuenow")).toBe("50");
  });

  it("실패한 줄만 다시 처리하면 월 횟수를 더 쓰지 않는다", async () => {
    const user = userEvent.setup();
    openBatch(301);
    const retry = await screen.findByRole("button", { name: "실패한 줄만 다시 처리" });
    await waitFor(() => expect(retry.hasAttribute("disabled")).toBe(false));
    await user.click(retry);
    expect(await screen.findByText(/이번 달 실행 횟수는 더 사용하지 않습니다/)).not.toBeNull();
    expect(migrationState.remainingThisMonth).toBe(3);
  });

  it("월 제한이 없으면 실패한 줄을 다시 처리할 때도 횟수를 말하지 않는다", async () => {
    migrationState.monthlyLimitUnlimited = true;
    const user = userEvent.setup();
    openBatch(301);
    const retry = await screen.findByRole("button", { name: "실패한 줄만 다시 처리" });
    await waitFor(() => expect(retry.hasAttribute("disabled")).toBe(false));
    await user.click(retry);
    expect(await screen.findByText(/실패한 줄을 다시 처리하고 있습니다/)).not.toBeNull();
    expect(document.body.textContent).not.toMatch(/회 남음|횟수|이번 달/);
  });

  it("취소하면 취소되지 않은 항목과 사유를 함께 보여준다", async () => {
    const user = userEvent.setup();
    openBatch(301);
    await user.click(await screen.findByRole("button", { name: "가져오기 취소" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "가져오기 취소" }),
    );
    expect(await screen.findByText("55건을 취소했습니다.")).not.toBeNull();
    expect(screen.getByText(/고객 9001: 외부 연결이 생긴 항목/)).not.toBeNull();
  });

  it("실패한 줄 다시 처리의 응답을 받지 못하면 결과를 알 수 없다고 알리고 상태를 다시 읽는다", async () => {
    server.use(http.post("/api/import-batches/:batchId/retry-failed", () => HttpResponse.error()));
    const user = userEvent.setup();
    openBatch(301);
    const retry = await screen.findByRole("button", { name: "실패한 줄만 다시 처리" });
    await waitFor(() => expect(retry.hasAttribute("disabled")).toBe(false));
    await user.click(retry);
    expect(
      await screen.findByText(/실패한 줄 다시 처리 요청의 처리 결과를 확인하지 못했습니다/),
    ).not.toBeNull();
  });

  it("취소 확인 창을 연 뒤 결과가 바뀌면 그때 본 버전으로 요청해 거절되고 바뀐 결과를 다시 읽는다", async () => {
    const matches: (string | null)[] = [];
    const user = userEvent.setup();
    openBatch(301);
    await user.click(await screen.findByRole("button", { name: "가져오기 취소" }));
    const opened = migrationState.batches.find((item) => item.detail.batchId === 301);
    if (!opened) throw new Error("배치 301이 없습니다");
    const seen = opened.detail.version;
    // 확인 창을 열어 둔 사이 다른 곳에서 재처리해 버전이 올랐다.
    opened.detail.version = seen + 1;
    opened.detail.counts = {
      total: 60,
      succeeded: 58,
      failed: 2,
      skippedDuplicate: 0,
      unprocessed: 0,
    };
    server.events.on("request:start", ({ request }) => {
      if (request.url.endsWith("/import-batches/301/cancel"))
        matches.push(request.headers.get("If-Match"));
    });
    try {
      await user.click(
        within(screen.getByRole("dialog")).getByRole("button", { name: "가져오기 취소" }),
      );
      expect(await screen.findByText(/다른 곳에서 먼저 바뀌었습니다/)).not.toBeNull();
    } finally {
      server.events.removeAllListeners("request:start");
    }
    expect(matches).toEqual([String(seen)]);
    expect(opened.detail.status).toBe("COMPLETED");
    // 거절된 뒤에는 재처리로 바뀐 건수를 다시 읽어 보인다.
    expect(await screen.findByText(/성공 58건, 실패 2건/)).not.toBeNull();
  });

  it("취소 요청을 보낸 순간부터 응답을 기다리는 동안 같은 요청을 다시 보내지 못하게 막는다", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let submissions = 0;
    server.use(
      http.post("/api/import-batches/:batchId/cancel", async () => {
        submissions += 1;
        await gate;
        return mockErrors.server();
      }),
    );
    const user = userEvent.setup();
    const { queryClient } = openBatch(301);
    await user.click(await screen.findByRole("button", { name: "가져오기 취소" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "가져오기 취소" }),
    );
    await waitFor(() => expect(submissions).toBe(1));
    // 응답이 오기 전에 이미 캐시에 대기 중 잠금이 있어, 화면이 교체돼도 같은 요청이 새로 나가지 않는다.
    expect(queryClient.getQueryData(["migration", "uncertain", 301])).toMatchObject({
      action: "가져오기 취소",
      phase: "pending",
    });
    release?.();
    await screen.findByText(/가져오기 취소 요청의 처리 결과를 확인하지 못했습니다/);
    expect(queryClient.getQueryData(["migration", "uncertain", 301])).toMatchObject({
      phase: "uncertain",
    });
    expect(submissions).toBe(1);
  });

  it("취소가 성공해도 최신 상태 조회가 끝나기 전과 실패했을 때는 같은 요청을 다시 보내지 못한다", async () => {
    let cancels = 0;
    let releaseDetail: (() => void) | undefined;
    const holdDetail = new Promise<void>((resolve) => {
      releaseDetail = resolve;
    });
    server.use(
      http.post("/api/import-batches/:batchId/cancel", () => {
        cancels += 1;
        // 취소는 성공했지만 그 뒤 최신 상태 조회가 한동안 늦다가 실패하는 상황.
        server.use(
          http.get("/api/import-batches/:batchId", async () => {
            await holdDetail;
            return mockErrors.server();
          }),
        );
        return HttpResponse.json({
          batchId: 301,
          officeId: 12,
          status: "CANCELLED",
          cancelledCount: 55,
          notCancelled: [],
          rowCount: null,
          executedAt: null,
          cancellableUntil: null,
          cancelledAt: "2026-12-24T00:00:00+09:00",
          createdAt: "2026-12-24T00:00:00+09:00",
          updatedAt: "2026-12-24T00:00:00+09:00",
          version: 9,
        });
      }),
    );
    const user = userEvent.setup();
    const { queryClient } = openBatch(301);
    await user.click(await screen.findByRole("button", { name: "가져오기 취소" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "가져오기 취소" }),
    );
    await waitFor(() => expect(cancels).toBe(1));
    // 성공 응답을 받았어도 최신 상태를 읽어 확인하는 동안은 계속 막는다.
    await waitFor(() =>
      expect(queryClient.getQueryData(["migration", "uncertain", 301])).toMatchObject({
        phase: "confirming",
      }),
    );
    releaseDetail?.();
    // 재조회가 실패하면 결과 미확정으로 이어지고 "상태 다시 확인"으로만 풀 수 있다.
    await waitFor(() =>
      expect(queryClient.getQueryData(["migration", "uncertain", 301])).toMatchObject({
        phase: "uncertain",
      }),
    );
    expect(cancels).toBe(1);
  });

  it("취소 요청이 실패하면 완료 기록을 유지하고 자동으로 다시 취소하지 않는다", async () => {
    let submissions = 0;
    server.use(
      http.post("/api/import-batches/:batchId/cancel", () => {
        submissions += 1;
        return mockErrors.server();
      }),
    );
    const user = userEvent.setup();
    openBatch(301);
    await user.click(await screen.findByRole("button", { name: "가져오기 취소" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "가져오기 취소" }),
    );
    // 서버 오류로 끝나면 취소가 처리됐는지 알 수 없으므로 "취소하지 못했다"고 단정하지 않고 결과 미확정으로 알린다.
    await screen.findByText(/가져오기 취소 요청의 처리 결과를 확인하지 못했습니다/);
    expect(screen.getByText("실행 결과")).not.toBeNull();
    expect(screen.queryByText("55건을 취소했습니다.")).toBeNull();
    expect(submissions).toBe(1);
    // 상태를 다시 읽은 뒤에도 같은 요청이 다시 나가지 않는다.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(submissions).toBe(1);
    // 다시 읽은 상태가 그대로여도 결과를 알 수 없는 동안에는 취소를 다시 보낼 수 없다.
    expect(screen.getByText(/같은 요청을 다시 보내지 않습니다/)).not.toBeNull();
    expect(screen.getByRole("button", { name: "가져오기 취소" }).hasAttribute("disabled")).toBe(
      true,
    );
    await user.click(screen.getByRole("button", { name: "가져오기 취소" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(submissions).toBe(1);
  });

  it("취소 응답을 잃었어도 다시 읽은 상태가 취소됨이면 확인하지 못했다는 안내를 거둔다", async () => {
    const cancelled = buildMockBatch({
      batchId: 301,
      status: "CANCELLED",
      counts: { total: 60, succeeded: 0, failed: 0, skippedDuplicate: 0, unprocessed: 0 },
      cancelSummary: { cancelledCount: 55, notCancelled: [] },
    });
    server.use(
      http.post("/api/import-batches/:batchId/cancel", () => {
        // 서버는 취소를 끝냈지만 응답이 오지 않은 상황.
        server.use(
          http.get("/api/import-batches/:batchId", () => HttpResponse.json(cancelled.detail)),
        );
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    openBatch(301);
    await user.click(await screen.findByRole("button", { name: "가져오기 취소" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "가져오기 취소" }),
    );
    expect(await screen.findByText("55건을 취소했습니다.")).not.toBeNull();
    await waitFor(() =>
      expect(screen.queryByText(/가져오기 취소 요청의 처리 결과를 확인하지 못했습니다/)).toBeNull(),
    );
  });

  it("취소할 수 없으면 사유 문구를 보여준다", async () => {
    server.use(
      http.post("/api/import-batches/:batchId/cancel", () =>
        errorResponse(409, "IMPORT_NOT_CANCELLABLE", "취소 불가"),
      ),
    );
    const user = userEvent.setup();
    openBatch(301);
    await user.click(await screen.findByRole("button", { name: "가져오기 취소" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "가져오기 취소" }));
    expect(await screen.findByText(/취소할 수 있는 기간이 지났거나/)).not.toBeNull();
  });

  it("취소 가능 시한이 지나면 취소 버튼을 막는다", async () => {
    const batch = migrationState.batches[0];
    if (batch) batch.detail.cancellableUntil = "2026-11-09T10:30:00+09:00";
    openBatch(301);
    expect(await screen.findByText("취소할 수 있는 기간이 지났습니다.")).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "가져오기 취소" }).getAttribute("aria-disabled"),
    ).toBe("true");
  });
});

describe("실행 멈추기와 이어하기", () => {
  /**
   * 실행 중인 파일. 모의 서버는 읽을 때마다 진행을 올려 몇 번 읽으면 끝나므로, 여기서는 시험이 바꾸기 전까지
   * 같은 상태를 돌려준다. 실행 상태를 알려 주는 서버(tellsStatus)만 다시 처리 가능 여부를 보낸다.
   */
  function executing(tellsStatus: boolean) {
    const batch = buildMockBatch({
      batchId: 310,
      status: "EXECUTING",
      counts: { total: 60, succeeded: 20, failed: 0, skippedDuplicate: 0, unprocessed: 40 },
    });
    migrationState.batches.unshift(batch);
    migrationState.liveStatus = tellsStatus;
    server.use(
      http.get("/api/import-batches/310", () =>
        HttpResponse.json({
          ...batch.detail,
          ...(tellsStatus ? { retryable: batch.detail.status === "FAILED" } : {}),
        }),
      ),
    );
    return batch;
  }

  it("다시 처리 가능 여부를 보내지 않는 서버에는 멈추기 버튼을 보이지 않는다", async () => {
    executing(false);
    openBatch(310);
    expect(await screen.findByRole("progressbar", { name: "가져오기 진행률" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "실행 멈추기" })).toBeNull();
  });

  it("실행을 멈추면 저장한 줄을 남기고 남은 줄을 이어서 처리하게 한다", async () => {
    executing(true);
    const user = userEvent.setup();
    openBatch(310);
    await user.click(await screen.findByRole("button", { name: "실행 멈추기" }));
    expect(
      await screen.findByText("실행을 멈췄습니다. 저장한 줄은 그대로 있습니다.", {
        selector: "p[role=status].text-primary",
      }),
    ).not.toBeNull();
    expect(await screen.findByRole("button", { name: "남은 줄 이어서 처리" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "실행 멈추기" })).toBeNull();
  });

  it("멈춘 뒤 이어서 처리하면 저장한 줄은 그대로 두고 처리하지 않은 줄만 처리한다", async () => {
    const batch = executing(true);
    const user = userEvent.setup();
    openBatch(310);
    await user.click(await screen.findByRole("button", { name: "실행 멈추기" }));
    const resume = await screen.findByRole("button", { name: "남은 줄 이어서 처리" });
    const stopped = { total: 60, succeeded: 20, failed: 0, skippedDuplicate: 0, unprocessed: 40 };
    expect(batch.detail.counts).toEqual(stopped);
    await waitFor(() => expect(resume.hasAttribute("disabled")).toBe(false));
    await user.click(resume);
    // 이어서 실행하는 동안에도 저장한 줄은 줄지 않고, 처리하지 않은 40줄만 남아 있다.
    expect(await screen.findByRole("progressbar", { name: "가져오기 진행률" })).not.toBeNull();
    expect(batch.detail).toMatchObject({ status: "EXECUTING", counts: stopped });
    expect(screen.getByText("성공").nextElementSibling?.textContent).toBe("20건");
    // 여기서부터 모의 서버가 읽을 때마다 남은 줄을 처리한다.
    const seen: number[] = [];
    server.resetHandlers();
    server.use(
      http.get("/api/import-batches/310", () => {
        seen.push(batch.detail.counts?.succeeded ?? 0);
      }),
    );
    await waitFor(() => {
      window.dispatchEvent(new Event("visibilitychange"));
      expect(screen.queryByRole("progressbar")).toBeNull();
      expect(screen.getByText("성공").nextElementSibling?.textContent).toBe("60건");
    });
    expect(Math.min(...seen)).toBe(20);
    expect(batch.detail.counts).toEqual({ ...stopped, succeeded: 60, unprocessed: 0 });
    expect(screen.queryByRole("button", { name: "남은 줄 이어서 처리" })).toBeNull();
  });

  it("멈추기 경로가 없으면 버튼을 숨기고 실행이 이어진다고 알린다", async () => {
    executing(true);
    server.use(http.post("/api/import-batches/:batchId/stop", () => mockErrors.notFound()));
    const user = userEvent.setup();
    openBatch(310);
    await user.click(await screen.findByRole("button", { name: "실행 멈추기" }));
    expect(await screen.findByText(/지금은 실행을 멈출 수 없습니다/)).not.toBeNull();
    expect(screen.getByRole("progressbar", { name: "가져오기 진행률" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "실행 멈추기" })).toBeNull();
  });

  it("서버가 다시 처리할 수 없다고 알리면 실패가 있어도 다시 처리 버튼을 보이지 않는다", async () => {
    server.use(
      http.get("/api/import-batches/:batchId", () =>
        HttpResponse.json({
          ...buildMockBatch({
            batchId: 311,
            status: "COMPLETED",
            counts: { total: 10, succeeded: 8, failed: 2, skippedDuplicate: 0, unprocessed: 0 },
          }).detail,
          retryable: false,
        }),
      ),
    );
    openBatch(311);
    expect(await screen.findByText("실행 결과")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /다시 처리$/ })).toBeNull();
    // 버튼 대신 이유와 확인할 곳을 알리고, 고쳐도 소용없는 칸은 보이지 않는다.
    expect(screen.getByText(/지금은 남은 줄을 이 화면에서 다시 처리할 수 없습니다/)).not.toBeNull();
    expect(screen.queryByText(/값을 고쳐 저장한 뒤 '실패한 줄만 다시 처리'를/)).toBeNull();
    expect(screen.queryByRole("button", { name: "고친 값 저장" })).toBeNull();
  });

  it("읽기만 가능한 사무소에서도 실행을 멈출 수 있다", async () => {
    executing(true);
    renderOffice(<ImportBatchScreen batchId={310} />, { role: "OWNER", isReadOnly: true });
    const stop = await screen.findByRole("button", { name: "실행 멈추기" });
    expect(stop.hasAttribute("disabled")).toBe(false);
  });

  it("서버가 알려 준 묶음으로 돌아가고, 묶음에서 뺀 파일이면 주소의 번호를 쓰지 않는다", async () => {
    const batch = executing(true);
    batch.detail.sessionId = 9;
    renderOffice(<ImportBatchScreen batchId={310} />, { role: "OWNER" });
    const link = await screen.findByRole("link", { name: "묶음으로 돌아가기" });
    expect(link.getAttribute("href")).toBe("/import/sessions/9");
    cleanup();
    batch.detail.sessionId = null;
    renderOffice(<ImportBatchScreen batchId={310} sessionId={9} />, { role: "OWNER" });
    expect(await screen.findByRole("button", { name: "실행 멈추기" })).not.toBeNull();
    expect(screen.queryByRole("link", { name: "묶음으로 돌아가기" })).toBeNull();
  });
});

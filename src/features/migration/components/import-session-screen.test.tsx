// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { MOCK_ACTIVE_CONTEXT, resetMockAuthState, setMockAuthContext } from "@/mocks/handlers/auth";
import {
  addMockSession,
  addMockSessionFile,
  MOCK_FILLED_SHEETS,
  addMockUpload,
  enableMockImportSessions,
  importSessionState,
  mockSessionDetail,
  resetImportSessionState,
} from "@/mocks/handlers/import-sessions";
import { migrationState, mockSuggestion, resetMigrationState } from "@/mocks/handlers/migration";
import { server, startMockServer } from "@/mocks/server";
import * as sessionBroadcast from "@/shared/session/session-broadcast";
import {
  pauseSessionPrincipalCheck,
  resetConfirmedSessionPrincipalsForTest,
} from "@/shared/session/session-principal";
import { renderOffice } from "@/shared/testing/office-render";
import { PART_RETRY_DELAYS_MS } from "../api/import-uploads.api";
import { applyTermEndDates } from "../api/migration.api";
import { ImportBatchScreen } from "./import-batch-screen";
import { ImportSessionScreen } from "./import-session-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/import/sessions/7",
}));

const delays = [...PART_RETRY_DELAYS_MS];
const originalArrayBuffer = Object.getOwnPropertyDescriptor(Blob.prototype, "arrayBuffer");
let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
  PART_RETRY_DELAYS_MS.splice(0, delays.length);
  // jsdom의 파일에는 브라우저가 가진 arrayBuffer가 없다.
  Object.defineProperty(Blob.prototype, "arrayBuffer", {
    configurable: true,
    value(this: Blob) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(this);
      });
    },
  });
});

beforeEach(() => {
  setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });
  enableMockImportSessions();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  server.resetHandlers();
  resetMigrationState();
  resetImportSessionState();
  resetMockAuthState();
  resetConfirmedSessionPrincipalsForTest();
});

afterAll(() => {
  PART_RETRY_DELAYS_MS.splice(0, PART_RETRY_DELAYS_MS.length, ...delays);
  if (originalArrayBuffer) {
    Object.defineProperty(Blob.prototype, "arrayBuffer", originalArrayBuffer);
  } else {
    Reflect.deleteProperty(Blob.prototype, "arrayBuffer");
  }
  stopServer();
});

const open = () => renderOffice(<ImportSessionScreen sessionId={7} />, { role: "OWNER" });

type User = ReturnType<typeof userEvent.setup>;

/** 접수 가능 여부와 최신 상태를 확인하는 동안에는 버튼이 잠겨 있으므로 풀린 뒤에 누른다. */
async function press(user: User, name: string) {
  await waitFor(() =>
    expect(screen.getByRole("button", { name }).hasAttribute("disabled")).toBe(false),
  );
  await user.click(screen.getByRole("button", { name }));
  if (name === "차례대로 실행") await screen.findByRole("dialog");
}

async function pick(user: User, files: File[], type = "고객") {
  const target = await screen.findByLabelText("더할 자료");
  await waitFor(() => expect(target.hasAttribute("disabled")).toBe(false));
  await user.selectOptions(target, type);
  await user.upload(await screen.findByLabelText(/^파일 \(XLS/), files);
}

describe("여러 파일 묶음", () => {
  it("한 파일이 거절돼도 나머지를 올리고 거절된 파일만 다시 시도하게 한다", async () => {
    addMockSession({ name: "12월 자료" });
    let attempts = 0;
    server.use(
      http.post("/api/import-batches", () => {
        attempts += 1;
        if (attempts > 1) return undefined;
        return errorResponse(400, "ENCRYPTED_FILE_REJECTED", "암호가 걸렸습니다.");
      }),
    );
    const user = userEvent.setup();
    open();
    expect(await screen.findByRole("heading", { name: "12월 자료" })).not.toBeNull();
    await pick(user, [new File(["a"], "잠긴파일.csv"), new File(["b"], "고객.csv")]);
    await press(user, "파일 2개 올리기");
    expect(await screen.findByText(/암호가 걸린 파일은 올릴 수 없습니다/)).not.toBeNull();
    expect(await screen.findByRole("heading", { name: "파일 1개" })).not.toBeNull();
    const queue = screen.getByRole("list", { name: "올릴 파일" });
    expect(within(queue).getAllByRole("listitem")).toHaveLength(1);
    await press(user, "잠긴파일.csv 다시 시도");
    expect(await screen.findByRole("heading", { name: "파일 2개" })).not.toBeNull();
    expect(screen.queryByRole("list", { name: "올릴 파일" })).toBeNull();
  });

  it("묶음을 만든 사람이 아니면 이유를 알리고 남은 파일을 보내지 않는다", async () => {
    addMockSession();
    const upload = vi.fn(() => mockErrors.forbidden());
    server.use(http.post("/api/import-batches", upload));
    const user = userEvent.setup();
    open();
    await pick(user, [new File(["a"], "하나.csv"), new File(["b"], "둘.csv")]);
    await press(user, "파일 2개 올리기");
    expect(await screen.findByText(/묶음을 만든 사람만 더할 수 있고/)).not.toBeNull();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(screen.getByText("올리기 대기")).not.toBeNull();
  });

  it("열 연결을 마친 파일만 실행하고 남은 파일을 알리며 다음 파일부터 멈출 수 있다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "매물.csv", targetType: "PROPERTY" }, true);
    addMockSessionFile(session, { fileName: "고객.csv" }, true);
    addMockSessionFile(session, { fileName: "미연결.csv" });
    const user = userEvent.setup();
    open();
    await press(user, "차례대로 실행");
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/파일 2개를 고객, 매물 순서로/)).not.toBeNull();
    expect(within(dialog).getByText(/열 연결이 남은 파일 1개는 실행하지 않습니다/)).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "실행" }));
    await press(user, "다음 파일부터 멈추기");
    expect(await screen.findByText(/요청에 따라 다음 파일부터 멈췄습니다/)).not.toBeNull();
    const byName = (name: string) =>
      migrationState.batches.find(({ detail }) => detail.fileName === name)?.detail.status;
    // 고객을 먼저 시작했고 매물은 아직 실행하지 않았다.
    expect(byName("고객.csv")).not.toBe("MAPPING");
    expect(byName("매물.csv")).toBe("MAPPING");
    expect(byName("미연결.csv")).toBe("UPLOADED");
  });

  describe("파일을 나누어 주는 서버", () => {
    /** 묶음 상세와 실행 응답을 두 개씩 준다. moved가 참이면 둘째 쪽을 읽기 전에 묶음이 바뀐다. */
    function splitDetail(session: ReturnType<typeof addMockSession>, moved: () => boolean) {
      const reads: (string | null)[] = [];
      const pageOf = (after: number) => {
        const detail = mockSessionDetail(session);
        const rest = detail.files.filter(({ batch }) => batch.batchId > after);
        const files = rest.slice(0, 2);
        return {
          ...detail,
          sessionMaxFiles: 1_000,
          files,
          ...(rest.length > 2 ? { nextFileAfter: files[1]?.batch.batchId } : {}),
        };
      };
      server.use(
        http.get("/api/import-sessions/:sessionId", ({ request }) => {
          const after = new URL(request.url).searchParams.get("fileAfter");
          reads.push(after);
          if (after !== null && moved()) session.updates += 1;
          return HttpResponse.json(pageOf(Number(after ?? 0)));
        }),
      );
      return reads;
    }

    it("모든 쪽을 읽은 뒤에 실행할 파일을 세고 서버가 알려 준 한도를 쓴다", async () => {
      const session = addMockSession();
      for (const index of [1, 2, 3, 4, 5])
        addMockSessionFile(session, { fileName: `파일${index}.csv` }, true);
      let once = true;
      const reads = splitDetail(session, () => {
        const first = once;
        once = false;
        return first;
      });
      const user = userEvent.setup();
      open();
      expect(await screen.findByText("파일5.csv")).not.toBeNull();
      expect(reads[0]).toBeNull();
      // 읽는 사이 바뀐 묶음은 섞지 않고 처음부터 다시 읽는다.
      expect(reads.filter((after) => after === null)).toHaveLength(2);
      await press(user, "차례대로 실행");
      expect(
        within(await screen.findByRole("dialog")).getByText(/파일 5개를 고객, 매물 순서로/),
      ).not.toBeNull();
    });

    it("서버가 알린 파일 수보다 적게 왔는데 다음 쪽이 없으면 전부로 여기지 않는다", async () => {
      const session = addMockSession();
      for (const index of [1, 2, 3])
        addMockSessionFile(session, { fileName: `파일${index}.csv` }, true);
      server.use(
        http.get("/api/import-sessions/:sessionId", () => {
          const detail = mockSessionDetail(session);
          return HttpResponse.json({ ...detail, files: detail.files.slice(0, 2) });
        }),
      );
      open();
      expect(await screen.findByRole("alert")).not.toBeNull();
      expect(screen.queryByText("파일1.csv")).toBeNull();
    });

    it("끝까지 읽지 못하면 일부만 보이거나 실행하게 두지 않는다", async () => {
      const session = addMockSession();
      for (const index of [1, 2, 3])
        addMockSessionFile(session, { fileName: `파일${index}.csv` }, true);
      splitDetail(session, () => true);
      open();
      expect(await screen.findByRole("button", { name: /다시/ })).not.toBeNull();
      expect(screen.queryByText("파일1.csv")).toBeNull();
      expect(screen.queryByRole("button", { name: "차례대로 실행" })).toBeNull();
    });
  });

  describe("전체 가져오기", () => {
    const CUSTOMER_FIELDS = {
      고객번호: "customerSourceId",
      고객명: "customerName",
      법인여부: "customerIsCorporation",
      연락처: "customerPhone",
      보조연락처: "customerSecondaryPhone",
      이메일: "customerEmail",
      고객메모: "customerMemo",
    };
    /** 이름이 '양식'으로 시작하는 파일만 사이로 양식의 열을 가진다. extra는 양식에 없는 열이다. */
    function useStandardHeaders(extra: string[] = []) {
      server.use(
        http.get("/api/import-batches/:batchId/mapping-suggestion", ({ params }) => {
          const batch = migrationState.batches.find(
            ({ detail }) => detail.batchId === Number(params.batchId),
          );
          if (!batch?.detail.fileName.startsWith("양식")) return undefined;
          const base = mockSuggestion("CUSTOMER", true);
          const fields = Object.entries(CUSTOMER_FIELDS);
          return HttpResponse.json({
            ...base,
            sourceColumns: [
              ...fields.map(([name, field]) => ({
                name,
                sampleValues: ["값"],
                mappedTargetField: field,
              })),
              ...extra.map((name) => ({ name, sampleValues: ["값"], mappedTargetField: null })),
            ],
            suggestedMappings: fields.map(([sourceColumn, targetField]) => ({
              sourceColumn,
              targetField,
              confidence: 0.95,
              reason: "EXACT",
              needsConfirmation: false,
            })),
            availableTargetFields: fields.map(([label, field]) => ({
              field,
              label,
              type: "STRING",
              required: field === "customerName",
            })),
          });
        }),
      );
    }
    function recordMappings() {
      const saved: { batchId: number; sourceSystem: string; columns: string[] }[] = [];
      server.use(
        http.put("/api/import-batches/:batchId/mapping", async ({ params, request }) => {
          const body = (await request.clone().json()) as {
            sourceSystem: string;
            mappings: { sourceColumn: string }[];
          };
          saved.push({
            batchId: Number(params.batchId),
            sourceSystem: body.sourceSystem,
            columns: body.mappings.map(({ sourceColumn }) => sourceColumn),
          });
        }),
      );
      return saved;
    }
    async function sourceField() {
      const field = await screen.findByLabelText<HTMLInputElement>(/^원본 시스템 이름/);
      await waitFor(() => expect(field.disabled).toBe(false));
      return field;
    }

    it("양식 그대로인 파일을 모두 연결해 한 번에 실행을 확인받고, 열 이름이 다른 파일은 이유와 함께 남긴다", async () => {
      useStandardHeaders();
      const saved = recordMappings();
      const session = addMockSession();
      const first = addMockSessionFile(session, { fileName: "양식 1.csv" });
      const second = addMockSessionFile(session, { fileName: "양식 2.csv" });
      const other = addMockSessionFile(session, { fileName: "옛 장부.csv" });
      const user = userEvent.setup();
      open();
      await user.type(await sourceField(), " 기존 장부 ");
      await press(user, "전체 가져오기");
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText(/파일 2개를 고객, 매물 순서로/)).not.toBeNull();
      expect(saved.map(({ batchId }) => batchId)).toEqual([
        first.detail.batchId,
        second.detail.batchId,
      ]);
      expect(saved[0]).toMatchObject({
        sourceSystem: "기존 장부",
        columns: Object.keys(CUSTOMER_FIELDS),
      });
      const left = screen.getByRole("list", { name: "직접 확인할 파일", hidden: true });
      expect(left.textContent).toBe(
        "옛 장부.csv · 열 이름이 사이로 양식과 달라 직접 연결해야 합니다.",
      );
      await user.click(within(dialog).getByRole("button", { name: "실행" }));
      await screen.findByRole("button", { name: "다음 파일부터 멈추기" });
      expect(other.detail.status).toBe("UPLOADED");
      expect(first.detail.status).not.toBe("UPLOADED");
    });

    it("출처 이름이 없으면 아무것도 저장하지 않고, 같은 묶음에서 쓴 이름이 하나면 이어 쓴다", async () => {
      useStandardHeaders();
      const saved = recordMappings();
      const session = addMockSession();
      addMockSessionFile(session, { fileName: "양식 1.csv" });
      const user = userEvent.setup();
      open();
      await press(user, "전체 가져오기");
      expect(screen.getByText("원본 시스템 이름을 입력해 주세요.")).not.toBeNull();
      expect(saved).toEqual([]);
      cleanup();
      addMockSessionFile(session, { fileName: "연결함.csv" }, true);
      open();
      await waitFor(async () => expect((await sourceField()).value).toBe("샘플원장"));
    });

    it("양식에 없는 열이 하나라도 더 있으면 짐작하지 않고 실행도 묻지 않는다", async () => {
      useStandardHeaders(["특이사항"]);
      const saved = recordMappings();
      addMockSessionFile(addMockSession(), { fileName: "양식 1.csv" });
      const user = userEvent.setup();
      open();
      await user.type(await sourceField(), "장부");
      await press(user, "전체 가져오기");
      expect(await screen.findByText(/자동으로 연결할 수 있는 파일이 없어/)).not.toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(saved).toEqual([]);
    });

    it("저장 응답을 받지 못하면 멈추고, 가져오지 않았다고 알린 뒤 상태를 다시 읽는다", async () => {
      useStandardHeaders();
      let sent = 0;
      server.use(
        http.put("/api/import-batches/:batchId/mapping", () => {
          sent += 1;
          return HttpResponse.error();
        }),
      );
      const session = addMockSession();
      addMockSessionFile(session, { fileName: "양식 1.csv" });
      addMockSessionFile(session, { fileName: "양식 2.csv" });
      const user = userEvent.setup();
      open();
      await user.type(await sourceField(), "장부");
      await press(user, "전체 가져오기");
      expect(await screen.findByText(/자료는 아직 가져오지 않았습니다/)).not.toBeNull();
      expect(sent).toBe(1);
      expect(screen.queryByRole("dialog")).toBeNull();
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "전체 가져오기" }).hasAttribute("disabled")).toBe(
          false,
        ),
      );
    });
  });

  function recordStops() {
    const bodies: string[] = [];
    server.use(
      http.post("/api/import-sessions/:sessionId/stop", async ({ request }) => {
        bodies.push(await request.clone().text());
      }),
    );
    return bodies;
  }

  it.each([
    ["화면에 보이던 실행 값을", 4, '{"runGeneration":4}'],
    ["실행 값이 없는 이전 서버에는 본문 없이", null, ""],
  ])("멈출 때 %s 보낸다", async (_name, runGeneration, body) => {
    const session = addMockSession({ status: "RUNNING", runMode: "EXECUTE", runGeneration });
    addMockSessionFile(session, { fileName: "고객.csv" }, true);
    const bodies = recordStops();
    const user = userEvent.setup();
    open();
    await press(user, "다음 파일부터 멈추기");
    expect(await screen.findByText(/요청에 따라 다음 파일부터 멈췄습니다/)).not.toBeNull();
    expect(bodies).toEqual([body]);
  });

  it("보던 실행이 끝나고 다른 실행이 시작됐으면 멈추지 않고, 다시 읽은 뒤 누를 때만 새 값으로 보낸다", async () => {
    const session = addMockSession({ status: "RUNNING", runMode: "EXECUTE", runGeneration: 4 });
    addMockSessionFile(session, { fileName: "고객.csv" }, true);
    const bodies = recordStops();
    const user = userEvent.setup();
    open();
    const button = await screen.findByRole("button", { name: "다음 파일부터 멈추기" });
    session.runGeneration = 5;
    await user.click(button);
    expect(await screen.findByText(/다른 실행이 시작되어 멈추지 않았습니다/)).not.toBeNull();
    expect(await screen.findByText(/최신 상태로 바꿨으니/)).not.toBeNull();
    expect(session.status).toBe("RUNNING");
    expect(bodies).toEqual(['{"runGeneration":4}']);
    await new Promise((resolve) => setTimeout(resolve, 400));
    await press(user, "다음 파일부터 멈추기");
    expect(await screen.findByText(/요청에 따라 다음 파일부터 멈췄습니다/)).not.toBeNull();
    expect(bodies).toEqual(['{"runGeneration":4}', '{"runGeneration":5}']);
  });

  it("실행 응답을 못 받으면 실패로 단정하지 않고 상태를 다시 읽어 두 번 실행하지 않는다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "고객.csv" }, true);
    const execute = vi.fn(() => {
      session.status = "RUNNING";
      return HttpResponse.error();
    });
    server.use(http.post("/api/import-sessions/:sessionId/execute", execute));
    const user = userEvent.setup();
    open();
    await press(user, "차례대로 실행");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "실행" }));
    expect(
      await screen.findByText(/차례대로 실행이 처리됐는지 확인하지 못했습니다/),
    ).not.toBeNull();
    expect(await screen.findByRole("button", { name: "다음 파일부터 멈추기" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "차례대로 실행" })).toBeNull();
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("실행 응답을 못 받았고 상태가 그대로면 같은 요청으로, 답을 받은 뒤에는 새 요청으로 보낸다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "고객.csv" }, true);
    const keys: Array<string | null> = [];
    server.use(
      http.post("/api/import-sessions/:sessionId/execute", ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
        if (keys.length === 1) return HttpResponse.error();
        return keys.length === 2
          ? errorResponse(409, "INVALID_TRANSITION", "지금은 할 수 없습니다.")
          : undefined;
      }),
    );
    const user = userEvent.setup();
    const execute = async () => {
      await press(user, "차례대로 실행");
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "실행" }));
    };
    open();
    await execute();
    expect(await screen.findByText(/차례대로 실행이 처리됐는지 확인하지/)).not.toBeNull();
    await execute();
    expect(
      await screen.findByText(/이미 실행 중이거나 지금 처리할 파일이 없습니다/),
    ).not.toBeNull();
    await execute();
    expect(await screen.findByRole("button", { name: "다음 파일부터 멈추기" })).not.toBeNull();
    expect(keys[0]).toMatch(/^\S{1,100}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("다시 시도의 응답을 못 받았는데 이미 처리됐으면 바뀐 결과를 보이고 버튼을 거둔다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, {
      fileName: "고객.csv",
      status: "COMPLETED",
      counts: { total: 60, succeeded: 58, failed: 2, skippedDuplicate: 0, unprocessed: 0 },
    });
    const retry = vi.fn();
    server.use(http.post("/api/import-sessions/:sessionId/retry-failed", () => void retry()));
    importSessionState.lostResponses = 1;
    const user = userEvent.setup();
    open();
    await press(user, "실패한 줄 다시 시도");
    expect(await screen.findByText(/성공 60건 · 실패 0건/, { selector: "dd" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "실패한 줄 다시 시도" })).toBeNull();
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("파일을 올린 응답을 못 받으면 같은 접수로 확인해 같은 파일이 두 번 들어가지 않는다", async () => {
    const session = addMockSession();
    const keys: Array<string | null> = [];
    server.use(
      http.post("/api/import-batches", ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
      }),
    );
    // 서버는 접수했지만 응답이 오지 않은 경우다.
    importSessionState.lostResponses = 1;
    const user = userEvent.setup();
    open();
    await pick(user, [new File(["성명"], "고객.csv")]);
    await press(user, "올리기");
    expect(await screen.findByText(/접수됐는지 확인하지 못했습니다/)).not.toBeNull();
    await press(user, "고객.csv 다시 시도");
    await waitFor(() => expect(screen.queryByRole("list", { name: "올릴 파일" })).toBeNull());
    expect(keys[1]).toBe(keys[0]);
    expect(session.batchIds).toHaveLength(1);
    expect(await screen.findByRole("heading", { name: "파일 1개" })).not.toBeNull();
  });

  it("다른 사람이 만든 묶음이면 파일 더하기 양식 대신 이유를 보인다", async () => {
    addMockSession({ mine: false });
    open();
    expect(await screen.findByText(/이 묶음을 만든 사람만 파일을 더할 수 있습니다/)).not.toBeNull();
    expect(screen.queryByLabelText("더할 자료")).toBeNull();
    expect(screen.queryByRole("button", { name: "올리기" })).toBeNull();
  });

  it("다시 처리할 수 없는 파일은 다시 시도 버튼 대신 확인할 곳을 알린다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, {
      fileName: "고객.csv",
      status: "COMPLETED",
      counts: { total: 60, succeeded: 58, failed: 2, skippedDuplicate: 0, unprocessed: 0 },
    });
    migrationState.retryBlocked = true;
    open();
    expect(
      await screen.findByText(/남은 줄이 있지만 지금은 다시 처리할 수 없습니다/),
    ).not.toBeNull();
    expect(screen.getByRole("link", { name: "결과 확인" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "실패한 줄 다시 시도" })).toBeNull();
  });

  it("매물이나 계약이 있을 때만 다시 시도의 담당자가 처음 실행과 같다고 알린다", async () => {
    const session = addMockSession();
    const counts = { total: 9, succeeded: 8, failed: 1, skippedDuplicate: 0, unprocessed: 0 };
    addMockSessionFile(session, {
      fileName: "매물.csv",
      targetType: "PROPERTY",
      status: "COMPLETED",
      counts,
    });
    open();
    expect(await screen.findByText(/처음 실행할 때의 담당자를 그대로 씁니다/)).not.toBeNull();
    cleanup();
    session.batchIds = [];
    addMockSessionFile(session, { fileName: "고객.csv", status: "COMPLETED", counts });
    open();
    expect(await screen.findByRole("button", { name: "실패한 줄 다시 시도" })).not.toBeNull();
    expect(screen.queryByText(/처음 실행할 때의 담당자/)).toBeNull();
  });

  it("열 연결을 다른 파일에 적용하고 적용하지 못한 파일과 이유를 보여 준다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "기준.csv" }, true);
    addMockSessionFile(session, { fileName: "같은열.csv" });
    addMockSessionFile(session, { fileName: "다른열.csv" });
    importSessionState.mismatchedHeaders = ["다른열.csv"];
    const user = userEvent.setup();
    open();
    await press(user, "기준.csv의 열 연결을 다른 파일에도 적용");
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/이미 저장한 열 연결이 있으면 바뀝니다/)).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "적용" }));
    expect(await screen.findByText(/파일 1개에 적용했습니다/)).not.toBeNull();
    expect(screen.getByText(/다른열.csv · 열 이름이 달라 직접 연결해야 합니다/)).not.toBeNull();
  });

  it("실패한 줄이 있는 파일이 있을 때만 다시 시도 버튼을 보인다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, {
      fileName: "고객.csv",
      status: "COMPLETED",
      counts: { total: 60, succeeded: 58, failed: 2, skippedDuplicate: 0, unprocessed: 0 },
    });
    const user = userEvent.setup();
    open();
    await press(user, "실패한 줄 다시 시도");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "실패한 줄 다시 시도" })).toBeNull(),
    );
    expect(screen.getByText(/성공 60건 · 실패 0건/, { selector: "dd" })).not.toBeNull();
  });

  it("파일을 묶음에서 빼면 이력에 남는다고 알린다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "고객.csv" });
    const user = userEvent.setup();
    open();
    await press(user, "고객.csv 묶음에서 빼기");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "빼기" }));
    expect(await screen.findByRole("heading", { name: "파일 0개" })).not.toBeNull();
    expect(screen.getByText(/올린 파일은 가져오기 이력에 남아 있습니다/)).not.toBeNull();
    expect(migrationState.batches.some(({ detail }) => detail.fileName === "고객.csv")).toBe(true);
  });
});

describe("서버가 묶음 기능을 닫았을 때", () => {
  it("남은 파일은 하나씩 열 수 있게 두고, 거절될 올리기와 실행은 막고 이유를 알린다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "고객.csv" }, true);
    addMockSessionFile(session, { fileName: "남은.csv" });
    server.use(
      http.get("/api/import-batches", () =>
        HttpResponse.json({ items: [], remainingThisMonth: 10, sessions: false }),
      ),
    );
    open();
    expect(await screen.findByText(/차례대로 실행할 수 없습니다/)).not.toBeNull();
    expect(screen.getByText("지금은 묶음에 파일을 더할 수 없습니다.")).not.toBeNull();
    expect(screen.queryByLabelText("더할 자료")).toBeNull();
    expect(screen.queryByRole("button", { name: "전체 가져오기" })).toBeNull();
    expect(screen.getByRole("button", { name: "차례대로 실행" }).hasAttribute("disabled")).toBe(
      true,
    );
  });
});

describe("확인받은 파일만 실행", () => {
  const statusOf = (name: string) =>
    migrationState.batches.find(({ detail }) => detail.fileName === name)?.detail.status;

  /** 다른 화면에서 이 파일의 열 연결을 마친 상태로 바꾼다. */
  function finishMapping(batch: ReturnType<typeof addMockSessionFile>) {
    batch.mappingSaved = true;
    batch.detail.status = "MAPPING";
    batch.detail.version += 1;
  }

  it("확인 창을 연 뒤 준비된 파일이 있으면 실행하지 않고 바뀐 대상으로 다시 확인받는다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "고객.csv" }, true);
    const later = addMockSessionFile(session, { fileName: "나중.csv" });
    const execute = vi.fn();
    server.use(http.post("/api/import-sessions/:sessionId/execute", () => void execute()));
    const user = userEvent.setup();
    open();
    await press(user, "차례대로 실행");
    expect(within(screen.getByRole("dialog")).getByText(/파일 1개를 고객/)).not.toBeNull();
    finishMapping(later);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "실행" }));
    expect(await screen.findByText(/확인하는 사이 실행할 파일이 바뀌어/)).not.toBeNull();
    expect(execute).not.toHaveBeenCalled();
    expect([statusOf("고객.csv"), statusOf("나중.csv")]).toEqual(["MAPPING", "MAPPING"]);
    await press(user, "차례대로 실행");
    expect(within(screen.getByRole("dialog")).getByText(/파일 2개를 고객/)).not.toBeNull();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "실행" }));
    expect(await screen.findByRole("button", { name: "다음 파일부터 멈추기" })).not.toBeNull();
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("묶음을 실행하는 동안에는 다른 파일의 열 연결을 마칠 수 없어 확인하지 않은 파일이 실행되지 않는다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "고객.csv" }, true);
    const later = addMockSessionFile(session, { fileName: "나중.csv" });
    const user = userEvent.setup();
    open();
    await press(user, "차례대로 실행");
    expect(
      within(screen.getByRole("dialog")).getByText(/열 연결이 남은 파일 1개는 실행하지 않습니다/),
    ).not.toBeNull();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "실행" }));
    expect(await screen.findByRole("button", { name: "다음 파일부터 멈추기" })).not.toBeNull();
    cleanup();
    // 묶음은 실행 중인 채로 둔다. 읽을 때마다 진행하는 모의 서버가 확인 도중 끝나지 않게 한다.
    server.use(
      http.get("/api/import-sessions/:sessionId", () =>
        HttpResponse.json(mockSessionDetail(session)),
      ),
    );
    renderOffice(<ImportBatchScreen batchId={later.detail.batchId} />, { role: "OWNER" });
    const save = await screen.findByRole("button", { name: "매핑 확정하고 미리보기" });
    const source = screen.getByLabelText(/원본 시스템 이름/);
    // 잠겨 있지 않으면 실제로 저장해, 확인하지 않은 파일이 이어서 실행되는지 끝까지 본다.
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (!source.hasAttribute("disabled")) {
      await user.type(source, "샘플원장");
      await user.click(save);
      await screen.findByText(/매핑을 저장했습니다/);
    }
    cleanup();
    server.resetHandlers();
    open();
    await waitFor(
      () => {
        window.dispatchEvent(new Event("visibilitychange"));
        expect(statusOf("고객.csv")).toBe("COMPLETED");
        expect(session.status).toBe("IDLE");
      },
      { timeout: 15_000 },
    );
    expect(statusOf("나중.csv")).toBe("UPLOADED");
  });

  it("열 연결 화면을 연 뒤 다른 곳에서 실행을 시작했으면 저장하기 직전에 알아채고 보내지 않는다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "고객.csv" }, true);
    const later = addMockSessionFile(session, { fileName: "나중.csv" });
    const save = vi.fn();
    server.use(
      http.get("/api/import-sessions/:sessionId", () =>
        HttpResponse.json(mockSessionDetail(session)),
      ),
      http.put("/api/import-batches/:batchId/mapping", () => void save()),
    );
    const user = userEvent.setup();
    renderOffice(<ImportBatchScreen batchId={later.detail.batchId} />, { role: "OWNER" });
    const source = await screen.findByLabelText(/원본 시스템 이름/);
    await waitFor(() => expect(source.hasAttribute("disabled")).toBe(false));
    await user.type(source, "샘플원장");
    session.status = "RUNNING";
    session.runMode = "EXECUTE";
    await press(user, "매핑 확정하고 미리보기");
    expect(await screen.findByText(/묶음 실행이 끝나거나 멈춘 뒤 저장해 주세요/)).not.toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(later.mappingSaved).toBe(false);
  });

  it("묶음이 실행 중인지 읽지 못하면 열 연결을 막고, 다시 확인되면 풀어 준다", async () => {
    const session = addMockSession();
    const file = addMockSessionFile(session, { fileName: "고객.csv" });
    let broken = true;
    server.use(
      http.get("/api/import-sessions/:sessionId", () =>
        broken ? mockErrors.forbidden() : undefined,
      ),
    );
    const user = userEvent.setup();
    renderOffice(<ImportBatchScreen batchId={file.detail.batchId} />, { role: "OWNER" });
    expect(await screen.findByText(/묶음이 실행 중인지 확인하지 못해/)).not.toBeNull();
    const source = await screen.findByLabelText(/원본 시스템 이름/);
    expect(source.hasAttribute("disabled")).toBe(true);
    broken = false;
    await press(user, "묶음 상태 다시 확인");
    await waitFor(() => expect(source.hasAttribute("disabled")).toBe(false));
  });

  it("멈춘 뒤 다시 실행할 때도 확인 창을 연 순간의 파일만 이어서 실행하고 끝난 파일은 그대로 둔다", async () => {
    const session = addMockSession({ stoppedReason: "STOPPED" });
    const counts = { total: 60, succeeded: 60, failed: 0, skippedDuplicate: 0, unprocessed: 0 };
    const done = addMockSessionFile(session, { fileName: "끝남.csv", status: "COMPLETED", counts });
    addMockSessionFile(session, { fileName: "남음.csv" }, true);
    const later = addMockSessionFile(session, { fileName: "나중.csv" });
    const user = userEvent.setup();
    open();
    await press(user, "차례대로 실행");
    finishMapping(later);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "실행" }));
    expect(await screen.findByText(/확인하는 사이 실행할 파일이 바뀌어/)).not.toBeNull();
    expect(session.status).toBe("IDLE");
    expect(done.detail.counts).toEqual(counts);
    expect(statusOf("남음.csv")).toBe("MAPPING");
  });

  it("다시 시도할 파일이 그사이 바뀌었으면 보내지 않고 다시 확인하게 한다", async () => {
    const session = addMockSession();
    const counts = { total: 9, succeeded: 8, failed: 1, skippedDuplicate: 0, unprocessed: 0 };
    addMockSessionFile(session, { fileName: "고객.csv", status: "COMPLETED", counts });
    const later = addMockSessionFile(session, { fileName: "나중.csv" }, true);
    const retry = vi.fn();
    server.use(http.post("/api/import-sessions/:sessionId/retry-failed", () => void retry()));
    const user = userEvent.setup();
    open();
    expect(await screen.findByRole("button", { name: "실패한 줄 다시 시도" })).not.toBeNull();
    later.detail.status = "COMPLETED";
    later.detail.counts = counts;
    later.detail.version += 1;
    await press(user, "실패한 줄 다시 시도");
    expect(await screen.findByText(/확인하는 사이 다시 시도할 파일이 바뀌어/)).not.toBeNull();
    expect(retry).not.toHaveBeenCalled();
  });
});

describe("묶음의 계약", () => {
  it.each([
    ["자료 종류를 보내지 않는 서버", null],
    ["계약을 받지 않는 서버", ["CUSTOMER", "PROPERTY"]],
  ])("%s에서는 묶음에서도 계약을 고를 수 없다", async (_, targetTypes) => {
    migrationState.targetTypes = targetTypes;
    addMockSession();
    open();
    const target = await screen.findByLabelText("더할 자료");
    await waitFor(() => expect(target.hasAttribute("disabled")).toBe(false));
    expect(within(target).queryByRole("option", { name: "계약" })).toBeNull();
    expect(within(target).getByRole("option", { name: "매물" })).not.toBeNull();
  });

  it("빈 사무소에서 계약을 남겨 두고 선행 자료만 확인하여 보낸다", async () => {
    migrationState.targetTypes = ["CUSTOMER", "PROPERTY", "CONTRACT"];
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "계약.csv", targetType: "CONTRACT", version: 5 }, true);
    const property = addMockSessionFile(
      session,
      { fileName: "매물.csv", targetType: "PROPERTY", version: 3 },
      true,
    );
    const bodies: unknown[] = [];
    server.use(
      http.post("/api/import-sessions/:sessionId/execute", async ({ request }) => {
        bodies.push(await request.clone().json());
      }),
    );
    const user = userEvent.setup();
    open();
    await press(user, "고객·매물 먼저 실행");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/계약 파일 1개는 이번에 실행하지 않습니다/)).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "실행" }));
    await waitFor(() =>
      expect(bodies).toEqual([{ files: [{ batchId: property.detail.batchId, version: 3 }] }]),
    );
  });
  it("계약을 받는 서버에서는 계약을 골라 묶음에 넣고 실행 순서를 알린다", async () => {
    migrationState.targetTypes = ["CUSTOMER", "PROPERTY", "CONTRACT"];
    addMockSession();
    // jsdom이 보낸 업로드 본문은 모의 서버가 폼으로 읽지 못하므로, 화면이 실제로 담은 값을 본다.
    const append = vi.spyOn(FormData.prototype, "append");
    const user = userEvent.setup();
    open();
    await pick(user, [new File(["거래유형"], "계약.csv")], "계약");
    expect(screen.getByText(/묶음은 고객, 매물, 계약 순서로 실행합니다/)).not.toBeNull();
    await press(user, "올리기");
    expect(await screen.findByRole("heading", { name: "파일 1개" })).not.toBeNull();
    const sent = Object.fromEntries(append.mock.calls.map(([name, value]) => [name, value]));
    expect(sent.targetType).toBe("CONTRACT");
    expect((sent.file as unknown as File).name).toBe("계약.csv");
  });

  it("매물과 계약의 담당자를 함께 고르고, 먼저 가져올 파일이 남았으면 알린다", async () => {
    migrationState.targetTypes = ["CUSTOMER", "PROPERTY", "CONTRACT"];
    const session = addMockSession();
    const contract = addMockSessionFile(
      session,
      { fileName: "계약.csv", targetType: "CONTRACT", version: 5 },
      true,
    );
    const property = addMockSessionFile(
      session,
      { fileName: "매물.csv", targetType: "PROPERTY", version: 3 },
      true,
    );
    addMockSessionFile(session, { fileName: "남은매물.csv", targetType: "PROPERTY" });
    // 이전 지원에 맡긴 파일은 열 연결이 남은 파일로 세지 않는다.
    const managed = addMockSessionFile(
      session,
      { fileName: "맡긴매물.csv", targetType: "PROPERTY" },
      true,
    );
    managed.supportRequestId = 1;
    managed.supportRequestStatus = "REQUESTED";
    const files = [contract, property].map(({ detail }) => ({
      batchId: detail.batchId,
      version: detail.version,
    }));
    const bodies: unknown[] = [];
    const single = vi.fn();
    server.use(
      http.post("/api/import-batches/:batchId/execute", () => {
        single();
      }),
      http.post("/api/import-sessions/:sessionId/execute", async ({ request }) => {
        bodies.push(await request.clone().json());
      }),
    );
    const user = userEvent.setup();
    open();
    await press(user, "차례대로 실행");
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(/계약보다 먼저 가져와야 할 고객·매물 파일 1개의 열 연결이 남았/),
    ).not.toBeNull();
    expect(within(dialog).getByText(/활성 등록됩니다/)).not.toBeNull();
    expect(within(dialog).getByText(/거래 조건은 바꾸지 않습니다/)).not.toBeNull();
    const manager = within(dialog).getByLabelText("가져올 매물과 계약의 담당자");
    await waitFor(() => expect(manager.hasAttribute("disabled")).toBe(false));
    const choice = Array.from(manager.querySelectorAll("option")).find(
      ({ value }) => value !== "" && value !== (manager as HTMLSelectElement).value,
    );
    await user.selectOptions(manager, choice?.value ?? "");
    await user.click(within(dialog).getByRole("button", { name: "실행" }));
    expect(await screen.findByRole("button", { name: "다음 파일부터 멈추기" })).not.toBeNull();
    // 계약도 같은 목록에 넣어 한 번에 보내고, 파일 하나씩 따로 실행하지 않는다.
    expect(bodies).toEqual([{ managingMembershipId: Number(choice?.value), files }]);
    expect(single).not.toHaveBeenCalled();
    const statusOf = (name: string) =>
      migrationState.batches.find(({ detail }) => detail.fileName === name)?.detail.status;
    // 먼저 넣었어도 계약은 매물 뒤에 실행한다.
    expect(statusOf("매물.csv")).not.toBe("MAPPING");
    expect(statusOf("계약.csv")).toBe("MAPPING");
  });
});

describe("확인한 파일 목록과 버전 보내기", () => {
  const FAILED = { total: 9, succeeded: 8, failed: 1, skippedDuplicate: 0, unprocessed: 0 };
  type Sent = { key: string | null; body: { files?: unknown; managingMembershipId?: number } };

  /** 묶음의 실행이나 다시 시도로 보낸 본문과 키를 모은다. reply가 응답을 주지 않으면 모의 서버가 처리한다. */
  function record(
    action: "execute" | "retry-failed",
    reply: (count: number) => Response | undefined = () => undefined,
  ) {
    const sent: Sent[] = [];
    server.use(
      http.post(`/api/import-sessions/:sessionId/${action}`, async ({ request }) => {
        sent.push({
          key: request.headers.get("Idempotency-Key"),
          body: (await request.clone().json()) as Sent["body"],
        });
        return reply(sent.length);
      }),
    );
    return sent;
  }

  const seen = ({ detail }: ReturnType<typeof addMockSessionFile>) => ({
    batchId: detail.batchId,
    version: detail.version,
  });

  async function confirmRun(user: User) {
    await press(user, "차례대로 실행");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "실행" }));
  }

  const changedList = async () =>
    within(await screen.findByRole("list", { name: "바뀐 파일" }))
      .getAllByRole("listitem")
      .map((item) => item.textContent);

  it.each(["전체 중복", "일부 신규", "버전 변경"])(
    "중복만 있는 파일을 제외하되 제외 대상을 다시 검사한다 · %s",
    async (scenario) => {
      const session = addMockSession();
      const dupe = addMockSessionFile(session, { fileName: "중복.csv", version: 2 }, true);
      const fresh =
        scenario === "전체 중복"
          ? null
          : addMockSessionFile(session, { fileName: "신규.csv", version: 4 }, true);
      const sent = record("execute");
      server.use(
        http.get("/api/import-batches/:batchId/preview", ({ params }) => {
          if (Number(params.batchId) !== dupe.detail.batchId) return;
          return HttpResponse.json({
            rows: [
              {
                sourceRowNumber: 2,
                duplicateJudgement: "ALREADY_IMPORTED",
                sourceValues: {},
                normalizedValues: {},
                warnings: [],
              },
            ],
            summary: {
              rowCount: 1,
              errorRowCount: 0,
              warningCount: 0,
              duplicateCount: 1,
              newCount: 0,
              alreadyImportedCount: 1,
              duplicateInFileCount: 0,
              duplicateExistingCount: 0,
              relationMatchCount: 0,
            },
            page: 0,
            size: 25,
            totalElements: 1,
          });
        }),
      );
      const user = userEvent.setup();
      open();
      await user.click(await screen.findByRole("button", { name: "차례대로 실행" }));
      if (!fresh) {
        expect(await screen.findByText(/모든 행이 중복되어 실행하지 않았습니다/)).not.toBeNull();
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(sent).toHaveLength(0);
        return;
      }
      const dialog = within(await screen.findByRole("dialog"));
      expect(dialog.getByText(/모든 행이 중복된 파일 1개/)).not.toBeNull();
      expect(
        within(dialog.getByRole("list", { name: "실행할 파일" })).getAllByRole("listitem"),
      ).toHaveLength(1);
      const confirmed = seen(fresh);
      if (scenario === "버전 변경") dupe.detail.version += 1;
      await user.click(dialog.getByRole("button", { name: "실행" }));
      if (scenario === "버전 변경") {
        expect((await changedList()).join(" ")).toContain("중복.csv");
        expect(sent).toHaveLength(0);
      } else await waitFor(() => expect(sent.map(({ body }) => body.files)).toEqual([[confirmed]]));
    },
  );

  it.each(["열 미연결", "조회 실패", "버전 변경"])(
    "묶음 미리보기에서 %s이면 실행을 보내지 않는다",
    async (scenario) => {
      const session = addMockSession();
      const item = addMockSessionFile(session, { fileName: "보류.csv" }, true);
      const sent = record("execute");
      if (scenario === "열 미연결")
        server.use(
          http.get("/api/import-batches/:batchId/mapping-suggestion", () =>
            HttpResponse.json({
              sourceColumns: [
                { name: "고객명", sampleValues: [], mappedTargetField: "customerName" },
                { name: "연락처", sampleValues: [], mappedTargetField: "EXTRA_INFO" },
              ],
              availableTargetFields: [
                { field: "customerName", label: "고객명", type: "string", required: true },
              ],
              suggestedMappings: [],
              capabilities: { extraInfo: true },
            }),
          ),
        );
      else
        server.use(
          http.get("/api/import-batches/:batchId/preview", () => {
            if (scenario === "조회 실패")
              return errorResponse(403, "FORBIDDEN", "INTERNAL_TEST_MARKER");
            item.detail.version += 1;
            return undefined;
          }),
        );
      open();
      await userEvent.setup().click(await screen.findByRole("button", { name: "차례대로 실행" }));
      await screen.findByText(
        scenario === "열 미연결"
          ? /연락처 열을 해당 항목/
          : scenario === "조회 실패"
            ? /열 연결 또는 미리보기를 확인하지 못해/
            : /확인 도중 파일이 바뀌었습니다/,
      );
      expect(screen.queryByText(/INTERNAL_TEST_MARKER/)).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(sent).toHaveLength(0);
    },
  );

  it.each(["다른 유형", "빈 시트"])(
    "저장된 시트와 현재 시트가 같아도 %s는 묶음 실행하지 않는다",
    async (scenario) => {
      const session = addMockSession();
      const file = addMockSessionFile(
        session,
        { fileName: "두유형.xlsx", targetType: "PROPERTY" },
        true,
      );
      file.sheets = [
        { name: "고객", rowCount: 1, columnCount: 1 },
        { name: "매물", rowCount: scenario === "빈 시트" ? 0 : 1, columnCount: 1 },
      ];
      file.selectedSheetName = scenario === "빈 시트" ? "매물" : "고객";
      const sent = record("execute");
      open();
      await userEvent.setup().click(await screen.findByRole("button", { name: "차례대로 실행" }));
      await screen.findByText(
        scenario === "빈 시트" ? /선택한 시트에 자료가 없습니다/ : /매물 시트로 바꿔 주세요/,
      );
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(sent).toHaveLength(0);
    },
  );
  it("미리보기 자리가 없으면 알려 준 시간만큼 기다려 이어서 확인하고, 오래 걸리면 다시 실행하라고 안내한다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "고객.csv" }, true);
    const sent = record("execute");
    let seconds = 1;
    let reads = 0;
    server.use(
      http.get("/api/import-batches/:batchId/preview", () => {
        reads += 1;
        return seconds > 1 || reads === 1 ? mockErrors.rateLimited(seconds) : undefined;
      }),
    );
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "차례대로 실행" }));
    await screen.findByRole("dialog", undefined, { timeout: 4_000 });
    expect(reads).toBe(2);
    cleanup();

    seconds = 300;
    open();
    await user.click(await screen.findByRole("button", { name: "차례대로 실행" }));
    await screen.findByText(/서버가 다른 파일을 확인하고 있어 실행하지 않았습니다/);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(reads).toBe(3);
    expect(sent).toHaveLength(0);
  });
  it("미리보기 도중 같은 사무소 계정을 다시 확인하면 실행하지 않는다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "보류.csv" }, true);
    const sent = record("execute");
    server.use(
      http.get("/api/import-batches/:batchId/preview", () => {
        pauseSessionPrincipalCheck("member");
        return undefined;
      }),
    );
    open();
    await userEvent.setup().click(await screen.findByRole("button", { name: "차례대로 실행" }));
    await screen.findByText(/계정이 변경되어 확인을 멈췄습니다/);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent).toHaveLength(0);
  });
  it("확인 창에 보인 파일과 그 버전만 보낸다", async () => {
    const session = addMockSession();
    const customer = addMockSessionFile(session, { fileName: "고객.csv", version: 4 }, true);
    const property = addMockSessionFile(
      session,
      { fileName: "매물.csv", targetType: "PROPERTY", version: 2 },
      true,
    );
    addMockSessionFile(session, { fileName: "미연결.csv" });
    const files = [seen(customer), seen(property)];
    const sent = record("execute");
    const user = userEvent.setup();
    open();
    await press(user, "차례대로 실행");
    const list = within(screen.getByRole("dialog")).getByRole("list", { name: "실행할 파일" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getAllByText(/신규 .*행 · 오류 .*행 · 중복 .*행 · 제외 .*열/)).toHaveLength(
      2,
    );
    expect(within(list).queryByText("미연결.csv")).toBeNull();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "실행" }));
    expect(await screen.findByRole("button", { name: "다음 파일부터 멈추기" })).not.toBeNull();
    expect(sent.map(({ body }) => body.files)).toEqual([files]);
  });

  it("이전 지원에 맡긴 파일은 목록에 넣지 않아 나머지 파일의 실행을 막지 않는다", async () => {
    const session = addMockSession();
    const file = addMockSessionFile(session, { fileName: "고객.csv" }, true);
    const managed = addMockSessionFile(session, { fileName: "맡김.csv" }, true);
    managed.supportRequestId = 1;
    managed.supportRequestStatus = "REQUESTED";
    const files = [seen(file)];
    const sent = record("execute");
    const user = userEvent.setup();
    open();
    expect(await screen.findByText(/이전 지원에 맡긴 파일이라/)).not.toBeNull();
    await confirmRun(user);
    expect(await screen.findByRole("button", { name: "다음 파일부터 멈추기" })).not.toBeNull();
    expect(sent.map(({ body }) => body.files)).toEqual([files]);
  });

  it("다시 시도는 다시 처리할 수 있는 파일과 그 버전만 보낸다", async () => {
    const session = addMockSession();
    const failed = addMockSessionFile(session, {
      fileName: "고객.csv",
      status: "COMPLETED",
      counts: FAILED,
      version: 6,
    });
    addMockSessionFile(session, { fileName: "준비.csv" }, true);
    const files = [seen(failed)];
    const sent = record("retry-failed");
    const user = userEvent.setup();
    open();
    await press(user, "실패한 줄 다시 시도");
    await waitFor(() => expect(failed.detail.counts?.failed).toBe(0));
    expect(sent.map(({ body }) => body.files)).toEqual([files]);
  });

  it("보내기 직전에 달라졌으면 어느 파일이 왜 달라졌는지 보이고 보내지 않는다", async () => {
    const session = addMockSession();
    const edited = addMockSessionFile(session, { fileName: "고친.csv" }, true);
    const removed = addMockSessionFile(session, { fileName: "뺀.csv" }, true);
    const later = addMockSessionFile(session, { fileName: "나중.csv" });
    const sent = record("execute");
    const user = userEvent.setup();
    open();
    await press(user, "차례대로 실행");
    edited.detail.version += 1;
    session.batchIds = session.batchIds.filter((id) => id !== removed.detail.batchId);
    later.mappingSaved = true;
    later.detail.status = "MAPPING";
    later.detail.version += 1;
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "실행" }));
    expect(await changedList()).toEqual([
      "고친.csv · 확인한 뒤 바뀌었습니다.",
      "뺀.csv · 묶음에서 빠졌습니다.",
      "나중.csv · 확인한 뒤 새로 준비됐습니다.",
    ]);
    expect(sent).toHaveLength(0);
  });

  it("서버가 바뀐 파일을 알리면 이름으로 보이고, 다시 눌러야 새 버전을 새 요청으로 보낸다", async () => {
    const session = addMockSession();
    const changed = addMockSessionFile(session, { fileName: "바뀜.csv" }, true);
    const blocked = addMockSessionFile(session, { fileName: "막힘.csv" }, true);
    const sent = record("execute", (count) => {
      if (count > 1) return undefined;
      // 화면이 마지막으로 확인한 뒤, 요청이 닿기 직전에 다른 곳에서 바뀌었다.
      changed.detail.version += 1;
      blocked.mappingSaved = false;
      return undefined;
    });
    const user = userEvent.setup();
    open();
    await confirmRun(user);
    expect(await changedList()).toEqual([
      "바뀜.csv · 확인한 뒤 바뀌었습니다.",
      "막힘.csv · 지금은 실행할 수 없습니다. 파일을 열어 상태를 확인해 주세요. 이 파일을 묶음에서 빼면 나머지를 실행할 수 있습니다.",
    ]);
    expect(screen.getByText(/아무 파일도 실행하지 않았습니다/)).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sent).toHaveLength(1);
    expect(session.status).toBe("IDLE");

    const files = [seen(changed)];
    await confirmRun(user);
    expect(await screen.findByRole("button", { name: "다음 파일부터 멈추기" })).not.toBeNull();
    expect(sent[1]?.body.files).toEqual(files);
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
  });

  it("거절된 뒤 묶음을 다시 읽지 못하면 최신 상태로 바꿨다고 하지 않고, 다시 읽은 뒤에만 그렇게 알린다", async () => {
    const session = addMockSession();
    const file = addMockSessionFile(session, { fileName: "고객.csv" }, true);
    let broken = false;
    server.use(
      http.get("/api/import-sessions/:sessionId", () =>
        broken ? HttpResponse.error() : undefined,
      ),
    );
    const sent = record("execute", () => {
      file.detail.version += 1;
      broken = true;
      return undefined;
    });
    const user = userEvent.setup();
    open();
    await confirmRun(user);
    expect(await changedList()).toEqual(["고객.csv · 확인한 뒤 바뀌었습니다."]);
    expect(await screen.findByRole("button", { name: "상태 다시 확인" })).not.toBeNull();
    expect(screen.queryByText(/최신 상태로 바꿨으니/)).toBeNull();
    expect(screen.getByText(/화면에는 이전 상태가 보일 수 있습니다/)).not.toBeNull();
    broken = false;
    await press(user, "상태 다시 확인");
    expect(await screen.findByText(/최신 상태로 바꿨으니/)).not.toBeNull();
    expect(screen.queryByText(/이전 상태가 보일 수 있습니다/)).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it("서버가 화면에 없는 번호나 읽을 수 없는 값을 알려도 화면이 깨지지 않는다", async () => {
    const session = addMockSession();
    const file = addMockSessionFile(session, { fileName: "고객.csv" }, true);
    record("execute", () =>
      HttpResponse.json(
        {
          code: "INVALID_TRANSITION",
          message: "바뀌었습니다.",
          traceId: "t",
          changedFiles: [
            { batchId: 987654, reason: "NOT_RUNNABLE" },
            { batchId: file.detail.batchId, reason: "SOMETHING_NEW" },
            { reason: "VERSION_CHANGED" },
          ],
        },
        { status: 409 },
      ),
    );
    const user = userEvent.setup();
    open();
    await confirmRun(user);
    expect(await changedList()).toEqual([
      "이 화면에 없는 파일 · 지금은 실행할 수 없습니다. 파일을 열어 상태를 확인해 주세요. 이 파일을 묶음에서 빼면 나머지를 실행할 수 있습니다.",
      "고객.csv · 상태가 바뀌었습니다.",
    ]);
    expect(await screen.findByRole("button", { name: "차례대로 실행" })).not.toBeNull();
  });

  it("보낸 파일이 묶음에 없다는 응답이면 아무것도 실행하지 않았다고 알린다", async () => {
    const session = addMockSession();
    const file = addMockSessionFile(session, { fileName: "고객.csv" }, true);
    record("execute", () => {
      session.batchIds = session.batchIds.filter((id) => id !== file.detail.batchId);
      return undefined;
    });
    const user = userEvent.setup();
    open();
    await confirmRun(user);
    expect(
      await screen.findByText(/묶음에서 빠진 파일이 있거나 묶음을 찾을 수 없어 아무 파일도/),
    ).not.toBeNull();
    expect(await screen.findByRole("heading", { name: "파일 0개" })).not.toBeNull();
  });

  /** 멈춘 실행의 파일 안내에서 이름표 옆에 보이는 파일들. */
  async function stopSummary() {
    const region = await screen.findByRole(
      "region",
      { name: "멈춘 실행의 파일" },
      { timeout: 15_000 },
    );
    return (label: RegExp) =>
      within(region).getByText(label).nextElementSibling?.textContent ?? undefined;
  }

  it("멈춘 실행의 결과에는 이번에 보낸 파일만 넣고 전에 끝난 파일과 도중에 준비된 파일은 넣지 않는다", async () => {
    migrationState.targetTypes = ["CUSTOMER", "PROPERTY", "CONTRACT"];
    const session = addMockSession();
    const done = { ...FAILED, succeeded: 9, failed: 0 };
    addMockSessionFile(session, { fileName: "전에끝남.csv", status: "COMPLETED", counts: done });
    addMockSessionFile(session, { fileName: "고객.csv" }, true);
    const changed = addMockSessionFile(
      session,
      { fileName: "매물.csv", targetType: "PROPERTY" },
      true,
    );
    addMockSessionFile(session, { fileName: "계약.csv", targetType: "CONTRACT" }, true);
    const user = userEvent.setup();
    open();
    await confirmRun(user);
    expect(await screen.findByRole("button", { name: "다음 파일부터 멈추기" })).not.toBeNull();
    changed.detail.version += 1;
    addMockSessionFile(session, { fileName: "도중에준비.csv" }, true);
    const value = await stopSummary();
    expect(value(/끝난 파일$/)).toBe("고객.csv");
    expect(value(/멈춘 파일$/)).toBe("매물.csv");
    expect(value(/시작하지 않은 파일$/)).toBe("계약.csv");
  }, 30_000);

  it("계약에서 멈추면 앞서 끝난 고객과 매물, 멈춘 계약, 시작하지 않은 계약을 번호순으로 나눈다", async () => {
    migrationState.targetTypes = ["CUSTOMER", "PROPERTY", "CONTRACT"];
    const session = addMockSession();
    // 계약을 먼저 올려 번호가 가장 작아도 고객과 매물 뒤에 실행한다.
    const changed = addMockSessionFile(
      session,
      { fileName: "첫계약.csv", targetType: "CONTRACT" },
      true,
    );
    const later = addMockSessionFile(
      session,
      { fileName: "둘째계약.csv", targetType: "CONTRACT" },
      true,
    );
    addMockSessionFile(session, { fileName: "매물.csv", targetType: "PROPERTY" }, true);
    addMockSessionFile(session, { fileName: "고객.csv" }, true);
    const sent = record("execute");
    const user = userEvent.setup();
    open();
    await confirmRun(user);
    expect(await screen.findByRole("button", { name: "다음 파일부터 멈추기" })).not.toBeNull();
    expect(sent[0]?.body.files).toHaveLength(4);
    changed.detail.version += 1;
    await waitFor(
      () => {
        window.dispatchEvent(new Event("visibilitychange"));
        expect(session.stoppedReason).toBe("FILE_CHANGED");
      },
      { timeout: 20_000 },
    );
    const value = await stopSummary();
    expect(value(/끝난 파일$/)).toBe("고객.csv, 매물.csv");
    expect(value(/멈춘 파일$/)).toBe("첫계약.csv");
    expect(value(/시작하지 않은 파일$/)).toBe("둘째계약.csv");
    expect([changed, later].map(({ detail }) => detail.status)).toEqual(["MAPPING", "MAPPING"]);
  }, 40_000);

  it("다시 처리하다 계약에서 멈췄을 때도 끝난 계약과 시작하지 않은 계약을 나눈다", async () => {
    migrationState.targetTypes = ["CUSTOMER", "PROPERTY", "CONTRACT"];
    const session = addMockSession();
    const add = (fileName: string, targetType: string) =>
      addMockSessionFile(session, { fileName, targetType, status: "COMPLETED", counts: FAILED });
    const contracts = [
      add("첫계약.csv", "CONTRACT"),
      add("둘째계약.csv", "CONTRACT"),
      add("셋째계약.csv", "CONTRACT"),
    ];
    const customer = add("고객.csv", "CUSTOMER");
    const files = [...contracts, customer].map(seen);
    const sent = record("retry-failed", () => {
      Object.assign(session, {
        runMode: "RETRY",
        stoppedReason: "FILE_CHANGED",
        stoppedBatchId: contracts[1]?.detail.batchId,
        updates: session.updates + 1,
      });
      return HttpResponse.json(mockSessionDetail(session));
    });
    const user = userEvent.setup();
    open();
    await press(user, "실패한 줄 다시 시도");
    const value = await stopSummary();
    expect(value(/끝난 파일$/)).toBe("고객.csv, 첫계약.csv");
    expect(value(/멈춘 파일$/)).toBe("둘째계약.csv");
    expect(value(/시작하지 않은 파일$/)).toBe("셋째계약.csv");
    expect(sent.map(({ body }) => body.files)).toEqual([files]);
  });

  /** 종료일이 없어 8행이 실패한 계약 파일 하나가 든 묶음. */
  function addFailedContract() {
    migrationState.targetTypes = ["CUSTOMER", "PROPERTY", "CONTRACT"];
    const contract = addMockSessionFile(addMockSession(), {
      fileName: "계약.csv",
      targetType: "CONTRACT",
      status: "COMPLETED",
      counts: FAILED,
      executedAt: "2026-11-09T10:30:00+09:00",
      version: 6,
    });
    contract.failedRows = [8];
    return contract;
  }

  it("계약의 만기일을 종료일로 쓴 뒤 묶음을 다시 읽어 오른 버전으로 다시 시도한다", async () => {
    const contract = addFailedContract();
    const sent = record("retry-failed");
    const user = userEvent.setup();
    const { unmount } = renderOffice(<ImportBatchScreen batchId={contract.detail.batchId} />, {
      role: "OWNER",
    });
    await user.click(await screen.findByRole("checkbox", { name: "파일 8행 · 만기일 2026-04-01" }));
    await user.click(screen.getByRole("button", { name: "고른 줄에 종료일 저장" }));
    expect(await screen.findByText(/1줄에 실제 종료일을 저장했습니다/)).not.toBeNull();
    unmount();
    open();
    await press(user, "실패한 줄 다시 시도");
    await waitFor(() => expect(contract.detail.counts?.failed).toBe(0));
    expect(sent.map(({ body }) => body.files)).toEqual([
      [{ batchId: contract.detail.batchId, version: 7 }],
    ]);
  });

  it("묶음을 연 사이 만기일을 종료일로 썼으면 다시 읽기 전에는 어떤 버전으로도 보내지 않는다", async () => {
    const contract = addFailedContract();
    const { batchId } = contract.detail;
    const sent = record("retry-failed");
    let broken = false;
    server.use(
      http.get("/api/import-sessions/:sessionId", () =>
        broken ? HttpResponse.error() : undefined,
      ),
    );
    const user = userEvent.setup();
    open();
    expect(await screen.findByRole("button", { name: "실패한 줄 다시 시도" })).not.toBeNull();
    // 다른 화면에서 만기일을 종료일로 썼다.
    await applyTermEndDates(batchId, [8]);
    expect(contract.detail.version).toBe(7);
    broken = true;
    await press(user, "실패한 줄 다시 시도");
    expect(await screen.findByText(/요청을 보내지 않았습니다/)).not.toBeNull();
    expect(await screen.findByRole("button", { name: "상태 다시 확인" })).not.toBeNull();
    const retry = screen.getByRole("button", { name: "실패한 줄 다시 시도" });
    expect(retry.hasAttribute("disabled")).toBe(true);
    expect(sent).toHaveLength(0);
    broken = false;
    await press(user, "상태 다시 확인");
    await press(user, "실패한 줄 다시 시도");
    await waitFor(() => expect(contract.detail.counts?.failed).toBe(0));
    expect(sent.map(({ body }) => body.files)).toEqual([[{ batchId, version: 7 }]]);
  });

  it("만기일을 써서 버전이 오른 것을 보내기 직전에 알면 보내지 않고 계약 파일을 다시 확인받는다", async () => {
    const contract = addFailedContract();
    const { batchId } = contract.detail;
    const sent = record("retry-failed");
    const user = userEvent.setup();
    open();
    expect(await screen.findByRole("button", { name: "실패한 줄 다시 시도" })).not.toBeNull();
    await applyTermEndDates(batchId, [8]);
    await press(user, "실패한 줄 다시 시도");
    expect(await changedList()).toEqual(["계약.csv · 확인한 뒤 바뀌었습니다."]);
    // 두 번 누르기를 막는 시간이 지난 뒤에도 저절로 보내지 않는다.
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(sent).toHaveLength(0);
    await press(user, "실패한 줄 다시 시도");
    await waitFor(() => expect(contract.detail.counts?.failed).toBe(0));
    expect(sent.map(({ body }) => body.files)).toEqual([[{ batchId, version: 7 }]]);
  });

  it("첫 파일에서 멈추면 전에 끝난 파일이 있어도 이번에 끝난 파일은 없다고 보인다", async () => {
    const session = addMockSession();
    const done = { ...FAILED, succeeded: 9, failed: 0 };
    addMockSessionFile(session, { fileName: "전에끝남.csv", status: "COMPLETED", counts: done });
    const first = addMockSessionFile(session, { fileName: "고객.csv" }, true);
    addMockSessionFile(session, { fileName: "매물.csv", targetType: "PROPERTY" }, true);
    record("execute", () => {
      // 첫 파일을 시작하기 직전에 바뀌어 곧바로 멈췄다. 바뀐 파일은 묶음에서도 빠졌다.
      Object.assign(session, {
        runMode: "EXECUTE",
        stoppedReason: "FILE_CHANGED",
        stoppedBatchId: first.detail.batchId,
        updates: session.updates + 1,
        batchIds: session.batchIds.filter((id) => id !== first.detail.batchId),
      });
      return HttpResponse.json(mockSessionDetail(session));
    });
    const user = userEvent.setup();
    open();
    await confirmRun(user);
    const value = await stopSummary();
    expect(value(/끝난 파일$/)).toBe("없음");
    expect(value(/멈춘 파일$/)).toBe("고객.csv");
    expect(value(/시작하지 않은 파일$/)).toBe("매물.csv");
  });

  it("다시 처리하다 멈췄을 때도 이번에 보낸 파일의 순서로 끝난 것과 시작하지 않은 것을 나눈다", async () => {
    const session = addMockSession();
    const add = (fileName: string, targetType: string) =>
      addMockSessionFile(session, { fileName, targetType, status: "COMPLETED", counts: FAILED });
    const again = add("또실패.csv", "CUSTOMER");
    const changed = add("바뀜.csv", "CUSTOMER");
    add("남음.csv", "PROPERTY");
    record("retry-failed", () => {
      // 첫 파일은 다시 처리했지만 줄이 또 실패했다.
      again.detail.version += 2;
      changed.detail.version += 1;
      Object.assign(session, {
        runMode: "RETRY",
        stoppedReason: "FILE_CHANGED",
        stoppedBatchId: changed.detail.batchId,
        updates: session.updates + 1,
      });
      return HttpResponse.json(mockSessionDetail(session));
    });
    const user = userEvent.setup();
    open();
    await press(user, "실패한 줄 다시 시도");
    const value = await stopSummary();
    expect(value(/끝난 파일$/)).toBe("또실패.csv");
    expect(value(/멈춘 파일$/)).toBe("바뀜.csv");
    expect(value(/시작하지 않은 파일$/)).toBe("남음.csv");
  });

  it("내가 보낸 실행이 멈춘 뒤 다른 곳의 실행이 또 멈췄으면 앞선 목록으로 나누지 않는다", async () => {
    const session = addMockSession();
    const first = addMockSessionFile(session, { fileName: "고객.csv" }, true);
    addMockSessionFile(session, { fileName: "매물.csv", targetType: "PROPERTY" }, true);
    const stop = () => {
      Object.assign(session, {
        runMode: "EXECUTE",
        stoppedReason: "FILE_CHANGED",
        stoppedBatchId: first.detail.batchId,
        updates: session.updates + 1,
      });
      return HttpResponse.json(mockSessionDetail(session));
    };
    record("execute", stop);
    const user = userEvent.setup();
    open();
    await confirmRun(user);
    expect((await stopSummary())(/시작하지 않은 파일$/)).toBe("매물.csv");
    stop();
    window.dispatchEvent(new Event("visibilitychange"));
    expect(await screen.findByText(/파일들의 지금 상태만 보여 줍니다/)).not.toBeNull();
    expect(screen.queryByText("시작하지 않은 파일")).toBeNull();
  });

  it("보낸 목록을 모르는 채 멈춘 묶음을 열면 이번 결과라고 하지 않고 파일들의 지금 상태만 보인다", async () => {
    const session = addMockSession({ runMode: "EXECUTE", stoppedReason: "FILE_CHANGED" });
    addMockSessionFile(session, {
      fileName: "끝남.csv",
      status: "COMPLETED",
      counts: { ...FAILED, succeeded: 9, failed: 0 },
    });
    addMockSessionFile(session, { fileName: "못함.csv", status: "FAILED", counts: FAILED });
    const stopped = addMockSessionFile(session, { fileName: "바뀜.csv" }, true);
    addMockSessionFile(session, { fileName: "남음.csv" }, true);
    addMockSessionFile(session, { fileName: "미연결.csv" });
    session.stoppedBatchId = stopped.detail.batchId;
    open();
    const value = await stopSummary();
    expect(value(/^지금 끝난 상태인 파일$/)).toBe("끝남.csv, 못함.csv (실패)");
    expect(value(/^멈춘 파일$/)).toBe("바뀜.csv");
    expect(value(/^지금 실행할 수 있는 파일$/)).toBe("남음.csv");
    expect(screen.getByText(/파일들의 지금 상태만 보여 줍니다/)).not.toBeNull();
    expect(screen.queryByText(/이번에 끝난|시작하지 않은/)).toBeNull();
    expect(screen.getByText(/그 파일부터 저장하지 않고 멈췄습니다/)).not.toBeNull();
    expect(screen.queryByText(/모두 완료|모두 실패/)).toBeNull();
  });

  it("다시 처리하다 멈췄고 바뀐 파일이 묶음에서 빠졌어도 상태를 지어내지 않는다", async () => {
    const session = addMockSession({
      runMode: "RETRY",
      stoppedReason: "FILE_CHANGED",
      stoppedBatchId: 987654,
    });
    addMockSessionFile(session, {
      fileName: "끝남.csv",
      status: "COMPLETED",
      counts: { ...FAILED, succeeded: 9, failed: 0 },
    });
    addMockSessionFile(session, { fileName: "남음.csv", status: "COMPLETED", counts: FAILED });
    open();
    const value = await stopSummary();
    expect(value(/^지금 끝난 상태인 파일$/)).toBe("끝남.csv");
    expect(value(/^멈춘 파일$/)).toBe("묶음에서 빠진 파일");
    expect(value(/^지금 다시 처리할 수 있는 파일$/)).toBe("남음.csv");
  });

  it("확인한 목록의 다음 파일이 실행 중에 바뀌면 모의 서버도 그 파일부터 멈춘다", async () => {
    const session = addMockSession();
    const first = addMockSessionFile(session, { fileName: "고객.csv" }, true);
    const second = addMockSessionFile(
      session,
      { fileName: "매물.csv", targetType: "PROPERTY" },
      true,
    );
    const user = userEvent.setup();
    open();
    await confirmRun(user);
    expect(await screen.findByRole("button", { name: "다음 파일부터 멈추기" })).not.toBeNull();
    second.detail.version += 1;
    await waitFor(
      () => {
        window.dispatchEvent(new Event("visibilitychange"));
        expect(session.stoppedReason).toBe("FILE_CHANGED");
      },
      { timeout: 15_000 },
    );
    expect(session.stoppedBatchId).toBe(second.detail.batchId);
    expect(first.detail.status).toBe("COMPLETED");
    expect(second.detail.status).toBe("MAPPING");
  });

  it("응답이 끊긴 뒤에는 다른 이유로 거절되거나 묶음의 다른 곳이 바뀌어도 같은 목록이면 같은 요청으로 이어 간다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "고객.csv" }, true);
    const sent = record("execute", (count) => {
      if (count === 1) return HttpResponse.error();
      return count === 2 ? mockErrors.rateLimited(60) : undefined;
    });
    const user = userEvent.setup();
    open();
    await confirmRun(user);
    expect(await screen.findByText(/차례대로 실행이 처리됐는지 확인하지/)).not.toBeNull();
    session.updates += 1;
    addMockSessionFile(session, { fileName: "더한.csv" });
    await confirmRun(user);
    expect(await screen.findByText(/잠시 실행할 수 없습니다/)).not.toBeNull();
    await confirmRun(user);
    expect(await screen.findByRole("button", { name: "다음 파일부터 멈추기" })).not.toBeNull();
    expect(sent.map(({ key }) => key)).toEqual([sent[0]?.key, sent[0]?.key, sent[0]?.key]);
    expect(sent[2]?.body.files).toEqual(sent[0]?.body.files);
  });

  it("응답이 끊긴 뒤 목록이 달라졌으면 새 요청으로 보낸다", async () => {
    const session = addMockSession();
    const file = addMockSessionFile(session, { fileName: "고객.csv" }, true);
    const sent = record("execute", (count) => (count === 1 ? HttpResponse.error() : undefined));
    const user = userEvent.setup();
    open();
    await confirmRun(user);
    expect(await screen.findByText(/차례대로 실행이 처리됐는지 확인하지/)).not.toBeNull();
    file.detail.version += 1;
    // 새 미리보기에서 버전이 이미 달라졌으면 확인 창을 열기 전 중단한다.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "차례대로 실행" }).hasAttribute("disabled")).toBe(
        false,
      ),
    );
    await user.click(screen.getByRole("button", { name: "차례대로 실행" }));
    expect(await changedList()).toEqual(["고객.csv · 확인한 뒤 바뀌었습니다."]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent).toHaveLength(1);
    await confirmRun(user);
    expect(await screen.findByRole("button", { name: "다음 파일부터 멈추기" })).not.toBeNull();
    expect(sent).toHaveLength(2);
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
  });

  it("앞선 요청이 이미 처리되고 멈춘 것이면 새로 실행했다고 하지 않고 다시 누르게 한다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "고객.csv" }, true);
    const sent = record("execute", (count) => {
      if (count === 1) return HttpResponse.error();
      if (count > 2) return undefined;
      session.stoppedReason = "STOPPED";
      return HttpResponse.json(mockSessionDetail(session));
    });
    const user = userEvent.setup();
    open();
    await confirmRun(user);
    expect(await screen.findByText(/차례대로 실행이 처리됐는지 확인하지/)).not.toBeNull();
    await confirmRun(user);
    expect(await screen.findByText(/지금은 실행 중이 아닙니다/)).not.toBeNull();
    await confirmRun(user);
    expect(await screen.findByRole("button", { name: "다음 파일부터 멈추기" })).not.toBeNull();
    expect(sent[1]?.key).toBe(sent[0]?.key);
    expect(sent[2]?.key).not.toBe(sent[0]?.key);
  });

  it("줄을 고친 뒤 묶음을 다시 읽지 못하면 이전 버전으로 다시 시도하지 않는다", async () => {
    const session = addMockSession();
    const file = addMockSessionFile(session, {
      fileName: "고객.csv",
      status: "COMPLETED",
      counts: FAILED,
    });
    const sent = record("retry-failed");
    let broken = false;
    server.use(
      http.get("/api/import-sessions/:sessionId", () =>
        broken ? HttpResponse.error() : undefined,
      ),
    );
    const user = userEvent.setup();
    open();
    expect(await screen.findByRole("button", { name: "실패한 줄 다시 시도" })).not.toBeNull();
    // 다른 화면에서 줄을 고치면 버전이 오른다.
    file.detail.version += 1;
    broken = true;
    await press(user, "실패한 줄 다시 시도");
    expect(await screen.findByText(/요청을 보내지 않았습니다/)).not.toBeNull();
    expect(await screen.findByRole("button", { name: "상태 다시 확인" })).not.toBeNull();
    const retry = screen.getByRole("button", { name: "실패한 줄 다시 시도" });
    expect(retry.hasAttribute("disabled")).toBe(true);
    expect(sent).toHaveLength(0);
    broken = false;
    await press(user, "상태 다시 확인");
    const files = [seen(file)];
    await press(user, "실패한 줄 다시 시도");
    await waitFor(() => expect(file.detail.counts?.failed).toBe(0));
    expect(sent.map(({ body }) => body.files)).toEqual([files]);
  });

  it("한 번에 보낼 수 있는 200개를 넘으면 일부를 빼지 않고 이유를 알린다", async () => {
    const session = addMockSession();
    for (let index = 0; index < 201; index += 1) {
      addMockSessionFile(session, { fileName: `고객${index}.csv` }, true);
    }
    const sent = record("execute");
    open();
    expect(await screen.findByText(/실행할 파일이 201개입니다/)).not.toBeNull();
    expect(screen.getByRole("button", { name: "차례대로 실행" }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(sent).toHaveLength(0);
  });
});

describe("접수 결과를 모르는 파일", () => {
  const response = {
    rateLimited: () => mockErrors.rateLimited(60),
    forbidden: () => mockErrors.forbidden(),
    notFound: () => mockErrors.notFound(),
  };

  /** 접수는 됐지만 응답이 끊기고, 다음 요청은 접수 여부를 말하지 않는 응답으로 거절되는 서버다. */
  function loseThenReject(rejection: keyof typeof response) {
    const keys: Array<string | null> = [];
    importSessionState.lostResponses = 1;
    server.use(
      http.post("/api/import-batches", ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
        return keys.length === 2 ? response[rejection]() : undefined;
      }),
    );
    return keys;
  }

  it.each(["rateLimited", "forbidden", "notFound"] as const)(
    "앞선 접수 결과를 모르는 동안 %s 응답을 받아도 같은 번호로 확인해 두 번 넣지 않는다",
    async (rejection) => {
      const session = addMockSession();
      const keys = loseThenReject(rejection);
      const user = userEvent.setup();
      open();
      await pick(user, [new File(["성명"], "고객.csv")]);
      await press(user, "올리기");
      expect(await screen.findByText(/접수됐는지 확인하지 못했습니다/)).not.toBeNull();
      await press(user, "고객.csv 다시 시도");
      await waitFor(() => expect(keys).toHaveLength(2));
      await new Promise((resolve) => setTimeout(resolve, 350));
      await press(user, "고객.csv 다시 시도");
      await waitFor(() => expect(screen.queryByRole("list", { name: "올릴 파일" })).toBeNull());
      expect(keys).toEqual([keys[0], keys[0], keys[0]]);
      expect(session.batchIds).toHaveLength(1);
    },
  );

  it("목록에서 뺐다가 같은 파일을 다시 골라도 같은 번호로 확인한다", async () => {
    const session = addMockSession();
    const keys = loseThenReject("rateLimited");
    const file = new File(["성명"], "고객.csv", { lastModified: 1 });
    const user = userEvent.setup();
    open();
    await pick(user, [file]);
    await press(user, "올리기");
    expect(await screen.findByText(/접수됐는지 확인하지 못했습니다/)).not.toBeNull();
    await press(user, "고객.csv 다시 시도");
    await waitFor(() => expect(keys).toHaveLength(2));
    await press(user, "고객.csv 목록에서 빼기");
    await pick(user, [new File(["성명"], "고객.csv", { lastModified: 1 })]);
    await press(user, "올리기");
    await waitFor(() => expect(screen.queryByRole("list", { name: "올릴 파일" })).toBeNull());
    expect(keys).toEqual([keys[0], keys[0], keys[0]]);
    expect(session.batchIds).toHaveLength(1);
  });

  /** 모의 서버는 jsdom이 보낸 파일을 읽지 못해 모두 이 이름으로 저장한다. 묶음에서 이름으로 찾는 시험에 쓴다. */
  const STORED_NAME = "업로드한 파일.csv";

  function recordKeys() {
    const keys: Array<string | null> = [];
    server.use(
      http.post("/api/import-batches", ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
      }),
    );
    return keys;
  }

  /** 서버는 접수했지만 응답이 끊긴 파일을 만든다. */
  async function loseReceipt(user: User, file: File) {
    importSessionState.lostResponses = 1;
    await pick(user, [file]);
    await press(user, "올리기");
    expect(await screen.findByText(/접수됐는지 확인하지 못했습니다/)).not.toBeNull();
  }

  /** 읽을 수 없어 내용 지문을 계산하지 못하는 파일. */
  function unreadable(name: string) {
    const file = new File(["성명"], name, { lastModified: 1 });
    Object.defineProperty(file, "slice", {
      value: () => {
        throw new DOMException("읽을 수 없습니다.", "NotReadableError");
      },
    });
    return file;
  }

  it.each([
    ["목록에서 뺀 뒤", true],
    ["목록에 둔 채", false],
  ])("%s 수정 시각만 달라진 같은 내용을 다시 골라도 같은 번호로 확인한다", async (_, removes) => {
    const session = addMockSession();
    const keys = recordKeys();
    const user = userEvent.setup();
    open();
    await loseReceipt(user, new File(["성명"], "고객.csv", { lastModified: 1 }));
    if (removes) await press(user, "고객.csv 목록에서 빼기");
    await pick(user, [new File(["성명"], "고객.csv", { lastModified: 2 })]);
    await press(user, "올리기");
    await waitFor(() => expect(screen.queryByRole("list", { name: "올릴 파일" })).toBeNull());
    expect(keys).toEqual([keys[0], keys[0]]);
    expect(session.batchIds).toHaveLength(1);
  });

  it("이름만 바꾼 같은 내용은 처음 보낸 이름과 번호로 확인한다", async () => {
    const session = addMockSession();
    const keys = recordKeys();
    const append = vi.spyOn(FormData.prototype, "append");
    const user = userEvent.setup();
    open();
    await loseReceipt(user, new File(["성명"], "고객.csv", { lastModified: 1 }));
    await press(user, "고객.csv 목록에서 빼기");
    await pick(user, [new File(["성명"], "고객 사본.csv", { lastModified: 2 })]);
    await press(user, "올리기");
    await waitFor(() => expect(screen.queryByRole("list", { name: "올릴 파일" })).toBeNull());
    expect(keys).toEqual([keys[0], keys[0]]);
    const names = append.mock.calls.flatMap(([, value]) =>
      (value as unknown) instanceof File ? [(value as unknown as File).name] : [],
    );
    expect(names).toEqual(["고객.csv", "고객.csv"]);
    expect(session.batchIds).toHaveLength(1);
  });

  it.each([1, 2])(
    "이름과 크기가 같아도 내용을 고친 파일에는 앞선 번호를 쓰지 않는다 (수정 시각 %i)",
    async (lastModified) => {
      const session = addMockSession();
      const keys = recordKeys();
      const user = userEvent.setup();
      open();
      await loseReceipt(user, new File(["성명"], "고객.csv", { lastModified: 1 }));
      await press(user, "고객.csv 목록에서 빼기");
      await pick(user, [new File(["이름"], "고객.csv", { lastModified })]);
      await press(user, "올리기");
      await waitFor(() => expect(screen.queryByRole("list", { name: "올릴 파일" })).toBeNull());
      expect(keys).toHaveLength(2);
      expect(keys[1]).not.toBe(keys[0]);
      expect(session.batchIds).toHaveLength(2);
    },
  );

  it("내용을 견줄 수 없으면 보내지 않고, 묶음에 앞선 파일이 있는지 알린 뒤 고르게 한다", async () => {
    const session = addMockSession();
    const keys = recordKeys();
    const user = userEvent.setup();
    open();
    await loseReceipt(user, unreadable(STORED_NAME));
    await press(user, `${STORED_NAME} 목록에서 빼기`);
    await pick(user, [new File(["성명"], STORED_NAME, { lastModified: 2 })]);
    await press(user, "올리기");
    expect(await screen.findByText(/묶음에 앞서 보낸 이름의 파일이 있습니다/)).not.toBeNull();
    expect(keys).toHaveLength(1);
    await press(user, `${STORED_NAME} 그대로 올리기`);
    await waitFor(() => expect(screen.queryByRole("list", { name: "올릴 파일" })).toBeNull());
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
    expect(session.batchIds).toHaveLength(2);
  });

  it("견줄 수 없는 앞선 파일이 여럿이면 모두 묶음에서 찾는다", async () => {
    const session = addMockSession();
    let attempts = 0;
    server.use(
      http.post("/api/import-batches", () => {
        attempts += 1;
        // 첫 파일은 서버에 닿지 않았고 둘째 파일은 접수됐다.
        return attempts === 1 ? HttpResponse.error() : undefined;
      }),
    );
    const user = userEvent.setup();
    open();
    await pick(user, [unreadable("닿지 않음.csv")]);
    await press(user, "올리기");
    expect(await screen.findByText(/접수됐는지 확인하지 못했습니다/)).not.toBeNull();
    await press(user, "닿지 않음.csv 목록에서 빼기");
    await pick(user, [unreadable(STORED_NAME)]);
    await press(user, "올리기");
    importSessionState.lostResponses = 1;
    await press(user, `${STORED_NAME} 그대로 올리기`);
    expect(await screen.findByText(/접수됐는지 확인하지 못했습니다/)).not.toBeNull();
    await press(user, `${STORED_NAME} 목록에서 빼기`);
    await pick(user, [new File(["성명"], "새로 고른.csv", { lastModified: 2 })]);
    await press(user, "올리기");
    expect(await screen.findByText(/묶음에 앞서 보낸 이름의 파일이 있습니다/)).not.toBeNull();
    expect(attempts).toBe(2);
    expect(session.batchIds).toHaveLength(1);
  });

  it("내용을 견줄 수 없고 묶음에도 앞선 파일이 없으면 아직 처리 중일 수 있다고 알린다", async () => {
    const session = addMockSession();
    const upload = vi.fn(() => HttpResponse.error());
    server.use(http.post("/api/import-batches", upload));
    const user = userEvent.setup();
    open();
    await pick(user, [unreadable("고객.csv")]);
    await press(user, "올리기");
    expect(await screen.findByText(/접수됐는지 확인하지 못했습니다/)).not.toBeNull();
    await press(user, "고객.csv 목록에서 빼기");
    await pick(user, [new File(["성명"], "고객.csv", { lastModified: 2 })]);
    await press(user, "올리기");
    expect(await screen.findByText(/앞서 보낸 파일은 보이지 않습니다/)).not.toBeNull();
    expect(screen.getByText(/아직 처리 중일 수 있으니/)).not.toBeNull();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(session.batchIds).toHaveLength(0);
  });

  it("내용을 견줄 수 없고 묶음도 다시 읽지 못하면 그대로 올리기를 내놓지 않는다", async () => {
    addMockSession();
    const keys = recordKeys();
    const user = userEvent.setup();
    open();
    await loseReceipt(user, unreadable(STORED_NAME));
    await press(user, `${STORED_NAME} 목록에서 빼기`);
    await pick(user, [new File(["성명"], STORED_NAME, { lastModified: 2 })]);
    let broken = true;
    server.use(
      http.get("/api/import-sessions/:sessionId", () =>
        broken ? HttpResponse.error() : undefined,
      ),
    );
    await press(user, "올리기");
    expect(
      await screen.findByText(/접수됐는지 확인하지 못해 아직 올리지 않았습니다/),
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: /그대로 올리기/ })).toBeNull();
    broken = false;
    await press(user, `${STORED_NAME} 다시 시도`);
    expect(await screen.findByText(/묶음에 앞서 보낸 이름의 파일이 있습니다/)).not.toBeNull();
    expect(keys).toHaveLength(1);
  });

  it("서버가 파일 내용 때문에 거절하면 접수되지 않은 것이므로 다음에는 새 번호로 보낸다", async () => {
    addMockSession();
    const keys: Array<string | null> = [];
    server.use(
      http.post("/api/import-batches", ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
        if (keys.length === 1) return HttpResponse.error();
        return keys.length === 2
          ? errorResponse(400, "ENCRYPTED_FILE_REJECTED", "암호가 걸렸습니다.")
          : undefined;
      }),
    );
    const user = userEvent.setup();
    open();
    await pick(user, [new File(["성명"], "고객.csv")]);
    await press(user, "올리기");
    expect(await screen.findByText(/접수됐는지 확인하지 못했습니다/)).not.toBeNull();
    await press(user, "고객.csv 다시 시도");
    expect(await screen.findByText(/암호가 걸린 파일은 올릴 수 없습니다/)).not.toBeNull();
    await press(user, "고객.csv 다시 시도");
    await waitFor(() => expect(keys).toHaveLength(3));
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });
});

describe("큰 파일", () => {
  const large = () => new File([new Uint8Array(4_000_001)], "큰고객.csv");

  beforeEach(() => {
    importSessionState.splitReads = Infinity;
  });

  /** 나누는 중인 것을 본 뒤 서버의 나누기를 끝낸다. 주기 조회를 기다리지 않고 화면으로 돌아와 상태를 다시 읽게 한다. */
  async function finishSplit() {
    expect(await screen.findByText("파일 내용을 읽고 있습니다.")).not.toBeNull();
    importSessionState.splitReads = 0;
    await waitFor(() => {
      window.dispatchEvent(new Event("visibilitychange"));
      expect(screen.getByText(/파일 2개로 나누어 묶음에 넣었습니다/)).not.toBeNull();
    });
  }

  it("끊기면 받은 조각 뒤부터 이어 올리고, 서버가 나눈 파일을 묶음에 보여 준다", async () => {
    addMockSession();
    const sent: string[] = [];
    let broken = true;
    server.use(
      http.put("/api/import-uploads/:uploadId/parts/:index", ({ params }) => {
        sent.push(String(params.index));
        return broken && params.index === "1" ? HttpResponse.error() : undefined;
      }),
    );
    const user = userEvent.setup();
    open();
    await pick(user, [large()]);
    await press(user, "올리기");
    expect(await screen.findByText(/올리기가 도중에 멈췄습니다/)).not.toBeNull();
    expect(screen.getByText("올리다 멈춤")).not.toBeNull();
    broken = false;
    await press(user, "큰고객.csv 이어 올리기");
    await finishSplit();
    expect(sent).toEqual(["0", "1", "1"]);
    expect(await screen.findByText("큰고객 2-10001행.csv")).not.toBeNull();
    expect(importSessionState.uploads).toHaveLength(1);
  });

  it("시작 응답을 못 받으면 같은 요청으로 다시 보내 같은 파일을 두 번 올리지 않는다", async () => {
    addMockSession();
    const keys: Array<string | null> = [];
    server.use(
      http.post("/api/import-uploads", ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
      }),
    );
    importSessionState.lostResponses = 1;
    const user = userEvent.setup();
    open();
    await pick(user, [large()]);
    await press(user, "올리기");
    expect(await screen.findByText("접수 결과 확인 필요")).not.toBeNull();
    await press(user, "큰고객.csv 다시 시도");
    await finishSplit();
    expect(keys[0]).toMatch(/^\S{1,100}$/);
    expect(keys).toEqual([keys[0], keys[0]]);
    expect(importSessionState.uploads).toHaveLength(1);
    expect(importSessionState.sessions[0]?.batchIds).toHaveLength(2);
  });

  it("시작 응답을 못 받은 파일을 빼고 수정 시각만 다른 같은 파일을 골라도 올리던 것으로 이어 간다", async () => {
    addMockSession();
    importSessionState.lostResponses = 1;
    const user = userEvent.setup();
    open();
    await pick(user, [large()]);
    await press(user, "올리기");
    expect(await screen.findByText("접수 결과 확인 필요")).not.toBeNull();
    await press(user, "큰고객.csv 목록에서 빼기");
    await pick(user, [new File([new Uint8Array(4_000_001)], "큰고객.csv", { lastModified: 2 })]);
    await press(user, "올리기");
    await finishSplit();
    expect(importSessionState.uploads).toHaveLength(1);
    expect(importSessionState.sessions[0]?.batchIds).toHaveLength(2);
  });

  it("나누기를 시작한 응답을 못 받아도 조각과 파일을 다시 만들지 않는다", async () => {
    addMockSession();
    const parts = vi.fn();
    server.use(
      http.put("/api/import-uploads/:uploadId/parts/:index", () => void parts()),
      http.post("/api/import-uploads/:uploadId/complete", () => {
        importSessionState.lostResponses = 1;
      }),
    );
    const user = userEvent.setup();
    open();
    await pick(user, [large()]);
    await press(user, "올리기");
    await press(user, "큰고객.csv 이어 올리기");
    await finishSplit();
    expect(parts).toHaveBeenCalledTimes(2);
    expect(importSessionState.uploads).toHaveLength(1);
    expect(importSessionState.sessions[0]?.batchIds).toHaveLength(2);
  });

  it("열이 너무 많은 파일은 나누어 올려도 소용없으므로 이유만 알린다", async () => {
    addMockSession();
    server.use(
      http.post("/api/import-batches", () =>
        errorResponse(400, "IMPORT_LIMIT_EXCEEDED", "범위를 넘었습니다.", {
          fieldErrors: [{ field: "columns", code: "OUT_OF_RANGE", message: "열이 많습니다." }],
        }),
      ),
    );
    const user = userEvent.setup();
    open();
    await pick(user, [new File(["열"], "열많음.csv")]);
    await press(user, "올리기");
    expect(await screen.findByText(/열은 100개까지 올릴 수 있습니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "열많음.csv 나누어 올리기" })).toBeNull();
    expect(screen.getByRole("button", { name: "열많음.csv 다시 시도" })).not.toBeNull();
  });

  it.each([false, true])(
    "보조원은 묶음 전송 직전에 직원 권한을 확인한다 (큰 파일 %s)",
    async (big) => {
      const user = userEvent.setup();
      setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "DEPUTY" });
      migrationState.callerRole = "DEPUTY";
      migrationState.callerImportAllowed = true;
      addMockSession();
      let grants = 0;
      server.use(
        http.get("/api/import-permissions/me", () => {
          grants++;
          return HttpResponse.json({ allowed: true });
        }),
        http.get("/api/offices/current/subprocessing-consent", () =>
          HttpResponse.json({ enabled: true, open: true, restricted: false, canManage: false }),
        ),
      );
      renderOffice(<ImportSessionScreen sessionId={7} />, { role: "DEPUTY", canImport: true });
      await pick(user, [big ? large() : new File(["고객명\n합성"], "합성.csv")]);
      await press(user, "올리기");
      await waitFor(() => expect(grants).toBeGreaterThan(0));
      await waitFor(() =>
        expect(
          big ? importSessionState.uploads : importSessionState.sessions[0]?.batchIds,
        ).toHaveLength(1),
      );
    },
  );

  it("XLS 미지원 전환 후 기존 파일은 시트를 고르지 못하고 취소할 수 있다", async () => {
    addMockSession();
    const item = addMockUpload({
      fileName: "기존.xls",
      status: "FAILED",
      failureCode: "SHEET_REQUIRED",
      retryable: true,
      sheetNames: MOCK_FILLED_SHEETS,
    });
    const user = userEvent.setup();
    open();
    await screen.findByText(/현재 이 파일의 자동 분할을 사용할 수 없습니다/);
    expect(screen.queryByLabelText("가져올 시트")).toBeNull();
    await press(user, "기존.xls 올리기 취소");
    await waitFor(() => expect(item.status).toBe("CANCELLED"));
  });

  it("상태 응답의 접수와 묶음이 달라지면 다른 파일과 조작을 노출하지 않는다", async () => {
    addMockSession();
    const item = addMockUpload({ fileName: "기존.csv", status: "FAILED", retryable: true });
    server.use(
      http.get("/api/import-uploads/:uploadId", () =>
        HttpResponse.json({
          ...item,
          uploadId: item.uploadId + 1,
          sessionId: 8,
          fileName: "다른.csv",
        }),
      ),
    );
    open();
    await screen.findByRole("button", { name: "최신 상태 확인" });
    expect(screen.queryByText(/다른.csv/)).toBeNull();
    expect(screen.queryByRole("button", { name: "다른.csv 올리기 취소" })).toBeNull();
    expect(screen.queryByRole("button", { name: "이어서 나누기" })).toBeNull();
  });

  it("XLS의 전용 상한이 있을 때만 큰 XLS를 자동 분할하고 상한을 따로 표시한다", async () => {
    addMockSession();
    if (!migrationState.largeUpload) throw new Error("큰 파일 시험 준비 실패");
    migrationState.largeUpload.extensions = ["csv", "xlsx", "xls"];
    migrationState.largeUpload.xlsMaxBytes = 20 * 1024 ** 2;
    const user = userEvent.setup();
    open();
    await pick(user, [new File([new Uint8Array(4_000_001)], "큰고객.XLS")]);
    expect(await screen.findByText(/XLSX·CSV 50MiB, XLS 20MiB/)).not.toBeNull();
    await press(user, "올리기");
    await waitFor(() =>
      expect(importSessionState.uploads[0]).toMatchObject({
        fileName: "큰고객.XLS",
        partCount: 2,
        status: "SPLITTING",
      }),
    );
  });

  it("큰 파일을 받지 않는 서버에서는 4MB 안내를 그대로 보이고 보내지 않는다", async () => {
    addMockSession();
    migrationState.largeUpload = null;
    const start = vi.fn();
    server.use(http.post("/api/import-uploads", start));
    const user = userEvent.setup();
    open();
    await pick(user, [large()]);
    expect(await screen.findByText(/이 화면은 4MB 이하 파일만 올릴 수 있습니다/)).not.toBeNull();
    expect(screen.queryByRole("list", { name: "올릴 파일" })).toBeNull();
    expect(start).not.toHaveBeenCalled();
  });

  it("줄 수 한도를 넘은 작은 파일은 확인을 받은 뒤 나누어 올린다", async () => {
    addMockSession();
    server.use(
      http.post("/api/import-batches", () =>
        errorResponse(400, "IMPORT_LIMIT_EXCEEDED", "줄이 너무 많습니다."),
      ),
    );
    const user = userEvent.setup();
    open();
    await pick(user, [new File(["많은 줄"], "줄많음.csv")]);
    await press(user, "올리기");
    await press(user, "줄많음.csv 나누어 올리기");
    expect(await screen.findByRole("list", { name: "큰 파일 올리기 상태" })).not.toBeNull();
    expect(importSessionState.uploads[0]).toMatchObject({ fileName: "줄많음.csv", partCount: 1 });
  });

  it("이름과 크기가 같은 파일을 이미 넣었으면 막지 않고 알린 뒤 사용자가 고른 대로 한다", async () => {
    addMockSession();
    addMockUpload({
      sessionId: 7,
      fileName: "큰고객.csv",
      size: 4_000_001,
      status: "COMPLETED",
      expiresAt: null,
    });
    // 이름과 크기는 같지만 내용을 고친 파일이다.
    const revised = new File([new Uint8Array(4_000_001).fill(49)], "큰고객.csv");
    const user = userEvent.setup();
    open();
    await pick(user, [revised]);
    await press(user, "올리기");
    expect(await screen.findByText(/같은 파일일 수 있습니다/)).not.toBeNull();
    expect(importSessionState.uploads).toHaveLength(1);
    expect(screen.getByRole("button", { name: "큰고객.csv 목록에서 빼기" })).not.toBeNull();
    await press(user, "큰고객.csv 그대로 올리기");
    expect(await screen.findByText("파일 내용을 읽고 있습니다.")).not.toBeNull();
    expect(importSessionState.uploads).toHaveLength(2);
  });

  it.each([
    ["SPLITTING", null, /지금 나누고 있습니다/],
    ["FAILED", "TOO_LARGE", /파일 3개 중 1개만 묶음에 들어간 채 멈췄습니다/],
    ["CANCELLED", null, /파일 3개 중 1개만 묶음에 들어간 채 멈췄습니다/],
  ])(
    "일부만 나뉜 원본(%s)을 이름을 바꿔 다시 올려도 두 번 들어갈 수 있다고 먼저 알린다",
    async (status, failureCode, text) => {
      addMockSession();
      importSessionState.splitReads = 99;
      addMockUpload({
        fileName: "큰고객.csv",
        size: 4_000_001,
        status,
        failureCode,
        totalFiles: 3,
        createdFiles: 1,
        expiresAt: null,
      });
      const user = userEvent.setup();
      open();
      await pick(user, [new File([new Uint8Array(4_000_001)], "큰고객 (1).csv")]);
      await press(user, "올리기");
      expect(await screen.findByText(text)).not.toBeNull();
      // 올릴 파일 줄의 안내와 큰 파일 상태의 안내가 함께 보일 수 있다.
      const row = screen.getByRole("list", { name: "올릴 파일" });
      expect(within(row).getByText(/같은 자료가 두 번 들어갈 수 있습니다/)).not.toBeNull();
      expect(importSessionState.uploads).toHaveLength(1);
    },
  );

  it("취소한 원본도 일부가 묶음에 남았으면 계속 보이고, 실행하기 전에 빠지는 원본을 알린다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "큰고객 2-10001행.csv" }, true);
    addMockUpload({
      fileName: "큰고객.csv",
      status: "CANCELLED",
      totalFiles: 3,
      createdFiles: 1,
      expiresAt: null,
    });
    addMockUpload({ fileName: "안만든.csv", status: "CANCELLED", expiresAt: null });
    addMockUpload({
      fileName: "큰매물.csv",
      targetType: "PROPERTY",
      status: "FAILED",
      failureCode: "EXPIRED",
      expiresAt: null,
    });
    const user = userEvent.setup();
    open();
    expect(await screen.findByText(/파일 3개 중 1개만 묶음에 들어 있습니다/)).not.toBeNull();
    await press(user, "차례대로 실행");
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("큰고객.csv · 파일 3개 중 1개만 준비됐습니다.")).not.toBeNull();
    expect(dialog.getByText("큰매물.csv · 묶음에 넣지 못했습니다.")).not.toBeNull();
    expect(dialog.queryByText(/안만든/)).toBeNull();
  });

  it("멈춘 원본과 같은 이름의 파일을 끝까지 올려도 빠진 자료의 안내를 숨기지 않고 확인할 것을 덧붙인다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "큰고객 2-10001행.csv" }, true);
    const source = { fileName: "큰고객.csv", totalFiles: 3, expiresAt: null };
    addMockUpload({ ...source, status: "CANCELLED", createdFiles: 1 });
    addMockUpload({ ...source, status: "COMPLETED", createdFiles: 3 });
    addMockUpload({ ...source, fileName: "다른.csv", status: "FAILED", failureCode: "EXPIRED" });
    const user = userEvent.setup();
    open();
    expect(await screen.findByText(/파일 3개 중 1개만 묶음에 들어 있습니다/)).not.toBeNull();
    await press(user, "차례대로 실행");
    expect(
      screen.getByText(/큰고객.csv · 파일 3개 중 1개만 준비됐습니다. 뒤에 .*끝까지 올렸습니다/),
    ).not.toBeNull();
    expect(screen.getByText("다른.csv · 묶음에 넣지 못했습니다.")).not.toBeNull();
  });

  it("같은 엑셀에서 다른 시트를 끝낸 것이면 앞서 만든 파일을 빼라고 하지 않는다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "여러시트 A.csv" }, true);
    const source = { fileName: "여러시트.xlsx", totalFiles: 3, expiresAt: null };
    addMockUpload({ ...source, status: "FAILED", createdFiles: 1, selectedSheetName: "A" });
    addMockUpload({ ...source, status: "COMPLETED", createdFiles: 3, selectedSheetName: "B" });
    const user = userEvent.setup();
    open();
    await press(user, "차례대로 실행");
    expect(screen.getByText("여러시트.xlsx · 파일 3개 중 1개만 준비됐습니다.")).not.toBeNull();
  });

  it("일부만 만들고 멈춘 엑셀을 다시 고르면 자료가 겹칠 때만 앞서 만든 파일을 빼라고 한다", async () => {
    addMockSession();
    addMockUpload({
      fileName: "큰고객.csv",
      size: 4_000_001,
      status: "CANCELLED",
      totalFiles: 3,
      createdFiles: 1,
      selectedSheetName: "A",
      expiresAt: null,
    });
    const user = userEvent.setup();
    open();
    await pick(user, [large()]);
    await press(user, "올리기");
    const row = screen.getByRole("list", { name: "올릴 파일" });
    expect(
      await within(row).findByText(
        /같은 자료를 고쳐 처음부터 다시 올릴 때는 앞서 만든 파일을 .*먼저 빼야 .*다른 시트처럼 겹치지 않는 자료면 앞서 만든 파일을 빼지 말고/,
      ),
    ).not.toBeNull();
  });

  it("아직 처리하지 않은 줄이 있으면 다시 처리할 때 그 줄도 가져온다고 알린다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, {
      fileName: "매물.csv",
      status: "FAILED",
      counts: { total: 1000, succeeded: 100, failed: 2, skippedDuplicate: 0, unprocessed: 898 },
    });
    open();
    expect(await screen.findByRole("button", { name: "실패한 줄과 남은 줄 처리" })).not.toBeNull();
    expect(
      screen.getByText(/실패한 2줄과 함께 아직 처리하지 않은 898줄도 가져옵니다/),
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: "실패한 줄 다시 시도" })).toBeNull();
  });

  it("확인창을 연 뒤 다시 시작한 파일의 실행은 멈추지 않는다", async () => {
    const session = addMockSession();
    const file = addMockSessionFile(session, {
      fileName: "고객.csv",
      status: "EXECUTING",
      counts: { total: 9000, succeeded: 0, failed: 0, skippedDuplicate: 0, unprocessed: 9000 },
    });
    const user = userEvent.setup();
    open();
    await press(user, "고객.csv 멈추기");
    await new Promise((resolve) => setTimeout(resolve, 350));
    file.detail.version += 1;
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "멈추기" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(file.detail.status).toBe("EXECUTING");
  });

  it("실행 확인 창을 연 뒤 나누기로 생긴 파일은 이번 실행에서 빠진다고 알린다", async () => {
    const session = addMockSession();
    addMockSessionFile(session, { fileName: "먼저.csv" }, true);
    const upload = addMockUpload({
      fileName: "큰고객.csv",
      status: "SPLITTING",
      totalFiles: 1,
      createdFiles: 0,
      expiresAt: null,
    });
    const user = userEvent.setup();
    open();
    await press(user, "차례대로 실행");
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.queryByText(/더 생겼습니다/)).toBeNull();
    addMockSessionFile(session, { fileName: "큰고객 2-10001행.csv" }, true);
    upload.status = "COMPLETED";
    upload.createdFiles = 1;
    expect(
      await dialog.findByText(/묶음에 파일 1개가 더 생겼습니다/, undefined, { timeout: 15_000 }),
    ).not.toBeNull();
    const targets = within(dialog.getByRole("list", { name: "실행할 파일" }));
    expect(targets.queryByText("큰고객 2-10001행.csv")).toBeNull();
  }, 30_000);

  it("크기가 같은 앞선 올리기가 여럿이면 하나씩 확인한 뒤 접수한다", async () => {
    addMockSession();
    const source = { size: 4_000_001, status: "COMPLETED", createdFiles: 2, expiresAt: null };
    addMockUpload({ ...source, fileName: "A.csv" });
    addMockUpload({ ...source, fileName: "B.csv" });
    const user = userEvent.setup();
    open();
    await pick(user, [large()]);
    await press(user, "올리기");
    expect(await screen.findByText(/^크기가 같은 파일\(A.csv\)/)).not.toBeNull();
    await press(user, "큰고객.csv 그대로 올리기");
    expect(
      await screen.findByText(/^확인할 파일이 하나 더 있습니다. 크기가 같은 파일\(B.csv\)/),
    ).not.toBeNull();
    // 더블 클릭을 막는 짧은 시간이 지난 뒤에 누른다.
    await new Promise((resolve) => setTimeout(resolve, 350));
    await press(user, "큰고객.csv 그대로 올리기");
    await waitFor(() => expect(importSessionState.uploads).toHaveLength(3));
  });

  it("확인한 접수의 응답을 놓쳐도 다시 시도하면 같은 올리기로 이어 간다", async () => {
    addMockSession();
    const user = userEvent.setup();
    open();
    await pick(user, [large()]);
    await press(user, "올리기");
    await finishSplit();
    await pick(user, [new File([new Uint8Array(4_000_001)], "큰고객.csv", { lastModified: 2 })]);
    await press(user, "올리기");
    await screen.findByText(/이미 넣었습니다/);
    importSessionState.lostResponses = 1;
    await press(user, "큰고객.csv 그대로 올리기");
    await press(user, "큰고객.csv 다시 시도");
    await waitFor(() => expect(importSessionState.uploads[1]?.receivedParts).toHaveLength(2));
    expect(importSessionState.uploads).toHaveLength(2);
  });

  it("자료 종류를 바꾸면 앞서 한 중복 확인을 다시 쓰지 않는다", async () => {
    addMockSession();
    const source = { size: 4_000_001, status: "COMPLETED", createdFiles: 2, expiresAt: null };
    addMockUpload({ ...source, fileName: "고객.csv", targetType: "CUSTOMER" });
    addMockUpload({ ...source, fileName: "매물.csv", targetType: "PROPERTY" });
    const start = vi.fn();
    server.use(
      http.post("/api/import-uploads", () => {
        start();
        return errorResponse(429, "RATE_LIMITED", "자리가 없습니다.");
      }),
    );
    const user = userEvent.setup();
    open();
    await pick(user, [large()]);
    await press(user, "올리기");
    expect(await screen.findByText(/크기가 같은 파일\(고객.csv\)/)).not.toBeNull();
    // 고객으로 잘못 고른 채 확인했고, 접수하지 못했다.
    await press(user, "큰고객.csv 그대로 올리기");
    await screen.findByRole("button", { name: "큰고객.csv 다시 시도" });
    await user.selectOptions(screen.getByLabelText("1번째 파일 종류"), "PROPERTY");
    await press(user, "큰고객.csv 다시 시도");
    expect(await screen.findByText(/크기가 같은 파일\(매물.csv\)/)).not.toBeNull();
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("같은 원본을 이름만 바꿔 한 번에 둘 골라도 둘째를 접수하기 전에 묻는다", async () => {
    addMockSession();
    importSessionState.splitReads = 99;
    const user = userEvent.setup();
    open();
    await pick(user, [
      new File([new Uint8Array(4_000_001)], "큰고객.csv"),
      new File([new Uint8Array(4_000_001)], "큰고객 (1).csv"),
    ]);
    await press(user, "파일 2개 올리기");
    expect(await screen.findByText(/지금 나누고 있습니다/)).not.toBeNull();
    expect(importSessionState.uploads).toHaveLength(1);
    await press(user, "큰고객 (1).csv 그대로 올리기");
    await waitFor(() => expect(importSessionState.uploads).toHaveLength(2));
  });

  it("서버가 같은 내용이라고 거절하면 까닭을 알리고, 확인한 뒤에만 확인 표시와 새 번호로 보낸다", async () => {
    addMockSession();
    const sent: Array<{ key: string | null; confirmed: unknown }> = [];
    server.use(
      http.post("/api/import-uploads", async ({ request }) => {
        const body = (await request.clone().json()) as { confirmDuplicate?: boolean };
        sent.push({
          key: request.headers.get("Idempotency-Key"),
          confirmed: body.confirmDuplicate,
        });
        if (body.confirmDuplicate) return;
        // 묶음 목록에는 아직 보이지 않던 같은 원본.
        const existing =
          importSessionState.uploads[0] ??
          addMockUpload({
            fileName: "큰고객.csv",
            size: 4_000_001,
            status: "FAILED",
            failureCode: "INTERNAL_ERROR",
            retryable: true,
          });
        return errorResponse(409, "IMPORT_UPLOAD_ALREADY_EXISTS", "이미 올린 파일입니다.", {
          existingUploadId: existing.uploadId,
        });
      }),
    );
    const user = userEvent.setup();
    open();
    await pick(user, [large()]);
    await press(user, "올리기");
    expect(await screen.findByText(/나누다가 멈췄습니다.*이어서 나눠 주세요/)).not.toBeNull();
    await press(user, "큰고객.csv 그대로 올리기");
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent.map(({ confirmed }) => confirmed)).toEqual([undefined, undefined, true]);
    expect(new Set(sent.map(({ key }) => key)).size).toBe(3);
  });

  it("같은 파일을 다른 창에서 올리는 중이면 멈췄거나 이미 넣었다고 하지 않는다", async () => {
    addMockSession();
    server.use(
      http.post("/api/import-uploads", () => {
        const { uploadId } = addMockUpload({
          fileName: "큰고객.csv",
          size: 4_000_001,
          status: "UPLOADING",
        });
        return errorResponse(409, "IMPORT_UPLOAD_ALREADY_EXISTS", "이미 올린 파일입니다.", {
          existingUploadId: uploadId,
        });
      }),
    );
    const user = userEvent.setup();
    open();
    await pick(user, [large()]);
    await press(user, "올리기");
    expect(await screen.findByText(/다른 곳에서 지금 올리고 있습니다/)).not.toBeNull();
    expect(screen.queryByText(/나누다가 멈췄습니다|이미 넣었습니다/)).toBeNull();
    expect(screen.getByRole("button", { name: "큰고객.csv 그대로 올리기" })).not.toBeNull();
  });

  it("화면을 연 뒤 다른 창이 같은 원본을 넣었으면 접수하기 전에 묻는다", async () => {
    addMockSession();
    let hidden = true;
    const other = addMockUpload({
      fileName: "큰고객.csv",
      size: 4_000_001,
      status: "COMPLETED",
      createdFiles: 2,
      totalFiles: 2,
      expiresAt: null,
    });
    importSessionState.uploads = [];
    server.use(
      http.get("/api/import-sessions/:sessionId", () => {
        if (!hidden) importSessionState.uploads = [other];
      }),
    );
    const user = userEvent.setup();
    open();
    await pick(user, [large()]);
    hidden = false;
    await press(user, "올리기");
    expect(await screen.findByText(/이 묶음에 이미 넣었습니다/)).not.toBeNull();
    expect(importSessionState.uploads).toHaveLength(1);
  });

  it("올리는 중으로 보여도 서버가 이미 나누고 있으면 취소하지 않는다", async () => {
    addMockSession();
    importSessionState.splitReads = 99;
    const item = addMockUpload({ receivedParts: [0, 1, 2] });
    const user = userEvent.setup();
    open();
    const cancel = await screen.findByRole("button", { name: "고객.csv 올리기 취소" });
    item.status = "SPLITTING";
    await user.click(cancel);
    expect(await screen.findByText(/이미 파일을 나누고 있어 취소하지 않았습니다/)).not.toBeNull();
    expect(item.status).toBe("SPLITTING");
  });

  it("이전에 올리다 만 파일은 다시 선택하라고 알리고 취소할 수 있다", async () => {
    addMockSession();
    addMockUpload({ sessionId: 7, receivedParts: [0] });
    const user = userEvent.setup();
    open();
    expect(await screen.findByText(/3개로 나눈 조각 중 1개를 받았습니다/)).not.toBeNull();
    expect(screen.getByText(/같은 종류로 다시 선택하면 받은 부분부터/)).not.toBeNull();
    await press(user, "고객.csv 올리기 취소");
    await waitFor(() => expect(screen.queryByText(/조각 중 1개를 받았습니다/)).toBeNull());
    expect(importSessionState.uploads[0]?.status).toBe("CANCELLED");
  });

  /** 서버가 시트를 고르라고 한 상태를 화면으로 돌아와 다시 읽고, 고를 수 있을 때까지 기다린다. */
  async function sheetSelect() {
    await waitFor(() => {
      window.dispatchEvent(new Event("visibilitychange"));
      expect(screen.getByLabelText("가져올 시트").hasAttribute("disabled")).toBe(false);
    });
    return screen.getByLabelText<HTMLSelectElement>("가져올 시트");
  }

  it("자료가 든 시트가 여럿이면 고른 시트만 받은 조각으로 이어서 나눈다", async () => {
    addMockSession();
    const parts = vi.fn();
    const bodies: string[] = [];
    server.use(
      http.put("/api/import-uploads/:uploadId/parts/:index", () => void parts()),
      http.post("/api/import-uploads/:uploadId/complete", async ({ request }) => {
        bodies.push(await request.clone().text());
      }),
    );
    importSessionState.splitReads = 0;
    const user = userEvent.setup();
    open();
    await pick(user, [new File([new Uint8Array(4_000_001)], "여러시트.xlsx")]);
    await press(user, "올리기");
    const sheet = await sheetSelect();
    // 어느 시트인지 짐작해 미리 고르지 않는다.
    expect(sheet.value).toBe("");
    expect(screen.getByText("시트 선택 필요")).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "고른 시트로 이어서 나누기" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(screen.queryByRole("button", { name: "이어서 나누기" })).toBeNull();
    const sent = parts.mock.calls.length;
    await user.selectOptions(sheet, "고객");
    await press(user, "고른 시트로 이어서 나누기");
    expect(await screen.findByText(/파일 2개로 나누어 묶음에 넣었습니다/)).not.toBeNull();
    expect(screen.getByText(/고객 시트$/)).not.toBeNull();
    expect(bodies).toEqual(["", JSON.stringify({ sheetName: "고객" })]);
    expect(parts).toHaveBeenCalledTimes(sent);
    expect(importSessionState.uploads).toHaveLength(1);
  });

  it("시트를 고르다 닫았다 다시 열어도 이어서 고를 수 있고, 시트 이름은 받은 그대로 보낸다", async () => {
    const session = addMockSession();
    addMockUpload({
      sessionId: session.sessionId,
      fileName: "여러시트.xlsx",
      status: "FAILED",
      failureCode: "SHEET_REQUIRED",
      retryable: true,
      receivedParts: [0, 1, 2],
      filledSheets: MOCK_FILLED_SHEETS,
      sheetNames: MOCK_FILLED_SHEETS,
    });
    const user = userEvent.setup();
    open();
    const last = MOCK_FILLED_SHEETS[1] ?? "";
    await user.selectOptions(await sheetSelect(), last);
    await press(user, "고른 시트로 이어서 나누기");
    await finishSplit();
    expect(importSessionState.uploads[0]?.selectedSheetName).toBe(last);
  });

  it.each([
    ["CUSTOMER", "매물", /매물이 고객으로 저장될 수 있습니다/],
    ["PROPERTY", "고객", /고객이 매물로 저장될 수 있습니다/],
  ])("%s 자료인데 %s 시트를 고르면 확인을 받은 뒤에만 나눈다", async (targetType, sheet, text) => {
    addMockSession();
    addMockUpload({
      sessionId: 7,
      fileName: "표준양식.xlsx",
      targetType,
      status: "FAILED",
      failureCode: "SHEET_REQUIRED",
      retryable: true,
      receivedParts: [0, 1, 2],
      filledSheets: ["고객", "매물"],
      sheetNames: ["고객", "매물"],
    });
    const user = userEvent.setup();
    open();
    const right = sheet === "매물" ? "고객" : "매물";
    const go = () => screen.getByRole("button", { name: "고른 시트로 이어서 나누기" });
    await user.selectOptions(await sheetSelect(), right);
    expect(screen.queryByRole("checkbox", { name: /확인했습니다/ })).toBeNull();
    expect(go()).toHaveProperty("disabled", false);
    await user.selectOptions(await sheetSelect(), sheet);
    expect(screen.getByText(text)).not.toBeNull();
    expect(go()).toHaveProperty("disabled", true);
    const confirm = () => screen.getByRole("checkbox", { name: /자료가 들어 있는 것을 확인/ });
    await user.click(confirm());
    expect(go()).toHaveProperty("disabled", false);
    await user.click(confirm());
    expect(go()).toHaveProperty("disabled", true);
    await user.click(confirm());
    await user.click(go());
    await finishSplit();
    expect(importSessionState.uploads[0]?.selectedSheetName).toBe(sheet);
    expect(
      screen.getByText(new RegExp(`자료로 올렸는데 ${sheet} 시트를 나눴습니다`)),
    ).not.toBeNull();
  });

  it.each([false, null])(
    "시트를 골라야 하지만 이어서 할 수 없으면 (retryable %s) 취소하고 다시 올리는 길을 알린다",
    async (retryable) => {
      addMockSession();
      addMockUpload({
        sessionId: 7,
        fileName: "여러시트.xlsx",
        status: "FAILED",
        failureCode: "SHEET_REQUIRED",
        retryable,
        receivedParts: [0, 1, 2],
        filledSheets: MOCK_FILLED_SHEETS,
        sheetNames: MOCK_FILLED_SHEETS,
      });
      const user = userEvent.setup();
      open();
      expect(
        await screen.findByText(/올리기를 취소한 뒤 가져올 시트만 남긴 파일을 다시 선택해 올려/),
      ).not.toBeNull();
      expect(document.body.textContent).not.toMatch(/시트를 골라 이어서/);
      expect(screen.queryByText("시트 선택 필요")).toBeNull();
      expect(screen.queryByLabelText("가져올 시트")).toBeNull();
      await press(user, "여러시트.xlsx 올리기 취소");
      await waitFor(() => expect(importSessionState.uploads[0]?.status).toBe("CANCELLED"));
    },
  );

  it.each([
    ["TOO_LARGE", /자동 분할 범위를 넘었습니다. 원본을 보관하고 이전 지원을 요청해 주세요/],
    ["XLSX_TOO_LARGE", /가져올 시트를 CSV로 저장한 뒤 그 파일을 올려 주세요/],
  ])(
    "다시 이어 할 수 없는 실패(%s)는 이유만 알리고 이어서 나누기를 보이지 않는다",
    async (failureCode, text) => {
      addMockSession();
      addMockUpload({ sessionId: 7, status: "FAILED", failureCode, expiresAt: null });
      open();
      expect(await screen.findByText(text)).not.toBeNull();
      expect(screen.queryByRole("button", { name: "이어서 나누기" })).toBeNull();
    },
  );
});

it("올리는 중에 계정이 바뀌면 요청을 끊고 고른 파일과 묶음을 모두 치운다", async () => {
  let notify: Parameters<typeof sessionBroadcast.subscribeSessionChanges>[0] | undefined;
  vi.spyOn(sessionBroadcast, "subscribeSessionChanges").mockImplementation((listener) => {
    notify = listener;
    return () => undefined;
  });
  addMockSession({ name: "이전 계정 묶음" });
  const release = Promise.withResolvers<void>();
  const signals: AbortSignal[] = [];
  server.use(
    http.post("/api/import-uploads", async ({ request }) => {
      signals.push(request.signal);
      await release.promise;
      return mockErrors.server();
    }),
  );
  const user = userEvent.setup();
  open();
  await pick(user, [new File([new Uint8Array(4_000_001)], "큰고객.csv")]);
  await press(user, "올리기");
  try {
    await waitFor(() => expect(signals).toHaveLength(1));
    await act(async () => notify?.({ type: "signed-in", scope: "member" }));
    await waitFor(() => expect(signals[0]?.aborted).toBe(true));
  } finally {
    await act(async () => release.resolve());
  }
  expect(screen.getByText(/변경된 세션의 자료 가져오기 권한/)).not.toBeNull();
  expect(screen.queryByText("이전 계정 묶음")).toBeNull();
  expect(screen.queryByText("큰고객.csv")).toBeNull();
});

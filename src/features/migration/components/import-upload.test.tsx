// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { MOCK_ACTIVE_CONTEXT, resetMockAuthState, setMockAuthContext } from "@/mocks/handlers/auth";
import { buildMockBatch, migrationState, resetMigrationState } from "@/mocks/handlers/migration";
import { launchAvailabilityFixture } from "@/mocks/handlers";
import {
  addMockSession,
  addMockSessionFile,
  enableMockImportSessions,
  importSessionState,
  resetImportSessionState,
} from "@/mocks/handlers/import-sessions";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { LAUNCH_AVAILABILITY_QUERY_KEY } from "@/shared/components/feedback/launch-availability";
import { OfficeAccessProvider } from "@/shared/session/office-access-context";
import * as sessionBroadcast from "@/shared/session/session-broadcast";
import { accessContext, renderOffice } from "@/shared/testing/office-render";
import { ImportUploadScreen } from "./import-upload-screen";
import { migrationKeys } from "../hooks/migration-queries";

const push = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/import",
}));

let stopServer: () => void;
let sentBodies: string[] = [];

beforeAll(() => {
  stopServer = startMockServer();
  server.events.on("request:start", async ({ request }) => {
    if (request.method === "POST" && new URL(request.url).pathname === "/api/import-batches") {
      sentBodies.push(await request.clone().text());
    }
  });
});

beforeEach(() => {
  setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  server.resetHandlers();
  resetMigrationState();
  resetImportSessionState();
  resetMockAuthState();
  push.mockClear();
  sentBodies = [];
});

afterAll(() => {
  server.events.removeAllListeners("request:start");
  stopServer();
});

async function choose(user: ReturnType<typeof userEvent.setup>, file: File, type = "고객") {
  await user.selectOptions(await screen.findByLabelText("가져올 자료"), type);
  await user.upload(screen.getByLabelText(/파일 \(XLS/), file);
}

describe("데이터 가져오기 업로드 화면", () => {
  it("불러오는 동안 로딩을 보여주고 이력과 남은 횟수를 보여준다", async () => {
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(await screen.findByRole("link", { name: "고객목록.xlsx" })).not.toBeNull();
    expect(await screen.findByText("이번 달 직접 실행 3회 남음")).not.toBeNull();
    expect(screen.getByText("데이터 가져오기 업로드 안내")).not.toBeNull();
    expect(screen.getByText("고객과 매물 자료를 파일로 옮깁니다.")).not.toBeNull();
    expect(
      Array.from((screen.getByLabelText("가져올 자료") as HTMLSelectElement).options)
        .map((option) => option.value)
        .filter(Boolean),
    ).toEqual(["CUSTOMER", "PROPERTY"]);
  });

  it("서버가 알려 준 사무소별 실행 잔여 횟수를 고정 상한 없이 표시한다", async () => {
    migrationState.remainingThisMonth = 37;
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    expect(await screen.findByText("이번 달 직접 실행 37회 남음")).not.toBeNull();
    expect(screen.queryByText(/매월 5회|월 5회/)).toBeNull();
  });

  it.each([
    [21, undefined, "이번 달 직접 실행 21회 남음"],
    [4321, undefined, "이번 달 직접 실행 4,321회 남음"],
    [4321, false, "이번 달 직접 실행 4,321회 남음"],
    [4321, null, "이번 달 직접 실행 4,321회 남음"],
  ])(
    "월 제한이 없다는 답이 아니면 남은 횟수 %i회를 그대로 표시한다 (필드 %s)",
    async (remainingThisMonth, monthlyLimitUnlimited, shown) => {
      server.use(
        http.get("/api/import-batches", () =>
          HttpResponse.json({ items: [], remainingThisMonth, monthlyLimitUnlimited }),
        ),
      );
      renderOffice(<ImportUploadScreen />, { role: "OWNER" });
      expect(await screen.findByText(shown)).not.toBeNull();
      expect(document.body.textContent).not.toContain("무제한");
      expect(screen.getByText(/실행할 때마다 1회씩 사용합니다/)).not.toBeNull();
    },
  );

  it("이력을 불러오는 중이거나 불러오지 못하면 횟수 제한이 있는지 단정하지 않는다", async () => {
    const release = Promise.withResolvers<void>();
    server.use(
      http.get("/api/import-batches", async () => {
        await release.promise;
        return errorResponse(403, "FORBIDDEN", "권한이 없습니다.");
      }),
    );
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    expect(await screen.findByText("데이터 가져오기 업로드 안내")).not.toBeNull();
    expect(document.body.textContent).not.toMatch(/회 남음|1회씩|횟수|이번 달/);
    await act(async () => release.resolve());
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
    expect(document.body.textContent).not.toMatch(/회 남음|1회씩|횟수|이번 달/);
  });

  it("서버가 월 제한이 없다고 알리면 횟수 문구를 모두 숨기고 파일 한도 안내는 유지한다", async () => {
    // 옛 화면을 위한 잔여 횟수는 판단에 쓰지 않으므로 0이어도 막힌 것처럼 보이지 않아야 한다.
    migrationState.remainingThisMonth = 0;
    migrationState.monthlyLimitUnlimited = true;
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    expect(await screen.findByRole("link", { name: "고객목록.xlsx" })).not.toBeNull();
    expect(document.body.textContent).not.toMatch(/회 남음|1회씩|횟수|이번 달/);
    expect(screen.getByLabelText(/최대 4MB/)).not.toBeNull();
    expect(document.body.textContent).toMatch(/50개 시트/);
  });

  it("묶음을 받지 않는 서버에서는 묶음 구역을 보이지 않고 묶음 조회도 보내지 않는다", async () => {
    const requested = vi.fn();
    server.use(http.get("/api/import-sessions", requested));
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await choose(user, new File([new Uint8Array(4_000_001)], "큰자료.csv"));
    await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
    expect(await screen.findByText(/이 화면은 4MB 이하 파일만 올릴 수 있습니다/)).not.toBeNull();
    expect(screen.queryByRole("heading", { name: "여러 파일 묶음" })).toBeNull();
    expect(requested).not.toHaveBeenCalled();
  });

  it("묶음과 큰 파일을 받는 서버에서만 큰 파일을 올릴 곳을 안내하고 새 묶음을 연다", async () => {
    enableMockImportSessions();
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await choose(user, new File([new Uint8Array(4_000_001)], "큰자료.csv"));
    await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
    expect(await screen.findByText(/여러 파일 묶음에서 올릴 수 있습니다/)).not.toBeNull();
    expect(screen.getByText(/XLSX·CSV 50MiB/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "여러 파일 묶음으로 이동" }).getAttribute("href")).toBe(
      "#import-sessions-title",
    );
    expect(sentBodies).toHaveLength(0);
    await user.type(await screen.findByLabelText("묶음 이름 (선택)"), "12월 자료");
    await user.click(screen.getByRole("button", { name: "새 묶음 만들기" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/import/sessions/7"));
    expect(importSessionState.sessions[0]?.name).toBe("12월 자료");
  });

  it("묶음 만들기의 응답을 못 받으면 목록을 확인하게 하고, 같은 이름으로 다시 눌러도 하나만 만든다", async () => {
    enableMockImportSessions();
    const keys: Array<string | null> = [];
    server.use(
      http.post("/api/import-sessions", ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
      }),
    );
    importSessionState.lostResponses = 1;
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await user.type(await screen.findByLabelText("묶음 이름 (선택)"), "만들어진 묶음");
    await user.click(screen.getByRole("button", { name: "새 묶음 만들기" }));
    expect(await screen.findByText(/묶음이 만들어졌는지 확인하지 못했습니다/)).not.toBeNull();
    expect((await screen.findByRole("link", { name: "만들어진 묶음" })).getAttribute("href")).toBe(
      "/import/sessions/7",
    );
    expect(push).not.toHaveBeenCalled();
    // 더블 클릭으로 보지 않게 잠시 뒤에 다시 누른다.
    await new Promise((resolve) => setTimeout(resolve, 350));
    await user.click(screen.getByRole("button", { name: "새 묶음 만들기" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/import/sessions/7"));
    expect(keys[1]).toBe(keys[0]);
    expect(importSessionState.sessions).toHaveLength(1);
  });

  it("끝난 파일에 실패한 줄이 남아 있으면 남은 작업으로 알리고 묶음으로 이어 준다", async () => {
    enableMockImportSessions();
    const failed = addMockSession({ name: "실패 있는 묶음" });
    addMockSessionFile(failed, {
      status: "COMPLETED",
      counts: { total: 60, succeeded: 57, failed: 3, skippedDuplicate: 0, unprocessed: 0 },
    });
    const done = addMockSession({ name: "모두 끝난 묶음" });
    addMockSessionFile(done, {
      status: "COMPLETED",
      counts: { total: 60, succeeded: 60, failed: 0, skippedDuplicate: 0, unprocessed: 0 },
    });
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    const row = (await screen.findByRole("link", { name: "실패 있는 묶음" })).closest(
      "li",
    ) as HTMLElement;
    expect(within(row).getByText(/실패한 줄 3건/)).not.toBeNull();
    expect(within(row).queryByText(/남은 파일이 없습니다/)).toBeNull();
    expect(
      within(row)
        .getByRole("link", { name: "실패 있는 묶음의 실패한 줄 확인" })
        .getAttribute("href"),
    ).toBe(`/import/sessions/${failed.sessionId}`);
    const doneRow = screen
      .getByRole("link", { name: "모두 끝난 묶음" })
      .closest("li") as HTMLElement;
    expect(within(doneRow).getByText(/남은 파일이 없습니다/)).not.toBeNull();
    expect(within(doneRow).queryByRole("link", { name: /실패한 줄 확인/ })).toBeNull();
  });

  it("이력이 먼저 와도 가능 범위 확인이 끝날 때까지 짧은 안내로 바꿔 끼우지 않아 화면이 밀리지 않는다", async () => {
    const release = Promise.withResolvers<void>();
    server.use(
      http.get("/api/public/launch-availability", async () => {
        await release.promise;
        return HttpResponse.json(launchAvailabilityFixture);
      }),
    );
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    // 이력 응답은 이미 왔지만 가능 범위는 아직이므로 이력·양식·확인 중 안내를 보이지 않고 불러오는 중 표시를 유지한다.
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(screen.queryByText("자료 입력 가능 범위를 확인하고 있습니다.")).toBeNull();
    expect(screen.queryByRole("link", { name: "고객목록.xlsx" })).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    await act(async () => release.resolve());
    expect(await screen.findByRole("link", { name: "고객목록.xlsx" })).not.toBeNull();
    expect(screen.getByLabelText("가져올 자료")).not.toBeNull();
  });

  it("접수가 닫혀도 기존 자료를 확인할 수 있습니다", async () => {
    server.use(
      http.get("/api/public/launch-availability", () =>
        HttpResponse.json({ ...launchAvailabilityFixture, customerIntake: false }),
      ),
    );
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await screen.findByText(/데이터 가져오기도 제한됩니다/);
    expect(screen.getByRole("link", { name: "고객목록.xlsx" }).getAttribute("href")).toMatch(
      /\/import\//,
    );
    expect(screen.queryByLabelText("가져올 자료")).toBeNull();
  });

  it("이력이 없으면 빈 안내를 보여준다", async () => {
    migrationState.batches = [];
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    expect(await screen.findByText("아직 올린 파일이 없습니다.")).not.toBeNull();
  });

  it("조회가 실패하면 오류와 다시 시도를 보여준다", async () => {
    server.use(http.get("/api/import-batches", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    expect(await screen.findByText("문제가 발생했습니다")).not.toBeNull();
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByRole("link", { name: "고객목록.xlsx" })).not.toBeNull();
  });

  it("대표가 아니면 접근 권한 없음을 보여준다", () => {
    renderOffice(<ImportUploadScreen />, { role: "AGENT" });
    expect(screen.getByText("접근 권한이 없습니다")).not.toBeNull();
  });

  it("서버가 403을 돌려주면 권한 오류 화면을 보여준다", async () => {
    migrationState.callerRole = "AGENT";
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    expect(await screen.findByText("접근 권한이 없습니다")).not.toBeNull();
  });

  it("횟수를 모두 쓰면 안내하되 파일은 올릴 수 있다", async () => {
    migrationState.remainingThisMonth = 0;
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    expect(await screen.findByText(/다음 달에 다시 실행할 수 있습니다/)).not.toBeNull();
    await choose(user, new File(["a"], "list.csv", { type: "text/csv" }));
    await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/import/400"));
    await waitFor(() => expect(sentBodies[0]).toMatch(/name="targetType"\r?\n\r?\nCUSTOMER/));
  });

  it("파일과 종류를 고르지 않으면 항목별 오류를 보여준다", async () => {
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "올리고 매핑하러 가기" }));
    expect(screen.getByText("올릴 파일을 선택해 주세요.")).not.toBeNull();
    expect(screen.getByText("가져올 자료의 종류를 선택해 주세요.")).not.toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it("파일과 종류를 모두 고르기 전에는 올리기 버튼을 실행할 수 있는 모양으로 보이지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    const button = await screen.findByRole("button", { name: "올리고 매핑하러 가기" });
    const hint = () => {
      const id = button.getAttribute("aria-describedby");
      return id ? document.getElementById(id)?.textContent : null;
    };
    expect(button.className).not.toContain("bg-primary ");
    expect(hint()).toBe("자료 종류와 파일을 선택하면 올릴 수 있습니다.");
    await user.selectOptions(screen.getByLabelText("가져올 자료"), "고객");
    expect(hint()).toBe("파일을 선택하면 올릴 수 있습니다.");
    expect(button.className).not.toContain("bg-primary ");
    await user.upload(screen.getByLabelText(/파일 \(XLS/), new File(["a"], "ready.csv"));
    expect(hint()).toBeNull();
    expect(button.className).toContain("bg-primary ");
  });

  it("이력의 상태 배지는 상태의 뜻에 맞는 묶음을 쓰고 처리·실패 건수를 함께 보인다", async () => {
    const [first] = migrationState.batches;
    if (!first) throw new Error("합성 배치 누락");
    const base = first.detail;
    const item = (batchId: number, status: string, extra: object = {}) => ({
      batchId,
      fileName: `이력-${status}.csv`,
      targetType: "CUSTOMER",
      status,
      rowCount: 30,
      succeededCount: null,
      failedCount: null,
      skippedDuplicateCount: null,
      createdAt: base.createdAt,
      executedAt: null,
      cancellableUntil: null,
      supportRequestId: null,
      supportRequestStatus: null,
      eligibleForSupport: false,
      officeId: 12,
      updatedAt: base.updatedAt,
      version: 1,
      ...extra,
    });
    server.use(
      http.get("/api/import-batches", () =>
        HttpResponse.json({
          remainingThisMonth: 3,
          items: [
            item(1, "UPLOADED"),
            item(2, "EXECUTING"),
            item(3, "FAILED", { succeededCount: 1, failedCount: 29 }),
            item(4, "COMPLETED", { succeededCount: 30, failedCount: 0 }),
            item(5, "COMPLETED", { succeededCount: 28, failedCount: 2 }),
          ],
        }),
      ),
    );
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await screen.findByRole("link", { name: "이력-UPLOADED.csv" });
    const badges = ["업로드됨", "실행 중", "실패", "완료", "일부 실패"].map((label) =>
      screen.getByText(label),
    );
    // 화면에서 실제로 같은 크기인지는 e2e/import-history-badges.spec.ts에서 잰다.
    expect(badges.map((badge) => badge.dataset.statusGroup)).toEqual([
      "progress",
      "progress",
      "danger",
      "success",
      "warning",
    ]);
    expect(screen.getByText("성공 28건 · 실패 2건")).not.toBeNull();
  });

  it("엑셀이나 CSV가 아닌 파일은 올리기 전에 막는다", async () => {
    const user = userEvent.setup({ applyAccept: false });
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await choose(user, new File(["a"], "memo.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
    expect(
      await screen.findAllByText("엑셀(XLS, XLSX) 또는 CSV 파일만 올릴 수 있습니다."),
    ).not.toBeNull();
  });

  it("4MB를 넘는 파일은 올리기 전에 막는다", async () => {
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    const big = new File(["a"], "big.xlsx");
    Object.defineProperty(big, "size", { value: 5 * 1024 * 1024 });
    await choose(user, big);
    await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
    expect(
      await screen.findByText(
        "이 화면은 4MB 이하 파일만 올릴 수 있습니다. 더 큰 파일은 줄을 나누어 여러 파일로 저장해 올리거나, 원본을 보관하고 이전 지원을 요청해 주세요.",
      ),
    ).not.toBeNull();
  });

  it("올리면 매핑 화면으로 이동한다", async () => {
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    const file = new File(["a"], "new.xlsx");
    const append = vi.spyOn(FormData.prototype, "append");
    await choose(user, file);
    await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/import/400"));
    expect(append).toHaveBeenCalledWith("file", file);
    append.mockRestore();
  });

  it.each([
    [
      "현재 제한",
      { enabled: true, open: true, restricted: true, canManage: true },
      /필수 재위탁 동의/,
    ],
    [
      "문서 게시 전",
      { enabled: true, open: false, restricted: false, canManage: true },
      /필수 재위탁 동의/,
    ],
    [
      "대표 권한 변경",
      { enabled: true, open: true, restricted: false, canManage: false },
      /대표 권한을 다시 확인/,
    ],
    [
      "상태 미확인",
      { enabled: true, open: true, canManage: true },
      /자료 가져오기 권한을 확인하지 못했습니다/,
    ],
  ] as const)(
    "전송 직전 %s 상태라면 파일이 네트워크를 나가지 않는다",
    async (_scenario, status, notice) => {
      server.use(
        http.get("/api/offices/current/subprocessing-consent", () => HttpResponse.json(status)),
      );
      const user = userEvent.setup();
      renderOffice(<ImportUploadScreen />, { role: "OWNER" });
      await choose(user, new File(["합성 고객 자료"], "preflight.csv"));
      await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
      expect(await screen.findByText(notice)).not.toBeNull();
      expect(screen.getByRole("link", { name: "고객목록.xlsx" })).not.toBeNull();
      expect(sentBodies).toHaveLength(0);
      expect(push).not.toHaveBeenCalled();
    },
  );

  it("열린 화면에서도 서버 전역 등록 설정이 바뀌면 전송을 시작하지 않는다", async () => {
    let customerIntake = true;
    server.use(
      http.get("/api/public/launch-availability", () =>
        HttpResponse.json({ ...launchAvailabilityFixture, customerIntake }),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await choose(user, new File(["합성 고객 자료"], "preflight.csv"));
    customerIntake = false;
    await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
    expect(await screen.findByText(/현재 자료 가져오기를 받지 않습니다/)).not.toBeNull();
    expect(sentBodies).toHaveLength(0);
    expect(screen.getByRole("link", { name: "고객목록.xlsx" })).not.toBeNull();
  });

  it.each(["subscribeSessionChanges", "subscribeLocalSessionChanges"] as const)(
    "권한 확인 중 세션을 바꾸면 파일을 보내지 않는다 (%s)",
    async (channel) => {
      let notify: Parameters<typeof sessionBroadcast.subscribeSessionChanges>[0] | undefined;
      vi.spyOn(sessionBroadcast, channel).mockImplementation((listener) => {
        notify = listener;
        return () => undefined;
      });
      const release = Promise.withResolvers<void>();
      const requests: AbortSignal[] = [];
      let preflight = false;
      server.use(
        http.get("/api/public/launch-availability", async ({ request }) => {
          if (preflight) {
            requests.push(request.signal);
            await release.promise;
          }
          return HttpResponse.json(launchAvailabilityFixture);
        }),
        http.get("/api/offices/current/subprocessing-consent", async ({ request }) => {
          requests.push(request.signal);
          await release.promise;
          return HttpResponse.json({
            enabled: true,
            open: true,
            canManage: true,
            restricted: false,
          });
        }),
      );
      const user = userEvent.setup();
      renderOffice(<ImportUploadScreen />, { role: "OWNER" });
      await choose(user, new File(["합성 파일"], "old-scope.csv"));
      const append = vi.spyOn(FormData.prototype, "append");
      preflight = true;
      await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
      try {
        await waitFor(() => expect(requests).toHaveLength(2));
        expect(notify).toBeTypeOf("function");
        await act(async () => notify?.({ type: "signed-in", scope: "member" }));
        expect(requests.every((signal) => signal.aborted)).toBe(true);
      } finally {
        await act(async () => release.resolve());
      }
      expect(screen.getByText(/변경된 세션의 자료 가져오기 권한/)).not.toBeNull();
      expect(screen.queryByRole("button", { name: "올리고 매핑하러 가기" })).toBeNull();
      expect(screen.queryByRole("link", { name: "고객목록.xlsx" })).toBeNull();
      expect(append.mock.calls.some(([key]) => key === "file")).toBe(false);
      expect(sentBodies).toHaveLength(0);
      expect(push).not.toHaveBeenCalled();
    },
  );

  it.each(["preflight", "upload"] as const)(
    "이력을 그대로 둔 채 파일 양식이 닫히면 %s를 중단한다",
    async (stage) => {
      const release = Promise.withResolvers<void>();
      const started = Promise.withResolvers<void>();
      const allowUpload = { enabled: true, open: true, canManage: true, restricted: false };
      const submitFile = vi.fn(async () => {
        started.resolve();
        await release.promise;
        return HttpResponse.json(buildMockBatch({ batchId: 602 }).detail);
      });
      server.use(
        http.get("/api/offices/current/subprocessing-consent", async () => {
          if (stage === "preflight") {
            started.resolve();
            await release.promise;
          }
          return HttpResponse.json(allowUpload);
        }),
        http.post("/api/import-batches", submitFile),
      );
      const user = userEvent.setup();
      const { queryClient } = renderOffice(<ImportUploadScreen />, { role: "OWNER" });
      await choose(user, new File(["합성 자료"], "closing-form.csv"));
      const append = vi.spyOn(FormData.prototype, "append");

      try {
        await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
        await started.promise;
        await act(async () => {
          queryClient.setQueryData(LAUNCH_AVAILABILITY_QUERY_KEY, {
            ...launchAvailabilityFixture,
            customerIntake: false,
          });
        });
        await screen.findByText(/데이터 가져오기도 제한됩니다/);
        expect(screen.queryByLabelText("가져올 자료")).toBeNull();
        expect(screen.getByRole("link", { name: "고객목록.xlsx" })).not.toBeNull();
      } finally {
        await act(async () => release.resolve());
      }

      await waitFor(() => expect(queryClient.isMutating()).toBe(0));
      expect(submitFile).toHaveBeenCalledTimes(stage === "preflight" ? 0 : 1);
      if (stage === "preflight") {
        expect(append.mock.calls.some(([key]) => key === "file")).toBe(false);
      }
      expect(queryClient.getQueryData(migrationKeys.sheets(602))).toBeUndefined();
      expect(push).not.toHaveBeenCalled();
    },
  );

  it("사무소가 바뀌면 새 이력을 기다리는 동안 이전 파일명을 보여주지 않는다", async () => {
    const queryClient = createQueryClient();
    function officePage(officeId: number) {
      return (
        <QueryClientProvider client={queryClient}>
          <OfficeAccessProvider
            value={{
              role: "OWNER",
              isReadOnly: false,
              context: accessContext({ accessCondition: "ACTIVE", officeId, role: "OWNER" }),
            }}
          >
            <ImportUploadScreen />
          </OfficeAccessProvider>
        </QueryClientProvider>
      );
    }
    const view = render(officePage(12));
    await screen.findByRole("link", { name: "고객목록.xlsx" });
    const release = Promise.withResolvers<void>();
    server.use(
      http.get("/api/import-batches", async () => {
        await release.promise;
        return HttpResponse.json({ items: [], remainingThisMonth: 5 });
      }),
    );
    try {
      view.rerender(officePage(2));
      expect(screen.queryByRole("link", { name: "고객목록.xlsx" })).toBeNull();
      expect(screen.getByText("가져오기 이력을 불러오는 중입니다.")).not.toBeNull();
    } finally {
      await act(async () => release.resolve());
    }
    expect(await screen.findByText("아직 올린 파일이 없습니다.")).not.toBeNull();
  });

  it("화면을 떠나면 이전 업로드 요청을 중단한다", async () => {
    let release: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post("/api/import-batches", async () => {
        await pending;
        return HttpResponse.json(buildMockBatch({ batchId: 402 }).detail);
      }),
    );
    const abort = vi.spyOn(XMLHttpRequest.prototype, "abort");
    const user = userEvent.setup();
    const view = renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await choose(user, new File(["a"], "scope.csv"));
    try {
      await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
      await waitFor(() => expect(sentBodies).toHaveLength(1));
      view.unmount();
      expect(abort).toHaveBeenCalled();
    } finally {
      release();
    }
    expect(push).not.toHaveBeenCalled();
  });

  it("파일 전송에서 실패한 응답은 다시 보내기 전에 접수 이력을 확인하도록 안내한다", async () => {
    let release: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    let posts = 0;
    server.use(
      http.post("/api/import-batches", async () => {
        posts++;
        await pending;
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await choose(user, new File(["a"], "pending.xlsx"));
    const submit = screen.getByRole("button", { name: "올리고 매핑하러 가기" });
    try {
      await user.click(submit);
      expect(await screen.findByRole("progressbar", { name: "파일 전송 진행률" })).not.toBeNull();
      expect(screen.getByLabelText(/파일 \(XLS/)).toHaveProperty("disabled", true);
      await user.click(submit);
      await waitFor(() => expect(posts).toBe(1));
    } finally {
      release();
    }
    expect(await screen.findByText(/다시 올리기 전에 아래 가져오기 이력을 확인/)).not.toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it.each([
    [400, "ENCRYPTED_FILE_REJECTED", "암호가 걸린 파일은 올릴 수 없습니다"],
    [
      413,
      "FILE_TOO_LARGE",
      "이 화면은 4MB 이하 파일만 올릴 수 있습니다. 더 큰 파일은 줄을 나누어 여러 파일로 저장해 올리거나, 원본을 보관하고 이전 지원을 요청해 주세요.",
    ],
    [
      400,
      "IMPORT_LIMIT_EXCEEDED",
      "시트당 자료 1만 행과 100열, 칸당 32,767자까지 가능합니다. 원본을 보관하고 이전 지원을 요청해 주세요",
    ],
    [400, "UNSUPPORTED_FILE_TYPE", "엑셀(XLS, XLSX) 또는 CSV 파일만 올릴 수 있습니다"],
  ])("서버가 %i %s로 거절하면 원인별 문구를 보여준다", async (status, code, text) => {
    server.use(http.post("/api/import-batches", () => errorResponse(status, code, "거절")));
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await choose(user, new File(["a"], "x.xlsx"));
    await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
    expect(await screen.findByText((content) => content.includes(text))).not.toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it("자료 종류가 거절되면(400 INVALID_REQUEST, targetType NOT_ALLOWED) 원인 모를 실패가 아닌 안내를 보여준다", async () => {
    // 서버 ImportUploadService가 계약 등 업로드할 수 없는 종류에 돌려주는 응답 형태다.
    server.use(
      http.post("/api/import-batches", () =>
        mockErrors.validation([
          { field: "targetType", code: "NOT_ALLOWED", message: "허용되지 않는 값입니다." },
        ]),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await choose(user, new File(["a"], "x.xlsx"));
    await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
    expect(
      await screen.findByText((content) =>
        content.includes("이 종류의 자료는 자동으로 옮길 수 없습니다"),
      ),
    ).not.toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("계약 등록 화면에서 직접 입력");
    expect(screen.queryByText("파일을 올리지 못했습니다.")).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it("targetType과 무관한 입력 오류는 기존 대체 문구를 그대로 쓴다", async () => {
    server.use(
      http.post("/api/import-batches", () =>
        mockErrors.validation([{ field: "file", code: "REQUIRED", message: "필수 입력입니다." }]),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await choose(user, new File(["a"], "x.xlsx"));
    await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
    expect(await screen.findByText("파일을 올리지 못했습니다.")).not.toBeNull();
  });

  it("429를 받으면 기다리라는 안내를 보여준다", async () => {
    server.use(http.post("/api/import-batches", () => mockErrors.rateLimited(30)));
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await choose(user, new File(["a"], "x.xlsx"));
    await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
    expect(await screen.findByText(/30초 뒤에 다시 시도/)).not.toBeNull();
  });

  it.each([
    {
      condition: "게이트웨이 오류",
      respond: () => errorResponse(502, "INTERNAL_ERROR", "서버 오류"),
    },
    { condition: "본문 파싱 오류", respond: () => HttpResponse.text("unavailable response") },
    { condition: "응답 계약 오류", respond: () => HttpResponse.json({ batchId: "invalid" }) },
  ])("$condition 뒤에 저장된 접수를 이력에서 다시 읽는다", async ({ respond }) => {
    let posts = 0;
    server.use(
      http.post("/api/import-batches", () => {
        posts++;
        migrationState.batches.unshift(buildMockBatch({ batchId: 401, fileName: "먼저 저장.csv" }));
        return respond();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await choose(user, new File(["a"], "uncertain.csv"));
    await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
    expect(await screen.findByText(/다시 올리기 전에 아래 가져오기 이력을 확인/)).not.toBeNull();
    expect(await screen.findAllByRole("link", { name: "먼저 저장.csv" })).toHaveLength(1);
    expect(posts).toBe(1);
    expect(push).not.toHaveBeenCalled();
  });

  it("같은 반입 접수를 확인할 때 UUID를 재사용하고 새 파일 선택에는 새 키를 쓴다", async () => {
    const keys: string[] = [];
    const initialCount = migrationState.batches.length;
    const batch = buildMockBatch({ batchId: 402, fileName: "같은 자료.csv" });
    server.use(
      http.post("/api/import-batches", ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key") ?? "");
        if (keys.length === 1) {
          migrationState.batches.unshift(batch);
          return HttpResponse.error();
        }
        return HttpResponse.json(batch.detail);
      }),
    );
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await choose(user, new File(["a"], "같은 자료.csv"));
    await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
    await user.click(await screen.findByRole("button", { name: "같은 접수 결과 다시 확인" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/import/402"));
    expect(keys[0]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(keys[1]).toBe(keys[0]);
    expect(migrationState.batches).toHaveLength(initialCount + 1);

    await user.upload(screen.getByLabelText(/파일 \(XLS/), new File(["a"], "같은 자료.csv"));
    await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
    await waitFor(() => expect(keys).toHaveLength(3));
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("XLS·XLSX·CSV를 추가하고 개별 제거한 뒤 파일별 종류와 고유 키로 한 건씩만 접수한다", async () => {
    const user = userEvent.setup();
    const held = Promise.withResolvers<void>();
    const keys: string[] = [];
    const types: string[] = [];
    const append = vi.spyOn(FormData.prototype, "append");
    server.use(
      http.post("/api/import-batches", async ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key") ?? "");
        types.push(String(append.mock.calls.filter(([name]) => name === "targetType").at(-1)?.[1]));
        const index = keys.length;
        if (index === 1) await held.promise;
        return HttpResponse.json(buildMockBatch({ batchId: 500 + index }).detail, { status: 201 });
      }),
    );
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await choose(user, new File(["a"], "고객.xls"));
    await user.upload(screen.getByLabelText(/파일 \(XLS/), [
      new File(["b"], "제외.csv"),
      new File(["c"], "건물.xlsx"),
      new File(["d"], "추가.csv"),
    ]);
    await user.click(screen.getByRole("button", { name: "제외.csv 선택 해제" }));
    await user.selectOptions(screen.getByLabelText("2번째 파일 종류"), "매물");
    try {
      await user.dblClick(screen.getByRole("button", { name: "파일 순서대로 올리기" }));
      await waitFor(() => expect(keys).toHaveLength(1));
      expect(screen.getByLabelText(/파일 \(XLS/)).toHaveProperty("disabled", true);
    } finally {
      await act(async () => held.resolve());
    }
    expect(
      await screen.findByRole("link", { name: "추가.csv · 시트와 열 연결 확인" }),
    ).toHaveProperty("pathname", "/import/503");
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(3);
    expect(types).toEqual(["CUSTOMER", "PROPERTY", "CUSTOMER"]);
    expect(push).not.toHaveBeenCalled();
  });

  it("두 번째 응답을 잃으면 멈추고 같은 접수 키로 이어가며 첫 파일은 다시 전송하지 않는다", async () => {
    const user = userEvent.setup();
    const keys: string[] = [];
    server.use(
      http.post("/api/import-batches", ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key") ?? "");
        if (keys.length === 2) return HttpResponse.error();
        return HttpResponse.json(buildMockBatch({ batchId: 510 + keys.length }).detail, {
          status: 201,
        });
      }),
    );
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await user.selectOptions(await screen.findByLabelText("가져올 자료"), "고객");
    await user.upload(
      screen.getByLabelText(/파일 \(XLS/),
      ["가", "나", "다"].map((name) => new File(["x"], `${name}.csv`)),
    );
    await user.click(screen.getByRole("button", { name: "파일 순서대로 올리기" }));
    await screen.findByRole("link", { name: "가.csv · 시트와 열 연결 확인" });
    expect(keys).toHaveLength(2);
    expect(screen.getByText("접수 미확정")).not.toBeNull();
    expect(screen.getByLabelText("1번째 파일 종류")).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "같은 접수 결과 다시 확인" }));
    await screen.findByRole("link", { name: "다.csv · 시트와 열 연결 확인" });
    expect(keys).toHaveLength(4);
    expect(keys[1]).toBe(keys[2]);
    expect(new Set(keys).size).toBe(3);
    expect(push).not.toHaveBeenCalled();
  });

  it("한 개라도 빈 파일이면 첫 파일도 보내지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await choose(user, new File(["a"], "정상.csv"));
    await user.upload(screen.getByLabelText(/파일 \(XLS/), new File([], "빈파일.xlsx"));
    await user.click(screen.getByRole("button", { name: "파일 순서대로 올리기" }));
    expect(await screen.findByText(/빈파일.xlsx · 내용이 없는 파일입니다/)).not.toBeNull();
    expect(sentBodies).toHaveLength(0);
  });

  it("완료 상태라도 실패가 있으면 일부 실패와 실제 건수를 보여준다", async () => {
    const detail = buildMockBatch({ batchId: 530, status: "COMPLETED" }).detail;
    server.use(
      http.get("/api/import-batches", () =>
        HttpResponse.json({
          items: [
            {
              ...detail,
              eligibleForSupport: false,
              succeededCount: 9,
              failedCount: 1,
              skippedDuplicateCount: 2,
            },
          ],
          remainingThisMonth: 1,
        }),
      ),
    );
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    expect(await screen.findByText("일부 실패")).not.toBeNull();
    expect(screen.getByText("성공 9건 · 실패 1건 · 중복 제외 2건")).not.toBeNull();
    expect(screen.getByText("이번 달 직접 실행 1회 남음")).not.toBeNull();
  });

  it("직원이 파일을 선택한 뒤 권한을 회수하면 새 접수는 보내지 않는다", async () => {
    const user = userEvent.setup();
    let checks = 0;
    server.use(
      http.get("/api/import-permissions/me", () => {
        checks++;
        return HttpResponse.json({ allowed: false });
      }),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <OfficeAccessProvider
          value={{
            role: "AGENT",
            isReadOnly: false,
            canImport: true,
            context: accessContext({ role: "AGENT", officeId: 12, accessCondition: "ACTIVE" }),
          }}
        >
          <ImportUploadScreen />
        </OfficeAccessProvider>
      </QueryClientProvider>,
    );
    await choose(user, new File(["a"], "권한.csv"));
    await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
    expect(await screen.findByText(/권한을 다시 확인해 주세요/)).not.toBeNull();
    expect(checks).toBe(1);
    expect(sentBodies).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "직원 가져오기 권한" })).toBeNull();
  });

  it("대표가 승인된 직원만 골라 허용·회수하며 저장 후 다시 조회한다", async () => {
    let allowed = false;
    const changes: boolean[] = [];
    const officeMember = {
      membershipId: 19,
      userId: 73,
      displayName: "시험 직원",
      role: "AGENT",
      status: "APPROVED",
      officeId: 12,
      createdAt: null,
      updatedAt: null,
      version: 1,
    };
    server.use(
      http.get("/api/offices/current/memberships", () =>
        HttpResponse.json({
          page: 0,
          size: 25,
          totalElements: 3,
          items: [
            officeMember,
            { ...officeMember, membershipId: 20, officeId: 14 },
            { ...officeMember, membershipId: 22, status: "SUSPENDED" },
          ],
        }),
      ),
      http.get("/api/import-permissions/19", () => HttpResponse.json({ allowed })),
      http.put("/api/import-permissions/19", async ({ request }) => {
        const payload = (await request.json()) as { allowed: boolean };
        changes.push(payload.allowed);
        allowed = payload.allowed;
        return HttpResponse.json({ allowed });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "직원 가져오기 권한" }));
    const select = await screen.findByLabelText("권한을 확인할 직원");
    expect(screen.queryByRole("option", { name: /소속 번호 20|소속 번호 22/ })).toBeNull();
    expect(
      screen.getByText(/회수한 직원은 다시 허용할 때까지 자료를 가져올 수 없습니다/),
    ).not.toBeNull();
    expect(
      screen.getByText(/중개보조원은 대표가 한 명씩 허용해야 자료를 가져올 수 있습니다/),
    ).not.toBeNull();
    await user.selectOptions(select, "19");
    expect(await screen.findByText("가져오기 권한 · 허용 안 함")).not.toBeNull();
    await user.click(await screen.findByRole("button", { name: "가져오기 허용" }));
    await user.click(await screen.findByRole("button", { name: "허용" }));
    await screen.findByText("가져오기를 허용했습니다.");
    await user.click(screen.getByRole("button", { name: "가져오기 권한 회수" }));
    await user.click(await screen.findByRole("button", { name: "회수" }));
    await screen.findByText("가져오기 권한을 회수했습니다.");
    expect(changes).toEqual([true, false]);
  });

  describe("중개보조원 허용", () => {
    const LABEL = "박보조 · 중개보조원 · 소속 번호 3";
    const FACTS = [
      "고객과 매물 자료를 가져올 수 있습니다.",
      "계약 자료는 대표가 허용해도 가져올 수 없습니다.",
      "가져온 매물의 담당자는 대표가 됩니다.",
      "본인이 한 가져오기만 볼 수 있습니다.",
    ];

    async function pickDeputy(user: ReturnType<typeof userEvent.setup>) {
      renderOffice(<ImportUploadScreen />, { role: "OWNER" });
      await user.click(await screen.findByRole("button", { name: "직원 가져오기 권한" }));
      await user.selectOptions(await screen.findByLabelText("권한을 확인할 직원"), LABEL);
    }

    it("기본은 꺼짐이고, 할 수 있는 일과 없는 일을 확인한 뒤에만 한 명을 켠다", async () => {
      const user = userEvent.setup();
      await pickDeputy(user);
      expect(await screen.findByText("가져오기 권한 · 허용 안 함")).not.toBeNull();
      expect(screen.queryByRole("button", { name: /모두|전체/ })).toBeNull();
      await user.click(screen.getByRole("button", { name: "가져오기 허용" }));
      const dialog = await screen.findByRole("dialog");
      expect(
        within(dialog)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual(FACTS);
      await user.click(within(dialog).getByRole("button", { name: "취소" }));
      expect(migrationState.importGrants).toEqual({});

      await user.click(screen.getByRole("button", { name: "가져오기 허용" }));
      await user.click(await screen.findByRole("button", { name: "허용" }));
      expect(await screen.findByText("가져오기 권한 · 허용")).not.toBeNull();
      expect(migrationState.importGrants).toEqual({ 3: true });

      // 회수할 때에는 허용 안내를 다시 보이지 않는다.
      await user.click(screen.getByRole("button", { name: "가져오기 권한 회수" }));
      expect(within(await screen.findByRole("dialog")).queryByRole("listitem")).toBeNull();
    });

    it.each([
      ["저장된 뒤 응답만 끊기면", true, "가져오기 권한 · 허용"],
      ["저장되지 않고 끊기면", false, "가져오기 권한 · 허용 안 함"],
    ])("%s 다시 보내지 않고 지금 권한을 읽어 보여준다", async (_, isSaved, shown) => {
      let puts = 0;
      server.use(
        http.put("/api/import-permissions/3", () => {
          puts += 1;
          if (isSaved) migrationState.importGrants[3] = true;
          return HttpResponse.error();
        }),
      );
      const user = userEvent.setup();
      await pickDeputy(user);
      await user.click(await screen.findByRole("button", { name: "가져오기 허용" }));
      await user.click(await screen.findByRole("button", { name: "허용" }));
      expect(await screen.findByText(/권한 변경 결과가 미확정입니다/)).not.toBeNull();
      expect(await screen.findByText(shown)).not.toBeNull();
      expect(screen.queryByText("가져오기를 허용했습니다.")).toBeNull();
      expect(screen.queryByRole("button", { name: /^가져오기 (허용|권한 회수)$/ })).toBeNull();
      expect(puts).toBe(1);
      await user.click(screen.getByRole("button", { name: "현재 권한 확인" }));
      expect(
        await screen.findByRole("button", {
          name: isSaved ? "가져오기 권한 회수" : "가져오기 허용",
        }),
      ).not.toBeNull();
      expect(puts).toBe(1);
    });
  });

  it("대표가 바꾼 적이 없어도 서버가 허용으로 답하면 허용된 상태와 회수를 보여준다", async () => {
    server.use(
      http.get("/api/import-permissions/me", () => HttpResponse.json({ allowed: true })),
      http.get("/api/offices/current/memberships", () =>
        HttpResponse.json({
          page: 0,
          size: 25,
          totalElements: 1,
          items: [
            {
              membershipId: 19,
              userId: 73,
              displayName: "시험 직원",
              role: "AGENT",
              status: "APPROVED",
              officeId: 12,
              createdAt: null,
              updatedAt: null,
              version: 1,
            },
          ],
        }),
      ),
      http.get("/api/import-permissions/19", () => HttpResponse.json({ allowed: true })),
    );
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "직원 가져오기 권한" }));
    await user.selectOptions(await screen.findByLabelText("권한을 확인할 직원"), "19");
    expect(await screen.findByText("가져오기 권한 · 허용")).not.toBeNull();
    expect(screen.getByRole("button", { name: "가져오기 권한 회수" })).not.toBeNull();
  });

  it("직원 권한 기능이 없는 서버에서는 대표에게 권한 단추를 보이지 않는다", async () => {
    let checks = 0;
    server.use(
      http.get("/api/import-permissions/me", () => {
        checks++;
        return HttpResponse.json(
          { code: "RESOURCE_NOT_FOUND", message: "없는 주소", retryable: false },
          { status: 404 },
        );
      }),
    );
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await screen.findByRole("link", { name: "고객목록.xlsx" });
    await waitFor(() => expect(checks).toBe(1));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screen.queryByRole("button", { name: "직원 가져오기 권한" })).toBeNull();
  });

  it("응답이 다른 사무소의 이력을 포함하면 파일명을 노출하지 않는다", async () => {
    renderOffice(<ImportUploadScreen />, { role: "OWNER", context: { officeId: 14 } });
    expect(await screen.findByText("접근 권한이 없습니다")).not.toBeNull();
    expect(screen.queryByText("고객목록.xlsx")).toBeNull();
  });

  it("읽기 전용 상태에서는 올리기를 막는다", async () => {
    renderOffice(<ImportUploadScreen />, { role: "OWNER", isReadOnly: true });
    await screen.findByRole("link", { name: "고객목록.xlsx" });
    expect(screen.getByLabelText("가져올 자료")).toHaveProperty("disabled", true);
    expect(
      screen.getByRole("button", { name: "올리고 매핑하러 가기" }).getAttribute("aria-disabled"),
    ).toBe("true");
  });
});

describe("파일 준비 안내", () => {
  it("긴 설명은 접되 개인정보 책임과 중복 등록 등 필수 주의사항은 접지 않는다", async () => {
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await screen.findByText("가져오기 순서와 파일 준비");
    for (const text of [
      /개인정보를 올리고 처리하는 책임은 사무소에 있습니다/,
      /주민등록번호와 전체 계좌번호는 가리거나 빼고/,
      /현재는 자동으로 삭제되지 않습니다/,
      /같은 파일을 다시 가져오면 중복 등록될 수 있습니다/,
      /고객명 또는 매물명은 꼭 넣어 주세요/,
      /직접 실행할 때마다 1회씩/,
    ]) {
      expect(screen.getByText(text).closest("details")).toBeNull();
    }
    const folded = screen.getByText(/최대 50개 시트/).closest("details");
    expect(folded?.open).toBe(false);
    expect(screen.queryByText(/임장|이번 버전/)).toBeNull();
  });

  it("자료를 고르기 전에는 순서와 선택 안내만 보여 준다", async () => {
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    expect(await screen.findByText("가져오기 순서와 파일 준비")).not.toBeNull();
    expect(screen.getByText("결과 확인과 실패한 줄 고치기")).not.toBeNull();
    expect(
      screen.getByText(/계약은 가져오기 대상이 아니니 계약 시트는 올리지 마세요/),
    ).not.toBeNull();
    expect(
      screen.getByText(/집주인·세입자, 방문, 상담 기록을 따로 옮기는 기능은 없습니다/),
    ).not.toBeNull();
    expect(screen.getByText(/PDF, 사진, 수기 장부는 이 화면에서 읽지 못합니다/)).not.toBeNull();
    expect(screen.getByText(/전화번호 열은 엑셀에서 텍스트 서식으로 저장하면/)).not.toBeNull();
    expect(screen.getByText(/사라진 0은 자동으로 복원되지 않습니다/)).not.toBeNull();
    expect(screen.getByText(/숫자로 저장된 010 번호는 앞자리 0이 없어져/)).not.toBeNull();
    // 실패한 줄 파일에는 보조 3열이 붙어 있고, 열 한도(100개) 때문에 원래 열이 98개 이상이면 지워야 한다. 자동 제외·자동 처리는 약속하지 않는다.
    expect(screen.getByText(/최대 50개 시트.*1만 줄.*100열.*32,767자/)).not.toBeNull();
    const resubmitTip = screen.getByText(/실패한 줄 파일에는 맨 앞/);
    expect(resubmitTip.textContent).toBe(
      "실패한 줄 파일에는 맨 앞 '원본 행 번호'와 맨 끝 '실패 원인'·'고치는 방법' 열 3개가 더 붙어 있습니다. 한 번에 올릴 수 있는 열은 100개까지라서, 원래 자료의 열이 98개 이상이면 이 3열을 지우고 올려 주세요.",
    );
    expect(screen.getAllByText(/실패한 줄 파일에는 맨 앞/)).toHaveLength(1);
    expect(resubmitTip.textContent).not.toMatch(/자동/);
    expect(screen.getByText(/가져올 자료를 선택하면 필요한 열과 샘플 파일/)).not.toBeNull();
    expect(screen.queryByRole("link", { name: "샘플 파일 내려받기 (CSV)" })).toBeNull();
  });

  it("고객을 고르면 필수 열과 샘플 파일 링크를 보여 준다", async () => {
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await user.selectOptions(await screen.findByLabelText("가져올 자료"), "고객");
    const row = screen.getByRole("rowheader", { name: "고객번호" }).closest("tr") as HTMLElement;
    expect(row.textContent).toContain("선택");
    const nameRow = screen.getByRole("rowheader", { name: "고객명" }).closest("tr") as HTMLElement;
    expect(nameRow.textContent).toContain("필수");
    const link = screen.getByRole("link", { name: "샘플 파일 내려받기 (CSV)" });
    expect(link.getAttribute("download")).toBe("사이로_고객_이전_샘플.csv");
    const csv = decodeURIComponent((link.getAttribute("href") ?? "").split(",").slice(1).join(","));
    expect(csv.startsWith("﻿고객번호,고객명,연락처,이메일,메모")).toBe(true);
    expect(csv).toContain(",박마루,");
  });

  it("매물을 고르면 매물 열 구성으로 바뀐다", async () => {
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await user.selectOptions(await screen.findByLabelText("가져올 자료"), "매물");
    expect(screen.getByRole("rowheader", { name: "매물번호" })).not.toBeNull();
    expect(screen.queryByRole("rowheader", { name: "고객번호" })).toBeNull();
  });

  it("내용이 없는 파일은 올리기 전에 막는다", async () => {
    const user = userEvent.setup();
    renderOffice(<ImportUploadScreen />, { role: "OWNER" });
    await choose(user, new File([], "빈파일.csv", { type: "text/csv" }));
    await user.click(screen.getByRole("button", { name: "올리고 매핑하러 가기" }));
    expect(await screen.findByText(/내용이 없는 파일입니다/)).not.toBeNull();
    expect(push).not.toHaveBeenCalled();
  });
});

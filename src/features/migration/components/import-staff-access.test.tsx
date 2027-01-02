// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { mockErrors } from "@/mocks/error-responses";
import { MOCK_ACTIVE_CONTEXT, resetMockAuthState, setMockAuthContext } from "@/mocks/handlers/auth";
import { buildMockBatch, migrationState, resetMigrationState } from "@/mocks/handlers/migration";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import type { OfficeRole } from "@/shared/session/office-access-context";
import { ImportBatchScreen } from "./import-batch-screen";
import { ImportUploadScreen } from "./import-upload-screen";

const navigation = vi.hoisted(() => ({ pathname: "/import" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => navigation.pathname,
}));

const LOST = /가져오기 권한이 없어져 실행, 다시 처리, 결과 파일 받기를 멈췄습니다/;

let stopServer: () => void;
/** 가져오기 자료를 읽거나 바꾼 요청. */
let importRequests: string[] = [];

beforeAll(() => {
  stopServer = startMockServer();
  server.events.on("request:start", ({ request }) => {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/api/import-batches"))
      importRequests.push(`${request.method} ${pathname}`);
  });
});
beforeEach(() => {
  importRequests = [];
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockAuthState();
  resetMigrationState();
});
afterAll(() => stopServer());

function signIn(role: OfficeRole, allowed: boolean) {
  setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role, officeId: 12 });
  migrationState.callerRole = role;
  migrationState.callerImportAllowed = allowed;
}

function open(path: string) {
  navigation.pathname = path;
  const batchId = Number(path.split("/")[2]);
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <OfficeAccessShell activeKey="import">
        {path === "/home" ? (
          <p>홈 본문</p>
        ) : batchId ? (
          <ImportBatchScreen batchId={batchId} />
        ) : (
          <ImportUploadScreen />
        )}
      </OfficeAccessShell>
    </QueryClientProvider>,
  );
}

/** 요청한 직원이 올린, 실패한 줄이 있는 완료 파일. */
function addFinishedBatch(targetType = "CUSTOMER") {
  const batch = buildMockBatch({
    batchId: 350,
    targetType,
    fileName: "직원이 올린 파일.csv",
    status: "COMPLETED",
    counts: { total: 60, succeeded: 58, failed: 2, skippedDuplicate: 0, unprocessed: 0 },
    executedAt: "2026-11-09T10:30:00+09:00",
    version: 3,
  });
  batch.isStaffUpload = true;
  batch.failedRows = [8, 15];
  migrationState.batches.push(batch);
  return batch;
}

describe("역할과 권한에 따른 가져오기 입구", () => {
  it.each<[string, OfficeRole, boolean, boolean]>([
    ["대표", "OWNER", false, true],
    ["허용된 공인중개사", "AGENT", true, true],
    ["허용되지 않은 공인중개사", "AGENT", false, false],
    ["허용된 중개보조원", "DEPUTY", true, true],
    ["허용되지 않은 중개보조원", "DEPUTY", false, false],
  ])("%s의 메뉴와 화면", async (_, role, allowed, shown) => {
    signIn(role, allowed);
    open("/home");
    await screen.findByText("홈 본문");
    const menu = screen.getByRole("navigation", { name: "주요 메뉴" });
    const importLink = () =>
      within(menu)
        .queryAllByRole("link", { name: "데이터 관리" })
        .find((link) => link.getAttribute("href") === "/import");
    if (shown) await waitFor(() => expect(importLink()).toBeDefined());
    else {
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(importLink()).toBeUndefined();
    }
    cleanup();

    open("/import");
    if (shown) {
      expect(await screen.findByRole("heading", { name: "파일 올리기" })).not.toBeNull();
      const tabs = screen.getByRole("navigation", { name: "데이터 관리 탭" });
      expect(
        within(tabs)
          .getAllByRole("link")
          .map((link) => link.textContent),
      ).toEqual(role === "DEPUTY" ? ["가져오기"] : ["가져오기", "내보내기"]);
      // 계약 자료는 이 화면에서 고를 수 없다.
      expect(
        Array.from((screen.getByLabelText("가져올 자료") as HTMLSelectElement).options)
          .map((option) => option.value)
          .filter(Boolean),
      ).toEqual(["CUSTOMER", "PROPERTY"]);
    } else {
      expect(await screen.findByText("접근 권한이 없습니다")).not.toBeNull();
      expect(screen.queryByText(LOST)).toBeNull();
      expect(importRequests).toEqual([]);
    }
  });

  it.each(["/import", "/import/350"])(
    "허용되지 않은 중개보조원이 %s 주소로 들어와도 자료를 읽지 않고 막는다",
    async (path) => {
      addFinishedBatch();
      signIn("DEPUTY", false);
      const release = Promise.withResolvers<void>();
      server.use(
        http.get("/api/import-permissions/me", async () => {
          await release.promise;
          return HttpResponse.json({ allowed: false });
        }),
      );
      open(path);
      await screen.findByText("가져오기 권한을 확인하는 중입니다.");
      expect(importRequests).toEqual([]);
      release.resolve();
      expect(await screen.findByText("접근 권한이 없습니다")).not.toBeNull();
      expect(screen.queryByText("직원이 올린 파일.csv")).toBeNull();
      expect(importRequests).toEqual([]);
    },
  );

  it.each([404, 500])("권한 조회가 %i이면 중개보조원의 자료를 읽지 않는다", async (status) => {
    addFinishedBatch();
    signIn("DEPUTY", true);
    server.use(http.get("/api/import-permissions/me", () => HttpResponse.json({}, { status })));
    open("/import/350");
    expect(
      await screen.findByText(status === 404 ? "접근 권한이 없습니다" : "문제가 발생했습니다"),
    ).not.toBeNull();
    expect(importRequests).toEqual([]);
  });

  it("허용된 중개보조원은 본인이 올린 파일만 보고, 열 수 없는 고객 화면 링크는 보지 않는다", async () => {
    addFinishedBatch();
    signIn("DEPUTY", true);
    open("/import");
    expect(await screen.findByRole("link", { name: "직원이 올린 파일.csv" })).not.toBeNull();
    expect(screen.queryByRole("link", { name: "고객목록.xlsx" })).toBeNull();
    expect(screen.queryByRole("button", { name: "직원 가져오기 권한" })).toBeNull();
    cleanup();

    open("/import/350");
    await screen.findByRole("button", { name: "실패한 줄만 다시 처리" });
    await userEvent.setup().click(screen.getByRole("tab", { name: "성공 58건" }));
    await screen.findByRole("list", { name: "성공한 줄" });
    expect(screen.queryByRole("link", { name: "고객 보기" })).toBeNull();
    expect(screen.queryByRole("link", { name: "고객 목록 보기" })).toBeNull();
  });
});

describe("쓰는 도중 권한을 잃었을 때", () => {
  const actions = [
    ["실패한 줄만 다시 처리", "post", "/api/import-batches/350/retry-failed"],
    ["실패한 줄 내려받기 (CSV)", "get", "/api/import-batches/350/failed-rows.csv"],
  ] as const;

  it.each(actions)("%s가 거절되면 모든 작업을 멈추고 이유를 알린다", async (name, method, url) => {
    addFinishedBatch();
    signIn("DEPUTY", true);
    server.use(
      http[method](url, () => {
        migrationState.callerImportAllowed = false;
        return mockErrors.forbidden();
      }),
    );
    const user = userEvent.setup();
    open("/import/350");
    const button = await screen.findByRole("button", { name });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    await user.click(button);
    expect(await screen.findByText(LOST)).not.toBeNull();
    for (const [other] of actions) expect(screen.queryByRole("button", { name: other })).toBeNull();
    const sent = importRequests.length;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(importRequests).toHaveLength(sent);
  });

  it("실행이 거절되면 멈추고, 공인중개사도 같은 이유를 본다", async () => {
    const batch = addFinishedBatch();
    Object.assign(batch.detail, { status: "MAPPING", counts: null });
    batch.mappingSaved = true;
    signIn("AGENT", true);
    server.use(
      http.post("/api/import-batches/350/execute", () => {
        migrationState.callerImportAllowed = false;
        return mockErrors.forbidden();
      }),
    );
    const user = userEvent.setup();
    open("/import/350");
    const execute = await screen.findByRole("button", { name: "가져오기 실행" });
    await waitFor(() => expect(execute.getAttribute("aria-disabled")).not.toBe("true"));
    await waitFor(() => expect(execute).toHaveProperty("disabled", false));
    await user.click(execute);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /실행/ }));
    expect(await screen.findByText(LOST)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "가져오기 실행" })).toBeNull();
  });

  it("권한을 다시 읽는 동안에는 화면을 멈추고, 아직 허용이면 거절된 이유와 함께 되돌린다", async () => {
    addFinishedBatch();
    signIn("DEPUTY", true);
    const release = Promise.withResolvers<void>();
    let isHeld = false;
    server.use(
      http.get("/api/import-permissions/me", async () => {
        if (isHeld) await release.promise;
        return HttpResponse.json({ allowed: true });
      }),
      http.post("/api/import-batches/350/retry-failed", () => {
        isHeld = true;
        return mockErrors.forbidden();
      }),
    );
    const user = userEvent.setup();
    open("/import/350");
    const retry = await screen.findByRole("button", { name: "실패한 줄만 다시 처리" });
    await waitFor(() => expect(retry).toHaveProperty("disabled", false));
    await user.click(retry);
    expect(await screen.findByText(/가져오기 권한을 다시 확인하고 있습니다/)).not.toBeNull();
    // 숨긴 화면의 단추는 보조 기기와 키보드로도 찾을 수 없다.
    for (const [name] of actions) expect(screen.queryByRole("button", { name })).toBeNull();
    release.resolve();
    expect(await screen.findByRole("button", { name: "실패한 줄만 다시 처리" })).not.toBeNull();
    expect(screen.queryByText(LOST)).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("권한");
    expect(importRequests.filter((item) => item.startsWith("POST"))).toHaveLength(1);
  });

  it("다시 읽지 못하면 권한이 확인될 때까지 멈춘 채로 둔다", async () => {
    addFinishedBatch();
    signIn("DEPUTY", true);
    let isDown = false;
    server.use(
      http.get("/api/import-permissions/me", () =>
        isDown ? HttpResponse.error() : HttpResponse.json({ allowed: true }),
      ),
      http.post("/api/import-batches/350/retry-failed", () => {
        isDown = true;
        return mockErrors.forbidden();
      }),
    );
    const user = userEvent.setup();
    open("/import/350");
    const retry = await screen.findByRole("button", { name: "실패한 줄만 다시 처리" });
    await waitFor(() => expect(retry).toHaveProperty("disabled", false));
    await user.click(retry);
    expect(await screen.findByText(/가져오기 권한을 확인하지 못했습니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "실패한 줄만 다시 처리" })).toBeNull();
    isDown = false;
    await user.click(screen.getByRole("button", { name: "다시 확인" }));
    expect(await screen.findByRole("button", { name: "실패한 줄만 다시 처리" })).not.toBeNull();
  });
});

describe("직원의 가져온 매물 활성 등록", () => {
  const activation = {
    defaultManagingMembershipId: 1,
    page: 0,
    size: 25,
    totalElements: 1,
    hasNext: false,
    draftCount: 1,
    activeCount: 0,
    items: [
      {
        propertyId: 11,
        name: "모의 상가",
        address: "가상길 1",
        managingMembershipId: null,
        version: 4,
        registrationStage: "DRAFT",
        reason: "READY",
      },
    ],
  };
  const PATH = "/api/import-batches/350/property-activation";

  function serveBulkJobs(answer: () => Response) {
    const calls: string[] = [];
    server.use(
      http.get("/api/bulk-jobs", ({ request }) => {
        calls.push(request.url);
        return answer();
      }),
      http.get(PATH, () => HttpResponse.json(activation)),
    );
    return calls;
  }

  it.each<OfficeRole>(["AGENT", "DEPUTY"])(
    "일괄 작업 조회가 200이면 허용된 직원(%s)에게도 보인다",
    async (role) => {
      addFinishedBatch("PROPERTY");
      signIn(role, true);
      serveBulkJobs(() => HttpResponse.json({ items: [], page: 0, size: 1, hasNext: false }));
      const bodies: unknown[] = [];
      server.use(
        http.post(PATH, async ({ request }) => {
          bodies.push(await request.json());
          return HttpResponse.json({
            confirmed: false,
            items: [{ propertyId: 11, status: "READY", version: 4 }],
          });
        }),
      );
      const user = userEvent.setup();
      open("/import/350");
      await user.click(await screen.findByRole("checkbox", { name: "모의 상가" }));
      // 중개보조원이 가져온 매물은 대표가 담당하므로 담당자를 고르게 하지 않는다.
      const manager = screen.queryByLabelText("담당자가 없는 매물에 지정할 담당자");
      expect(manager === null).toBe(role === "DEPUTY");
      if (manager) {
        const picked = await within(manager).findByRole<HTMLOptionElement>("option", {
          name: /\(기본\)$/,
        });
        expect(picked.value).toBe("1");
        expect(picked.textContent).not.toContain("· 대표");
      }
      expect(screen.queryByRole("link", { name: "매물 상세" }) === null).toBe(role === "DEPUTY");
      await user.click(screen.getByRole("button", { name: "선택한 매물 미리보기" }));
      await screen.findByRole("button", { name: "확인한 1건 활성 등록" });
      expect(bodies).toEqual([
        { confirm: false, items: [{ propertyId: 11, version: 4, managingMembershipId: 1 }] },
      ]);
    },
  );

  it("200이면 본문 모양과 관계없이 허용된 직원에게 보인다", async () => {
    addFinishedBatch("PROPERTY");
    signIn("AGENT", true);
    serveBulkJobs(() => HttpResponse.json({}));
    open("/import/350");
    expect(await screen.findByRole("checkbox", { name: "모의 상가" })).not.toBeNull();
  });

  it.each<[string, () => Response]>([
    ["404", () => mockErrors.notFound()],
    ["401", () => HttpResponse.json({}, { status: 401 })],
    ["403", () => mockErrors.forbidden()],
    ["500", () => HttpResponse.json({}, { status: 500 })],
    ["연결 실패", () => HttpResponse.error()],
  ])("일괄 작업 조회가 %s이면 직원에게 숨기고 매물을 묻지 않는다", async (_, answer) => {
    addFinishedBatch("PROPERTY");
    signIn("AGENT", true);
    const calls = serveBulkJobs(answer);
    open("/import/350");
    await screen.findByRole("button", { name: "실패한 줄만 다시 처리" });
    await waitFor(() => expect(calls).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText("가져온 매물 등록 상태")).toBeNull();
    expect(importRequests).not.toContain(`GET ${PATH}`);
  });

  it("대표 화면은 일괄 작업을 묻지 않고 지금처럼 보인다", async () => {
    addFinishedBatch("PROPERTY");
    signIn("OWNER", false);
    const calls = serveBulkJobs(() => HttpResponse.json({}, { status: 500 }));
    open("/import/350");
    expect(await screen.findByRole("checkbox", { name: "모의 상가" })).not.toBeNull();
    expect(calls).toEqual([]);
  });
});

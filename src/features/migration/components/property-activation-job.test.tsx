// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { PropertyActivationJob } from "./property-activation-job";

const BASE = "/api/property-activations";
let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => stopServer());

const job = (overrides: Record<string, unknown> = {}) => ({
  activationId: 501,
  kind: "ACTIVATE",
  status: "COMPLETED",
  stopReason: null,
  scope: "IMPORT_SESSION",
  sessionId: 31,
  batchId: null,
  files: 2,
  finishedFiles: 2,
  waitingFiles: 0,
  addedFiles: 0,
  total: 1500,
  processed: 1500,
  succeeded: 1400,
  unchanged: 0,
  failed: 100,
  reasons: [{ reason: "ADDRESS_REQUIRED", count: 100 }],
  cancellable: false,
  undoable: false,
  waitingUntil: null,
  ...overrides,
});
const PREVIEW = {
  files: 2,
  waitingFiles: 0,
  total: 1540,
  ready: 1400,
  unassigned: 30,
  unresolvedManagers: 40,
  managerIssues: [{ reason: "MANAGER_NOT_FOUND", count: 40 }],
  reasons: [
    { reason: "READY", count: 1400 },
    { reason: "ADDRESS_REQUIRED", count: 100 },
    { reason: "MANAGER_UNRESOLVED", count: 40 },
  ],
  suggestedManager: { membershipId: 77, name: "가져온직원", basis: "IMPORTER" },
  activeActivationId: null,
};
let latest: ReturnType<typeof job> | undefined;
let previews: Record<string, unknown>[];
let starts: Record<string, unknown>[];

beforeEach(() => {
  latest = undefined;
  previews = [];
  starts = [];
  server.use(
    http.get(BASE, ({ request }) => {
      const { searchParams } = new URL(request.url);
      expect(searchParams.get("sessionId")).toBe("31");
      // 서버의 모든 목록은 25, 50, 100만 받고 그 밖의 크기에는 400을 준다.
      if (!["25", "50", "100"].includes(searchParams.get("size") ?? "25"))
        return errorResponse(400, "INVALID_REQUEST", "size는 25, 50, 100 중 하나여야 합니다.");
      return HttpResponse.json({
        items: latest ? [latest] : [],
        page: 0,
        size: 25,
        hasNext: false,
      });
    }),
    http.post(`${BASE}/preview`, async ({ request }) => {
      previews.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json(PREVIEW);
    }),
    http.post(BASE, async ({ request }) => {
      starts.push((await request.json()) as Record<string, unknown>);
      latest = job({
        status: "RUNNING",
        processed: 300,
        succeeded: 300,
        failed: 0,
        reasons: [],
        cancellable: true,
      });
      return HttpResponse.json(latest, { status: 201 });
    }),
  );
});

const open = (isLocked = false) =>
  renderOffice(<PropertyActivationJob scope={{ sessionId: 31 }} enabled isLocked={isLocked} />, {
    role: "OWNER",
  });
const SCOPE = { type: "IMPORT_SESSION", sessionId: 31 };

describe("가져온 매물 한 번에 활성 등록", () => {
  it("이 기능이 없는 서버에서는 아무것도 보이지 않는다", async () => {
    let asked = 0;
    server.use(
      http.get(BASE, () => {
        asked += 1;
        return mockErrors.notFound();
      }),
    );
    const { queryClient } = open();
    await waitFor(() => expect(asked).toBe(1));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.queryByText("가져온 매물 한 번에 활성 등록")).toBeNull();
  });

  it("누르기 전에 담당자 이름과 남는 이유를 보이고, 확인한 사람으로 한 번 시작한다", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "활성 등록할 매물 확인" }));
    expect(
      await screen.findByText(/1,540건 가운데 1,400건을 활성 등록할 수 있습니다/),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("list", { name: "임시저장으로 남는 매물" })).getByText(
        /주소가 없는 매물 100건/,
      ),
    ).toBeTruthy();
    const manager = screen.getByRole("combobox", { name: "담당자가 비어 있는 30건의 담당자" });
    expect((manager as HTMLSelectElement).selectedOptions[0]?.textContent).toBe("가져온직원");
    expect(screen.getByText(/다른 직원의 매물일 수 있어 저절로 넣지 않습니다/)).toBeTruthy();
    expect(previews).toEqual([{ scope: SCOPE }]);
    expect(starts).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "1,400건 활성 등록" }));
    expect(await screen.findByText(/1,500건 중 300건을 처리했습니다/)).toBeTruthy();
    // 찾지 못한 담당자는 고르지 않았으므로 보내지 않는다.
    expect(starts).toEqual([{ scope: SCOPE, managingMembershipId: 77, afterImport: true }]);
    expect(
      screen.queryByRole("button", { name: /활성 등록할 매물 확인|남은 매물 확인/ }),
    ).toBeNull();
  });

  it("진행 중인 작업이 있으면 새로 시작하는 단추 대신 진행과 멈추기를 보인다", async () => {
    latest = job({
      status: "WAITING",
      total: null,
      processed: 0,
      succeeded: 0,
      failed: 0,
      reasons: [],
      waitingFiles: 2,
      waitingUntil: "2027-01-08T09:00:00+09:00",
      cancellable: true,
    });
    let cancelled = 0;
    server.use(
      http.post(`${BASE}/501/cancel`, () => {
        cancelled += 1;
        latest = job({ status: "CANCELLED", processed: 0, succeeded: 0, failed: 0, reasons: [] });
        return HttpResponse.json(latest);
      }),
    );
    const user = userEvent.setup();
    open();
    expect(await screen.findByText("가져오기가 끝나기를 기다리고 있습니다.")).toBeTruthy();
    expect(screen.getByText(/2027-01-08 09:00까지 시작하지 않으면/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /매물 확인/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "남은 매물 멈추기" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "멈추기" }),
    );
    expect(await screen.findByText("활성 등록을 중간에 멈췄습니다.")).toBeTruthy();
    expect(cancelled).toBe(1);
  });

  it("끝난 작업은 이유별 매물을 펼쳐 보고, 나중에 더한 파일이 있으면 다시 등록하게 한다", async () => {
    latest = job({ addedFiles: 3 });
    const asked: string[] = [];
    server.use(
      http.get(`${BASE}/501/items`, ({ request }) => {
        const { searchParams } = new URL(request.url);
        asked.push(`${searchParams.get("reason")}:${searchParams.get("cursor") ?? ""}`);
        return HttpResponse.json(
          searchParams.get("cursor")
            ? { items: [{ propertyId: 2, name: "둘째 매물", result: "FAILED" }], nextCursor: null }
            : { items: [{ propertyId: 1, name: "첫 매물", result: "FAILED" }], nextCursor: "c2" },
        );
      }),
    );
    const user = userEvent.setup();
    open();
    expect(await screen.findByText("활성 등록을 마쳤습니다.")).toBeTruthy();
    expect(screen.getByText(/다루지 않은 매물 파일 3개가 묶음에 있습니다/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "다시 등록" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "활성 등록 되돌리기" })).toBeNull();
    expect(asked).toEqual([]);
    await user.click(screen.getByText(/주소가 없는 매물 100건/));
    expect(await screen.findByRole("link", { name: "첫 매물" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "더 보기" }));
    expect(await screen.findByRole("link", { name: "둘째 매물" })).toBeTruthy();
    expect(asked).toEqual(["ADDRESS_REQUIRED:", "ADDRESS_REQUIRED:c2"]);
  });

  it("되돌리기는 서버가 허락할 때만 보이고 확인을 받은 뒤 보낸다", async () => {
    latest = job({ undoable: true });
    server.use(
      http.post(`${BASE}/501/undo`, () => {
        latest = job({
          activationId: 502,
          kind: "UNDO",
          status: "COMPLETED",
          succeeded: 1390,
          failed: 10,
          reasons: [{ reason: "IN_USE", count: 10 }],
        });
        return HttpResponse.json(latest);
      }),
    );
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "활성 등록 되돌리기" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "되돌리기" }),
    );
    expect(await screen.findByText("되돌리기를 마쳤습니다.")).toBeTruthy();
    expect(screen.getByText(/방문·계약 등에 쓰고 있는 매물 10건/)).toBeTruthy();
  });

  it("시작 결과를 모르면 앞서 센 건수로 다시 시작하지 못하게 하고 매물 확인부터 다시 하게 한다", async () => {
    server.use(http.post(BASE, () => HttpResponse.error()));
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "활성 등록할 매물 확인" }));
    await user.click(await screen.findByRole("button", { name: "1,400건 활성 등록" }));
    expect(await screen.findByText(/시작했는지 확인하지 못했습니다/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "1,400건 활성 등록" })).toBeNull();
    expect(screen.getByRole("button", { name: "활성 등록할 매물 확인" })).toBeTruthy();
  });

  it("기다리는 파일이 있으면 지금 빈 담당자가 없어도 누구에게 들어가는지 보이고 그 사람으로 시작한다", async () => {
    server.use(
      http.post(`${BASE}/preview`, () =>
        HttpResponse.json({
          ...PREVIEW,
          waitingFiles: 2,
          unassigned: 0,
          unresolvedManagers: 0,
          managerIssues: [],
        }),
      ),
    );
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "활성 등록할 매물 확인" }));
    const manager = await screen.findByRole("combobox", {
      name: "기다리는 파일에서 담당자가 비어 있는 매물의 담당자",
    });
    expect((manager as HTMLSelectElement).selectedOptions[0]?.textContent).toBe("가져온직원");
    await user.click(screen.getByRole("button", { name: "1,400건 활성 등록" }));
    await waitFor(() =>
      expect(starts).toEqual([{ scope: SCOPE, managingMembershipId: 77, afterImport: true }]),
    );
  });

  it("이미 시작한 작업을 돌려받으면 방금 고른 담당자가 적용되지 않았다고 알린다", async () => {
    server.use(
      http.post(BASE, () => {
        latest = job({ status: "RUNNING", cancellable: true });
        return HttpResponse.json({ ...latest, alreadyRunning: true, managingMembershipId: 9 });
      }),
    );
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "활성 등록할 매물 확인" }));
    await user.click(await screen.findByRole("button", { name: "1,400건 활성 등록" }));
    expect(await screen.findByText(/방금 고른 담당자는 적용되지 않았습니다/)).toBeTruthy();
  });

  it("확인창을 연 사이 다른 작업으로 바뀌면 창을 닫고 그 작업을 멈추지 않는다", async () => {
    latest = job({ status: "RUNNING", cancellable: true });
    const cancelled: string[] = [];
    server.use(
      http.post(`${BASE}/:id/cancel`, ({ params }) => {
        cancelled.push(String(params.id));
        return HttpResponse.json(latest);
      }),
    );
    const user = userEvent.setup();
    const { queryClient } = open();
    await user.click(await screen.findByRole("button", { name: "남은 매물 멈추기" }));
    await screen.findByRole("dialog");
    latest = job({ activationId: 777, status: "RUNNING", cancellable: true });
    await queryClient.invalidateQueries({ queryKey: ["migration", "property-activation-jobs"] });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(cancelled).toEqual([]);
  });

  it("읽기만 할 수 있으면 상태만 보이고 시작하거나 멈출 수 없다", async () => {
    latest = job({ status: "STOPPED", stopReason: "OFFICE_WRITE_RESTRICTED", undoable: true });
    server.use(http.post(`${BASE}/preview`, () => errorResponse(403, "FORBIDDEN", "x")));
    open(true);
    expect(await screen.findByText(/사무소 자료를 읽기만 할 수 있어 멈췄습니다/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

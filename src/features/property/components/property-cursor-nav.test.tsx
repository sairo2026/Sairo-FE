// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { mockPropertyListItems, resetMockPropertyState } from "@/mocks/handlers/property";
import { server, startMockServer } from "@/mocks/server";
import { mockSliceResponse } from "@/mocks/slice-cursor";
import { renderOffice } from "@/shared/testing/office-render";
import { PropertyListScreen } from "./property-list-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/properties",
}));

let stopServer: () => void;
type SliceBody = { criteria: Record<string, unknown>; size: number } & {
  page?: number;
  cursor?: string;
  edge?: string;
};
let bodies: SliceBody[] = [];

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  bodies = [];
  server.use(
    http.post("/api/properties/count", () =>
      HttpResponse.json({ totalElements: 10_000, capped: true, cappedAt: 10_000 }),
    ),
  );
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockPropertyState();
});

afterAll(() => stopServer());

function manyRows(count: number) {
  const [template] = mockPropertyListItems();
  return Array.from({ length: count }, (_, index) => ({
    ...template,
    propertyId: 7000 + index,
    name: `매물${String(index + 1).padStart(2, "0")}번`,
  }));
}

function useSlice(rows = manyRows(60)) {
  server.use(
    http.post("/api/properties/slice", async ({ request }) => {
      const body = (await request.json()) as SliceBody;
      bodies.push(body);
      return mockSliceResponse(rows, body);
    }),
  );
}

async function renderList() {
  const user = userEvent.setup();
  renderOffice(<PropertyListScreen />, { role: "OWNER" });
  expect(await screen.findByText("10,000건 이상")).toBeTruthy();
  return user;
}

describe("매물 목록 cursor 이동", () => {
  it("끝으로 이동하면 정렬의 끝에서 쪽 크기만큼을 보여주고 이전으로 이어서 올라간다", async () => {
    useSlice();
    const user = await renderList();
    expect(await screen.findByRole("link", { name: /매물01번/ })).toBeTruthy();
    expect(bodies[0]).toEqual({ criteria: {}, size: 25, page: 0 });

    await user.click(screen.getByRole("button", { name: "끝으로" }));
    expect(await screen.findByRole("link", { name: /매물60번/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /매물36번/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /매물35번/ })).toBeNull();
    expect(bodies.at(-1)).toEqual({ criteria: {}, size: 25, edge: "LAST" });
    expect(screen.getByRole("button", { name: "끝 (현재 쪽)" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "이전" }));
    expect(await screen.findByRole("link", { name: /매물35번/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /매물11번/ })).toBeTruthy();
    expect(bodies.at(-1)?.cursor).toBeTruthy();
    expect(bodies.at(-1)?.page).toBeUndefined();
  });

  it("앞쪽 이동 뒤 다시 다음으로 가면 겹치거나 빠지는 항목이 없다", async () => {
    useSlice();
    const user = await renderList();
    await screen.findByRole("link", { name: /매물01번/ });
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await screen.findByRole("link", { name: /매물60번/ });
    await user.click(screen.getByRole("button", { name: "이전" }));
    await screen.findByRole("link", { name: /매물35번/ });
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(await screen.findByRole("link", { name: /매물60번/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /매물36번/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /매물35번/ })).toBeNull();
  });

  it("필터를 바꾸면 이전 cursor를 보내지 않고 처음 쪽부터 다시 본다", async () => {
    useSlice();
    const user = await renderList();
    await screen.findByRole("link", { name: /매물01번/ });
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await screen.findByRole("link", { name: /매물60번/ });
    await user.type(screen.getByRole("searchbox"), "매물");
    const before = bodies.length;
    await user.click(screen.getByRole("button", { name: "검색" }));
    await waitFor(() => expect(bodies.at(-1)?.criteria).toEqual({ keyword: "매물" }));
    // 필터를 바꾼 뒤의 모든 요청에서 옛 cursor·edge가 빠져 있다.
    expect(bodies.slice(before).every((body) => !body.cursor && !body.edge)).toBe(true);
    expect(bodies.at(-1)?.page).toBe(0);
    expect(await screen.findByRole("link", { name: /매물01번/ })).toBeTruthy();
  });

  it("이동한 쪽이 비면 처음 쪽으로 돌아가고 안내한다", async () => {
    server.use(
      http.post("/api/properties/slice", async ({ request }) => {
        const body = (await request.json()) as SliceBody;
        bodies.push(body);
        return body.edge
          ? HttpResponse.json({
              items: [],
              page: 0,
              size: 25,
              hasNext: false,
              nextCursor: null,
              prevCursor: null,
              hasPrevious: true,
            })
          : mockSliceResponse(manyRows(60), body);
      }),
    );
    const user = await renderList();
    await screen.findByRole("link", { name: /매물01번/ });
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    expect(await screen.findByText("목록이 바뀌어 처음 쪽으로 돌아갑니다.")).toBeTruthy();
    expect(await screen.findByRole("link", { name: /매물01번/ })).toBeTruthy();
    expect(bodies.filter((body) => body.edge === "LAST")).toHaveLength(1);
  });

  it("cursor 오류는 처음 쪽으로 돌아가고 안내한다", async () => {
    server.use(
      http.post("/api/properties/slice", async ({ request }) => {
        const body = (await request.json()) as SliceBody;
        bodies.push(body);
        if (body.cursor) {
          return mockErrors.validation([{ field: "cursor", message: "잘못됨" }]);
        }
        return mockSliceResponse(manyRows(60), body);
      }),
    );
    const user = await renderList();
    await screen.findByRole("link", { name: /매물01번/ });
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await screen.findByRole("link", { name: /매물60번/ });
    await user.click(screen.getByRole("button", { name: "이전" }));
    expect(await screen.findByText("목록이 바뀌어 처음 쪽으로 돌아갑니다.")).toBeTruthy();
    expect(await screen.findByRole("link", { name: /매물01번/ })).toBeTruthy();
  });

  it("edge 오류는 처음 쪽으로 돌아가지 않고 일반 오류로 보여준다", async () => {
    server.use(
      http.post("/api/properties/slice", async ({ request }) => {
        const body = (await request.json()) as SliceBody;
        return body.edge
          ? mockErrors.validation([{ field: "edge", message: "잘못됨" }])
          : mockSliceResponse(manyRows(60), body);
      }),
    );
    const user = await renderList();
    await screen.findByRole("link", { name: /매물01번/ });
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    expect(
      await screen.findByText(/매물 목록을 불러오지 못했습니다|입력값을 확인해 주세요/),
    ).toBeTruthy();
    expect(screen.queryByText("목록이 바뀌어 처음 쪽으로 돌아갑니다.")).toBeNull();
  });
});

/** 머리글 선택 상자 다음, 첫 행의 선택 상자 */
function firstRowCheckbox(): HTMLElement {
  const box = screen.getAllByRole("checkbox")[1];
  if (!box) throw new Error("행 선택 상자를 찾지 못했습니다.");
  return box;
}

describe("매물 목록 서버 되돌림", () => {
  it("끝에 있는 동안 서버가 되돌아가 cursor 필드 없는 응답이 오면 처음 쪽으로 돌아가고 안내한다", async () => {
    let legacy = false;
    server.use(
      http.post("/api/properties/slice", async ({ request }) => {
        const body = (await request.json()) as SliceBody;
        bodies.push(body);
        if (legacy) {
          return HttpResponse.json({
            items: manyRows(60).slice(0, 25),
            page: 0,
            size: 25,
            hasNext: true,
          });
        }
        return mockSliceResponse(manyRows(60), body);
      }),
    );
    const user = await renderList();
    await screen.findByRole("link", { name: /매물01번/ });
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await screen.findByRole("link", { name: /매물60번/ });
    legacy = true;
    await user.click(screen.getByRole("button", { name: "이전" }));
    expect(await screen.findByText("목록이 바뀌어 처음 쪽으로 돌아갑니다.")).toBeTruthy();
    expect(await screen.findByRole("link", { name: /매물01번/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "1쪽" })).toBeTruthy();
  });
});

describe("매물 목록 선택 상태와 구 서버", () => {
  it("끝으로·처음으로 이동하면 선택한 항목을 비운다", async () => {
    useSlice();
    const user = await renderList();
    await screen.findByRole("link", { name: /매물01번/ });
    await user.click(firstRowCheckbox());
    expect((firstRowCheckbox() as HTMLInputElement).checked).toBe(true);
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await screen.findByRole("link", { name: /매물60번/ });
    expect(screen.getAllByRole("checkbox").every((box) => !(box as HTMLInputElement).checked)).toBe(
      true,
    );
    await user.click(firstRowCheckbox());
    await user.click(screen.getByRole("button", { name: "처음" }));
    await screen.findByRole("link", { name: /매물01번/ });
    expect(screen.getAllByRole("checkbox").every((box) => !(box as HTMLInputElement).checked)).toBe(
      true,
    );
  });

  it("구 서버 응답(cursor 필드 없음)에는 끝으로 단추를 보이지 않는다", async () => {
    const rows = manyRows(60).slice(0, 25);
    server.use(
      http.post("/api/properties/slice", async ({ request }) => {
        bodies.push((await request.json()) as SliceBody);
        return HttpResponse.json({ items: rows, page: 0, size: 25, hasNext: true });
      }),
    );
    await renderList();
    await screen.findByRole("link", { name: /매물01번/ });
    expect(screen.queryByRole("button", { name: "끝으로" })).toBeNull();
  });
});

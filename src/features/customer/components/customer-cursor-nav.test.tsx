// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockCustomerState } from "@/mocks/handlers/customer";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { CustomerListScreen } from "./customer-list-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/customers",
}));

let stopServer: () => void;
type SliceBody = {
  criteria: Record<string, unknown>;
  size: number;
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
  // 모든 조건이 상한(1만 명)에 걸린 큰 사무소로 본다. 정확한 건수는 요청하지 않는다.
  server.use(
    http.post("/api/customers/count", () =>
      HttpResponse.json({ totalElements: 10_000, capped: true, cappedAt: 10_000 }),
    ),
  );
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockCustomerState();
});

afterAll(() => stopServer());

function row(id: number, name: string) {
  return {
    customerId: id,
    name,
    isCorporation: false,
    phone: "010-1234-5678",
    roles: ["BUYER"],
    deletedAt: null,
    updatedAt: "2026-12-01T09:00:00+09:00",
    officeId: 1,
    createdAt: "2026-12-01T09:00:00+09:00",
    version: 1,
  };
}

/** 요청 본문에 따라 응답을 정하는 slice 서버. 응답을 돌려주기 전에 본문을 기록한다. */
function useSlice(respond: (body: SliceBody) => Response | Record<string, unknown>) {
  server.use(
    http.post("/api/customers/slice", async ({ request }) => {
      const body = (await request.json()) as SliceBody;
      bodies.push(body);
      const result = respond(body);
      return result instanceof Response ? result : HttpResponse.json(result);
    }),
  );
}

const FIRST_PAGE = {
  items: [row(1, "첫쪽고객")],
  page: 0,
  size: 25,
  hasNext: true,
  nextCursor: "N1",
  prevCursor: null,
  hasPrevious: false,
};
const END_PAGE = {
  items: [row(9, "끝쪽고객")],
  page: 0,
  size: 25,
  hasNext: false,
  nextCursor: null,
  prevCursor: "P-END",
  hasPrevious: true,
};

async function renderList() {
  const user = userEvent.setup();
  renderOffice(<CustomerListScreen />, { role: "AGENT" });
  expect(await screen.findByText("10,000명 이상")).toBeTruthy();
  return user;
}

describe("고객 목록 cursor 이동", () => {
  it("첫 요청은 쪽 번호(page)만 보내고 cursor·edge는 보내지 않는다", async () => {
    useSlice(() => FIRST_PAGE);
    await renderList();
    await screen.findByText("첫쪽고객");
    expect(bodies[0]).toEqual({ criteria: {}, size: 25, page: 0 });
  });

  it("끝으로를 누르면 edge=LAST를 보내고 끝 표시와 처음·이전 단추를 보여준다", async () => {
    useSlice((body) => (body.edge === "LAST" ? END_PAGE : FIRST_PAGE));
    const user = await renderList();
    await screen.findByText("첫쪽고객");
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    expect(await screen.findByText("끝쪽고객")).toBeTruthy();
    expect(bodies.at(-1)).toEqual({ criteria: {}, size: 25, edge: "LAST" });
    expect(screen.getByRole("button", { name: "끝 (현재 쪽)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "처음" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "끝으로" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("끝에서 이전을 누르면 응답의 prevCursor를 해석 없이 그대로 보낸다", async () => {
    useSlice((body) => {
      if (body.edge === "LAST") return END_PAGE;
      if (body.cursor === "P-END") {
        return { ...FIRST_PAGE, items: [row(5, "앞쪽고객")], nextCursor: "N5", hasPrevious: true };
      }
      return FIRST_PAGE;
    });
    const user = await renderList();
    await screen.findByText("첫쪽고객");
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await screen.findByText("끝쪽고객");
    await user.click(screen.getByRole("button", { name: "이전" }));
    expect(await screen.findByText("앞쪽고객")).toBeTruthy();
    expect(bodies.at(-1)).toEqual({ criteria: {}, size: 25, cursor: "P-END" });
    expect(screen.getByRole("button", { name: "끝에서 1쪽 앞 (현재 쪽)" })).toBeTruthy();
  });

  it("처음을 누르면 cursor 없이 첫 쪽으로 돌아간다", async () => {
    useSlice((body) => (body.edge === "LAST" ? END_PAGE : FIRST_PAGE));
    const user = await renderList();
    await screen.findByText("첫쪽고객");
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await screen.findByText("끝쪽고객");
    const before = bodies.length;
    await user.click(screen.getByRole("button", { name: "처음" }));
    expect(await screen.findByText("첫쪽고객")).toBeTruthy();
    // 처음으로 돌아간 뒤 보낸 요청에는 cursor·edge가 하나도 없다.
    expect(bodies.slice(before).every((body) => !body.cursor && !body.edge)).toBe(true);
    // 첫 쪽은 이미 받아 둔 결과를 쓰므로 새 요청이 없을 수 있다. 어떤 경우에도 cursor·edge를 다시 보내지 않는다.
    expect(screen.queryByText("끝쪽고객")).toBeNull();
    expect(screen.queryByRole("button", { name: "처음" })).toBeNull();
    expect(screen.getByRole("button", { name: "1쪽" })).toBeTruthy();
  });

  it("검색어를 바꾸면 이전 cursor를 보내지 않고 처음 쪽부터 다시 본다", async () => {
    useSlice((body) => (body.edge === "LAST" ? END_PAGE : FIRST_PAGE));
    const user = await renderList();
    await screen.findByText("첫쪽고객");
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await screen.findByText("끝쪽고객");
    await user.type(screen.getByRole("searchbox", { name: "고객 검색" }), "김");
    const before = bodies.length;
    await user.click(screen.getByRole("button", { name: "검색" }));
    await waitFor(() => expect(bodies.at(-1)?.criteria).toEqual({ keyword: "김" }));
    expect(bodies.at(-1)).toEqual({ criteria: { keyword: "김" }, size: 25, page: 0 });
    // 검색어를 바꾼 뒤의 모든 요청에서 옛 cursor·edge가 빠져 있다.
    expect(bodies.slice(before).every((body) => !body.cursor && !body.edge)).toBe(true);
    expect(await screen.findByText("첫쪽고객")).toBeTruthy();
  });

  it("쪽 크기를 바꾸면 이전 cursor를 버리고 처음 쪽부터 다시 본다", async () => {
    useSlice((body) => (body.edge === "LAST" ? END_PAGE : FIRST_PAGE));
    const user = await renderList();
    await screen.findByText("첫쪽고객");
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await screen.findByText("끝쪽고객");
    const before = bodies.length;
    await user.selectOptions(screen.getByLabelText("페이지당"), "50");
    await waitFor(() => expect(bodies.at(-1)?.size).toBe(50));
    expect(bodies.slice(before).every((body) => !body.cursor && !body.edge)).toBe(true);
    expect(bodies.at(-1)).toEqual({ criteria: {}, size: 50, page: 0 });
  });

  it("정렬을 바꾸면 이전 cursor를 보내지 않고 처음 쪽부터 다시 본다", async () => {
    useSlice((body) => (body.edge === "LAST" ? END_PAGE : FIRST_PAGE));
    const user = await renderList();
    await screen.findByText("첫쪽고객");
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await screen.findByText("끝쪽고객");
    const before = bodies.length;
    await user.selectOptions(screen.getByLabelText("정렬"), "createdAt,asc");
    await waitFor(() => expect(bodies.length).toBeGreaterThan(before));
    expect(bodies.slice(before).every((body) => !body.cursor && !body.edge)).toBe(true);
    expect(bodies.at(-1)?.criteria).toHaveProperty("sort");
  });

  it("끝 표시 쪽을 다시 눌러도 이동하지 않는다", async () => {
    useSlice((body) => (body.edge === "LAST" ? END_PAGE : FIRST_PAGE));
    const user = await renderList();
    await screen.findByText("첫쪽고객");
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await screen.findByText("끝쪽고객");
    const before = bodies.length;
    await user.click(screen.getByRole("button", { name: "끝 (현재 쪽)" }));
    expect(bodies).toHaveLength(before);
    expect(screen.getByText("끝쪽고객")).toBeTruthy();
  });

  it("끝 표시 위치에는 쪽 번호가 없으므로 대략의 위치 안내를 보이지 않는다", async () => {
    useSlice((body) => (body.edge === "LAST" ? END_PAGE : FIRST_PAGE));
    const user = await renderList();
    await screen.findByText("첫쪽고객");
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await screen.findByText("끝쪽고객");
    expect(screen.queryByText(/쪽 번호는 대략의 위치/)).toBeNull();
  });

  it("끝으로 이동하면 총 건수와 함께 센 시점 안내도 숨기고, 처음으로 돌아오면 다시 보인다", async () => {
    useSlice((body) => (body.edge === "LAST" ? END_PAGE : FIRST_PAGE));
    server.use(
      http.post("/api/customers/count-jobs", () =>
        HttpResponse.json(
          {
            jobId: "job-1",
            status: "SUCCEEDED",
            totalElements: 12_345,
            countedAt: "2026-12-15T20:31:07+09:00",
            elapsedMs: 900,
          },
          { status: 202 },
        ),
      ),
    );
    const user = await renderList();
    await screen.findByText("첫쪽고객");
    await user.click(screen.getByRole("button", { name: "정확한 건수 보기" }));
    expect(await screen.findByText("총 12,345건")).toBeTruthy();
    expect(screen.getByText(/센 시점의 건수라/)).toBeTruthy();
    expect(screen.getByText(/최근에 센 결과라 20:31 기준 건수를/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await screen.findByText("끝쪽고객");
    expect(screen.queryByText(/^총 /)).toBeNull();
    expect(screen.queryByText(/센 시점의 건수라/)).toBeNull();
    expect(screen.queryByText("20:31 기준")).toBeNull();
    // 총 건수를 숨긴 상태에서는 건수를 가리키는 재사용 안내도 보이지 않는다(다시 세기 단추만 남는다).
    expect(screen.queryByText(/최근에 센 결과라/)).toBeNull();
    expect(screen.getByRole("button", { name: "정확한 건수 다시 세기" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "처음" }));
    expect(await screen.findByText("총 12,345건")).toBeTruthy();
    expect(screen.getByText(/센 시점의 건수라/)).toBeTruthy();
  });

  it("총 건수를 모르는 상태에서 2쪽 이후에 있으면 처음 단추로 첫 쪽에 돌아간다", async () => {
    useSlice((body) =>
      body.page === 1
        ? { ...FIRST_PAGE, page: 1, items: [row(2, "둘째쪽고객")], hasPrevious: true }
        : FIRST_PAGE,
    );
    const user = await renderList();
    await screen.findByText("첫쪽고객");
    expect(screen.queryByRole("button", { name: "처음" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "다음" }));
    await screen.findByText("둘째쪽고객");
    await user.click(screen.getByRole("button", { name: "처음" }));
    expect(await screen.findByText("첫쪽고객")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "처음" })).toBeNull();
  });

  it("1만 건 이후 cursor로 이동한 쪽에서는 쪽 번호가 대략의 위치라고 안내한다", async () => {
    // 쪽 크기 100건은 100쪽(시작 위치 9,900)까지 쪽 번호로, 101쪽(시작 위치 10,000)부터 cursor로 이동한다.
    useSlice((body) => {
      if (body.cursor) {
        return { ...FIRST_PAGE, items: [row(900, "깊은쪽고객")], nextCursor: "N-deep" };
      }
      const page = body.page ?? 0;
      return {
        ...FIRST_PAGE,
        page,
        size: 100,
        items: [row(page + 1, `${page + 1}번째쪽고객`)],
        nextCursor: `N${page}`,
        hasPrevious: page > 0,
      };
    });
    const user = userEvent.setup({ delay: null });
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    expect(await screen.findByText("10,000명 이상")).toBeTruthy();
    await screen.findByText("1번째쪽고객");
    await user.selectOptions(screen.getByLabelText("페이지당"), "100");
    await screen.findByText("1번째쪽고객");
    expect(screen.queryByText(/쪽 번호는 대략의 위치/)).toBeNull();
    for (let page = 1; page <= 99; page += 1) {
      await user.click(screen.getByRole("button", { name: "다음" }));
      await screen.findByText(`${page + 1}번째쪽고객`);
    }
    expect(screen.queryByText(/쪽 번호는 대략의 위치/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(await screen.findByText("깊은쪽고객")).toBeTruthy();
    expect(bodies.at(-1)).toEqual({ criteria: {}, size: 100, cursor: "N99" });
    expect(screen.getByText(/1만 건 이후의 쪽 번호는 대략의 위치/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "101쪽" })).toBeTruthy();
  }, 90_000);

  it("끝에 있는 동안 서버가 되돌아가 cursor 필드 없는 응답이 오면 처음 쪽으로 돌아가고 안내한다", async () => {
    let legacy = false;
    useSlice((body) => {
      if (legacy) return { items: [row(1, "구서버고객")], page: 0, size: 25, hasNext: true };
      return body.edge === "LAST" ? END_PAGE : FIRST_PAGE;
    });
    const user = await renderList();
    await screen.findByText("첫쪽고객");
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await screen.findByText("끝쪽고객");
    legacy = true;
    await user.click(screen.getByRole("button", { name: "이전" }));
    expect(await screen.findByText("목록이 바뀌어 처음 쪽으로 돌아갑니다.")).toBeTruthy();
    expect(await screen.findByText("첫쪽고객")).toBeTruthy();
    expect(screen.getByRole("button", { name: "1쪽" })).toBeTruthy();
  });

  it("서버를 되돌려 cursor 필드가 없는 응답이 오면 열려 있던 화면에서도 끝으로 단추가 사라진다", async () => {
    let legacy = false;
    useSlice(() =>
      legacy ? { items: [row(1, "구서버고객")], page: 0, size: 25, hasNext: true } : FIRST_PAGE,
    );
    const user = await renderList();
    await screen.findByText("첫쪽고객");
    expect(screen.getByRole("button", { name: "끝으로" })).toBeTruthy();
    legacy = true;
    await user.selectOptions(screen.getByLabelText("페이지당"), "50");
    await screen.findByText("구서버고객");
    expect(screen.queryByRole("button", { name: "끝으로" })).toBeNull();
  });

  it("구 서버 응답(cursor 필드 없음)에는 끝으로 단추를 보이지 않고 쪽 번호로만 이동한다", async () => {
    useSlice(() => ({ items: [row(1, "구서버고객")], page: 0, size: 25, hasNext: true }));
    const user = await renderList();
    await screen.findByText("구서버고객");
    expect(screen.queryByRole("button", { name: "끝으로" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "다음" }));
    await waitFor(() => expect(bodies.at(-1)).toEqual({ criteria: {}, size: 25, page: 1 }));
  });
});

describe("고객 목록 빈 쪽·오류 복귀", () => {
  it("끝 요청이 실패해도 처음 단추로 돌아갈 수 있다", async () => {
    useSlice((body) => (body.edge ? mockErrors.server() : FIRST_PAGE));
    const user = await renderList();
    await screen.findByText("첫쪽고객");
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await waitFor(() => expect(bodies.some((body) => body.edge === "LAST")).toBe(true));
    const first = await screen.findByRole("button", { name: "처음" });
    await user.click(first);
    expect(await screen.findByText("첫쪽고객")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "처음" })).toBeNull();
  });

  it("cursor 위치에서 빈 쪽이 오면 처음 쪽으로 돌아가고 안내한다", async () => {
    useSlice((body) => {
      if (body.edge === "LAST") return END_PAGE;
      if (body.cursor === "P-END") {
        return {
          items: [],
          page: 0,
          size: 25,
          hasNext: false,
          nextCursor: null,
          prevCursor: null,
          hasPrevious: true,
        };
      }
      return FIRST_PAGE;
    });
    const user = await renderList();
    await screen.findByText("첫쪽고객");
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await screen.findByText("끝쪽고객");
    await user.click(screen.getByRole("button", { name: "이전" }));
    expect(await screen.findByText("목록이 바뀌어 처음 쪽으로 돌아갑니다.")).toBeTruthy();
    expect(await screen.findByText("첫쪽고객")).toBeTruthy();
    expect(bodies.filter((body) => body.cursor === "P-END")).toHaveLength(1);
  });

  it("이동한 쪽이 비어 있으면 cursor 없는 요청으로 처음 쪽에 돌아가고 안내한다", async () => {
    useSlice((body) =>
      body.edge === "LAST"
        ? {
            items: [],
            page: 0,
            size: 25,
            hasNext: false,
            nextCursor: null,
            prevCursor: null,
            hasPrevious: true,
          }
        : FIRST_PAGE,
    );
    const user = await renderList();
    await screen.findByText("첫쪽고객");
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    expect(await screen.findByText("목록이 바뀌어 처음 쪽으로 돌아갑니다.")).toBeTruthy();
    expect(await screen.findByText("첫쪽고객")).toBeTruthy();
    // 돌아간 뒤에는 같은 끝 요청을 반복하지 않는다.
    expect(bodies.filter((body) => body.edge === "LAST")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "1쪽" })).toBeTruthy();
  });

  it("첫 쪽이 비어 있으면 안내 없이 일반 빈 목록을 보여준다", async () => {
    useSlice(() => ({
      items: [],
      page: 0,
      size: 25,
      hasNext: false,
      nextCursor: null,
      prevCursor: null,
      hasPrevious: false,
    }));
    await renderList();
    expect(await screen.findByText(/표시할 내용이 없습니다|등록된 고객이 없습니다/)).toBeTruthy();
    expect(screen.queryByText("목록이 바뀌어 처음 쪽으로 돌아갑니다.")).toBeNull();
    expect(bodies).toHaveLength(1);
  });

  it("cursor 오류(400, 필드 cursor)는 처음 쪽으로 돌아가고 안내한다", async () => {
    useSlice((body) => {
      if (body.edge === "LAST") return END_PAGE;
      if (body.cursor) return mockErrors.validation([{ field: "cursor", message: "잘못됨" }]);
      return FIRST_PAGE;
    });
    const user = await renderList();
    await screen.findByText("첫쪽고객");
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    await screen.findByText("끝쪽고객");
    await user.click(screen.getByRole("button", { name: "이전" }));
    expect(await screen.findByText("목록이 바뀌어 처음 쪽으로 돌아갑니다.")).toBeTruthy();
    expect(await screen.findByText("첫쪽고객")).toBeTruthy();
    // 거절된 cursor를 다시 보내지 않는다.
    expect(bodies.filter((body) => body.cursor === "P-END")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "1쪽" })).toBeTruthy();
  });

  it("edge 오류(400, 필드 edge)는 처음 쪽으로 돌아가지 않고 일반 오류로 보여준다", async () => {
    useSlice((body) =>
      body.edge ? mockErrors.validation([{ field: "edge", message: "잘못됨" }]) : FIRST_PAGE,
    );
    const user = await renderList();
    await screen.findByText("첫쪽고객");
    await user.click(screen.getByRole("button", { name: "끝으로" }));
    expect(
      await screen.findByText(/고객 목록을 불러오지 못했습니다|입력값을 확인해 주세요/),
    ).toBeTruthy();
    expect(screen.queryByText("목록이 바뀌어 처음 쪽으로 돌아갑니다.")).toBeNull();
    expect(bodies.filter((body) => body.edge)).not.toHaveLength(0);
    expect(bodies.at(-1)?.edge).toBe("LAST");
  });

  it("cursor 오류 외의 400(쪽 크기 오류 등)은 일반 오류로 보여준다", async () => {
    useSlice(() => mockErrors.validation([{ field: "size", message: "잘못됨" }]));
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    expect(
      await screen.findByText(/고객 목록을 불러오지 못했습니다|입력값을 확인해 주세요/),
    ).toBeTruthy();
    expect(screen.queryByText("목록이 바뀌어 처음 쪽으로 돌아갑니다.")).toBeNull();
  });
});

// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMockHomeOverview, setMockHomeOverview } from "@/mocks/handlers/home-overview";
import { buildMockTask, resetMockWorkState, setMockWorkState } from "@/mocks/handlers/work";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import { visitTestUrl } from "@/shared/testing/navigation-search";
import { renderOffice } from "@/shared/testing/office-render";
import { HomeScreen } from "./home-screen";
import { TaskListRoute } from "./task-list-route";

vi.mock("next/navigation", async () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/tasks",
  useSearchParams: (await import("@/shared/testing/navigation-search")).useTestSearchParams,
}));

const ON = { listFilters: true, taskImportance: true };
let stopServer: () => void;
let sent: Array<{ request: string; body: Record<string, unknown> }> = [];
const record = ({ request }: { request: Request }) => {
  if (request.method === "GET" || !request.url.includes("/api/tasks")) return;
  const path = `${request.method} ${new URL(request.url).pathname}`;
  void request
    .clone()
    .json()
    .then((body) => sent.push({ request: path, body: body as Record<string, unknown> }));
};
const bodies = (request: string) =>
  sent.filter((item) => item.request === request).map((item) => item.body);

beforeAll(() => {
  stopServer = startMockServer();
  server.events.on("request:start", record);
});
beforeEach(() => {
  sent = [];
  visitTestUrl("/tasks");
  server.use(
    http.get("/api/memberships/me", () =>
      HttpResponse.json({
        membershipId: 2,
        officeId: 12,
        officeName: "시험 사무소",
        role: "OWNER",
        status: "APPROVED",
        requestSource: "REQUEST",
        createdAt: "2026-11-10T09:00:00+09:00",
        updatedAt: "2026-11-10T09:00:00+09:00",
        version: 1,
      }),
    ),
  );
  setMockWorkState({
    tasks: [
      buildMockTask({ taskId: 1, title: "보통 업무", dueDate: "2026-12-01", importance: "NORMAL" }),
      buildMockTask({ taskId: 2, title: "급한 업무", dueDate: "2026-12-02", importance: "HIGH" }),
      buildMockTask({
        taskId: 3,
        title: "잔금 예정",
        dueDate: "2026-12-03",
        importance: "LOW",
        sourceType: "CONTRACT_BALANCE",
      }),
    ],
  });
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockWorkFeatures();
  resetMockWorkState();
  resetMockHomeOverview();
});
afterAll(() => {
  server.events.removeListener("request:start", record);
  stopServer();
});

async function openTask(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.click(await screen.findByRole("button", { name: `업무 ${title} 열기` }));
  return screen.findByRole("dialog");
}
async function openNew(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "+ 업무 만들기" }));
  const dialog = await screen.findByRole("dialog");
  await user.type(within(dialog).getByLabelText(/제목/), "새 업무");
  await waitFor(() =>
    expect((within(dialog).getByLabelText(/담당자/) as HTMLSelectElement).value).not.toBe(""),
  );
  return dialog;
}

describe("업무 중요도", () => {
  it("목록에는 보통이 아닌 중요도만 표시하고 중요도 높은 순으로 볼 수 있다", async () => {
    setMockWorkFeatures(ON);
    const user = userEvent.setup();
    renderOffice(<TaskListRoute />, { role: "OWNER" });
    const high = (await screen.findByText("중요도 높음")).closest("tr") as HTMLElement;
    expect(within(high).getByText("급한 업무")).not.toBeNull();
    expect(screen.queryByText("중요도 보통")).toBeNull();
    await user.click(await screen.findByRole("button", { name: "상세 조건 열기" }));
    const panel = await screen.findByRole("form", { name: "상세 조건" });
    await user.selectOptions(within(panel).getByLabelText("순서"), "importance,desc");
    await user.click(within(panel).getByRole("button", { name: "조건 적용" }));
    await waitFor(() =>
      expect(bodies("POST /api/tasks/slice").at(-1)).toMatchObject({
        sort: "importance,desc",
        cursor: null,
      }),
    );
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: /^업무 .* 열기$/ }).map((item) => item.ariaLabel),
      ).toEqual(["업무 급한 업무 열기", "업무 보통 업무 열기", "업무 잔금 예정 열기"]),
    );
  });

  it("중요도가 없는 서버에는 순서를 보내지 않고 고르는 칸도 보이지 않는다", async () => {
    setMockWorkFeatures({ listFilters: true, taskImportance: false });
    visitTestUrl("/tasks?sort=importance%2Cdesc");
    const user = userEvent.setup();
    renderOffice(<TaskListRoute />, { role: "OWNER" });
    expect((await screen.findByText(/^쓸 수 없는 조건은 빼고/)).textContent).toContain("순서");
    await user.click(await screen.findByRole("button", { name: "상세 조건 열기" }));
    expect(screen.queryByRole("option", { name: "중요도 높은 순" })).toBeNull();
    const dialog = await openNew(user);
    expect(within(dialog).queryByLabelText("중요도")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "업무 생성" }));
    await waitFor(() => expect(bodies("POST /api/tasks")).toHaveLength(1));
    expect(bodies("POST /api/tasks")[0]).not.toHaveProperty("importance");
    expect(bodies("POST /api/tasks/slice")).toEqual([]);
  });

  it("중요도 순서는 미완료에서만 쓰고, 상태를 바꾸면 순서만 빼고 알린다", async () => {
    setMockWorkFeatures(ON);
    visitTestUrl("/tasks?sort=importance%2Cdesc&source=MANUAL");
    const user = userEvent.setup();
    renderOffice(<TaskListRoute />, { role: "OWNER" });
    const slices = () => bodies("POST /api/tasks/slice") as { sort: string; criteria: object }[];
    await waitFor(() => expect(slices().at(-1)).toMatchObject({ sort: "importance,desc" }));
    for (const name of ["완료", "전체"]) {
      const sent = slices().length;
      await user.click(screen.getByRole("button", { name }));
      await waitFor(() => expect(slices().length).toBeGreaterThan(sent));
      expect(slices().at(-1)?.sort).toBe("dueDate,asc");
      expect(slices().at(-1)?.criteria).toEqual({
        sourceType: "MANUAL",
        ...(name === "완료" ? { status: "DONE" } : {}),
      });
      expect(screen.getByText(/^쓸 수 없는 조건은 빼고/).textContent).toContain(
        "중요도 높은 순은 미완료에서만",
      );
    }
    await user.click(screen.getByRole("button", { name: "상세 조건 1개 적용 중" }));
    expect(screen.queryByRole("option", { name: "중요도 높은 순" })).toBeNull();
    const isAllowed = slices().every(
      ({ sort, criteria }) =>
        sort !== "importance,desc" || ("status" in criteria && criteria.status === "TODO"),
    );
    expect(isAllowed).toBe(true);
  });

  it.each(["개인 업무", "배정 업무"])(
    "%s만 보면 중요도 순서만 빼고 알리며 고를 수도 없다",
    async (name) => {
      setMockWorkFeatures(ON);
      visitTestUrl("/tasks?sort=importance%2Cdesc&source=MANUAL");
      const user = userEvent.setup();
      renderOffice(<TaskListRoute />, { role: "OWNER" });
      const slices = () =>
        bodies("POST /api/tasks/slice") as { sort: string; criteria: { view?: string } }[];
      await waitFor(() => expect(slices().at(-1)).toMatchObject({ sort: "importance,desc" }));
      await user.click(screen.getByRole("button", { name: "공유 업무" }));
      await waitFor(() =>
        expect(slices().at(-1)).toMatchObject({
          sort: "importance,desc",
          criteria: { view: "SHARED" },
        }),
      );
      await user.click(screen.getByRole("button", { name }));
      await waitFor(() => expect(slices().at(-1)?.sort).toBe("dueDate,asc"));
      expect(slices().at(-1)?.criteria).toMatchObject({
        status: "TODO",
        sourceType: "MANUAL",
        view: name === "개인 업무" ? "PERSONAL" : "ASSIGNED",
      });
      expect(screen.getByText(/^쓸 수 없는 조건은 빼고/).textContent).toContain(
        "개인 업무나 배정 업무만 볼 때",
      );
      await user.click(screen.getByRole("button", { name: "상세 조건 1개 적용 중" }));
      expect(screen.queryByRole("option", { name: "중요도 높은 순" })).toBeNull();
      expect(
        slices().some(
          ({ sort, criteria }) =>
            sort === "importance,desc" && ["PERSONAL", "ASSIGNED"].includes(criteria.view ?? ""),
        ),
      ).toBe(false);
    },
  );

  it.each(["PERSONAL", "ASSIGNED"])(
    "주소에 %s 보기와 중요도 순서가 함께 있으면 처음부터 기본 순서로 보낸다",
    async (view) => {
      setMockWorkFeatures(ON);
      visitTestUrl(`/tasks?view=${view}&sort=importance%2Cdesc&source=MANUAL`);
      renderOffice(<TaskListRoute />, { role: "OWNER" });
      await waitFor(() => expect(bodies("POST /api/tasks/slice").length).toBeGreaterThan(0));
      expect(await screen.findByText(/^쓸 수 없는 조건은 빼고/)).not.toBeNull();
      for (const body of bodies("POST /api/tasks/slice")) {
        expect(body).toMatchObject({ sort: "dueDate,asc", criteria: { view } });
      }
    },
  );

  it("주소에 완료와 중요도 순서가 함께 있으면 순서를 보내지 않는다", async () => {
    setMockWorkFeatures(ON);
    visitTestUrl("/tasks?status=DONE&sort=importance%2Cdesc");
    renderOffice(<TaskListRoute />, { role: "OWNER" });
    expect((await screen.findByText(/^쓸 수 없는 조건은 빼고/)).textContent).toContain("순서");
    await screen.findByText(/업무가 없습니다/);
    expect(bodies("POST /api/tasks/slice")).toEqual([]);
  });

  it("새 업무에는 고른 중요도를 보낸다", async () => {
    setMockWorkFeatures(ON);
    const user = userEvent.setup();
    renderOffice(<TaskListRoute />, { role: "OWNER" });
    const dialog = await openNew(user);
    await user.selectOptions(await within(dialog).findByLabelText("중요도"), "HIGH");
    await user.click(within(dialog).getByRole("button", { name: "업무 생성" }));
    await waitFor(() =>
      expect(bodies("POST /api/tasks")[0]).toMatchObject({ title: "새 업무", importance: "HIGH" }),
    );
  });

  it("기존 업무는 바꿨을 때만 보내고, 자동 업무도 중요도를 바꿀 수 있다", async () => {
    setMockWorkFeatures(ON);
    const user = userEvent.setup();
    renderOffice(<TaskListRoute />, { role: "OWNER" });
    let dialog = await openTask(user, "급한 업무");
    expect(await within(dialog).findByLabelText("중요도")).toHaveProperty("value", "HIGH");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    await waitFor(() => expect(bodies("PATCH /api/tasks/2")).toHaveLength(1));
    expect(bodies("PATCH /api/tasks/2")[0]).not.toHaveProperty("importance");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    dialog = await openTask(user, "잔금 예정");
    await user.selectOptions(await within(dialog).findByLabelText("중요도"), "HIGH");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    await waitFor(() =>
      expect(bodies("PATCH /api/tasks/3")).toEqual([{ memo: null, importance: "HIGH" }]),
    );
  });
});

describe("홈의 다시 연락할 고객", () => {
  const recontact = {
    items: [
      {
        kind: "TASK",
        id: 1,
        date: "2026-12-01",
        title: "김수요 연락",
        subtitle: "김수요",
        status: "TODO",
        reason: "OVERDUE",
        importance: "HIGH",
      },
    ],
    hasMore: false,
  };

  it("따로 묶어 보이고 기한이 지난 업무에서는 같은 업무를 다시 보이지 않는다", async () => {
    setMockWorkFeatures({ homeOverview: true, taskImportance: true, homeRecontact: true });
    setMockHomeOverview({ recontact });
    renderOffice(<HomeScreen />, { role: "OWNER" });
    const card = await screen.findByRole("region", { name: "다시 연락할 고객" });
    expect(within(card).getByRole("button").textContent).toContain("중요도 높음");
    expect(within(card).getByRole("button").textContent).toContain("김수요");
    const overdue = screen.getByRole("region", { name: "기한이 지난 업무" });
    expect(within(overdue).queryByText("보통 업무")).toBeNull();
    expect(within(overdue).getByText("급한 업무")).not.toBeNull();
    expect(await screen.findByText(/중요도가 높은 업무, 기한이 지난 업무/)).not.toBeNull();
  });

  it("받은 지난 업무가 모두 다시 연락할 업무여도 더 있으면 없다고 하지 않는다", async () => {
    setMockWorkFeatures({ homeOverview: true, homeRecontact: true });
    setMockHomeOverview({ recontact, overdue: { items: recontact.items, hasMore: true } });
    renderOffice(<HomeScreen />, { role: "OWNER" });
    await screen.findByRole("region", { name: "다시 연락할 고객" });
    const overdue = screen.getByRole("region", { name: "기한이 지난 업무" });
    expect(overdue.textContent).not.toContain("없습니다");
    expect(
      within(overdue).getByText("여기에 먼저 보일 항목은 없지만 나머지가 더 있습니다."),
    ).not.toBeNull();
    expect(within(overdue).getByText("더 있음")).not.toBeNull();
    expect(within(overdue).getByRole("link", { name: "업무 목록에서 나머지 보기" })).not.toBeNull();
  });

  it("기능이 꺼졌으면 값이 와도 칸을 만들거나 지난 업무에서 빼지 않는다", async () => {
    setMockWorkFeatures({ homeOverview: true });
    setMockHomeOverview({ recontact });
    renderOffice(<HomeScreen />, { role: "OWNER" });
    const overdue = await screen.findByRole("region", { name: "기한이 지난 업무" });
    expect(within(overdue).getByText("보통 업무")).not.toBeNull();
    expect(overdue.textContent).not.toContain("중요도");
    expect(screen.queryByRole("region", { name: "다시 연락할 고객" })).toBeNull();
    expect(screen.queryByText(/중요도가 높은 업무/)).toBeNull();
  });
});

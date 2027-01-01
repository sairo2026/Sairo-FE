// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CustomerDetailScreen } from "@/features/customer/components/customer-detail-screen";
import { resetMockCustomerState } from "@/mocks/handlers/customer";
import { resetMockCustomerActivity } from "@/mocks/handlers/customer-activity";
import { resetMockHomeOverview, setMockHomeOverview } from "@/mocks/handlers/home-overview";
import { buildMockTask, resetMockWorkState, setMockWorkState } from "@/mocks/handlers/work";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import { WORK_FEATURES } from "@/shared/session/work-features";
import { visitTestUrl } from "@/shared/testing/navigation-search";
import { renderOffice } from "@/shared/testing/office-render";
import { HomeScreen } from "./home-screen";
import { TaskListRoute } from "./task-list-route";

vi.mock("next/navigation", async () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/tasks",
  useSearchParams: (await import("@/shared/testing/navigation-search")).useTestSearchParams,
}));

/** 첫 출시 서버가 켜는 기능. 연락 정보, 연락일, 다시 연락할 고객, 중요도는 함께 꺼진 채 나갈 수 있다. */
const RELEASED = [
  "calendarRange",
  "customerTimeline",
  "homeOverview",
  "viewPreferences",
  "listFilters",
  "taskDetail",
  "recommendationReasons",
  "propertyFieldSearch",
  "coverPhoto",
  "propertyBuildingName",
  "matchExclusion",
  "deletionEffects",
];

let stopServer: () => void;
let sent: Array<{ path: string; body: Record<string, unknown> }> = [];
const record = ({ request }: { request: Request }) => {
  const path = new URL(request.url).pathname;
  if (request.method !== "POST" || !/(consultations|tasks)$/.test(path)) return;
  void request
    .clone()
    .json()
    .then((body) => sent.push({ path, body: body as Record<string, unknown> }));
};

beforeAll(() => {
  stopServer = startMockServer();
  server.events.on("request:start", record);
});
beforeEach(() => {
  sent = [];
  visitTestUrl("/tasks");
  setMockWorkFeatures(
    Object.fromEntries(WORK_FEATURES.map((name) => [name, RELEASED.includes(name)])),
  );
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockWorkFeatures();
  resetMockWorkState();
  resetMockHomeOverview();
  resetMockCustomerState();
  resetMockCustomerActivity();
});
afterAll(() => {
  server.events.removeListener("request:start", record);
  stopServer();
});

describe("연락 정보와 중요도를 끈 첫 출시 서버", () => {
  it("고객 상세에서 상담과 다음 연락일을 새 항목 없이 저장한다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });

    await user.click(await screen.findByRole("tab", { name: "이력 모아보기" }));
    await user.click(await screen.findByRole("button", { name: "다음 연락일 정하기" }));
    let dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^연락할 날짜/), {
      target: { value: "2099-01-05" },
    });
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/담당자/) as HTMLSelectElement).value).not.toBe(""),
    );
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await screen.findByText(/다음 연락일을 업무로 저장했습니다/)).not.toBeNull();

    await user.click(screen.getByRole("tab", { name: "상담 이력" }));
    await user.click(await screen.findByRole("button", { name: "상담 등록" }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText(/^상담 방법/)).toBeNull();
    await user.type(within(dialog).getByLabelText("상담 내용"), "다시 통화했다.");
    await user.click(within(dialog).getByRole("button", { name: "등록" }));
    expect(await screen.findByText("상담 이력을 등록했습니다.")).not.toBeNull();

    expect(screen.queryByText("최근 상담일")).toBeNull();
    expect(screen.queryByRole("tab", { name: "문의" })).toBeNull();
    expect(sent.map((item) => item.path)).toEqual([
      "/api/tasks",
      "/api/customers/301/consultations",
    ]);
    for (const { body } of sent) {
      expect(Object.keys(body)).not.toContain("taskKind");
      expect(Object.keys(body)).not.toContain("importance");
      expect(Object.keys(body)).not.toContain("method");
    }
  });

  it("홈과 업무 목록에 중요도와 다시 연락할 고객을 보이지 않고 업무를 저장한다", async () => {
    setMockHomeOverview({});
    renderOffice(<HomeScreen />, { role: "OWNER" });
    expect(await screen.findByRole("region", { name: "기한이 지난 업무" })).not.toBeNull();
    expect(screen.queryByRole("region", { name: "다시 연락할 고객" })).toBeNull();
    expect(screen.queryByText(/중요도/)).toBeNull();
    cleanup();

    setMockWorkState({
      tasks: [buildMockTask({ taskId: 1, title: "급한 업무", importance: "HIGH" })],
    });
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
    const user = userEvent.setup();
    renderOffice(<TaskListRoute />, { role: "OWNER" });
    expect(await screen.findByRole("button", { name: "업무 급한 업무 열기" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "+ 업무 만들기" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/제목/), "새 업무");
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/담당자/) as HTMLSelectElement).value).not.toBe(""),
    );
    expect(within(dialog).queryByLabelText("중요도")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "업무 생성" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.body).toMatchObject({ title: "새 업무" });
    expect(Object.keys(sent[0]?.body ?? {})).not.toContain("importance");
    expect(Object.keys(sent[0]?.body ?? {})).not.toContain("taskKind");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText(/중요도/)).toBeNull();
  });
});

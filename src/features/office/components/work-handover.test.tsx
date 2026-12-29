// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getResponse, http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import { memberHandoverHandlers } from "@/mocks/handlers/member-handover";
import {
  getMockOfficeState,
  resetMockOfficeState,
  setMockOfficeState,
} from "@/mocks/handlers/office";
import {
  buildMockTask,
  getMockWorkState,
  resetMockWorkState,
  setMockWorkState,
} from "@/mocks/handlers/work";
import { server, startMockServer } from "@/mocks/server";
import { allApprovedMembershipsKey } from "@/shared/session/assignable-members";
import { renderOffice } from "@/shared/testing/office-render";
import { MemberDetailScreen } from "./member-detail-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/members/2",
}));

const HANDOVER_PATH = "/api/offices/current/memberships/:membershipId/work-handover";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockOfficeState();
  resetMockWorkState();
});

afterAll(() => stopServer());

async function chooseReceiver() {
  const user = userEvent.setup();
  const view = renderOffice(<MemberDetailScreen membershipId={2} />, { role: "OWNER" });
  const receiver = await screen.findByLabelText(/받을 사람/);
  await within(receiver).findByRole("option", { name: "김대표" });
  await waitFor(() => expect(receiver.matches(":disabled")).toBe(false));
  await user.selectOptions(receiver, "1");
  return { user, view };
}

/** 첫 요청은 서버가 인계를 마친 뒤 응답만 잃는다. 보낸 멱등 키를 돌려준다. */
function loseFirstResponse() {
  const keys: (string | null)[] = [];
  server.use(
    http.post(HANDOVER_PATH, async ({ request }) => {
      keys.push(request.headers.get("Idempotency-Key"));
      if (keys.length > 1) return undefined;
      await getResponse(memberHandoverHandlers, request.clone());
      return HttpResponse.error();
    }),
  );
  return keys;
}

function isDisabled(name: string): boolean {
  return screen.getByRole("button", { name }).matches(":disabled");
}

async function confirmHandover(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "업무 넘기기" }));
  await user.click(
    within(await screen.findByRole("dialog")).getByRole("button", { name: "넘기기" }),
  );
}

describe("퇴사·휴직 전 업무 인계", () => {
  it("건수를 확인하고 고른 종류만 넘긴 뒤 남은 계약과 방문을 알린다", async () => {
    const { user } = await chooseReceiver();
    expect(screen.queryByRole("option", { name: "이중개" })).toBeNull();
    expect(screen.queryByRole("option", { name: "박보조" })).toBeNull();
    await user.click(screen.getByLabelText("매물 7건"));
    await user.click(screen.getByRole("button", { name: "업무 넘기기" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(/진행 고객 4건, 업무 1건의 담당을 김대표님으로/),
    ).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "넘기기" }));
    expect(
      await screen.findByText(
        /김대표님에게 진행 고객 4건, 업무 1건을 넘겼습니다\. 계약 1건, 방문 3건은 넘기지 않았으며/,
      ),
    ).not.toBeNull();
    expect(getMockOfficeState().detail.assignedCounts).toMatchObject({
      customers: 0,
      properties: 7,
      tasks: 1,
    });
  });

  it("받을 사람을 고르지 않으면 확인 창을 열지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<MemberDetailScreen membershipId={2} />, { role: "OWNER" });
    const receiver = await screen.findByLabelText(/받을 사람/);
    await within(receiver).findByRole("option", { name: "김대표" });
    await waitFor(() => expect(receiver.matches(":disabled")).toBe(false));
    await user.click(screen.getByRole("button", { name: "업무 넘기기" }));
    expect(await screen.findByText("받을 사람을 골라 주세요.")).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("받을 수 있는 사람이 없으면 이유와 다음 순서를 알린다", async () => {
    setMockOfficeState({
      members: getMockOfficeState().members.filter((item) => item.membershipId !== 1),
    });
    renderOffice(<MemberDetailScreen membershipId={2} />, { role: "OWNER" });
    expect(await screen.findByText(/지금 업무를 받을 수 있는 구성원이 없습니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "업무 넘기기" })).toBeNull();
  });

  it("그사이 정지된 구성원이면 409를 알리고 최신 상태로 바꾼다", async () => {
    const { user } = await chooseReceiver();
    setMockOfficeState({ detail: { ...getMockOfficeState().detail, status: "SUSPENDED" } });
    await confirmHandover(user);
    expect(await screen.findByRole("button", { name: "정지 해제" })).not.toBeNull();
    expect(screen.getByText(/상태나 담당이 바뀌어 넘기지 못했습니다/)).not.toBeNull();
    expect(getMockOfficeState().detail.assignedCounts.customers).toBe(4);
  });

  it("처리된 뒤 응답을 잃으면 2단계를 잠그고, 같은 키로 확인하면 한 번만 넘기고 푼다", async () => {
    const keys = loseFirstResponse();
    const { user } = await chooseReceiver();
    await confirmHandover(user);
    expect(await screen.findByText(/넘어갔는지 확인하지 못했습니다/)).not.toBeNull();
    await waitFor(() => expect(isDisabled("접근 정지")).toBe(true));
    expect(isDisabled("내보내기")).toBe(true);
    await user.click(screen.getByRole("button", { name: "인계 결과 다시 확인" }));
    // 두 번 처리했다면 두 번째 결과는 0건이다.
    expect(
      await screen.findByText(/김대표님에게 진행 고객 4건, 매물 7건, 업무 1건을 넘겼습니다/),
    ).not.toBeNull();
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBeNull();
    expect(keys[0]).toBe(keys[1]);
    expect(
      getMockWorkState().tasks.map((task) => [task.assigneeMembershipId, task.version]),
    ).toEqual([[1, 2]]);
    await waitFor(() => expect(isDisabled("접근 정지")).toBe(false));
  });

  it("결과를 모르는 채 구성원 목록 조회까지 실패해도 다시 확인할 수 있다", async () => {
    const keys = loseFirstResponse();
    const { user, view } = await chooseReceiver();
    await confirmHandover(user);
    await screen.findByText(/넘어갔는지 확인하지 못했습니다/);
    server.use(
      http.get("/api/offices/current/memberships", () =>
        errorResponse(400, "INVALID_REQUEST", "입력값을 확인해 주세요."),
      ),
    );
    await view.queryClient.refetchQueries({ queryKey: allApprovedMembershipsKey });
    await user.click(await screen.findByRole("button", { name: "인계 결과 다시 확인" }));
    expect(await screen.findByText(/김대표님에게 .*을 넘겼습니다/)).not.toBeNull();
    expect(keys[0]).toBe(keys[1]);
  });

  it("다시 확인하다 권한 오류가 나도 2단계 잠금과 처음 키를 지킨다", async () => {
    const keys = loseFirstResponse();
    const { user } = await chooseReceiver();
    await confirmHandover(user);
    await screen.findByText(/넘어갔는지 확인하지 못했습니다/);
    server.use(
      http.post(
        HANDOVER_PATH,
        ({ request }) => {
          keys.push(request.headers.get("Idempotency-Key"));
          return errorResponse(403, "FORBIDDEN", "권한이 없습니다.");
        },
        { once: true },
      ),
    );
    const recheck = screen.getByRole("button", { name: "인계 결과 다시 확인" });
    await user.click(recheck);
    await waitFor(() => expect(keys).toHaveLength(2));
    await waitFor(() => expect(recheck.getAttribute("aria-busy")).toBeNull());
    expect(isDisabled("접근 정지")).toBe(true);
    await user.click(recheck);
    expect(await screen.findByText(/을 넘겼습니다/)).not.toBeNull();
    expect(new Set(keys).size).toBe(1);
  });

  it("자동 업무만 남으면 넘길 업무가 없다고 알린다", async () => {
    const { detail } = getMockOfficeState();
    setMockOfficeState({
      detail: {
        ...detail,
        assignedCounts: { ...detail.assignedCounts, customers: 0, properties: 0, tasks: 1 },
      },
    });
    setMockWorkState({
      tasks: [buildMockTask({ taskId: 1, title: "잔금 예정", sourceType: "CONTRACT_BALANCE" })],
    });
    renderOffice(<MemberDetailScreen membershipId={2} />, { role: "OWNER" });
    expect(
      await screen.findByText(/넘길 고객·매물·업무가 없습니다.*자동으로 만들어진 업무 1건/),
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: "업무 넘기기" })).toBeNull();
  });

  it("읽기 전용이거나 이미 정지된 구성원에게는 인계를 보이지 않는다", async () => {
    renderOffice(<MemberDetailScreen membershipId={2} />, { role: "OWNER", isReadOnly: true });
    expect(await screen.findByText("이중개")).not.toBeNull();
    expect(screen.queryByText("1단계. 업무 인계")).toBeNull();
    cleanup();
    setMockOfficeState({ detail: { ...getMockOfficeState().detail, status: "SUSPENDED" } });
    renderOffice(<MemberDetailScreen membershipId={2} />, { role: "OWNER" });
    expect(await screen.findByRole("button", { name: "정지 해제" })).not.toBeNull();
    expect(screen.queryByText("1단계. 업무 인계")).toBeNull();
  });
});

// @vitest-environment jsdom
import { onlineManager } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getResponse, http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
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
import { createQueryClient } from "@/shared/api/query-client";
import { allApprovedMembershipsKey } from "@/shared/session/assignable-members";
import {
  confirmSessionPrincipalInTab,
  forgetConfirmedSessionPrincipalInTab,
} from "@/shared/session/session-principal";
import {
  HANDOVER_KEY_TTL_MS,
  clearUnconfirmedHandovers,
  rememberUnconfirmedHandover,
} from "@/shared/session/unconfirmed-handover";
import { renderOffice } from "@/shared/testing/office-render";
import { MemberDetailScreen } from "./member-detail-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/members/2",
}));

const OWNER = { userId: 1, officeId: 12 };
const HANDOVER_PATH = "/api/offices/current/memberships/:membershipId/work-handover";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => confirmSessionPrincipalInTab("member", OWNER));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  onlineManager.setOnline(true);
  vi.restoreAllMocks();
  clearUnconfirmedHandovers();
  server.resetHandlers();
  resetMockOfficeState();
  resetMockWorkState();
});

afterAll(() => stopServer());

/** 오프라인이면 변경 요청을 붙잡아 두었다가 다시 연결될 때 보내는 클라이언트. 앱 기본값은 붙잡아 두지 않는다. */
function holdingClient() {
  const queryClient = createQueryClient();
  const defaults = queryClient.getDefaultOptions();
  queryClient.setDefaultOptions({
    ...defaults,
    mutations: { ...defaults.mutations, networkMode: "online" },
  });
  return queryClient;
}

async function chooseReceiver(queryClient?: QueryClient) {
  const user = userEvent.setup();
  const view = renderOffice(<MemberDetailScreen membershipId={2} />, {
    role: "OWNER",
    queryClient,
  });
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

/** 새로고침이나 화면 이동처럼 화면을 처음부터 다시 연다. */
async function reopen() {
  cleanup();
  renderOffice(<MemberDetailScreen membershipId={2} />, { role: "OWNER" });
  await screen.findByText("구성원 정보");
}

async function recheckButton() {
  const button = await screen.findByRole("button", { name: "인계 결과 다시 확인" });
  await waitFor(() => expect(button.getAttribute("aria-busy")).toBeNull());
  return button;
}

/** 남은 담당이 있어 다시 보내기 전에 묻는 창에서 진행한다. */
async function confirmRecheck(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await recheckButton());
  const dialog = await screen.findByRole("dialog", { name: "인계 결과를 다시 확인할까요?" });
  await user.click(within(dialog).getByRole("button", { name: "다시 확인하기" }));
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

  it.each([
    ["401", () => mockErrors.unauthenticated(), /같은 계정으로 다시 로그인한 뒤/],
    ["403", () => mockErrors.forbidden(), /대표 권한과 사무소 이용 상태를 확인한 뒤/],
    ["429", () => mockErrors.rateLimited(30), /30초 뒤에 ‘인계 결과 다시 확인’을/],
  ])(
    "다시 확인하다 %s 오류가 나면 할 일을 알리고 2단계 잠금과 처음 키를 지킨다",
    async (_status, respond, guidance) => {
      const keys = loseFirstResponse();
      const { user } = await chooseReceiver();
      await confirmHandover(user);
      await screen.findByText(/넘어갔는지 확인하지 못했습니다/);
      server.use(
        http.post(
          HANDOVER_PATH,
          ({ request }) => {
            keys.push(request.headers.get("Idempotency-Key"));
            return respond();
          },
          { once: true },
        ),
      );
      await user.click(await recheckButton());
      expect(await screen.findByText(guidance)).not.toBeNull();
      expect(isDisabled("접근 정지")).toBe(true);
      expect(isDisabled("내보내기")).toBe(true);
      await user.click(await recheckButton());
      expect(await screen.findByText(/을 넘겼습니다/)).not.toBeNull();
      expect(keys).toHaveLength(3);
      expect(new Set(keys).size).toBe(1);
    },
  );

  it("화면을 다시 열어도 잠금을 지키고 같은 키로 확인하며, 이름은 저장하지 않는다", async () => {
    const keys = loseFirstResponse();
    const { user } = await chooseReceiver();
    await confirmHandover(user);
    await screen.findByText(/넘어갔는지 확인하지 못했습니다/);
    const saved = JSON.stringify({ ...window.sessionStorage });
    expect(saved).toContain(String(keys[0]));
    expect(saved).not.toMatch(/김대표|이중개/);

    await reopen();
    expect(isDisabled("접근 정지")).toBe(true);
    expect(isDisabled("내보내기")).toBe(true);
    expect(screen.getByText(/넘어갔는지 확인하지 못했습니다/)).not.toBeNull();
    await user.click(await recheckButton());
    expect(
      await screen.findByText(/진행 고객 4건, 매물 7건, 업무 1건을 넘겼습니다/),
    ).not.toBeNull();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(window.sessionStorage.length).toBe(0);
    await waitFor(() => expect(isDisabled("접근 정지")).toBe(false));
  });

  it("응답을 기다리는 사이 화면을 다시 열어도 잠금을 지킨다", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sent = vi.fn();
    server.use(
      http.post(HANDOVER_PATH, async () => {
        sent();
        await held;
        return HttpResponse.error();
      }),
    );
    const { user } = await chooseReceiver();
    await confirmHandover(user);
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    await reopen();
    expect(isDisabled("접근 정지")).toBe(true);
    expect(await recheckButton()).not.toBeNull();
    release();
  });

  it("첫 요청이 서버에 닿지 않았으면, 그사이 늘어난 건수를 보이고 물은 뒤에만 넘긴다", async () => {
    const sent = vi.fn();
    server.use(
      http.post(HANDOVER_PATH, () => {
        sent();
        return sent.mock.calls.length === 1 ? HttpResponse.error() : undefined;
      }),
    );
    const { user } = await chooseReceiver();
    await confirmHandover(user);
    await screen.findByText(/넘어갔는지 확인하지 못했습니다/);
    getMockOfficeState().detail.assignedCounts.customers = 9;

    await user.click(await recheckButton());
    const dialog = await screen.findByRole("dialog", { name: "인계 결과를 다시 확인할까요?" });
    expect(dialog.textContent).toContain("진행 고객 9건, 매물 7건, 업무 1건");
    expect(dialog.textContent).toContain("김대표님으로 바꿉니다");
    await user.click(within(dialog).getByRole("button", { name: "취소" }));
    expect(sent).toHaveBeenCalledTimes(1);
    expect(isDisabled("접근 정지")).toBe(true);

    await confirmRecheck(user);
    expect(await screen.findByText(/김대표님에게 진행 고객 9건/)).not.toBeNull();
    expect(sent).toHaveBeenCalledTimes(2);
  });

  it("남은 담당이 없어 보류된 재확인도, 연결될 때 새 담당이 있으면 보내지 않고 묻는다", async () => {
    rememberUnconfirmedHandover(OWNER, 2, {
      request: { toMembershipId: 1, kinds: ["CUSTOMER"] },
      key: "handover-key",
      sentAt: new Date().getTime(),
    });
    const counts = getMockOfficeState().detail.assignedCounts;
    counts.customers = 0;
    const sent = vi.fn();
    server.use(
      http.post(HANDOVER_PATH, () => {
        sent();
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<MemberDetailScreen membershipId={2} />, {
      role: "OWNER",
      queryClient: holdingClient(),
    });
    const recheck = await recheckButton();
    act(() => onlineManager.setOnline(false));
    await user.click(recheck);
    await waitFor(() => expect(recheck.getAttribute("aria-busy")).toBe("true"));
    getMockOfficeState().detail.assignedCounts.customers = 3;
    act(() => onlineManager.setOnline(true));
    const dialog = await screen.findByRole("dialog", { name: "인계 결과를 다시 확인할까요?" });
    expect(dialog.textContent).toContain("진행 고객 3건");
    expect(sent).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "다시 확인하기" }));
    expect(await screen.findByText(/김대표님에게 진행 고객 3건/)).not.toBeNull();
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("지금 건수를 읽지 못하면 그 사실을 알리고 물은 뒤에만 다시 보낸다", async () => {
    rememberUnconfirmedHandover(OWNER, 2, {
      request: { toMembershipId: 1, kinds: ["CUSTOMER"] },
      key: "handover-key",
      sentAt: new Date().getTime(),
    });
    const sent = vi.fn();
    const user = userEvent.setup();
    await reopen();
    const recheck = await recheckButton();
    server.use(
      http.get("/api/memberships/:membershipId", () => mockErrors.forbidden()),
      http.post(HANDOVER_PATH, () => {
        sent();
        return undefined;
      }),
    );
    await user.click(recheck);
    const dialog = await screen.findByRole("dialog", { name: "인계 결과를 다시 확인할까요?" });
    expect(dialog.textContent).toContain("지금 맡은 건수를 읽지 못했습니다");
    expect(dialog.textContent).not.toMatch(/\d건/);
    expect(sent).not.toHaveBeenCalled();
  });

  it("다시 확인한 결과가 확실한 거절이면 기억을 지운다", async () => {
    rememberUnconfirmedHandover(OWNER, 2, {
      request: { toMembershipId: 1, kinds: ["CUSTOMER"] },
      key: "handover-key",
      sentAt: new Date().getTime(),
    });
    server.use(
      http.post(HANDOVER_PATH, () => errorResponse(409, "INVALID_TRANSITION", "상태가 바뀜")),
    );
    const user = userEvent.setup();
    await reopen();
    await confirmRecheck(user);
    expect(await screen.findByText(/상태나 담당이 바뀌어 넘기지 못했습니다/)).not.toBeNull();
    expect(window.sessionStorage.length).toBe(0);
    await waitFor(() => expect(isDisabled("접근 정지")).toBe(false));
  });

  it("계정을 확인하기 전에는 잠그고, 다른 계정이 남긴 인계는 보이지 않는다", async () => {
    rememberUnconfirmedHandover(OWNER, 2, {
      request: { toMembershipId: 1, kinds: ["CUSTOMER"] },
      key: "handover-key",
      sentAt: new Date().getTime(),
    });
    forgetConfirmedSessionPrincipalInTab("member");
    await reopen();
    expect(isDisabled("접근 정지")).toBe(true);
    expect(screen.getByRole("button", { name: "계정 다시 확인" })).not.toBeNull();
    act(() => confirmSessionPrincipalInTab("member", { userId: 2, officeId: 12 }));
    expect(isDisabled("접근 정지")).toBe(false);
    expect(screen.queryByRole("button", { name: "인계 결과 다시 확인" })).toBeNull();
  });

  it("저장소를 쓸 수 없으면 화면은 열리지만 인계를 보내지 않고 할 일을 알린다", async () => {
    // 저장소가 막힌 브라우저는 sessionStorage를 읽는 순간 오류를 낸다.
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("막힘", "SecurityError");
    });
    const sent = vi.fn();
    server.use(
      http.post(HANDOVER_PATH, () => {
        sent();
        return undefined;
      }),
    );
    const { user } = await chooseReceiver();
    await confirmHandover(user);
    expect(
      await screen.findByText(/데이터 저장을 허용하거나 다른 브라우저에서 다시 넘겨 주세요/),
    ).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent).not.toHaveBeenCalled();
    expect(getMockOfficeState().detail.assignedCounts.customers).toBe(4);
    expect(isDisabled("접근 정지")).toBe(false);
  });

  it("서버가 키를 보관하는 기간이 지나면 다시 보내지 않고 직접 확인하게 한다", async () => {
    rememberUnconfirmedHandover(OWNER, 2, {
      request: { toMembershipId: 1, kinds: ["CUSTOMER"] },
      key: "handover-key",
      sentAt: new Date().getTime() - HANDOVER_KEY_TTL_MS,
    });
    const sent = vi.fn();
    server.use(
      http.post(HANDOVER_PATH, () => {
        sent();
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    await reopen();
    expect(isDisabled("접근 정지")).toBe(true);
    await user.click(screen.getByRole("button", { name: "직접 확인했습니다" }));
    await waitFor(() => expect(isDisabled("접근 정지")).toBe(false));
    expect(sent).not.toHaveBeenCalled();
  });

  it("화면을 열어 둔 채 기간이 지나면 안내만 하고, 직접 확인했다고 눌러야 잠금을 푼다", async () => {
    const sentAt = new Date().getTime();
    rememberUnconfirmedHandover(OWNER, 2, {
      request: { toMembershipId: 1, kinds: ["CUSTOMER"] },
      key: "handover-key",
      sentAt,
    });
    const sent = vi.fn();
    server.use(
      http.post(HANDOVER_PATH, () => {
        sent();
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    await reopen();
    const recheck = await recheckButton();
    vi.useFakeTimers({ toFake: ["Date"], now: sentAt + HANDOVER_KEY_TTL_MS });
    // 빠르게 두 번 눌러도 안내에서 멈춘다.
    await user.dblClick(recheck);
    expect(screen.getByText(/자동으로 확인할 수 없습니다/)).not.toBeNull();
    expect(isDisabled("접근 정지")).toBe(true);
    await user.click(screen.getByRole("button", { name: "직접 확인했습니다" }));
    await waitFor(() => expect(isDisabled("접근 정지")).toBe(false));
    expect(sent).not.toHaveBeenCalled();
  });

  it("오프라인으로 보류된 재확인은 기간이 지난 뒤 연결되면 보내지 않고 직접 확인하게 한다", async () => {
    const sentAt = new Date().getTime();
    rememberUnconfirmedHandover(OWNER, 2, {
      request: { toMembershipId: 1, kinds: ["CUSTOMER"] },
      key: "handover-key",
      sentAt,
    });
    const sent = vi.fn();
    server.use(
      http.post(HANDOVER_PATH, () => {
        sent();
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<MemberDetailScreen membershipId={2} />, {
      role: "OWNER",
      queryClient: holdingClient(),
    });
    const recheck = await recheckButton();
    await user.click(recheck);
    const dialog = await screen.findByRole("dialog", { name: "인계 결과를 다시 확인할까요?" });
    act(() => onlineManager.setOnline(false));
    await user.click(within(dialog).getByRole("button", { name: "다시 확인하기" }));
    await waitFor(() => expect(recheck.getAttribute("aria-busy")).toBe("true"));
    vi.useFakeTimers({ toFake: ["Date"], now: sentAt + HANDOVER_KEY_TTL_MS });
    act(() => onlineManager.setOnline(true));
    expect(await screen.findByRole("button", { name: "직접 확인했습니다" })).not.toBeNull();
    expect(sent).not.toHaveBeenCalled();
    expect(isDisabled("접근 정지")).toBe(true);
  });

  it("오프라인으로 보류된 첫 인계도 기간이 지난 뒤에는 보내지 않는다", async () => {
    const sent = vi.fn();
    server.use(
      http.post(HANDOVER_PATH, () => {
        sent();
        return HttpResponse.error();
      }),
    );
    const { user } = await chooseReceiver(holdingClient());
    act(() => onlineManager.setOnline(false));
    await confirmHandover(user);
    await waitFor(() => expect(window.sessionStorage.length).toBe(1));
    vi.useFakeTimers({ toFake: ["Date"], now: new Date().getTime() + HANDOVER_KEY_TTL_MS });
    act(() => onlineManager.setOnline(true));
    expect(await screen.findByText(/시간이 오래 지나 업무를 넘기지 않았습니다/)).not.toBeNull();
    expect(sent).not.toHaveBeenCalled();
    expect(window.sessionStorage.length).toBe(0);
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

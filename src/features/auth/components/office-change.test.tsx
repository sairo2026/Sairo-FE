// @vitest-environment jsdom
import { QueryClientProvider, focusManager, useQuery } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext as AuthContextResponse } from "../api/auth-context.api";
import { ApiError } from "@/shared/api/client";
import { createQueryClient } from "@/shared/api/query-client";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { SESSION_CHANNEL_NAME } from "@/shared/session/session-broadcast";
import {
  consumeSessionChangeAnnounced,
  readConfirmedSessionPrincipal,
  readTabPrincipalEpoch,
  resetConfirmedSessionPrincipalsForTest,
} from "@/shared/session/session-principal";
import type * as AccountApi from "../api/account.api";
import type * as AuthContextApi from "../api/auth-context.api";
import { authContextQueryKey } from "../hooks/use-auth-context";
import { AuthEventsProvider } from "./auth-events-provider";
import { OfficeAccessGate } from "./office-access-gate";

const navigation = vi.hoisted(() => {
  const replace = vi.fn();
  return { replace, router: { replace }, pathname: "/home" };
});
const server = vi.hoisted(() => ({
  fetchMe: vi.fn(),
  fetchAuthContext: vi.fn(),
  fetchList: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => navigation.router,
  usePathname: () => navigation.pathname,
}));
vi.mock("../api/account.api", async (importOriginal) => ({
  ...(await importOriginal<typeof AccountApi>()),
  fetchMe: server.fetchMe,
}));
vi.mock("../api/auth-context.api", async (importOriginal) => ({
  ...(await importOriginal<typeof AuthContextApi>()),
  fetchAuthContext: server.fetchAuthContext,
}));

const FIRST = 10;
const SECOND = 20;
const channels: BroadcastChannel[] = [];
/** 화면이 그려질 때마다 그 순간의 사무소와 목록을 함께 남긴다. 잠깐 보였다가 사라진 것도 잡는다. */
const drawn: string[] = [];

function access(over: Partial<AuthContextResponse> = {}): AuthContextResponse {
  return {
    accessCondition: "ACTIVE",
    officeId: FIRST,
    role: "OWNER",
    reconsentRequired: false,
    ...over,
  };
}

const NO_OFFICE = access({ accessCondition: "REMOVED", officeId: null, role: null });

/** 실제 목록 화면처럼 조회 키에 사무소를 넣지 않는다. */
function ListScreen() {
  const { context } = useOfficeAccess();
  const list = useQuery({ queryKey: ["customer", "slice", {}], queryFn: server.fetchList });
  const [memo, setMemo] = useState("");
  const shown = (list.data as string | undefined) ?? "불러오는 중";
  drawn.push(`${context.officeId}:${shown}`);
  return (
    <>
      <p>사무소 {context.officeId}</p>
      <p>{shown}</p>
      <input aria-label="메모" value={memo} onChange={(event) => setMemo(event.target.value)} />
    </>
  );
}

/** 사용자가 직접 다른 화면으로 옮긴 것처럼 주소를 바꾼다. */
let moveTo: (pathname: string) => void;

function renderOffice() {
  const queryClient = createQueryClient();
  const tree = () => (
    <QueryClientProvider client={queryClient}>
      <AuthEventsProvider>
        <OfficeAccessGate>
          <ListScreen />
        </OfficeAccessGate>
      </AuthEventsProvider>
    </QueryClientProvider>
  );
  const view = render(tree());
  moveTo = (pathname) => {
    navigation.pathname = pathname;
    view.rerender(tree());
  };
  return queryClient;
}

/** 첫 사무소의 목록이 보이고 이 탭이 로그인한 계정까지 확인한 상태로 만든다. */
async function openFirstOffice() {
  const queryClient = renderOffice();
  await screen.findByText("첫 사무소 목록");
  await vi.waitFor(() => expect(readConfirmedSessionPrincipal("member")).not.toBeNull());
  return queryClient;
}

/** 다음 접근 상태 조회부터 서버가 이 상태를 돌려준다. */
async function refetchAccess(
  queryClient: ReturnType<typeof createQueryClient>,
  next: AuthContextResponse,
) {
  server.fetchAuthContext.mockResolvedValue(next);
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey: authContextQueryKey });
  });
}

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));

beforeEach(() => {
  navigation.replace.mockClear();
  navigation.pathname = "/home";
  window.localStorage.clear();
  window.sessionStorage.clear();
  resetConfirmedSessionPrincipalsForTest();
  consumeSessionChangeAnnounced("member");
  focusManager.setFocused(true);
  drawn.length = 0;
  server.fetchMe.mockReset().mockResolvedValue({ userId: 1 });
  server.fetchAuthContext.mockReset().mockResolvedValue(access());
  server.fetchList.mockReset().mockResolvedValue("첫 사무소 목록");
});

afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
  for (const channel of channels.splice(0)) channel.close();
});

describe("사무소가 바뀌었을 때 이전 사무소의 목록", () => {
  it.each([
    ["늦어도", () => new Promise(() => {})],
    ["실패해도", () => Promise.reject(new Error("내 정보를 읽지 못함"))],
  ])("내 정보 확인이 %s 새 사무소 화면에 그리지 않는다", async (_label, me) => {
    const queryClient = await openFirstOffice();
    server.fetchMe.mockImplementation(me);
    server.fetchList.mockReturnValue(new Promise(() => {}));

    await refetchAccess(queryClient, access({ officeId: SECOND }));
    await screen.findByText(`사무소 ${SECOND}`);
    await settle();

    expect(screen.queryByText("첫 사무소 목록")).toBeNull();
    expect(drawn).not.toContain(`${SECOND}:첫 사무소 목록`);
  });

  it.each([
    ["끝나면", () => Promise.resolve({ userId: 1 })],
    ["실패하면", () => Promise.reject(new Error("내 정보를 읽지 못함"))],
  ])("내 정보 확인이 %s 첫 화면으로 한 번만 옮긴다", async (_label, me) => {
    const queryClient = await openFirstOffice();
    server.fetchMe.mockImplementation(me);
    server.fetchList.mockResolvedValue("둘째 사무소 목록");

    await refetchAccess(queryClient, access({ officeId: SECOND }));
    await screen.findByText("둘째 사무소 목록");
    await settle();

    expect(navigation.replace.mock.calls).toEqual([["/home"]]);
    // 새 사무소의 목록까지 다시 지우고 불러오지 않는다.
    expect(server.fetchList).toHaveBeenCalledTimes(2);
  });

  it.each(["/customers", "/v/customer-link"])(
    "내 정보를 확인하는 사이 %s(으)로 옮겼으면 첫 화면으로 끌어오지 않는다",
    async (pathname) => {
      const queryClient = await openFirstOffice();
      let answerMe: (me: { userId: number }) => void = () => {};
      server.fetchMe.mockReturnValue(new Promise((resolve) => (answerMe = resolve)));
      server.fetchList.mockResolvedValue("둘째 사무소 목록");

      await refetchAccess(queryClient, access({ officeId: SECOND }));
      await screen.findByText("둘째 사무소 목록");
      moveTo(pathname);
      answerMe({ userId: 1 });
      await vi.waitFor(() =>
        expect(readConfirmedSessionPrincipal("member")?.officeId).toBe(SECOND),
      );
      await settle();

      expect(navigation.replace).not.toHaveBeenCalled();
      expect(screen.queryByText("첫 사무소 목록")).toBeNull();
    },
  );

  it("소속이 끝났다가 다른 사무소에 들어가도 그리지 않는다", async () => {
    const queryClient = await openFirstOffice();
    await refetchAccess(queryClient, NO_OFFICE);
    await vi.waitFor(() => expect(screen.queryByText("첫 사무소 목록")).toBeNull());
    server.fetchList.mockReturnValue(new Promise(() => {}));

    await refetchAccess(queryClient, access({ officeId: SECOND }));
    await screen.findByText(`사무소 ${SECOND}`);
    await settle();

    expect(screen.queryByText("첫 사무소 목록")).toBeNull();
    expect(drawn).not.toContain(`${SECOND}:첫 사무소 목록`);
  });

  it("홈을 보던 중 다른 탭에서 다른 계정으로 로그인하면 이전 화면을 남기지 않는다", async () => {
    await openFirstOffice();
    server.fetchMe.mockResolvedValue({ userId: 2 });
    server.fetchAuthContext.mockResolvedValue(access({ officeId: SECOND }));
    server.fetchList.mockResolvedValue("둘째 사무소 목록");

    const channel = new BroadcastChannel(SESSION_CHANNEL_NAME);
    channels.push(channel);
    channel.postMessage({
      type: "signed-in",
      scope: "member",
      source: "other-tab",
      at: Date.now(),
    });
    await vi.waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/home"));

    await screen.findByText("둘째 사무소 목록");
    expect(screen.queryByText("첫 사무소 목록")).toBeNull();
    expect(drawn).not.toContain(`${SECOND}:첫 사무소 목록`);
  });
});

describe("같은 계정·사무소로 이어질 때", () => {
  it.each([
    ["접근 상태를 다시 읽어도", access()],
    ["결제 상태만 바뀌어도", access({ accessCondition: "PAYMENT_OVERDUE" })],
  ])("%s 목록과 입력을 그대로 둔다", async (_label, next) => {
    const queryClient = await openFirstOffice();
    fireEvent.change(screen.getByLabelText("메모"), { target: { value: "쓰던 메모" } });

    await refetchAccess(queryClient, next);
    await settle();

    expect(screen.getByText("첫 사무소 목록")).not.toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>("메모").value).toBe("쓰던 메모");
    expect(server.fetchList).toHaveBeenCalledTimes(1);
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("소속 확인이 잠시 비었다가 같은 사무소로 돌아오면 목록을 비우지 않는다", async () => {
    const queryClient = await openFirstOffice();
    await refetchAccess(queryClient, NO_OFFICE);
    await vi.waitFor(() => expect(screen.queryByText("첫 사무소 목록")).toBeNull());
    drawn.length = 0;

    await refetchAccess(queryClient, access());
    await screen.findByText("첫 사무소 목록");
    expect(drawn).not.toContain(`${FIRST}:불러오는 중`);
  });
});

describe("접근 응답의 사용자 번호로 이전 화면 보호", () => {
  it.each(["실패", "지연"])(
    "첫 사용자 확인 %s 뒤 같은 사무소를 다시 읽으면 확인 전 목록을 버린다",
    async (mode) => {
      let answer: (v: { userId: number }) => void = () => {};
      if (mode === "실패") server.fetchMe.mockRejectedValueOnce(new Error("첫 조회 실패"));
      else
        server.fetchMe.mockReturnValueOnce(
          new Promise((resolve) => {
            answer = resolve;
          }),
        );
      const client = renderOffice();
      await screen.findByText("첫 사무소 목록");
      fireEvent.change(screen.getByLabelText("메모"), { target: { value: "이전 메모" } });
      server.fetchList.mockResolvedValue("새 목록");
      server.fetchMe.mockResolvedValue({ userId: 2 });
      await refetchAccess(client, access());
      await screen.findByText("새 목록");
      answer({ userId: 1 });
      await settle();
      expect(screen.queryByText("첫 사무소 목록")).toBeNull();
      expect(screen.getByLabelText("메모")).toHaveProperty("value", "");
      expect(readConfirmedSessionPrincipal("member")?.userId).toBe(2);
    },
  );
  it("구서버 같은 계정 재조회는 편집 입력을 지우는 세대 변경을 만들지 않는다", async () => {
    const client = await openFirstOffice();
    const before = readTabPrincipalEpoch("member");
    fireEvent.change(screen.getByLabelText("메모"), { target: { value: "편집 중" } });
    await refetchAccess(client, access({ officeName: "변경된 이름" }));
    await settle();
    expect(readTabPrincipalEpoch("member")).toBe(before);
    expect(screen.getByLabelText("메모")).toHaveProperty("value", "편집 중");
  });
  it.each([401, 503])(
    "같은 사무소의 구서버 계정 확인이 지연되거나 %i로 실패하면 이전 화면을 열지 않는다",
    async (status) => {
      const client = await openFirstOffice();
      fireEvent.change(screen.getByLabelText("메모"), { target: { value: "임시 메모" } });
      let rejectMe: (reason: Error) => void = () => {};
      server.fetchMe.mockReturnValue(
        new Promise((_, reject) => {
          rejectMe = reject;
        }),
      );
      await refetchAccess(client, access());
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(screen.getByText("첫 사무소 목록").closest("[inert]")).not.toBeNull();
      expect(readConfirmedSessionPrincipal("member")).toBeNull();
      rejectMe(new ApiError(status, { code: "ACCOUNT_UNCONFIRMED", message: "확인 실패" }));
      await screen.findByRole("button", { name: "계정 다시 확인" });
      expect(screen.queryByText("첫 사무소 목록")).toBeNull();
      expect(screen.queryByLabelText("메모")).toBeNull();
      expect(client.getQueryData(["customer", "slice", {}])).toBeUndefined();
      expect(readConfirmedSessionPrincipal("member")).toBeNull();
    },
  );

  it("구서버가 같은 접근 상태를 다시 보내도 계정이 바뀌면 이전 목록과 메모를 지운다", async () => {
    const client = await openFirstOffice();
    fireEvent.change(screen.getByLabelText("메모"), { target: { value: "쓰던 메모" } });
    server.fetchMe.mockResolvedValue({ userId: 2 });
    server.fetchList.mockResolvedValue("구서버 새 계정 목록");
    await refetchAccess(client, access());
    await screen.findByText("구서버 새 계정 목록");
    expect(screen.queryByText("첫 사무소 목록")).toBeNull();
    expect(screen.getByLabelText("메모")).toHaveProperty("value", "");
    await vi.waitFor(() => expect(readConfirmedSessionPrincipal("member")?.userId).toBe(2));
  });
  it("약관 재동의 전에는 구서버의 접근 상태를 여러 번 읽어도 화면을 닫거나 입력을 지우지 않는다", async () => {
    const client = createQueryClient();
    server.fetchMe.mockRejectedValue(
      new ApiError(403, { code: "RECONSENT_REQUIRED", message: "재동의" }),
    );
    client.setQueryData(authContextQueryKey, access({ reconsentRequired: true }));
    render(
      <QueryClientProvider client={client}>
        <AuthEventsProvider>
          <input aria-label="동의" />
        </AuthEventsProvider>
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("동의"), { target: { value: "고름" } });
    for (let read = 0; read < 2; read += 1) {
      act(() => void client.setQueryData(authContextQueryKey, access({ reconsentRequired: true })));
      await settle();
    }
    expect(screen.getByRole("textbox")).toHaveProperty("value", "고름");
    expect(screen.queryByRole("button", { name: "계정 다시 확인" })).toBeNull();
  });
  it("쓰던 중에 약관 재동의를 마치면 같은 계정을 다시 확인해 둔다", async () => {
    server.fetchAuthContext.mockResolvedValue(access({ userId: 1 }));
    const client = await openFirstOffice();
    act(() => void client.setQueryData(authContextQueryKey, access({ reconsentRequired: true })));
    expect(readConfirmedSessionPrincipal("member")).toBeNull();
    act(() => void client.setQueryData(authContextQueryKey, access({ userId: 1 })));
    await vi.waitFor(() => expect(readConfirmedSessionPrincipal("member")?.userId).toBe(1));
  });
  it("같은 구서버 응답의 중복 캐시 알림은 내 정보 조회를 반복하지 않는다", async () => {
    const client = await openFirstOffice();
    const before = server.fetchMe.mock.calls.length;
    await refetchAccess(client, access());
    await settle();
    expect(server.fetchMe).toHaveBeenCalledTimes(before + 1);
  });
  it("같은 사무소·역할이어도 계정이 달라지면 목록과 입력을 지운다", async () => {
    server.fetchAuthContext.mockResolvedValue(access({ userId: 1 }));
    const client = await openFirstOffice();
    fireEvent.change(screen.getByLabelText("메모"), { target: { value: "입력 중" } });
    drawn.length = 0;
    server.fetchList.mockResolvedValue("새 사용자 목록");
    await refetchAccess(client, access({ userId: 2 }));
    await screen.findByText("새 사용자 목록");
    expect(drawn).not.toContain(`${FIRST}:첫 사무소 목록`);
    expect(screen.getByLabelText("메모")).toHaveProperty("value", "");
    expect(readConfirmedSessionPrincipal("member")?.userId).toBe(2);
    expect(server.fetchMe).not.toHaveBeenCalled();
  });
  it("같은 사용자와 사무소의 새 응답은 입력을 유지한다", async () => {
    server.fetchAuthContext.mockResolvedValue(access({ userId: 1 }));
    const client = await openFirstOffice();
    fireEvent.change(screen.getByLabelText("메모"), { target: { value: "유지" } });
    await refetchAccess(client, access({ userId: 1, officeName: "새 이름" }));
    expect(screen.getByLabelText("메모")).toHaveProperty("value", "유지");
    expect(server.fetchMe).not.toHaveBeenCalled();
  });
});

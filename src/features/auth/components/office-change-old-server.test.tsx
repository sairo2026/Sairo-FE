// @vitest-environment jsdom
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { useState } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { MOCK_ME } from "@/mocks/handlers/account";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import {
  readConfirmedSessionPrincipal,
  resetConfirmedSessionPrincipalsForTest,
} from "@/shared/session/session-principal";
import { authContextQueryKey } from "../hooks/use-auth-context";
import { AuthEventsProvider } from "./auth-events-provider";
import { OfficeAccessGate } from "./office-access-gate";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/home" }));

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterAll(() => stop());

// 사용자 번호를 주지 않는 지금 운영 서버의 응답을 실제 조회 순서 그대로 쓴다.
let office: { officeId: number | null; role: string | null; accessCondition: string };
let meStatus: number;
let userId: number;
const list = vi.fn();

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  resetConfirmedSessionPrincipalsForTest();
  office = { officeId: 10, role: "OWNER", accessCondition: "ACTIVE" };
  meStatus = 200;
  userId = 1;
  list.mockReset().mockResolvedValue("첫 사무소 목록");
  server.use(
    http.get("/api/auth/context", () => HttpResponse.json({ ...office, reconsentRequired: false })),
    http.get("/api/me", () =>
      meStatus === 200
        ? HttpResponse.json({ ...MOCK_ME, userId })
        : HttpResponse.json({ code: "INTERNAL_ERROR", message: "실패" }, { status: meStatus }),
    ),
  );
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});

function ListScreen() {
  const { data } = useQuery({ queryKey: ["customer", "slice", {}], queryFn: () => list() });
  const [memo, setMemo] = useState("");
  return (
    <>
      <p>{(data as string | undefined) ?? "불러오는 중"}</p>
      <input aria-label="메모" value={memo} onChange={(event) => setMemo(event.target.value)} />
    </>
  );
}

async function open() {
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <AuthEventsProvider>
        <OfficeAccessGate>
          <ListScreen />
        </OfficeAccessGate>
      </AuthEventsProvider>
    </QueryClientProvider>,
  );
  await screen.findByText("첫 사무소 목록");
  await waitFor(() => expect(readConfirmedSessionPrincipal("member")?.userId).toBe(1));
  fireEvent.change(screen.getByLabelText("메모"), { target: { value: "쓰던 메모" } });
  return client;
}

/** 재시도까지 기다리지 않도록 조회를 시작만 한다. */
function reread(client: ReturnType<typeof createQueryClient>) {
  act(() => void client.invalidateQueries({ queryKey: authContextQueryKey }));
}

it("같은 접근 상태를 여러 번 다시 읽어도 화면을 가리지 않고 입력을 둔다", async () => {
  const client = await open();
  const covered = vi.fn();
  const observer = new MutationObserver(() => {
    if (document.querySelector('[aria-label="계정 확인 중"], [inert]')) covered();
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true });
  for (let read = 0; read < 3; read += 1) {
    await act(() => client.invalidateQueries({ queryKey: authContextQueryKey }));
  }
  observer.disconnect();
  expect(covered).not.toHaveBeenCalled();
  expect(screen.getByLabelText("메모")).toHaveProperty("value", "쓰던 메모");
});

it("내 정보만 일시적으로 실패하고 접근 상태가 그대로면 보던 화면을 둔다", async () => {
  const client = await open();
  meStatus = 503;
  reread(client);
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  expect(screen.getByText("첫 사무소 목록")).not.toBeNull();
  expect(screen.getByLabelText("메모")).toHaveProperty("value", "쓰던 메모");
});

it("내 정보가 실패해도 사무소가 바뀌었으면 이전 사무소의 목록과 입력을 지운다", async () => {
  const client = await open();
  office = { ...office, officeId: 20 };
  meStatus = 503;
  list.mockResolvedValue("둘째 사무소 목록");
  reread(client);
  await waitFor(() => expect(screen.queryByText("첫 사무소 목록")).toBeNull());
  expect(screen.queryByDisplayValue("쓰던 메모")).toBeNull();
});

it("내 정보가 실패해도 소속이 끝났으면 이전 사무소 화면을 닫는다", async () => {
  const client = await open();
  office = { officeId: null, role: null, accessCondition: "REMOVED" };
  meStatus = 503;
  reread(client);
  await waitFor(() => expect(screen.queryByText("첫 사무소 목록")).toBeNull());
  expect(screen.queryByDisplayValue("쓰던 메모")).toBeNull();
});

it("같은 사무소에서 계정만 바뀌어도 이전 목록과 입력을 지운다", async () => {
  const client = await open();
  userId = 2;
  list.mockResolvedValue("새 계정 목록");
  await act(() => client.invalidateQueries({ queryKey: authContextQueryKey }));
  await screen.findByText("새 계정 목록");
  expect(screen.getByLabelText("메모")).toHaveProperty("value", "");
  expect(readConfirmedSessionPrincipal("member")?.userId).toBe(2);
});

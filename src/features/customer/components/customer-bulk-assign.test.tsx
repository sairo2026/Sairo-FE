// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockBulkJobs, setMockBulkJobsEnabled } from "@/mocks/handlers/bulk-jobs";
import {
  buildMockCustomer,
  getMockCustomerState,
  resetMockCustomerState,
  setMockCustomerState,
} from "@/mocks/handlers/customer";
import { server, startMockServer } from "@/mocks/server";
import { forgetConfirmedSessionPrincipalInTab } from "@/shared/session/session-principal";
import { renderOffice } from "@/shared/testing/office-render";
import { CustomerListScreen } from "./customer-list-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/customers",
}));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockCustomerState();
  resetMockBulkJobs();
});
afterAll(() => stopServer());

type Sent = { key: string | null; body: unknown };

/** 요청 본문과 멱등 키를 기록한다. respond가 응답을 주지 않으면 모의 서버가 처리한다. */
function capture(path: string, respond: (count: number) => Response | undefined = () => undefined) {
  const sent: Sent[] = [];
  server.use(
    http.post(path, async ({ request }) => {
      sent.push({
        key: request.headers.get("Idempotency-Key"),
        body: await request.clone().json(),
      });
      return respond(sent.length);
    }),
  );
  return sent;
}

function seedCustomers(count: number) {
  setMockCustomerState({
    customers: Array.from({ length: count }, (_, index) =>
      buildMockCustomer({ customerId: 400 + index, name: `고객 ${index + 1}`, version: 3 }),
    ),
  });
}

const managers = () =>
  getMockCustomerState().customers.map((customer) => customer.managingMembershipId);

async function pick(user: ReturnType<typeof userEvent.setup>, names: string[]) {
  for (const name of names) {
    await user.click(await screen.findByRole("checkbox", { name: `${name} 선택` }));
  }
}

async function openAssign(user: ReturnType<typeof userEvent.setup>) {
  const button = screen.getByRole("button", { name: "담당자 변경" });
  await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
  await user.click(button);
  const dialog = await screen.findByRole("dialog");
  await within(dialog).findByRole("option", { name: "김대표" });
  await user.selectOptions(within(dialog).getByLabelText("새 담당자"), "김대표");
  return dialog;
}

describe("일괄 작업이 없는 서버의 고객 담당자 변경 (대표·중개사, 기존 POST /api/work/reassign)", () => {
  it("고른 고객을 화면이 본 버전으로 보내고 결과를 알린 뒤 선택을 비운다", async () => {
    seedCustomers(3);
    const sent = capture("/api/work/reassign");
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await pick(user, ["고객 1", "고객 2", "고객 3"]);
    const dialog = await openAssign(user);
    await user.click(within(dialog).getByRole("button", { name: "담당자 변경" }));
    expect(
      await screen.findByRole("dialog", { name: "고객 3명의 담당자를 바꿨습니다." }),
    ).not.toBeNull();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.key).toBeTruthy();
    expect(sent[0]?.body).toEqual({
      toMembershipId: 1,
      items: [400, 401, 402].map((targetId) => ({ targetType: "CUSTOMER", targetId, version: 3 })),
    });
    expect(managers()).toEqual([1, 1, 1]);
    await user.click(screen.getByRole("button", { name: "확인" }));
    expect(screen.queryByText("3명 선택")).toBeNull();
  });

  it("그사이 바뀐 고객이 있으면 이름을 알리고 최신 버전으로 다시 보낼 수 있다", async () => {
    seedCustomers(2);
    const sent = capture("/api/work/reassign");
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "OWNER" });
    await pick(user, ["고객 1", "고객 2"]);
    const dialog = await openAssign(user);
    setMockCustomerState({
      customers: getMockCustomerState().customers.map((customer) =>
        customer.customerId === 401 ? { ...customer, version: 8 } : customer,
      ),
    });
    const submit = within(dialog).getByRole("button", { name: "담당자 변경" });
    await user.click(submit);
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toContain("아무것도 바꾸지 않았습니다");
    expect(alert.textContent).toContain("바뀐 고객: 고객 2.");
    expect(managers()).toEqual([2, 2]);
    await waitFor(() => expect(submit.getAttribute("aria-disabled")).toBeNull());
    await user.click(submit);
    await screen.findByRole("dialog", { name: "고객 2명의 담당자를 바꿨습니다." });
    expect(sent[1]?.body).toMatchObject({
      items: [
        { targetId: 400, version: 3 },
        { targetId: 401, version: 8 },
      ],
    });
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
  });

  it("결과를 모르면 같은 멱등 키로 다시 보낸다", async () => {
    seedCustomers(1);
    const sent = capture("/api/work/reassign", (count) =>
      count === 1 ? mockErrors.server() : undefined,
    );
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await pick(user, ["고객 1"]);
    const dialog = await openAssign(user);
    const submit = within(dialog).getByRole("button", { name: "담당자 변경" });
    await user.click(submit);
    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "바뀌었는지 확인하지 못했습니다",
    );
    await waitFor(() => expect(submit.getAttribute("aria-disabled")).toBeNull());
    await user.click(submit);
    await screen.findByRole("dialog", { name: "고객 1명의 담당자를 바꿨습니다." });
    expect(sent).toHaveLength(2);
    expect(sent[1]?.key).toBe(sent[0]?.key);
  });

  it("결과를 모르는 채 다른 담당자로 다시 보내 거절되면 바뀌지 않았다고 단정하지 않는다", async () => {
    seedCustomers(1);
    capture("/api/work/reassign", (count) =>
      count === 1 ? mockErrors.server() : mockErrors.versionConflict(4),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await pick(user, ["고객 1"]);
    const dialog = await openAssign(user);
    const submit = within(dialog).getByRole("button", { name: "담당자 변경" });
    await user.click(submit);
    await within(dialog).findByRole("alert");
    await user.selectOptions(within(dialog).getByLabelText("새 담당자"), "이중개");
    await waitFor(() => expect(submit.getAttribute("aria-disabled")).toBeNull());
    await user.click(submit);
    expect(await within(dialog).findByText(/아직 확인하지 못했습니다/)).not.toBeNull();
    expect(within(dialog).queryByText(/아무것도 바꾸지 않았습니다/)).toBeNull();
  });

  it("보내는 사이 계정이 바뀌면 창을 닫고 목록을 다시 읽거나 다시 보내지 않는다", async () => {
    seedCustomers(1);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let sent = 0;
    server.use(
      http.post("/api/work/reassign", async () => {
        sent += 1;
        await held;
        return mockErrors.versionConflict(9);
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await pick(user, ["고객 1"]);
    const dialog = await openAssign(user);
    const lists = capture("/api/customers/slice");
    await user.click(within(dialog).getByRole("button", { name: "담당자 변경" }));
    await waitFor(() => expect(sent).toBe(1));
    act(() => forgetConfirmedSessionPrincipalInTab("member"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("1명 선택")).toBeNull();
    release();
    await delay(100);
    expect(sent).toBe(1);
    expect(lists).toHaveLength(0);
  });

  it("버전 충돌 뒤 목록 조회가 거부되면 창을 남기고 다시 보내지 못하게 한다", async () => {
    seedCustomers(1);
    const sent = capture("/api/work/reassign", () => mockErrors.versionConflict(9));
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await pick(user, ["고객 1"]);
    const dialog = await openAssign(user);
    let lists = 0;
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      http.post("/api/customers/slice", async () => {
        lists += 1;
        await held;
        return mockErrors.forbidden();
      }),
    );
    const submit = within(dialog).getByRole("button", { name: "담당자 변경" });
    await user.click(submit);
    // 목록 응답이 늦는 동안에도 다시 보낼 수 없다.
    await waitFor(() => expect(lists).toBeGreaterThan(0));
    await delay(50);
    expect(submit.getAttribute("aria-disabled")).toBe("true");
    await user.click(submit);
    expect(sent).toHaveLength(1);
    answer();
    expect(await within(dialog).findByText(/지금은 처리할 수 없습니다/)).not.toBeNull();
    expect(within(dialog).getByText(/1명은 바뀌었는지 확인하지 못했습니다/)).not.toBeNull();
    expect(submit.getAttribute("aria-disabled")).toBe("true");
    await user.click(submit);
    expect(sent).toHaveLength(1);
  });

  it.each([false, true])(
    "읽기만 가능한 사무소에서는 눌러도 창이 열리거나 요청이 나가지 않는다 (일괄 작업 지원: %s)",
    async (isSupported) => {
      seedCustomers(1);
      setMockBulkJobsEnabled(isSupported);
      const sent = ["/api/work/reassign", "/api/bulk-jobs/preview", "/api/bulk-jobs"].map((path) =>
        capture(path),
      );
      const user = userEvent.setup();
      renderOffice(<CustomerListScreen />, { role: "AGENT", isReadOnly: true });
      await pick(user, ["고객 1"]);
      const button = screen.getByRole("button", { name: "담당자 변경" });
      expect(button.getAttribute("aria-disabled")).toBe("true");
      await user.click(button);
      button.focus();
      await user.keyboard("{Enter}");
      await delay(50);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(sent.flat()).toHaveLength(0);
      expect(managers()).toEqual([2]);
    },
  );
});

describe("일괄 작업이 있는 서버의 고객 담당자 변경", () => {
  it("직접 고른 고객과 조건에 맞는 전체를 나눠 보낸다", async () => {
    seedCustomers(30);
    setMockBulkJobsEnabled(true);
    const previews = capture("/api/bulk-jobs/preview");
    const created = capture("/api/bulk-jobs");
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await pick(user, ["고객 1"]);
    const dialog = await openAssign(user);
    expect(await within(dialog).findByText("대상 1명")).not.toBeNull();
    expect(previews[0]?.body).toEqual({
      kind: "CUSTOMER_ASSIGN",
      selection: { type: "ITEMS", items: [{ id: 400, version: 3 }] },
      managingMembershipId: 1,
    });
    await user.click(within(dialog).getByRole("radio", { name: "지금 조건에 맞는 전체" }));
    expect(within(dialog).getByText("조건을 고르지 않아 사무소 전체가 대상입니다.")).not.toBeNull();
    expect(within(dialog).getByText(/조건에 맞는 전체를 처리합니다/)).not.toBeNull();
    expect(await within(dialog).findByText("대상 30명")).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "30명 시작" }));
    await screen.findByText("처리를 마침", undefined, { timeout: 8_000 });
    expect(created).toHaveLength(1);
    expect(created[0]?.key).toBeTruthy();
    expect(created[0]?.body).toEqual({
      kind: "CUSTOMER_ASSIGN",
      selection: { type: "FILTER", customer: {} },
      managingMembershipId: 1,
    });
    expect(new Set(managers())).toEqual(new Set([1]));
    expect(screen.queryByText("1명 선택")).toBeNull();
  }, 15_000);

  it("진행 중인 작업이 이미 두 개면 시작하지 못했다고 알리고 창을 유지한다", async () => {
    seedCustomers(1);
    setMockBulkJobsEnabled(true);
    capture("/api/bulk-jobs", () => mockErrors.rateLimited(30));
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "OWNER" });
    await pick(user, ["고객 1"]);
    const dialog = await openAssign(user);
    await user.click(await within(dialog).findByRole("button", { name: "1명 시작" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("이미 2개 있습니다");
    expect(managers()).toEqual([2]);
  });

  it("일괄 작업을 쓸 수 있는지 확인하지 못하면 기존 방식을 쓴다", async () => {
    seedCustomers(1);
    server.use(http.get("/api/bulk-jobs", () => HttpResponse.json({}, { status: 500 })));
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "OWNER" });
    await pick(user, ["고객 1"]);
    await openAssign(user);
    expect(
      screen.getByRole("dialog", { name: "선택한 고객 1명의 담당자를 바꾸시겠습니까?" }),
    ).not.toBeNull();
  });
});

// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { getMockCustomerState, resetMockCustomerState } from "@/mocks/handlers/customer";
import { resetMockPropertyState } from "@/mocks/handlers/property";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { CustomerDetailScreen } from "./customer-detail-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/customers/301",
}));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockCustomerState();
  resetMockPropertyState();
});
afterAll(() => stopServer());

type User = ReturnType<typeof userEvent.setup>;
async function openTab(user: User, name: string) {
  renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
  await user.click(await screen.findByRole("tab", { name }));
}

/** 다른 사람이 먼저 고친 서버. 첫 저장은 409이고, 그 뒤 보낸 버전과 내용을 모은다. */
function conflictOnce(path: string, colleagueEdits: () => void) {
  const sent: { version: string | null; body: Record<string, unknown> }[] = [];
  server.use(
    http.patch(path, async ({ request }) => {
      sent.push({
        version: request.headers.get("If-Match"),
        body: (await request.json()) as Record<string, unknown>,
      });
      if (sent.length === 1) colleagueEdits();
      return mockErrors.versionConflict(9);
    }),
  );
  return sent;
}

const customer = () => {
  const found = getMockCustomerState().customers.find(({ customerId }) => customerId === 301);
  if (!found) throw new Error("합성 고객이 없습니다.");
  return found;
};

it("희망조건이 먼저 바뀌었으면 최신 값을 불러온 뒤에만 다시 저장한다", async () => {
  const user = userEvent.setup();
  const sent = conflictOnce("/api/demand-conditions/81", () => {
    const [condition] = customer().demandConditions;
    if (condition) Object.assign(condition, { version: 9, moveInDate: "2099-05-01" });
  });
  await openTab(user, "희망조건");
  await user.click(screen.getByRole("button", { name: "희망조건 수정" }));
  await user.click(screen.getByRole("button", { name: "저장" }));
  const latest = await screen.findByRole("button", { name: "최신 내용 불러오기" });
  expect(screen.queryByRole("button", { name: "저장" })).toBeNull();
  await waitFor(() => expect(latest).toHaveProperty("disabled", false));
  await user.click(latest);
  expect(sent).toHaveLength(1);
  expect(screen.getByDisplayValue("2099-05-01")).not.toBeNull();
  // 불러오기를 두 번 누른 것이 저장으로 이어지지 않도록 잠깐 막혀 있다.
  await new Promise((resolve) => setTimeout(resolve, 350));
  await user.click(screen.getByRole("button", { name: "저장" }));
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1]?.version).toBe("9");
  expect(sent[1]?.body.moveInDate).toBe("2099-05-01");
});

it("관심 매물 메모가 먼저 바뀌었으면 최신 값을 불러온 뒤에만 다시 저장한다", async () => {
  const user = userEvent.setup();
  const sent = conflictOnce("/api/customer-property-interests/61", () => {
    const found = customer();
    const interest = found.relatedProperties.find(({ interestId }) => interestId === 61);
    if (interest) interest.note = "동료가 적은 메모";
    found.version = 9;
  });
  await openTab(user, "관련 매물");
  const row = () => screen.getByRole("link", { name: "정릉 상가" }).closest("li") as HTMLElement;
  await user.click(within(row()).getByRole("button", { name: "종료일·메모 수정" }));
  await user.click(within(row()).getByRole("button", { name: "저장" }));
  const latest = await within(row()).findByRole("button", { name: "최신 내용 불러오기" });
  await waitFor(() => expect(latest).toHaveProperty("disabled", false));
  await user.click(latest);
  expect(sent).toHaveLength(1);
  expect(within(row()).getByDisplayValue("동료가 적은 메모")).not.toBeNull();
  await user.click(within(row()).getByRole("button", { name: "저장" }));
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1]?.version).toBe("9");
  expect(sent[1]?.body.note).toBe("동료가 적은 메모");
});

it("상담이 먼저 정정됐으면 최신 내용을 불러오고 적어 둔 정정 사유는 남긴다", async () => {
  const user = userEvent.setup();
  const sent = conflictOnce("/api/customer-consultations/2", () => {
    const item = getMockCustomerState().consultations.find(
      ({ consultationId }) => consultationId === 2,
    );
    if (item) Object.assign(item, { version: 9, content: "동료가 고친 내용" });
  });
  await openTab(user, "상담 이력");
  const item = (await screen.findByText("예산을 다시 확인했다.")).closest("li") as HTMLElement;
  await user.click(within(item).getByRole("button", { name: "정정" }));
  const dialog = screen.getByRole("dialog");
  await user.type(within(dialog).getByLabelText(/정정 사유/), "내용 보완");
  await user.click(within(dialog).getByRole("button", { name: "정정 저장" }));
  const latest = await within(dialog).findByRole("button", { name: "최신 내용 불러오기" });
  await waitFor(() => expect(latest).toHaveProperty("disabled", false));
  await user.click(latest);
  expect(within(dialog).getByDisplayValue("동료가 고친 내용")).not.toBeNull();
  expect(within(dialog).getByDisplayValue("내용 보완")).not.toBeNull();
  await user.click(within(dialog).getByRole("button", { name: "정정 저장" }));
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1]?.version).toBe("9");
  expect(sent[1]?.body.content).toBe("동료가 고친 내용");
});

it("희망조건 등록의 응답을 받지 못하면 저장된 조건을 바로 보이고 먼저 확인하라고 안내한다", async () => {
  const user = userEvent.setup();
  let sent = 0;
  server.use(
    http.post("/api/customers/301/demand-conditions", () => {
      sent += 1;
      const found = customer();
      const [first] = found.demandConditions;
      if (first) {
        found.demandConditions.push({ ...first, conditionId: 99, moveInDate: "2099-07-07" });
      }
      return HttpResponse.error();
    }),
  );
  await openTab(user, "희망조건");
  await user.click(screen.getByRole("button", { name: "희망조건 추가" }));
  await user.dblClick(screen.getByRole("button", { name: "저장" }));
  expect(
    await screen.findByText(/희망조건 목록에서 이미 저장되었는지 먼저 확인해 주세요/),
  ).not.toBeNull();
  expect(await screen.findByText(/2099-07-07/)).not.toBeNull();
  expect(sent).toBe(1);
});

it("고객의 다른 내용만 바뀌었으면 적던 메모를 지우지 않고 새 버전으로 다시 저장한다", async () => {
  const user = userEvent.setup();
  const sent = conflictOnce("/api/customer-property-interests/61", () => {
    customer().version = 9;
  });
  await openTab(user, "관련 매물");
  const row = () => screen.getByRole("link", { name: "정릉 상가" }).closest("li") as HTMLElement;
  await user.click(within(row()).getByRole("button", { name: "종료일·메모 수정" }));
  const note = within(row()).getByLabelText("관계 메모");
  await user.clear(note);
  await user.type(note, "내가 적은 메모");
  await user.click(within(row()).getByRole("button", { name: "저장" }));
  await within(row()).findByText(/다른 사용자가 먼저 수정했습니다/);
  const save = within(row()).getByRole("button", { name: "저장" });
  await waitFor(() => expect(save).toHaveProperty("disabled", false));
  await user.click(save);
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1]).toMatchObject({ version: "9", body: { note: "내가 적은 메모" } });
});

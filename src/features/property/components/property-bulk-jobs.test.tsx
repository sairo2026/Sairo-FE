// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockBulkJobs, setMockBulkJobsEnabled } from "@/mocks/handlers/bulk-jobs";
import {
  buildMockProperty,
  getMockPropertyState,
  resetMockPropertyState,
  setMockPropertyState,
} from "@/mocks/handlers/property";
import { server, startMockServer } from "@/mocks/server";
import { bulkJobKeys } from "@/shared/components/bulk-jobs/use-bulk-jobs";
import { forgetConfirmedSessionPrincipalInTab } from "@/shared/session/session-principal";
import { renderOffice } from "@/shared/testing/office-render";
import { PropertyListScreen } from "./property-list-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/properties",
}));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockPropertyState();
  resetMockBulkJobs();
});
afterAll(() => stopServer());

const SLOW = { timeout: 8_000 };
const draft = (propertyId: number, over = {}) =>
  buildMockProperty({
    propertyId,
    name: `임시 ${propertyId}`,
    registrationStage: "DRAFT",
    ...over,
  });

function captureCreates(respond: (count: number) => Response | undefined = () => undefined) {
  const sent: Array<{ key: string | null; body: unknown }> = [];
  server.use(
    http.post("/api/bulk-jobs", async ({ request }) => {
      sent.push({
        key: request.headers.get("Idempotency-Key"),
        body: await request.clone().json(),
      });
      return respond(sent.length);
    }),
  );
  return sent;
}

async function open(user: ReturnType<typeof userEvent.setup>, name: string) {
  // 카테고리 변경은 일괄 작업을 쓸 수 있을 때만 나오므로 확인이 끝났다는 신호로 쓴다.
  await screen.findByRole("button", { name: "카테고리 변경" });
  const button = screen.getByRole("button", { name });
  await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
  await user.click(button);
  return screen.findByRole("dialog");
}

const count = (label: string) =>
  within(screen.getByRole("dialog")).getByText(label, { selector: "dt" }).nextElementSibling
    ?.textContent;

describe("매물 일괄 작업", () => {
  it("주소가 없는 매물 수를 먼저 알리고, 실패한 매물을 고친 뒤 다시 시도한다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({
      properties: [draft(1), draft(2), draft(3, { address: null }), draft(4)],
    });
    const created = captureCreates();
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    const dialog = await open(user, "활성 등록");
    expect(await within(dialog).findByText("대상 4건 중 처리할 수 있는 3건")).not.toBeNull();
    expect(within(dialog).getByText(/^1건: 주소가 없습니다/)).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "3건 시작" }));
    await screen.findByText("처리를 마침", undefined, SLOW);
    expect(created[0]?.body).toEqual({
      kind: "PROPERTY_ACTIVATE",
      selection: { type: "FILTER", property: {} },
    });
    expect([count("변경"), count("실패")]).toEqual(["3건", "1건"]);
    const link = await within(screen.getByRole("dialog")).findByRole("link", { name: "임시 3" });
    expect(link.getAttribute("href")).toBe("/properties/3");
    expect(screen.getByText(/주소를 입력한 뒤 다시 시도/)).not.toBeNull();

    setMockPropertyState({
      properties: getMockPropertyState().properties.map((item) =>
        item.propertyId === 3 ? { ...item, address: "서울특별시 종로구 시험로 1" } : item,
      ),
    });
    await user.click(screen.getByRole("button", { name: "남은 1건 다시 시도" }));
    await waitFor(() => expect(count("변경")).toBe("4건"), SLOW);
    expect(screen.queryByText("처리하지 못한 항목")).toBeNull();
    expect(created).toHaveLength(1);
  }, 25_000);

  it("창을 닫아도 최근 일괄 작업에서 이어 볼 수 있다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1), draft(2), draft(3), draft(4)] });
    const user = userEvent.setup();
    const first = renderOffice(<PropertyListScreen />, { role: "OWNER" });
    const dialog = await open(user, "활성 등록");
    await user.click(await within(dialog).findByRole("button", { name: "4건 시작" }));
    await screen.findByText(/^처리하는 중/);
    first.unmount();

    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "최근 일괄 작업 (진행 중 1)" }));
    const list = await screen.findByRole("list", { name: "최근 일괄 작업" });
    await user.click(within(list).getByRole("button", { name: /매물 활성 등록 4건/ }));
    await screen.findByText("처리를 마침", undefined, SLOW);
    expect(count("변경")).toBe("4건");
  }, 15_000);

  it("작업 취소를 누르면 이미 바뀐 항목은 그대로라고 알린다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1), draft(2), draft(3), draft(4)] });
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    const dialog = await open(user, "활성 등록");
    await user.click(await within(dialog).findByRole("button", { name: "4건 시작" }));
    await screen.findByText("처리하는 중 (4건 중 2건)");
    await user.click(screen.getByRole("button", { name: "작업 취소" }));
    expect(await screen.findByText("취소하기 전에 바뀐 항목은 그대로 둡니다.")).not.toBeNull();
    expect(count("처리하지 않음")).toBe("2건");
    const active = getMockPropertyState().properties.filter(
      (item) => item.registrationStage === "ACTIVE",
    );
    expect(active).toHaveLength(2);
  });

  it("고른 매물의 카테고리를 화면이 본 버전으로 바꾸고, 결과를 모르면 같은 키로 다시 보낸다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1, { version: 7 }), draft(2)] });
    const created = captureCreates((sent) => (sent === 1 ? mockErrors.server() : undefined));
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "AGENT" });
    await user.click(await screen.findByRole("checkbox", { name: "임시 1 선택" }));
    const dialog = await open(user, "카테고리 변경");
    expect(within(dialog).getByText("바꿀 값을 고르면 대상 건수를 확인합니다.")).not.toBeNull();
    await user.selectOptions(within(dialog).getByLabelText("바꿀 카테고리"), "주차장");
    const submit = await within(dialog).findByRole("button", { name: "1건 시작" });
    await user.click(submit);
    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "두 번 만들어지지 않습니다",
    );
    await waitFor(() => expect(submit.getAttribute("aria-disabled")).toBeNull());
    await user.click(submit);
    await screen.findByText("처리를 마침", undefined, SLOW);
    expect(created).toHaveLength(2);
    expect(created[1]).toEqual(created[0]);
    expect(created[0]?.body).toEqual({
      kind: "PROPERTY_CATEGORY",
      selection: { type: "ITEMS", items: [{ id: 1, version: 7 }] },
      categoryId: 11,
    });
    expect(getMockPropertyState().properties.map((item) => item.categoryName)[0]).toBe("주차장");
  }, 15_000);

  it("담당자가 비어 있는 매물만 채우도록 보낸다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1, { managingMembershipId: null }), draft(2)] });
    const created = captureCreates();
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    const dialog = await open(user, "담당자 변경");
    await within(dialog).findByRole("option", { name: "김대표" });
    await user.selectOptions(within(dialog).getByLabelText("새 담당자"), "김대표");
    await user.click(
      within(dialog).getByRole("checkbox", { name: "담당자가 비어 있는 매물만 채우기" }),
    );
    await user.click(await within(dialog).findByRole("button", { name: "2건 시작" }));
    await screen.findByText("처리를 마침", undefined, SLOW);
    expect(created[0]?.body).toMatchObject({ managingMembershipId: 1, onlyUnassigned: true });
    expect([count("변경"), count("바꿀 것 없음")]).toEqual(["1건", "1건"]);
  }, 15_000);

  it("다른 계정으로 바뀌면 열려 있던 작업 창을 닫는다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1)] });
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await open(user, "활성 등록");
    act(() => forgetConfirmedSessionPrincipalInTab("member"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("취소를 기다리는 사이 계정이 바뀌면 이전 계정의 작업 응답을 남기지 않는다", async () => {
    setMockBulkJobsEnabled(true);
    setMockPropertyState({ properties: [draft(1), draft(2), draft(3), draft(4)] });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const cancelled = vi.fn();
    server.use(
      http.post("/api/bulk-jobs/:jobId/cancel", async () => {
        cancelled();
        await held;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    const { queryClient } = renderOffice(<PropertyListScreen />, { role: "OWNER" });
    const dialog = await open(user, "활성 등록");
    await user.click(await within(dialog).findByRole("button", { name: "4건 시작" }));
    await screen.findByText("처리하는 중 (4건 중 2건)");
    await user.click(screen.getByRole("button", { name: "작업 취소" }));
    await waitFor(() => expect(cancelled).toHaveBeenCalledTimes(1));
    act(() => forgetConfirmedSessionPrincipalInTab("member"));
    queryClient.clear();
    release();
    await delay(100);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(queryClient.getQueryData(bulkJobKeys.detail(7_001))).toBeUndefined();
  });

  it("일괄 작업이 없는 서버에서는 카테고리 변경을 숨기고 담당자는 고른 매물만 바꾼다", async () => {
    setMockPropertyState({ properties: [draft(1), draft(2)] });
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "AGENT" });
    const assign = await screen.findByRole("button", { name: "담당자 변경" });
    expect(screen.queryByRole("button", { name: "카테고리 변경" })).toBeNull();
    expect(screen.queryByRole("button", { name: /최근 일괄 작업/ })).toBeNull();
    await user.click(await screen.findByRole("checkbox", { name: "임시 1 선택" }));
    await user.click(assign);
    const dialog = await screen.findByRole("dialog", {
      name: "선택한 매물 1건의 담당자를 바꾸시겠습니까?",
    });
    await within(dialog).findByRole("option", { name: "김대표" });
    await user.selectOptions(within(dialog).getByLabelText("새 담당자"), "김대표");
    await user.click(within(dialog).getByRole("button", { name: "담당자 변경" }));
    await screen.findByRole("dialog", { name: "매물 1건의 담당자를 바꿨습니다." });
    expect(getMockPropertyState().properties.map((item) => item.managingMembershipId)).toEqual([
      1, 2,
    ]);
  });

  it("중개보조원에게는 담당자·카테고리 일괄 변경을 보이지 않고 지원 여부도 묻지 않는다", async () => {
    setMockBulkJobsEnabled(true);
    const asked = vi.fn();
    server.use(
      http.get("/api/bulk-jobs", () => {
        asked();
        return undefined;
      }),
    );
    renderOffice(<PropertyListScreen />, { role: "DEPUTY" });
    await screen.findByRole("link", { name: "국민대 앞 아파트" });
    expect(screen.queryByRole("button", { name: "담당자 변경" })).toBeNull();
    expect(screen.queryByRole("button", { name: "카테고리 변경" })).toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });
});

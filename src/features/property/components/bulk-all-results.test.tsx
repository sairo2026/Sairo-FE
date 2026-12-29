// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import {
  buildMockProperty,
  getMockPropertyState,
  mockPropertyListItems,
  resetMockPropertyState,
  setMockPropertyState,
} from "@/mocks/handlers/property";
import { server, startMockServer } from "@/mocks/server";
import { forgetConfirmedSessionPrincipalInTab } from "@/shared/session/session-principal";
import { renderOffice } from "@/shared/testing/office-render";
import { collectDraftProperties } from "../model/bulk-activate";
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
});
afterAll(() => stopServer());

const ALL = "임시저장 전체 활성 등록";
const draft = (propertyId: number, over = {}) =>
  buildMockProperty({
    propertyId,
    name: `임시 ${propertyId}`,
    registrationStage: "DRAFT",
    ...over,
  });
const drafts = (count: number, over = {}) =>
  Array.from({ length: count }, (_, index) => draft(1_000 + index, over));

type SliceBody = {
  criteria: Record<string, unknown>;
  size: number;
  page?: number;
  cursor?: string;
};

/** 100건씩 모으는 요청만 기록한다(화면 목록은 25건씩 읽는다). */
function captureCollects() {
  const bodies: SliceBody[] = [];
  server.use(
    http.post("/api/properties/slice", async ({ request }) => {
      const body = (await request.clone().json()) as SliceBody;
      if (body.size === 100) bodies.push(body);
      return undefined;
    }),
  );
  return bodies;
}

function capturePatches(
  respond: (id: number, count: number) => Response | undefined | Promise<void>,
) {
  const sent: Array<{ id: number; version: string | null }> = [];
  server.use(
    http.patch("/api/properties/:propertyId", async ({ params, request }) => {
      const id = Number(params.propertyId);
      sent.push({ id, version: request.headers.get("If-Match") });
      return (await respond(id, sent.length)) ?? undefined;
    }),
  );
  return sent;
}

async function openAll(user: ReturnType<typeof userEvent.setup>) {
  renderOffice(<PropertyListScreen />, { role: "OWNER" });
  const button = await screen.findByRole("button", { name: ALL });
  await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
  await user.click(button);
}

async function startAll(user: ReturnType<typeof userEvent.setup>) {
  await openAll(user);
  const dialog = await screen.findByRole("dialog", { name: /활성 등록하시겠습니까/ });
  const submit = within(dialog).getByRole("button", { name: "활성 등록" });
  await waitFor(() => expect(submit.getAttribute("aria-disabled")).toBeNull());
  await user.click(submit);
}

const count = (dialog: HTMLElement, label: string) =>
  within(dialog).getByText(label, { selector: "dt" }).nextElementSibling?.textContent;

describe("조회 결과 전체 활성 등록", () => {
  it("지금 조건에 맞는 임시저장 매물을 모든 쪽에서 모아 범위와 건수를 먼저 알린다", async () => {
    setMockPropertyState({
      properties: [
        ...drafts(228),
        ...Array.from({ length: 52 }, (_, index) => draft(3_000 + index, { address: null })),
        buildMockProperty({ propertyId: 9, name: "이미 활성" }),
      ],
    });
    const collects = captureCollects();
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByRole("option", { name: "이중개" });
    await user.selectOptions(screen.getByLabelText("담당자"), "이중개");
    const button = screen.getByRole("button", { name: ALL });
    await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
    await user.click(button);
    const dialog = await screen.findByRole("dialog", {
      name: "임시저장 매물 280건을 활성 등록하시겠습니까?",
    });
    expect(collects).toHaveLength(3);
    expect(collects.map((body) => body.criteria.registrationStage)).toEqual(Array(3).fill("DRAFT"));
    expect(collects.every((body) => body.criteria.managingMembershipId === 2)).toBe(true);
    expect(collects.map((body) => body.page)).toEqual([0, undefined, undefined]);
    expect(
      within(dialog).getByText(/조회 결과 전체의 임시저장 매물 \(담당자 이중개\)/),
    ).not.toBeNull();
    expect(count(dialog, "등록할 매물")).toBe("228건");
    expect(count(dialog, "주소가 없어 건너뛸 매물")).toBe("52건");
    const list = within(dialog).getByRole("list", { name: "주소가 없는 매물" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(50);
    expect(within(dialog).getByText("외 2건")).not.toBeNull();
  });

  it("cursor를 주지 않는 옛 서버에서는 쪽 번호로 이어 읽고 겹친 매물은 한 번만 담는다", async () => {
    setMockPropertyState({ properties: drafts(3) });
    const rows = mockPropertyListItems();
    const pages: Array<number | undefined> = [];
    server.use(
      http.post("/api/properties/slice", async ({ request }) => {
        const { page = 0 } = (await request.json()) as SliceBody;
        pages.push(page);
        const items = page === 0 ? rows.slice(0, 2) : rows.slice(1);
        return HttpResponse.json({ items, page, size: 100, hasNext: page === 0 });
      }),
    );
    const result = await collectDraftProperties({}, undefined, {
      signal: new AbortController().signal,
      onProgress: () => undefined,
    });
    expect(pages).toEqual([0, 1]);
    expect(result.targets.map((item) => item.propertyId)).toEqual([1_000, 1_001, 1_002]);
    expect(result.truncated).toBe(false);
  });

  it("주소가 있는 매물 1,000건까지만 담고 더 있다고 확인 창에 먼저 알린다", async () => {
    setMockPropertyState({ properties: [draft(5, { address: null }), ...drafts(1_001)] });
    const user = userEvent.setup();
    await openAll(user);
    const dialog = await screen.findByRole("dialog", { name: /1,001건을 활성 등록하시겠습니까/ });
    expect(count(dialog, "등록할 매물")).toBe("1,000건");
    expect(within(dialog).getByText(/매물이 더 있어 앞의 1,000건만 등록합니다/)).not.toBeNull();
  });

  it("모으는 동안 취소하면 요청을 끊고 아무것도 등록하지 않는다", async () => {
    setMockPropertyState({ properties: drafts(2) });
    const sent = capturePatches(() => undefined);
    let aborted = false;
    server.use(
      http.post("/api/properties/slice", async ({ request }) => {
        const body = (await request.clone().json()) as SliceBody;
        if (body.size !== 100) return undefined;
        request.signal.addEventListener("abort", () => (aborted = true));
        await delay(200);
        return undefined;
      }),
    );
    const user = userEvent.setup();
    await openAll(user);
    const dialog = await screen.findByRole("dialog", { name: "등록할 매물을 모으고 있습니다." });
    await user.click(within(dialog).getByRole("button", { name: "취소" }));
    await waitFor(() => expect(aborted).toBe(true));
    await delay(250);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent).toHaveLength(0);
  });

  it("모으지 못하면 이유를 알리고 처음부터 다시 모은다", async () => {
    setMockPropertyState({ properties: drafts(2) });
    let failing = true;
    server.use(
      http.post("/api/properties/slice", async ({ request }) => {
        const body = (await request.clone().json()) as SliceBody;
        return body.size === 100 && failing ? errorResponse(500, "INTERNAL", "오류") : undefined;
      }),
    );
    const user = userEvent.setup();
    await openAll(user);
    const retry = await screen.findByRole("button", { name: "다시 시도" });
    failing = false;
    await user.click(retry);
    expect(await screen.findByRole("dialog", { name: /매물 2건을 활성 등록/ })).not.toBeNull();
  });

  it("멈추면 보낸 매물까지만 끝내고, 남은 매물만 다시 시도한다", async () => {
    setMockPropertyState({ properties: drafts(3) });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const sent = capturePatches((_id, order) => (order === 1 ? held : undefined));
    const user = userEvent.setup();
    await startAll(user);
    await user.click(await screen.findByRole("button", { name: "멈추기" }));
    release();
    const notice = await screen.findByRole("dialog", { name: "매물 1건을 활성 등록했습니다." });
    expect(sent).toHaveLength(1);
    expect(within(notice).getByText(/요청하신 대로 멈췄습니다/)).not.toBeNull();
    expect(count(notice, "대상")).toBe("3건");
    expect(count(notice, "처리하지 않음")).toBe("2건");
    // 그 사이 다른 사람이 등록한 매물은 다시 보내지 않고, 수정된 매물은 최신 버전으로 보낸다.
    const [first, second] = getMockPropertyState().properties.filter(
      (item) => item.registrationStage === "DRAFT",
    );
    setMockPropertyState({
      properties: getMockPropertyState().properties.map((item) => {
        if (item === first) return { ...item, registrationStage: "ACTIVE" };
        return item === second ? { ...item, version: 7 } : item;
      }),
    });
    await user.click(within(notice).getByRole("button", { name: "남은 2건 다시 시도" }));
    const again = await screen.findByRole("dialog", { name: "매물 3건을 활성 등록했습니다." });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ id: second?.propertyId, version: expect.stringContaining("7") });
    expect(within(again).queryByRole("button", { name: /다시 시도/ })).toBeNull();
  });

  it("요청이 많다는 답을 받으면 멈추고 보내지 않은 건수와 대기 시간을 알린다", async () => {
    setMockPropertyState({ properties: drafts(4) });
    const sent = capturePatches((_id, order) =>
      order === 2
        ? errorResponse(429, "RATE_LIMITED", "많음", { retryAfterSeconds: 30 })
        : undefined,
    );
    const user = userEvent.setup();
    await startAll(user);
    const notice = await screen.findByRole("dialog", { name: "매물 1건을 활성 등록했습니다." });
    expect(sent).toHaveLength(2);
    expect(within(notice).getByText(/요청이 많아 중간에 멈췄습니다/)).not.toBeNull();
    expect(count(notice, "처리하지 않음")).toBe("3건");
    expect(count(notice, "실패")).toBe("0건");
    const retry = within(notice).getByRole("button", { name: /남은 3건 다시 시도/ });
    expect(retry.getAttribute("aria-disabled")).toBe("true");
  });

  it("결과를 알 수 없는 응답이 3건 이어지면 멈추고 실패라고 하지 않는다", async () => {
    setMockPropertyState({ properties: drafts(5) });
    const sent = capturePatches(() => HttpResponse.error());
    const user = userEvent.setup();
    await startAll(user);
    const notice = await screen.findByRole("dialog", {
      name: "활성 등록을 확인한 매물이 없습니다.",
    });
    expect(sent).toHaveLength(3);
    expect(count(notice, "확인 못 함")).toBe("3건");
    expect(count(notice, "실패")).toBe("0건");
    expect(count(notice, "처리하지 않음")).toBe("2건");
    expect(within(notice).getByRole("button", { name: "남은 5건 다시 시도" })).not.toBeNull();
  });

  it("계정이 바뀌면 결과 창을 닫아 이전 계정의 매물을 보이거나 다시 보내지 않는다", async () => {
    setMockPropertyState({ properties: drafts(1) });
    const sent = capturePatches(() => errorResponse(409, "VERSION_CONFLICT", "충돌"));
    const user = userEvent.setup();
    await startAll(user);
    await screen.findByRole("button", { name: "남은 1건 다시 시도" });
    act(() => forgetConfirmedSessionPrincipalInTab("member"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it("화면을 떠나면 남은 매물을 보내지 않는다", async () => {
    setMockPropertyState({ properties: drafts(3) });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const sent = capturePatches(() => held);
    const user = userEvent.setup();
    await startAll(user);
    await waitFor(() => expect(sent).toHaveLength(1));
    cleanup();
    release();
    await delay(100);
    expect(sent).toHaveLength(1);
  });

  it("보관 목록, 활성 단계, 중개 가능 조건에서는 전체 등록 단추를 보이지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByRole("button", { name: ALL });
    const stage = screen.getByLabelText("등록 단계");
    await user.selectOptions(stage, "ACTIVE");
    expect(screen.queryByRole("button", { name: ALL })).toBeNull();
    await user.selectOptions(stage, "");
    expect(screen.getByRole("button", { name: ALL })).not.toBeNull();
    for (const name of ["중개 가능한 거래만", "보관된 매물만 보기"]) {
      await user.click(screen.getByRole("switch", { name }));
      expect(screen.queryByRole("button", { name: ALL })).toBeNull();
      await user.click(screen.getByRole("switch", { name }));
    }
  });
});

describe("일괄 보관 다시 시도", () => {
  async function archiveAll(user: ReturnType<typeof userEvent.setup>) {
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByRole("link", { name: "첫째" });
    await user.click(screen.getByLabelText("전체 선택"));
    await user.click(screen.getByRole("button", { name: "보관" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "보관" }),
    );
  }

  it("연결이 끊기면 실패라고 하지 않고, 처리하지 못한 매물만 다시 보관한다", async () => {
    setMockPropertyState({
      properties: [
        buildMockProperty({ propertyId: 1, name: "첫째" }),
        buildMockProperty({ propertyId: 2, name: "둘째" }),
      ],
    });
    const sent: number[] = [];
    server.use(
      http.delete("/api/properties/:id", ({ params }) => {
        sent.push(Number(params.id));
        return params.id === "2" && sent.length <= 2 ? HttpResponse.error() : undefined;
      }),
    );
    const user = userEvent.setup();
    await archiveAll(user);
    const notice = await screen.findByRole("dialog", { name: "매물 처리 결과를 확인해 주세요." });
    const unknown = within(notice).getByRole("list", { name: "결과를 확인하지 못한 매물" });
    expect(within(unknown).getByText("둘째")).not.toBeNull();
    expect(within(notice).queryByRole("list", { name: "처리하지 못한 매물" })).toBeNull();
    await user.click(within(notice).getByRole("button", { name: "1건 다시 시도" }));
    await screen.findByRole("dialog", { name: "매물 보관이 완료되었습니다." });
    expect(sent).toEqual([1, 2, 2]);
    expect(getMockPropertyState().properties.every((item) => item.deletedAt)).toBe(true);
  });

  it("확인한 뒤 내용이 바뀐 임시저장 매물은 다시 시도로 지우지 않고 다시 고르게 한다", async () => {
    setMockPropertyState({ properties: [draft(1, { name: "첫째", version: 1 })] });
    let sent = 0;
    server.use(
      http.delete("/api/properties/:id", () => {
        sent += 1;
        return errorResponse(409, "VERSION_CONFLICT", "충돌");
      }),
    );
    const user = userEvent.setup();
    await archiveAll(user);
    const retry = await screen.findByRole("button", { name: "1건 다시 시도" });
    setMockPropertyState({
      properties: getMockPropertyState().properties.map((item) => ({ ...item, version: 2 })),
    });
    await user.click(retry);
    expect(await screen.findByText(/최신 내용을 확인한 뒤 다시 선택/)).not.toBeNull();
    expect(sent).toBe(1);
    expect(screen.queryByRole("button", { name: /다시 시도/ })).toBeNull();
  });
});

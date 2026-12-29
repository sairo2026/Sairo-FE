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
import { assignableMembersKey } from "@/shared/session/assignable-members";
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

/** 매물 상세 조회를 붙잡아 두고 요청 수를 센다. */
function holdReads() {
  let reads = 0;
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  server.use(
    http.get("/api/properties/:id", async () => {
      reads += 1;
      await held;
      return undefined;
    }),
  );
  return { count: () => reads, release };
}

let listsDenied = false;
let answerLists: () => void = () => undefined;
let heldLists = 0;
/** 이제부터 목록 조회를 붙잡아 두었다가 answerLists를 부르면 거부한다. listsDenied를 끄면 다시 응답한다. */
function denyLists() {
  listsDenied = true;
  heldLists = 0;
  const held = new Promise<void>((resolve) => (answerLists = resolve));
  server.use(
    http.post("/api/properties/slice", async () => {
      heldLists += 1;
      await held;
      return listsDenied ? errorResponse(403, "FORBIDDEN", "권한 없음") : undefined;
    }),
  );
}

async function expectBlockedRetry(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  sentCount: () => number,
) {
  // 목록 응답이 늦는 동안에도 다시 시도할 수 없다. 보관은 이때 확인 창에 머물러 아직 단추가 없다.
  await waitFor(() => expect(heldLists).toBeGreaterThan(0));
  const before = sentCount();
  const early = screen.queryByRole("button", { name });
  if (early) {
    expect(early.getAttribute("aria-disabled")).toBe("true");
    await user.click(early);
  }
  await delay(50);
  expect(sentCount()).toBe(before);
  answerLists();
  await screen.findByRole("button", { name: "목록 다시 확인" });
  const retry = screen.getByRole("button", { name });
  expect(retry.getAttribute("aria-disabled")).toBe("true");
  await user.click(retry);
  expect(sentCount()).toBe(before);
  listsDenied = false;
  await user.click(screen.getByRole("button", { name: "목록 다시 확인" }));
  await waitFor(() => expect(retry.getAttribute("aria-disabled")).toBeNull());
  await user.click(retry);
}

async function openAll(user: ReturnType<typeof userEvent.setup>) {
  const view = renderOffice(<PropertyListScreen />, { role: "OWNER" });
  const button = await screen.findByRole("button", { name: ALL });
  await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
  await user.click(button);
  return view;
}

async function startAll(
  user: ReturnType<typeof userEvent.setup>,
  beforeSubmit: () => void = () => undefined,
) {
  const view = await openAll(user);
  const dialog = await screen.findByRole("dialog", { name: /활성 등록하시겠습니까/ });
  const submit = within(dialog).getByRole("button", { name: "활성 등록" });
  await waitFor(() => expect(submit.getAttribute("aria-disabled")).toBeNull());
  beforeSubmit();
  await user.click(submit);
  return view;
}

const count = (dialog: HTMLElement, label: string) =>
  within(dialog).getByText(label, { selector: "dt" }).nextElementSibling?.textContent;

/** 처리 뒤 목록을 다시 읽는 동안에는 다시 시도 단추가 잠시 막혀 있다. */
async function clickWhenReady(user: ReturnType<typeof userEvent.setup>, name: string) {
  const button = await screen.findByRole("button", { name });
  await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
  await user.click(button);
}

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
      name: "임시저장 매물 228건을 활성 등록하시겠습니까?",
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
    expect(result.leftover).toEqual({ deferred: 0, unread: null });
  });

  it("주소가 있는 매물 1,000건까지만 담고 더 있다고 확인 창에 먼저 알린다", async () => {
    setMockPropertyState({ properties: [draft(5, { address: null }), ...drafts(1_001)] });
    const user = userEvent.setup();
    await openAll(user);
    const dialog = await screen.findByRole("dialog", { name: /1,000건을 활성 등록하시겠습니까/ });
    expect(count(dialog, "등록할 매물")).toBe("1,000건");
    expect(
      within(dialog).getByText(/확인하지 않은 임시저장 매물이 1건 더 있습니다/),
    ).not.toBeNull();
  });

  it("앞서 등록하지 못한 1,000건은 미루고 뒤의 매물부터 모은 뒤, 자리가 남으면 다시 담는다", async () => {
    setMockPropertyState({ properties: drafts(1_300) });
    const collect = (tried: readonly number[]) =>
      collectDraftProperties({}, undefined, {
        signal: new AbortController().signal,
        onProgress: () => undefined,
        tried,
      });
    const ids = (from: number, length: number) =>
      Array.from({ length }, (_, index) => from + index);

    const first = await collect([]);
    const firstIds = first.targets.map((item) => item.propertyId);
    expect(firstIds).toEqual(ids(1_000, 1_000));
    expect(first.leftover).toEqual({ deferred: 0, unread: { count: 300, isMinimum: false } });

    // 1,000건이 모두 실패했다. 뒤의 300건을 먼저 담고 남은 자리에 오래전에 시도한 700건을 담는다.
    const second = await collect(firstIds);
    const secondIds = second.targets.map((item) => item.propertyId);
    expect(secondIds).toEqual([...ids(2_000, 300), ...ids(1_000, 700)]);
    expect(second.leftover).toEqual({ deferred: 300, unread: null });

    // 모두 시도한 뒤에는 가장 오래전에 시도한 300건부터 돌아가며 담는다.
    const third = await collect([...ids(1_700, 300), ...secondIds]);
    expect(third.targets.slice(0, 300).map((item) => item.propertyId)).toEqual(ids(1_700, 300));
    expect(third.leftover).toEqual({ deferred: 300, unread: null });
  }, 30_000);

  it("등록하지 못한 매물을 기억해 다음 전체 등록에서 뒤로 미루고, 계정이 바뀌면 잊는다", async () => {
    setMockPropertyState({ properties: drafts(3) });
    const failing = 1_000;
    const sent = capturePatches((id) =>
      id === failing ? errorResponse(409, "VERSION_CONFLICT", "충돌") : undefined,
    );
    const user = userEvent.setup();
    await startAll(user);
    await screen.findByRole("dialog", { name: "매물 2건을 활성 등록했습니다." });
    await user.click(screen.getByRole("button", { name: "확인" }));
    setMockPropertyState({
      properties: [...getMockPropertyState().properties, draft(5_000)],
    });
    const again = async () => {
      sent.length = 0;
      await clickWhenReady(user, ALL);
      const dialog = await screen.findByRole("dialog", { name: /활성 등록하시겠습니까/ });
      const submit = within(dialog).getByRole("button", { name: "활성 등록" });
      await waitFor(() => expect(submit.getAttribute("aria-disabled")).toBeNull());
      await user.click(submit);
      await screen.findByRole("dialog", { name: /활성 등록했습니다|확인한 매물이 없습니다/ });
      return sent.map((item) => item.id);
    };
    expect(await again()).toEqual([5_000, failing]);
    act(() => forgetConfirmedSessionPrincipalInTab("member"));
    setMockPropertyState({
      properties: [...getMockPropertyState().properties, draft(5_001)],
    });
    expect(await again()).toEqual([failing, 5_001]);
  });

  it("주소 없는 매물이 앞의 100쪽을 채워도 뒤의 매물까지 모은다", async () => {
    setMockPropertyState({ properties: [draft(1, { address: null })] });
    const [row] = mockPropertyListItems();
    const PAGES = 101;
    server.use(
      http.post("/api/properties/slice", async ({ request }) => {
        const { cursor } = (await request.json()) as SliceBody;
        const page = Number(cursor ?? 0);
        const isLast = page === PAGES;
        return HttpResponse.json({
          items: isLast
            ? [{ ...row, propertyId: 9, address: "서울특별시 종로구 시험로 1" }]
            : Array.from({ length: 100 }, (_, index) => ({
                ...row,
                propertyId: 1_000 + page * 100 + index,
              })),
          page,
          size: 100,
          hasNext: !isLast,
          nextCursor: isLast ? null : String(page + 1),
        });
      }),
    );
    const result = await collectDraftProperties({}, undefined, {
      signal: new AbortController().signal,
      onProgress: () => undefined,
    });
    expect(result.targets).toHaveLength(PAGES * 100 + 1);
    expect(result.targets.at(-1)?.propertyId).toBe(9);
    expect(result.leftover).toEqual({ deferred: 0, unread: null });
  }, 30_000);

  it("다음 쪽 위치가 그대로면 끝없이 읽지 않고 실패로 알린다", async () => {
    setMockPropertyState({ properties: drafts(1) });
    let reads = 0;
    server.use(
      http.post("/api/properties/slice", () => {
        reads += 1;
        return HttpResponse.json({
          items: mockPropertyListItems(),
          page: 0,
          size: 100,
          hasNext: true,
          nextCursor: "same",
        });
      }),
    );
    await expect(
      collectDraftProperties({}, undefined, {
        signal: new AbortController().signal,
        onProgress: () => undefined,
      }),
    ).rejects.toThrow();
    expect(reads).toBe(2);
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
    await waitFor(() => expect(retry.getAttribute("aria-disabled")).toBeNull());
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
    await clickWhenReady(user, "남은 2건 다시 시도");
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

  it.each(["멈추기", "계정 전환", "화면 이탈"])(
    "다시 시도하며 최신 상태를 읽는 사이의 %s 뒤에는 등록을 보내지 않는다",
    async (how) => {
      setMockPropertyState({ properties: drafts(2) });
      const sent = capturePatches(() => errorResponse(409, "VERSION_CONFLICT", "충돌"));
      const user = userEvent.setup();
      await startAll(user);
      const retry = await screen.findByRole("button", { name: "남은 2건 다시 시도" });
      expect(sent).toHaveLength(2);
      const reads = holdReads();
      await waitFor(() => expect(retry.getAttribute("aria-disabled")).toBeNull());
      await user.click(retry);
      await waitFor(() => expect(reads.count()).toBe(1));
      if (how === "멈추기") await user.click(screen.getByRole("button", { name: "멈추기" }));
      else if (how === "계정 전환") act(() => forgetConfirmedSessionPrincipalInTab("member"));
      else cleanup();
      reads.release();
      if (how === "멈추기") {
        expect(await screen.findByText(/요청하신 대로 멈췄습니다/)).not.toBeNull();
      }
      await delay(100);
      expect(reads.count()).toBe(1);
      expect(sent).toHaveLength(2);
    },
  );

  it.each([
    ["조회할 수 없으면", 403, "FORBIDDEN"],
    ["찾을 수 없으면", 404, "RESOURCE_NOT_FOUND"],
  ])("결과를 모르는 매물을 다시 읽었을 때 %s 실패로 바꾸지 않는다", async (_name, status, code) => {
    setMockPropertyState({ properties: drafts(1) });
    const sent = capturePatches(() => HttpResponse.error());
    const user = userEvent.setup();
    await startAll(user);
    const retry = await screen.findByRole("button", { name: "남은 1건 다시 시도" });
    server.use(http.get("/api/properties/:id", () => errorResponse(status, code, "오류")));
    await waitFor(() => expect(retry.getAttribute("aria-disabled")).toBeNull());
    await user.click(retry);
    expect(await screen.findByText(/등록됐는지 확인하지 못했습니다. 매물 목록/)).not.toBeNull();
    const notice = screen.getByRole("dialog");
    expect(count(notice, "확인 못 함")).toBe("1건");
    expect(count(notice, "실패")).toBe("0건");
    expect(sent).toHaveLength(1);
  });

  it("결과를 모르던 요청이 뒤늦게 처리돼 버전이 어긋나면 다음 시도에서 완료로 확인한다", async () => {
    setMockPropertyState({ properties: drafts(1) });
    const sent = capturePatches((_id, order) => {
      if (order === 1) return HttpResponse.error();
      setMockPropertyState({ properties: [draft(1_000, { registrationStage: "ACTIVE" })] });
      return errorResponse(409, "VERSION_CONFLICT", "충돌");
    });
    const user = userEvent.setup();
    await startAll(user);
    await clickWhenReady(user, "남은 1건 다시 시도");
    await waitFor(() => expect(sent).toHaveLength(2));
    const notice = await screen.findByRole("dialog", {
      name: "활성 등록을 확인한 매물이 없습니다.",
    });
    expect(count(notice, "확인 못 함")).toBe("1건");
    await clickWhenReady(user, "남은 1건 다시 시도");
    await screen.findByRole("dialog", { name: "매물 1건을 활성 등록했습니다." });
    expect(sent).toHaveLength(2);
  });

  it("결과 창에서 담당자 목록을 읽지 못하면 다시 불러온 뒤 다시 시도할 수 있다", async () => {
    setMockPropertyState({ properties: drafts(1) });
    capturePatches((_id, order) =>
      order === 1 ? errorResponse(409, "VERSION_CONFLICT", "충돌") : undefined,
    );
    const user = userEvent.setup();
    const { queryClient } = await startAll(user);
    const retry = await screen.findByRole("button", { name: "남은 1건 다시 시도" });
    let failing = true;
    server.use(
      http.get("/api/offices/current/memberships", () =>
        failing ? errorResponse(500, "INTERNAL", "오류") : undefined,
      ),
    );
    await act(() => queryClient.invalidateQueries({ queryKey: assignableMembersKey }));
    expect(await screen.findByText(/담당자 목록을 불러오지 못했습니다/)).not.toBeNull();
    expect(retry.getAttribute("aria-disabled")).toBe("true");
    failing = false;
    await user.click(screen.getByRole("button", { name: "다시 불러오기" }));
    await waitFor(() => expect(retry.getAttribute("aria-disabled")).toBeNull());
    await user.click(retry);
    await screen.findByRole("dialog", { name: "매물 1건을 활성 등록했습니다." });
  });

  it("등록 뒤 목록 조회가 거부되면 결과를 남기고, 목록을 다시 확인한 뒤에만 다시 시도한다", async () => {
    setMockPropertyState({ properties: drafts(1) });
    const sent = capturePatches((_id, order) =>
      order === 1 ? errorResponse(409, "VERSION_CONFLICT", "충돌") : undefined,
    );
    const user = userEvent.setup();
    await startAll(user, denyLists);
    // 결과는 목록을 기다리지 않고 바로 보인다.
    expect(await screen.findByRole("button", { name: "남은 1건 다시 시도" })).not.toBeNull();
    expect(screen.getByText(/매물 목록을 다시 확인하고 있습니다/)).not.toBeNull();
    await expectBlockedRetry(user, "남은 1건 다시 시도", () => sent.length);
    await screen.findByRole("dialog", { name: "매물 1건을 활성 등록했습니다." });
    expect(sent).toHaveLength(2);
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
  async function archiveAll(
    user: ReturnType<typeof userEvent.setup>,
    beforeSubmit: () => void = () => undefined,
  ) {
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByRole("link", { name: "첫째" });
    await user.click(screen.getByLabelText("전체 선택"));
    await user.click(screen.getByRole("button", { name: "보관" }));
    const submit = within(await screen.findByRole("dialog")).getByRole("button", { name: "보관" });
    beforeSubmit();
    await user.click(submit);
  }

  function captureDeletes(respond: (order: number) => Response | undefined) {
    const sent: number[] = [];
    server.use(
      http.delete("/api/properties/:id", ({ params }) => {
        sent.push(Number(params.id));
        return respond(sent.length);
      }),
    );
    return sent;
  }

  it.each(["계정 전환", "화면 이탈"])(
    "다시 시도하며 최신 상태를 읽는 사이의 %s 뒤에는 보관을 보내지 않는다",
    async (how) => {
      setMockPropertyState({ properties: [buildMockProperty({ propertyId: 1, name: "첫째" })] });
      const sent = captureDeletes(() => errorResponse(409, "VERSION_CONFLICT", "충돌"));
      const user = userEvent.setup();
      await archiveAll(user);
      const retry = await screen.findByRole("button", { name: "1건 다시 시도" });
      const reads = holdReads();
      await user.click(retry);
      await waitFor(() => expect(reads.count()).toBe(1));
      if (how === "계정 전환") act(() => forgetConfirmedSessionPrincipalInTab("member"));
      else cleanup();
      reads.release();
      await delay(100);
      expect(sent).toHaveLength(1);
      expect(screen.queryByRole("dialog")).toBeNull();
    },
  );

  it("결과를 모르는 매물을 다시 읽었을 때 찾을 수 없으면 처리했다고 세지 않는다", async () => {
    setMockPropertyState({
      properties: [
        buildMockProperty({ propertyId: 1, name: "첫째" }),
        draft(2, { name: "임시 둘째" }),
      ],
    });
    const sent = captureDeletes((order) => (order <= 2 ? HttpResponse.error() : undefined));
    const user = userEvent.setup();
    await archiveAll(user);
    const retry = await screen.findByRole("button", { name: "2건 다시 시도" });
    server.use(
      http.get("/api/properties/:id", () => errorResponse(404, "RESOURCE_NOT_FOUND", "없음")),
    );
    await user.click(retry);
    expect(await screen.findAllByText(/처리됐는지 확인하지 못했습니다/)).toHaveLength(2);
    const unknown = screen.getByRole("list", { name: "결과를 확인하지 못한 매물" });
    expect(within(unknown).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("list", { name: "처리하지 못한 매물" })).toBeNull();
    expect(sent).toHaveLength(2);
  });

  it("보관 뒤 목록 조회가 거부되면 결과를 남기고, 목록을 다시 확인한 뒤에만 다시 시도한다", async () => {
    setMockPropertyState({ properties: [buildMockProperty({ propertyId: 1, name: "첫째" })] });
    const sent = captureDeletes((order) =>
      order === 1 ? errorResponse(409, "VERSION_CONFLICT", "충돌") : undefined,
    );
    const user = userEvent.setup();
    await archiveAll(user, denyLists);
    await expectBlockedRetry(user, "1건 다시 시도", () => sent.length);
    await screen.findByRole("dialog", { name: "매물 보관이 완료되었습니다." });
    expect(sent).toHaveLength(2);
  });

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

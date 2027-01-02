// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import {
  buildMockCustomer,
  getMockCustomerState,
  resetMockCustomerState,
  setMockCustomerState,
} from "@/mocks/handlers/customer";
import {
  resetMockCustomerActivity,
  setMockCustomerActivity,
} from "@/mocks/handlers/customer-activity";
import {
  buildMockProperty,
  resetMockPropertyState,
  setMockPropertyState,
} from "@/mocks/handlers/property";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import { SESSION_CHANNEL_NAME } from "@/shared/session/session-broadcast";
import { forgetConfirmedSessionPrincipalInTab } from "@/shared/session/session-principal";
import { renderOffice } from "@/shared/testing/office-render";
import type { RenderOptions } from "@/shared/testing/office-render";
import { MatchingCustomersPanel } from "./matching-customers-panel";
import { PropertyDetailScreen } from "./property-detail-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/properties/501",
}));

const URL_PATH = "/api/properties/501/matching-customers";
const NONE = "조건에 맞는 고객이 없습니다.";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  server.events.removeAllListeners();
  resetMockCustomerState();
  resetMockCustomerActivity();
  resetMockPropertyState();
  resetMockWorkFeatures();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterAll(() => stopServer());

/** 계약의 응답 모양 그대로인 희망 조건 한 건 */
function demand(conditionId: number, customerId: number, customerName: string, extra = {}) {
  return {
    conditionId,
    customerId,
    customerName,
    phone: "010-0000-0000",
    dealType: "MONTHLY",
    categoryName: null,
    priceMin: null,
    priceMax: null,
    depositMin: 10_000_000,
    depositMax: 30_000_000,
    rentMin: null,
    rentMax: 1_000_000,
    areaMin: null,
    areaMax: null,
    moveInDate: null,
    regions: ["마포구"],
    reasons: [
      { criterion: "DEAL_TYPE", result: "MATCH" },
      { criterion: "AREA", result: "CHECK" },
    ],
    excluded: false,
    exclusion: null,
    ...extra,
  };
}

/** 담당이 아닌 고객. 번호·이름·전화번호만 온다. */
function hidden(customerId: number, customerName: string) {
  return {
    ...demand(0, customerId, customerName),
    conditionId: null,
    dealType: null,
    depositMin: null,
    depositMax: null,
    rentMax: null,
    regions: [],
    reasons: [],
    excluded: null,
    exclusion: null,
  };
}

function page(items: unknown[], nextCursor: string | null = null, unavailableReason = null) {
  return HttpResponse.json({
    items,
    size: 25,
    hasNext: nextCursor !== null,
    nextCursor,
    unavailableReason,
  });
}

/** cursor 값마다 다른 응답을 준다. 처음은 빈 문자열이다. */
function respond(byCursor: Record<string, () => Response | Promise<Response>>) {
  const calls: URLSearchParams[] = [];
  server.use(
    http.get(URL_PATH, ({ request }) => {
      const query = new URL(request.url).searchParams;
      calls.push(query);
      const answer = byCursor[query.get("cursor") ?? ""];
      return answer ? answer() : mockErrors.server();
    }),
  );
  return calls;
}

async function openMatching(options: RenderOptions = {}) {
  const user = userEvent.setup();
  const view = renderOffice(<PropertyDetailScreen propertyId={501} />, {
    role: "AGENT",
    ...options,
  });
  await user.click(await screen.findByRole("tab", { name: "맞는 고객" }));
  return { user, ...view };
}

const names = () =>
  within(screen.getByRole("list", { name: "맞는 희망 고객" }))
    .getAllByRole("listitem")
    .map((row) => within(row).getAllByRole("link")[0]?.textContent);

describe("맞는 고객 찾기를 보이는 곳", () => {
  it.each([
    ["기능 묶음이 없는 이전 서버", null],
    ["찾기를 꺼 둔 서버", { recommendationReasons: false, matchExclusion: true }],
  ])("%s에서는 지금 탭 그대로이고 찾기를 부르지 않는다", async (_, features) => {
    setMockWorkFeatures(features);
    const paths: string[] = [];
    server.events.on("request:start", ({ request }) => paths.push(new URL(request.url).pathname));
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    await screen.findByRole("heading", { name: "국민대 앞 아파트" });
    await waitFor(() => expect(paths).toContain("/api/work/features"));
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "기본 정보",
      "거래 제안",
      "소유·점유·이력",
      "사진",
    ]);
    expect(paths).not.toContain(URL_PATH);
  });

  it("중개보조원에게는 보이지 않고, 탭을 열기 전에는 고객을 부르지 않는다", async () => {
    const paths: string[] = [];
    server.events.on("request:start", ({ request }) => paths.push(new URL(request.url).pathname));
    const view = renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "DEPUTY" });
    await screen.findByRole("heading", { name: "국민대 앞 아파트" });
    await waitFor(() => expect(paths).toContain("/api/work/features"));
    expect(screen.queryByRole("tab", { name: "맞는 고객" })).toBeNull();
    view.unmount();
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByRole("tab", { name: "맞는 고객" })).not.toBeNull();
    expect(paths).not.toContain(URL_PATH);
  });
});

describe("찾은 고객", () => {
  it("희망 조건과 맞는 이유를 보이고 고객 상세와 방문 조율로 잇는다", async () => {
    await openMatching();
    const link = await screen.findByRole("link", { name: "김수요" });
    expect(link.getAttribute("href")).toBe("/customers/301");
    const row = link.closest("li");
    expect(row?.textContent).toContain(
      "월세 · 아파트 · 보증금 1,000만원 ~ 3,000만원 · 월세 하한 없음 ~ 100만원 · 전용면적 40.00㎡ ~ 80.00㎡ · 입주 희망 2026-12-01 · 성북구",
    );
    expect(row?.textContent).toContain("맞는 조건: 거래유형");
    expect(row?.textContent).toContain("확인 필요: 입주일");
    // 주소에는 번호만 싣고, 연락은 저절로 보내지 않는다.
    expect(screen.getByRole("link", { name: "김수요 방문 조율 만들기" }).getAttribute("href")).toBe(
      "/coordinations/new?propertyId=501&customerId=301",
    );
    expect(screen.queryByRole("button", { name: /보내기|발송|문자/ })).toBeNull();
    expect(screen.getByText("맞는 고객을 모두 찾았습니다.")).not.toBeNull();
  });

  it("읽기 전용이면 방문 조율 만들기를 보이지 않는다", async () => {
    await openMatching({ isReadOnly: true });
    await screen.findByRole("link", { name: "김수요" });
    expect(screen.queryByRole("link", { name: /방문 조율 만들기/ })).toBeNull();
  });

  it("담당이 아닌 고객은 조건이 없다고 하지 않고 담당자만 볼 수 있다고 적는다", async () => {
    const [first] = getMockCustomerState().customers;
    setMockCustomerState({
      customers: [
        ...getMockCustomerState().customers,
        buildMockCustomer({
          customerId: 310,
          name: "이희망",
          managingMembershipId: 1,
          demandConditions: (first?.demandConditions ?? []).flatMap((item) => [
            { ...item, conditionId: 90 },
            { ...item, conditionId: 91 },
          ]),
        }),
      ],
    });
    setMockCustomerActivity({ matchingViewerId: 2 });
    await openMatching();
    const row = (await screen.findByRole("link", { name: "이희망" })).closest("li");
    expect(row?.textContent).toContain("희망 조건은 담당자만 볼 수 있음");
    expect(row?.textContent).not.toMatch(/없음 ~|조건 없음|맞는 조건/);
    expect(names()).toEqual(["이희망", "김수요"]);
  });

  it("더 찾기로 다시 나온 담당 아닌 고객은 더하지 않고, 같은 고객의 다른 조건은 남긴다", async () => {
    const calls = respond({
      "": () => page([hidden(7, "김하늘"), demand(31, 8, "박바다")], "a"),
      a: () => page([hidden(7, "김하늘"), hidden(9, "최구름"), demand(30, 8, "박바다")], "b"),
      b: () => page([hidden(7, "김하늘")], "c"),
      c: () => page([]),
    });
    const { user } = await openMatching();
    await user.click(await screen.findByRole("button", { name: "더 찾기" }));
    await waitFor(() => expect(names()).toEqual(["김하늘", "박바다", "최구름", "박바다"]));
    await user.click(screen.getByRole("button", { name: "더 찾기" }));
    expect(await screen.findByText(/새로 나온 고객이 없습니다/)).not.toBeNull();
    expect(names()).toHaveLength(4);
    await user.click(screen.getByRole("button", { name: "더 찾기" }));
    expect(await screen.findByText("맞는 고객을 모두 찾았습니다.")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "더 찾기" })).toBeNull();
    expect(calls.map((query) => query.get("cursor"))).toEqual([null, "a", "b", "c"]);
  });

  it("이어 찾는 사이 담당에서 빠진 고객은 앞서 받은 희망 조건과 뺀 기록까지 지운다", async () => {
    const exclusion = {
      reason: "ALREADY_SHOWN",
      excludedAt: "2026-11-10T09:00:00+09:00",
      excludedByName: "김대표",
    };
    respond({
      "": () =>
        page(
          [
            demand(31, 7, "김하늘", { excluded: true, exclusion }),
            demand(30, 7, "김하늘"),
            demand(29, 8, "박바다"),
          ],
          "a",
        ),
      a: () => page([hidden(7, "김하늘")]),
    });
    const { user } = await openMatching();
    expect(await screen.findByText(/추천에서 뺌 · 이미 안내함/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "더 찾기" }));
    await waitFor(() => expect(names()).toEqual(["김하늘", "박바다"]));
    const row = screen.getByRole("link", { name: "김하늘" }).closest("li");
    expect(row?.textContent).toContain("희망 조건은 담당자만 볼 수 있음");
    expect(row?.textContent).not.toMatch(/마포구|보증금|맞는 조건/);
    expect(screen.queryByText(/추천에서 뺌/)).toBeNull();
  });

  it("이어 찾는 사이 담당이 된 고객은 희망 조건으로 바꿔 보인다", async () => {
    respond({
      "": () => page([hidden(7, "김하늘")], "a"),
      a: () => page([demand(31, 7, "김하늘")]),
    });
    const { user } = await openMatching();
    await user.click(await screen.findByRole("button", { name: "더 찾기" }));
    expect(await screen.findByText(/마포구/)).not.toBeNull();
    expect(names()).toEqual(["김하늘"]);
  });

  it("서버가 같은 이어 볼 자리를 되풀이하면 다시 부르지 않고 처음부터 찾게 한다", async () => {
    const calls = respond({
      "": () => page([demand(31, 7, "김하늘")], "a"),
      a: () => page([], "a"),
    });
    const { user } = await openMatching();
    await user.click(await screen.findByRole("button", { name: "더 찾기" }));
    expect(await screen.findByRole("button", { name: "처음부터 다시 찾기" })).not.toBeNull();
    expect(names()).toEqual(["김하늘"]);
    expect(calls).toHaveLength(2);
  });

  it("비어 있어도 살펴볼 조건이 남았으면 없다고 하지 않고, 끝까지 본 뒤에만 없다고 한다", async () => {
    respond({ "": () => page([], "a"), a: () => page([]) });
    const { user } = await openMatching();
    const more = await screen.findByRole("button", { name: "더 찾기" });
    expect(screen.queryByText(NONE)).toBeNull();
    expect(screen.getByText(/아직 살펴보지 않은 희망 조건/)).not.toBeNull();
    await user.click(more);
    expect(await screen.findByText(NONE)).not.toBeNull();
  });
});

describe("찾을 수 없거나 실패한 때", () => {
  const offer = {
    offerId: 1,
    dealType: "MONTHLY" as const,
    status: "COMPLETED" as const,
    salePrice: null,
    depositAmount: 1,
    monthlyRentAmount: 1,
    premiumAmount: null,
  };
  it.each([
    ["보관한 매물", { deletedAt: "2026-11-01T09:00:00+09:00" }, /보관한 매물이라/],
    ["임시저장 매물", { registrationStage: "DRAFT" as const }, /임시저장 매물이라/],
    ["거래가 끝난 매물", { offers: [offer] }, /거래 가능한 거래 조건이 없어/],
  ])("%s은 까닭을 알리고 맞는 고객이 없다고 하지 않는다", async (_, partial, text) => {
    setMockPropertyState({
      properties: [buildMockProperty({ propertyId: 501, name: "시험 매물", ...partial })],
    });
    await openMatching();
    expect(await screen.findByText(text)).not.toBeNull();
    expect(screen.queryByText(NONE)).toBeNull();
    expect(screen.queryByRole("button", { name: "더 찾기" })).toBeNull();
  });

  it("없는 매물(404)과 찾지 못한 것(503)을 다르게 알리고 다시 찾을 수 있다", async () => {
    respond({ "": () => mockErrors.notFound() });
    const { user } = await openMatching();
    expect(await screen.findByText(/이 매물을 찾을 수 없습니다/)).not.toBeNull();
    expect(screen.queryByText(NONE)).toBeNull();
    const calls = respond({
      "": () => errorResponse(503, "SERVICE_UNAVAILABLE", "지연", { retryAfterSeconds: 5 }),
    });
    await user.click(screen.getByRole("button", { name: "다시 찾기" }));
    expect(await screen.findByText(/맞는 고객이 없다는 뜻이 아니니 5초쯤 뒤/)).not.toBeNull();
    expect(screen.queryByText(NONE)).toBeNull();
    // 오래 걸리는 조회를 저절로 되풀이하지 않는다.
    expect(calls).toHaveLength(1);
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "다시 찾기" }));
    expect(await screen.findByRole("link", { name: "김수요" })).not.toBeNull();
  });

  it("이어 찾기가 실패해도 받은 고객을 남기고 같은 자리부터 다시 찾는다", async () => {
    let isDown = true;
    const calls = respond({
      "": () => page([demand(31, 7, "김하늘")], "a"),
      a: () => (isDown ? mockErrors.maintenance() : page([demand(30, 8, "박바다")])),
    });
    const { user } = await openMatching();
    await user.click(await screen.findByRole("button", { name: "더 찾기" }));
    expect(await screen.findByRole("alert")).not.toBeNull();
    expect(names()).toEqual(["김하늘"]);
    isDown = false;
    await user.click(screen.getByRole("button", { name: "더 찾기" }));
    await waitFor(() => expect(names()).toEqual(["김하늘", "박바다"]));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(calls.map((query) => query.get("cursor"))).toEqual([null, "a", "a"]);
  });

  it("이어 볼 자리를 서버가 거절하면 받은 고객을 남기고 처음부터 찾게 한다", async () => {
    const calls = respond({
      "": () => page([demand(31, 7, "김하늘")], "old"),
      old: () => errorResponse(400, "INVALID_REQUEST", "잘못된 요청"),
    });
    const { user } = await openMatching();
    await user.click(await screen.findByRole("button", { name: "더 찾기" }));
    const again = await screen.findByRole("button", { name: "처음부터 다시 찾기" });
    expect(names()).toEqual(["김하늘"]);
    await user.click(again);
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]?.get("cursor")).toBeNull();
    expect(await screen.findByRole("button", { name: "더 찾기" })).not.toBeNull();
  });

  it("이어 찾다가 볼 권한이 없어지면 앞서 받은 고객을 숨긴다", async () => {
    respond({
      "": () => page([demand(31, 7, "김하늘")], "a"),
      a: () => mockErrors.forbidden(),
    });
    const { user } = await openMatching();
    await user.click(await screen.findByRole("button", { name: "더 찾기" }));
    await waitFor(() => expect(screen.queryByText("김하늘")).toBeNull());
    expect(screen.getByRole("alert")).not.toBeNull();
  });
});

describe("추천에서 뺀 고객 보기", () => {
  const VIEW = "추천에서 뺀 고객도 보기";
  const exclusion = {
    reason: "ALREADY_SHOWN",
    excludedAt: "2026-11-09T09:00:00+09:00",
    excludedByName: "이중개",
  };

  it("고르면 뺀 까닭과 때를 함께 보인다", async () => {
    setMockCustomerActivity({
      exclusions: [
        { ...exclusion, conditionId: 81, propertyId: 501, propertyName: "국민대 앞 아파트" },
      ],
    });
    const { user } = await openMatching();
    expect(await screen.findByText(NONE)).not.toBeNull();
    await user.click(screen.getByRole("checkbox", { name: VIEW }));
    const row = (await screen.findByRole("link", { name: "김수요" })).closest("li");
    expect(row?.textContent).toContain("추천에서 뺌 · 이미 안내함 · 2026-11-09 09:00 · 이중개");
    expect(screen.getByText(/담당하지 않는 고객을 뺀 기록은 보이지 않습니다/)).not.toBeNull();
  });

  it("보기를 바꿀 때마다 cursor 없이 처음부터 찾고 이어 찾은 묶음을 버린다", async () => {
    const calls = respond({
      "": () => page([demand(31, 7, "김하늘")], "a"),
      a: () => page([demand(30, 8, "박바다")]),
    });
    const { user } = await openMatching();
    await user.click(await screen.findByRole("button", { name: "더 찾기" }));
    await waitFor(() => expect(names()).toEqual(["김하늘", "박바다"]));
    await user.click(screen.getByRole("checkbox", { name: VIEW }));
    await waitFor(() => expect(names()).toEqual(["김하늘"]));
    await user.click(screen.getByRole("checkbox", { name: VIEW }));
    await waitFor(() => expect(calls).toHaveLength(4));
    await waitFor(() => expect(names()).toEqual(["김하늘"]));
    expect(calls.map((query) => [query.get("cursor"), query.get("includeExcluded")])).toEqual([
      [null, null],
      ["a", null],
      [null, "true"],
      [null, null],
    ]);
  });

  it("보기를 바꾼 뒤 늦게 온 이전 응답은 섞이지 않는다", async () => {
    let release = () => {};
    const late = new Promise<void>((resolve) => {
      release = resolve;
    });
    let isLateAnswered = false;
    server.use(
      http.get(URL_PATH, async ({ request }) => {
        if (new URL(request.url).searchParams.get("includeExcluded") === "true") {
          return page([demand(40, 9, "최구름", { excluded: true, exclusion })]);
        }
        await late;
        isLateAnswered = true;
        return page([demand(31, 7, "김하늘")]);
      }),
    );
    const { user } = await openMatching();
    await user.click(await screen.findByRole("checkbox", { name: VIEW }));
    expect(await screen.findByRole("link", { name: "최구름" })).not.toBeNull();
    await act(async () => {
      release();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(isLateAnswered).toBe(true);
    expect(names()).toEqual(["최구름"]);
  });

  it("빼기를 모르는 서버에는 보기를 두지 않고, 항목에 뺀 칸이 있으면(null이어도) 둔다", async () => {
    setMockWorkFeatures({ recommendationReasons: true });
    await openMatching();
    await screen.findByRole("link", { name: "김수요" });
    expect(screen.queryByRole("checkbox", { name: VIEW })).toBeNull();
    cleanup();
    respond({ "": () => page([hidden(7, "김하늘")]) });
    await openMatching();
    expect(await screen.findByRole("checkbox", { name: VIEW })).not.toBeNull();
  });
});

describe("계정과 개인정보", () => {
  it("다른 탭에서 로그인이 바뀌면 찾은 고객과 고른 보기를 비우고 저절로 다시 부르지 않는다", async () => {
    const calls = respond({ "": () => page([demand(31, 7, "김하늘")]) });
    const { user, queryClient } = await openMatching();
    await user.click(await screen.findByRole("checkbox"));
    await waitFor(() => expect(calls).toHaveLength(2));
    await screen.findByRole("link", { name: "김하늘" });
    const channel = new BroadcastChannel(SESSION_CHANNEL_NAME);
    await act(async () => {
      channel.postMessage({ type: "signed-in", scope: "member", source: "other-tab", at: 1 });
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    channel.close();
    expect(await screen.findByText(/로그인 상태가 바뀌어/)).not.toBeNull();
    expect(screen.queryByText("김하늘")).toBeNull();
    expect(
      JSON.stringify(
        queryClient
          .getQueryCache()
          .getAll()
          .map((q) => q.state),
      ),
    ).not.toContain("김하늘");
    expect(calls).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "다시 찾기" }));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]?.get("includeExcluded")).toBeNull();
  });

  it("로그인 알림이 없어도 이 탭의 계정 확인이 풀리면 이전 목록을 바로 감추고 새로 찾는다", async () => {
    let answer: (response: Response) => void = () => {};
    const calls = respond({ "": () => page([demand(31, 7, "김하늘")]) });
    await openMatching();
    await screen.findByRole("link", { name: "김하늘" });
    respond({ "": () => new Promise((resolve) => (answer = resolve)) });
    act(() => forgetConfirmedSessionPrincipalInTab("member"));
    expect(screen.queryByText("김하늘")).toBeNull();
    expect(calls).toHaveLength(1);
    await screen.findByText("맞는 고객을 찾는 중입니다.");
    await waitFor(() => {
      answer(page([demand(50, 20, "새계정고객")]));
      expect(screen.getByRole("link", { name: "새계정고객" })).not.toBeNull();
    });
    expect(screen.queryByText("김하늘")).toBeNull();
  });

  it("사무소가 바뀌면 고른 보기와 목록을 버리고 새 사무소로 처음부터 찾는다", async () => {
    const calls = respond({ "": () => page([demand(31, 7, "김하늘")]) });
    const user = userEvent.setup();
    const first = renderOffice(<MatchingCustomersPanel propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("checkbox"));
    await waitFor(() => expect(calls).toHaveLength(2));
    first.unmount();
    respond({ "": () => page([demand(50, 20, "새사무소고객")]) });
    renderOffice(<MatchingCustomersPanel propertyId={501} />, {
      role: "OWNER",
      context: { officeId: 99 },
      queryClient: first.queryClient,
    });
    expect(await screen.findByRole("link", { name: "새사무소고객" })).not.toBeNull();
    expect(screen.queryByText("김하늘")).toBeNull();
    expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
  });

  it("이름과 전화번호를 주소와 저장소, 콘솔에 남기지 않고 닫으면 캐시에서도 지운다", async () => {
    const logs = (["log", "warn", "error", "info"] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => {}),
    );
    const { user, queryClient } = await openMatching();
    await screen.findByRole("link", { name: "김수요" });
    const kept = [
      window.location.href,
      JSON.stringify({ ...window.localStorage }),
      JSON.stringify({ ...window.sessionStorage }),
      JSON.stringify(logs.flatMap((spy) => spy.mock.calls)),
      ...screen
        .getAllByRole("link")
        .map((link) => link.getAttribute("href") ?? "")
        .filter((href) => !href.startsWith("tel:")),
    ].map((text) => decodeURIComponent(text));
    for (const text of kept) expect(text).not.toMatch(/김수요|1234-?5678/);
    await user.click(screen.getByRole("tab", { name: "기본 정보" }));
    await waitFor(() =>
      expect(
        queryClient.getQueryCache().findAll({ queryKey: ["property", "matching-customers"] }),
      ).toHaveLength(0),
    );
    logs.forEach((spy) => spy.mockRestore());
  });
});

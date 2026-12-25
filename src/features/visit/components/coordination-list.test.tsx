// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { onlineManager } from "@tanstack/react-query";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import {
  buildMockCoordination,
  resetMockVisitState,
  setMockVisitState,
} from "@/mocks/handlers/visit";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { COORDINATION_STATUSES, statusLabel } from "../model/labels";
import { CoordinationListScreen } from "./coordination-list-screen";

const navigation = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
  usePathname: () => "/coordinations",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.events.removeAllListeners("request:start");
  server.resetHandlers();
  resetMockVisitState();
  navigation.push.mockClear();
});

afterAll(() => stopServer());

describe("방문 조율 목록", () => {
  it("불러오는 동안 로딩을 보여주고 조율 건과 상태별 건수를 표시한다", async () => {
    renderOffice(<CoordinationListScreen />, { role: "OWNER" });
    expect(document.querySelector("[aria-busy=true]")).not.toBeNull();
    expect(await screen.findByText("김수요")).not.toBeNull();
    expect(screen.getByText("국민대 앞 아파트, 정릉 상가")).not.toBeNull();
    expect(screen.getByText("2개")).not.toBeNull();
    const card = screen.getByRole("button", { name: /^조율 가능/ });
    expect(within(card).getByText("1건")).not.toBeNull();
    const completed = screen.getByRole("list", { name: "조율 끝" });
    expect(within(completed).getByRole("button", { name: /^방문 예정/ })).not.toBeNull();
    expect(within(completed).getAllByRole("button")).toHaveLength(4);
  });

  it("머리말 오른쪽에 만들기와 이동 버튼을 높이 40 규격으로 모으고 상태와 목록을 카드로 감싼다", async () => {
    renderOffice(<CoordinationListScreen />, { role: "OWNER" });
    await screen.findByText("김수요");
    const create = screen.getByRole("link", { name: "조율 만들기" });
    expect(create.className).toContain("h-10");
    const header = screen.getByRole("heading", { level: 1, name: "방문 조율" }).closest("header");
    expect(header).not.toBeNull();
    for (const name of [
      "조율 만들기",
      "허용받은 매물",
      "받은 평가와 이의 내역",
      "보조원 고지 감독",
    ]) {
      expect(within(header as HTMLElement).getByRole("link", { name })).not.toBeNull();
    }
    expect(screen.getByRole("link", { name: "허용받은 매물" }).className).toContain("h-10");
    const tiles = screen.getByRole("group", { name: "상태별 건수" });
    expect(tiles.parentElement?.className).toContain("rounded-card-flat");
    expect(
      screen.getByRole("table", { name: "방문 조율 목록" }).closest("[class*=rounded-card-flat]"),
    ).not.toBeNull();
  });

  it("대표가 아니면 보조원 고지 감독 버튼이 없고 보조원에게는 머리말 버튼이 없다", async () => {
    renderOffice(<CoordinationListScreen />, { role: "AGENT" });
    await screen.findByText("김수요");
    expect(screen.queryByRole("link", { name: "보조원 고지 감독" })).toBeNull();
    expect(screen.getByRole("link", { name: "받은 평가와 이의 내역" })).not.toBeNull();
    cleanup();
    setMockVisitState({ callerRole: "DEPUTY", deputyAssignedIds: [] });
    renderOffice(<CoordinationListScreen />, { role: "DEPUTY" });
    await screen.findByText("배정된 조율 건이 없습니다.");
    expect(screen.queryByRole("link", { name: "조율 만들기" })).toBeNull();
    expect(screen.queryByRole("link", { name: "허용받은 매물" })).toBeNull();
  });

  it("상태 카드를 누르면 해당 상태만 보이고 다시 누르면 해제된다", async () => {
    setMockVisitState({
      coordinations: [
        buildMockCoordination({ coordinationId: 1, customerName: "가고객", status: "CONFIRMED" }),
        buildMockCoordination({ coordinationId: 2, customerName: "나고객", status: "CANCELLED" }),
      ],
    });
    const user = userEvent.setup();
    renderOffice(<CoordinationListScreen />, { role: "AGENT" });
    await screen.findByText("가고객");
    await user.click(screen.getByRole("button", { name: /^취소/ }));
    await waitFor(() => expect(screen.queryByText("가고객")).toBeNull());
    expect(screen.getByText("나고객")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: /^취소/ }));
    expect(await screen.findByText("가고객")).not.toBeNull();
  });

  it("상태 배지를 누르면 다음 동작 화면으로 이동한다", async () => {
    const user = userEvent.setup();
    renderOffice(<CoordinationListScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: /김수요 조율 가능 상세로 이동/ }));
    expect(navigation.push).toHaveBeenCalledWith("/coordinations/801#schedule");
  });

  it("조건(페이지당 건수)을 바꾸면 아직 끝나지 않은 이전 목록 요청을 취소한다", async () => {
    let firstSignal: AbortSignal | undefined;
    server.use(
      http.get("/api/visit-coordinations", async ({ request }) => {
        if (firstSignal) return;
        firstSignal = request.signal;
        await new Promise<void>((resolve) => {
          if (request.signal.aborted) resolve();
          else request.signal.addEventListener("abort", () => resolve(), { once: true });
        });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationListScreen />, { role: "OWNER" });
    await waitFor(() => expect(firstSignal).toBeDefined());
    // 첫 응답 전에는 상태 타일을 보이지 않으므로(건수를 모름) 같은 쪽 하단의 페이지당 건수를 바꿔 조건을 바꾼다.
    await user.selectOptions(screen.getByLabelText("페이지당"), "50");
    await waitFor(() => expect(firstSignal?.aborted).toBe(true));
    expect(await screen.findByText("김수요")).not.toBeNull();
  });

  it("쿼리로 받은 조율 상태가 있으면 그 상태 카드를 선택한 채 목록을 거른다", async () => {
    setMockVisitState({
      coordinations: [
        buildMockCoordination({ coordinationId: 1, customerName: "가고객", status: "APPLYING" }),
        buildMockCoordination({ coordinationId: 2, customerName: "나고객", status: "CONFIRMED" }),
      ],
    });
    renderOffice(<CoordinationListScreen initialStatus="APPLYING" />, { role: "OWNER" });
    expect(await screen.findByText("가고객")).not.toBeNull();
    expect(screen.queryByText("나고객")).toBeNull();
    const card = screen.getAllByRole("button", { pressed: true })[0] as HTMLElement;
    expect(card.textContent).toContain("신청 진행");
  });

  describe("고객으로 좁히기", () => {
    function seedTwoCustomers() {
      setMockVisitState({
        coordinations: [
          buildMockCoordination({ coordinationId: 1, customerId: 301, customerName: "가고객" }),
          buildMockCoordination({ coordinationId: 2, customerId: 302, customerName: "나고객" }),
          buildMockCoordination({
            coordinationId: 3,
            customerId: 301,
            customerName: "가고객",
            status: "CANCELLED",
          }),
        ],
      });
    }

    it("고객 번호를 서버에 보내 그 고객의 조율만 보여주고 전체 보기 링크와 건수 기준을 알린다", async () => {
      seedTwoCustomers();
      const searches: URLSearchParams[] = [];
      server.events.on("request:start", ({ request }) => {
        const url = new URL(request.url);
        if (url.pathname === "/api/visit-coordinations") searches.push(url.searchParams);
      });
      renderOffice(<CoordinationListScreen customerId={301} />, { role: "OWNER" });
      await waitFor(() => expect(screen.getAllByText("가고객").length).toBeGreaterThan(1));
      expect(screen.queryByText("나고객")).toBeNull();
      expect(searches).toHaveLength(1);
      expect(searches[0]?.get("customerId")).toBe("301");
      expect(screen.getByText(/가고객 고객의 조율만 보고 있습니다/)).not.toBeNull();
      expect(screen.getByText(/상태별 건수는 사무소 전체 기준/)).not.toBeNull();
      expect(screen.getByRole("link", { name: "전체 조율 보기" }).getAttribute("href")).toBe(
        "/coordinations",
      );
      server.events.removeAllListeners("request:start");
    });

    it("고객을 좁힌 채 상태 카드를 고르면 고객과 상태를 함께 보낸다", async () => {
      seedTwoCustomers();
      const searches: URLSearchParams[] = [];
      server.events.on("request:start", ({ request }) => {
        const url = new URL(request.url);
        if (url.pathname === "/api/visit-coordinations") searches.push(url.searchParams);
      });
      const user = userEvent.setup();
      renderOffice(<CoordinationListScreen customerId={301} />, { role: "OWNER" });
      await screen.findAllByText("가고객");
      await user.click(screen.getByRole("button", { name: /^취소/ }));
      await waitFor(() => expect(searches).toHaveLength(2));
      expect(searches[1]?.get("customerId")).toBe("301");
      expect(searches[1]?.get("status")).toBe("CANCELLED");
      server.events.removeAllListeners("request:start");
    });

    it("그 고객의 조율이 없으면 고객 기준 빈 문구를 보여준다", async () => {
      seedTwoCustomers();
      renderOffice(<CoordinationListScreen customerId={999} />, { role: "OWNER" });
      expect(await screen.findByText("이 고객의 조율이 없습니다.")).not.toBeNull();
      expect(screen.getByText(/선택한 고객의 조율만 보고 있습니다/)).not.toBeNull();
    });

    it("중개보조원이 고객 조건을 걸었을 때 빈 결과는 배정된 조율 범위를 밝힌다", async () => {
      setMockVisitState({ coordinations: [] });
      renderOffice(<CoordinationListScreen customerId={301} />, { role: "DEPUTY" });
      expect(await screen.findByText("이 고객의 배정된 조율이 없습니다.")).not.toBeNull();
      expect(screen.queryByText("배정된 조율 건이 없습니다.")).toBeNull();
      expect(screen.queryByText("이 고객의 조율이 없습니다.")).toBeNull();
      expect(screen.getByText(/배정된 조율 전체 기준/)).not.toBeNull();
    });

    it("필터가 적용된 응답에서 다른 고객의 조율만 있어도 중개보조원의 빈 결과는 범위를 밝힌다", async () => {
      seedTwoCustomers();
      renderOffice(<CoordinationListScreen customerId={999} />, { role: "DEPUTY" });
      expect(await screen.findByText("이 고객의 배정된 조율이 없습니다.")).not.toBeNull();
      expect(screen.queryByText("나고객")).toBeNull();
      expect(
        screen.queryByText(/조율을 적용하지 못했습니다|고객별 조회를 적용하지 못했습니다/),
      ).toBeNull();
    });

    it("상태를 함께 고른 빈 결과는 상태 이름을 넣고 중개보조원에게는 배정 범위를 밝힌다", async () => {
      setMockVisitState({ coordinations: [] });
      const { unmount } = renderOffice(
        <CoordinationListScreen customerId={301} initialStatus="CONFIRMED" />,
        { role: "DEPUTY" },
      );
      expect(
        await screen.findByText(
          `이 고객의 배정된 ${statusLabel("CONFIRMED")} 상태 조율이 없습니다.`,
        ),
      ).not.toBeNull();
      expect(screen.queryByText(/적용하지 못했습니다/)).toBeNull();
      unmount();
      renderOffice(<CoordinationListScreen customerId={301} initialStatus="CONFIRMED" />, {
        role: "OWNER",
      });
      expect(
        await screen.findByText(`이 고객의 ${statusLabel("CONFIRMED")} 상태 조율이 없습니다.`),
      ).not.toBeNull();
      expect(screen.queryByText(/배정된/)).toBeNull();
    });

    it("필터가 정상인 응답이어도 이 쪽에 항목이 없고 전체 건수가 있으면 조율이 없다고 하지 않고 첫 쪽으로 안내한다", async () => {
      setMockVisitState({
        coordinations: Array.from({ length: 26 }, (_, index) =>
          buildMockCoordination({
            coordinationId: 10 + index,
            customerId: 301,
            customerName: "가고객",
          }),
        ),
      });
      server.use(
        http.get("/api/visit-coordinations", ({ request }) => {
          const url = new URL(request.url);
          if (url.searchParams.get("page") === "0") return;
          return HttpResponse.json({
            items: [],
            page: Number(url.searchParams.get("page")),
            size: 25,
            totalElements: 26,
            statusCounts: Object.fromEntries(COORDINATION_STATUSES.map((key) => [key, 0])),
            filteredCustomerId: 301,
          });
        }),
      );
      const user = userEvent.setup({ delay: null });
      renderOffice(<CoordinationListScreen customerId={301} />, { role: "OWNER" });
      await screen.findAllByText("가고객");
      // 다음 쪽 번호로 직접 이동해 범위를 벗어난 쪽을 만든다.
      await user.click(screen.getByRole("button", { name: "2쪽" }));
      expect(await screen.findByText("이 쪽에 표시할 항목이 없습니다.")).not.toBeNull();
      expect(screen.queryByText("이 고객의 조율이 없습니다.")).toBeNull();
      expect(screen.queryByText("총 0건")).toBeNull();
      await user.click(screen.getByRole("button", { name: "첫 쪽으로" }));
      expect((await screen.findAllByText("가고객")).length).toBeGreaterThan(0);
      expect(screen.queryByRole("button", { name: "첫 쪽으로" })).toBeNull();
    });

    async function failRefetchOfSameQuery(setFail: (value: boolean) => void) {
      // 30초 상한이 지난 뒤 연결이 돌아오면 같은 조회를 다시 받는다.
      setFail(true);
      vi.setSystemTime(new Date(new Date().getTime() + 60_000));
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
    }

    it("같은 조회를 다시 받다 실패하면 캐시된 배너·건수·상태 타일 없이 오류와 다시 시도와 전체 조율 보기만 보이고, 성공하면 돌아온다", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        seedTwoCustomers();
        let fail = false;
        server.use(
          http.get("/api/visit-coordinations", () => (fail ? mockErrors.server() : undefined)),
        );
        const user = userEvent.setup({ delay: null });
        renderOffice(<CoordinationListScreen customerId={301} />, { role: "OWNER" });
        expect(await screen.findByText(/조율만 보고 있습니다/)).not.toBeNull();
        expect(screen.getByText(/총 \d+건/)).not.toBeNull();
        await failRefetchOfSameQuery((value) => {
          fail = value;
        });
        expect(await screen.findByRole("alert")).not.toBeNull();
        expect(screen.queryByText(/조율만 보고 있습니다/)).toBeNull();
        expect(screen.queryByText(/총 \d+건|현재 화면/)).toBeNull();
        expect(screen.queryByText("가고객")).toBeNull();
        expect(screen.queryByRole("table")).toBeNull();
        expect(screen.getByRole("link", { name: "전체 조율 보기" })).not.toBeNull();
        fail = false;
        await user.click(screen.getByRole("button", { name: "다시 시도" }));
        expect(await screen.findByText(/조율만 보고 있습니다/)).not.toBeNull();
        expect(screen.queryByRole("alert")).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("첫 조회 응답 전에는 상태 타일 건수를 0건으로 보이지 않고 불러오는 중으로 표시하며, 응답 뒤에는 응답의 건수만 보인다", async () => {
      seedTwoCustomers();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      server.use(
        http.get("/api/visit-coordinations", async () => {
          await gate;
        }),
      );
      renderOffice(<CoordinationListScreen customerId={301} />, { role: "OWNER" });
      expect(await screen.findByText("상태별 건수를 불러오는 중입니다.")).not.toBeNull();
      expect(screen.queryByRole("group", { name: "상태별 건수" })).toBeNull();
      expect(screen.queryByText(/총 \d+건|현재 화면/)).toBeNull();
      release();
      const group = await screen.findByRole("group", { name: "상태별 건수" });
      expect(screen.queryByText("상태별 건수를 불러오는 중입니다.")).toBeNull();
      // 응답이 알린 건수만 보인다: 시간 수집 중 2건, 취소 1건, 응답이 0이라고 알린 방문 완료는 0건.
      const counts = Array.from(group.querySelectorAll("li")).map((item) => item.textContent ?? "");
      expect(counts.some((text) => text.includes("시간 수집 중") && text.includes("2건"))).toBe(
        true,
      );
      expect(counts.some((text) => text.includes("방문 완료") && text.includes("0건"))).toBe(true);
    });

    it("같은 조건을 다시 받는 동안에는 캐시된 배너·고객명·건수·행 이동을 보이지 않고, 받은 뒤에 돌아온다", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        seedTwoCustomers();
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        let calls = 0;
        server.use(
          http.get("/api/visit-coordinations", async () => {
            calls += 1;
            if (calls >= 2) await gate;
          }),
        );
        renderOffice(<CoordinationListScreen customerId={301} />, { role: "OWNER" });
        expect(await screen.findByText(/가고객 고객의 조율만 보고 있습니다/)).not.toBeNull();
        expect(screen.getAllByRole("link", { name: /가고객/ }).length).toBeGreaterThan(0);
        vi.setSystemTime(new Date(new Date().getTime() + 60_000));
        onlineManager.setOnline(false);
        onlineManager.setOnline(true);
        expect(await screen.findByText("목록을 다시 불러오는 중입니다.")).not.toBeNull();
        expect(screen.queryByText(/조율만 보고 있습니다/)).toBeNull();
        expect(screen.queryByText("가고객")).toBeNull();
        expect(screen.queryByRole("link", { name: /가고객/ })).toBeNull();
        expect(screen.queryByRole("button", { name: /상세로 이동/ })).toBeNull();
        expect(screen.queryByText(/총 \d+건|현재 화면/)).toBeNull();
        expect(screen.queryByRole("group", { name: "상태별 건수" })).toBeNull();
        release();
        expect(await screen.findByText(/가고객 고객의 조율만 보고 있습니다/)).not.toBeNull();
        expect(screen.getAllByRole("link", { name: /가고객/ }).length).toBeGreaterThan(0);
        expect(screen.getByRole("group", { name: "상태별 건수" })).not.toBeNull();
        expect(screen.queryByText("목록을 다시 불러오는 중입니다.")).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("직전이 빈 쪽이었어도 다시 받기에 실패하면 첫 쪽으로 버튼과 쪽 안내를 캐시로 보이지 않는다", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        setMockVisitState({
          coordinations: Array.from({ length: 26 }, (_, index) =>
            buildMockCoordination({
              coordinationId: 10 + index,
              customerId: 301,
              customerName: "가고객",
            }),
          ),
        });
        let fail = false;
        server.use(
          http.get("/api/visit-coordinations", ({ request }) => {
            if (fail) return mockErrors.server();
            const url = new URL(request.url);
            if (url.searchParams.get("page") === "0") return undefined;
            return HttpResponse.json({
              items: [],
              page: 1,
              size: 25,
              totalElements: 26,
              statusCounts: Object.fromEntries(COORDINATION_STATUSES.map((key) => [key, 0])),
              filteredCustomerId: 301,
            });
          }),
        );
        const user = userEvent.setup({ delay: null });
        renderOffice(<CoordinationListScreen customerId={301} />, { role: "OWNER" });
        await screen.findAllByText("가고객");
        await user.click(screen.getByRole("button", { name: "2쪽" }));
        expect(await screen.findByRole("button", { name: "첫 쪽으로" })).not.toBeNull();
        await failRefetchOfSameQuery((value) => {
          fail = value;
        });
        expect(await screen.findByRole("alert")).not.toBeNull();
        expect(screen.queryByRole("button", { name: "첫 쪽으로" })).toBeNull();
        expect(screen.queryByText("이 쪽에 표시할 항목이 없습니다.")).toBeNull();
        expect(screen.queryByText(/총 \d+건/)).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("고객 조건 없는 목록도 다시 받기에 실패하면 캐시된 건수와 행을 보이지 않는다", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        seedTwoCustomers();
        let fail = false;
        server.use(
          http.get("/api/visit-coordinations", () => (fail ? mockErrors.server() : undefined)),
        );
        renderOffice(<CoordinationListScreen />, { role: "OWNER" });
        await screen.findAllByText("가고객");
        await failRefetchOfSameQuery((value) => {
          fail = value;
        });
        expect(await screen.findByRole("alert")).not.toBeNull();
        expect(screen.queryByText("가고객")).toBeNull();
        expect(screen.queryByText(/총 \d+건|현재 화면/)).toBeNull();
        expect(screen.queryByRole("link", { name: "전체 조율 보기" })).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    describe("서버가 요청한 고객으로 걸렀다고 알리지 않는 응답", () => {
      function seedLegacy(count: number) {
        setMockVisitState({
          legacyListCustomerFilter: true,
          coordinations: [
            ...Array.from({ length: count }, (_, index) =>
              buildMockCoordination({
                coordinationId: 10 + index,
                customerId: 302,
                customerName: "나고객",
              }),
            ),
            buildMockCoordination({ coordinationId: 99, customerId: 301, customerName: "가고객" }),
          ],
        });
      }

      async function expectRejected() {
        expect(
          await screen.findByText(
            "고객별 조회를 적용하지 못했습니다. 다시 시도하거나 전체 조율 보기로 이동해 주세요.",
          ),
        ).not.toBeNull();
        expect(screen.getByRole("alert")).not.toBeNull();
        expect(screen.getByRole("button", { name: "다시 시도" })).not.toBeNull();
        expect(screen.getByRole("link", { name: "전체 조율 보기" })).not.toBeNull();
        // 목록과 건수와 빈 결과 어느 쪽으로도 단정하지 않는다.
        expect(screen.queryByRole("table")).toBeNull();
        expect(screen.queryByText(/나고객|가고객/)).toBeNull();
        expect(screen.queryByText(/총 \d+건|현재 화면/)).toBeNull();
        expect(screen.queryByText(/조율만 보고 있습니다/)).toBeNull();
        expect(screen.queryByText(/이 고객의 .*조율이 없습니다/)).toBeNull();
        expect(screen.queryByText(/조율이 없습니다|만든 조율이 없습니다/)).toBeNull();
      }

      it("한 쪽뿐이어도 목록을 보이지 않고 오류와 다시 시도와 전체 조율 보기만 보인다", async () => {
        seedLegacy(1);
        renderOffice(<CoordinationListScreen customerId={301} />, { role: "OWNER" });
        await expectRejected();
      });

      it("여러 쪽이어도 목록을 보이지 않고, 다시 시도해도 같은 오류가 이어진다", async () => {
        seedLegacy(60);
        const user = userEvent.setup({ delay: null });
        renderOffice(<CoordinationListScreen customerId={301} />, { role: "OWNER" });
        await expectRejected();
        await user.click(screen.getByRole("button", { name: "다시 시도" }));
        await expectRejected();
      });

      it("상태 필터를 함께 걸어도 목록을 보이지 않는다", async () => {
        seedLegacy(3);
        renderOffice(<CoordinationListScreen customerId={301} initialStatus="CONFIRMED" />, {
          role: "OWNER",
        });
        await expectRejected();
      });

      it("목록이 비어 있어도 빈 결과 문구를 쓰지 않는다", async () => {
        setMockVisitState({ legacyListCustomerFilter: true, coordinations: [] });
        renderOffice(<CoordinationListScreen customerId={301} />, { role: "OWNER" });
        await expectRejected();
      });

      it("중개보조원에게도 같은 오류 상태를 보인다", async () => {
        seedLegacy(1);
        renderOffice(<CoordinationListScreen customerId={301} />, { role: "DEPUTY" });
        await expectRejected();
      });

      it("다른 고객으로 걸렀다고 알리면 그 목록을 믿지 않는다", async () => {
        seedLegacy(1);
        server.use(
          http.get("/api/visit-coordinations", () =>
            HttpResponse.json({
              items: [],
              page: 0,
              size: 25,
              totalElements: 0,
              totalPages: 0,
              statusCounts: Object.fromEntries(COORDINATION_STATUSES.map((key) => [key, 0])),
              filteredCustomerId: 302,
            }),
          ),
        );
        renderOffice(<CoordinationListScreen customerId={301} />, { role: "OWNER" });
        await expectRejected();
      });
    });

    it("중개보조원에게는 건수 기준을 배정된 조율 전체로 안내한다", async () => {
      seedTwoCustomers();
      renderOffice(<CoordinationListScreen customerId={301} />, { role: "DEPUTY" });
      expect(await screen.findByText(/배정된 조율 전체 기준/)).not.toBeNull();
      expect(screen.queryByText(/사무소 전체 기준/)).toBeNull();
    });

    it("고객 조건이 없으면 고객 안내를 보이지 않는다", async () => {
      seedTwoCustomers();
      renderOffice(<CoordinationListScreen />, { role: "OWNER" });
      await screen.findByText("나고객");
      expect(screen.queryByText(/조율만 보고 있습니다/)).toBeNull();
      expect(screen.queryByRole("link", { name: "전체 조율 보기" })).toBeNull();
    });

    it("목록을 불러오지 못하면 오류와 다시 시도를 보인다", async () => {
      server.use(http.get("/api/visit-coordinations", () => mockErrors.server(), { once: true }));
      const user = userEvent.setup();
      renderOffice(<CoordinationListScreen customerId={301} />, { role: "OWNER" });
      await user.click(await screen.findByRole("button", { name: "다시 시도" }));
      expect(await screen.findAllByText("김수요")).not.toBeNull();
    });
  });

  it("해당 상태의 조율이 없으면 상태 이름을 넣은 빈 문구를 보여준다", async () => {
    renderOffice(<CoordinationListScreen initialStatus="CANCELLED" />, { role: "OWNER" });
    expect(await screen.findByText("취소 상태의 조율이 없습니다.")).not.toBeNull();
  });

  it("알 수 없는 상태 쿼리는 무시하고 전체 목록을 보여준다", async () => {
    renderOffice(<CoordinationListScreen initialStatus="NOPE" />, { role: "OWNER" });
    expect(await screen.findByText("김수요")).not.toBeNull();
    expect(screen.queryAllByRole("button", { pressed: true })).toHaveLength(0);
  });

  it("조율이 없으면 빈 목록 문구를 보여준다", async () => {
    setMockVisitState({ coordinations: [] });
    renderOffice(<CoordinationListScreen />, { role: "OWNER" });
    expect(await screen.findByText("아직 만든 조율이 없습니다.")).not.toBeNull();
  });

  it("중개보조원에게는 배정된 건만 보인다는 안내와 배정 건만 보여준다", async () => {
    setMockVisitState({
      callerRole: "DEPUTY",
      coordinations: [
        buildMockCoordination({ coordinationId: 1, customerName: "배정고객" }),
        buildMockCoordination({ coordinationId: 2, customerName: "비배정고객" }),
      ],
      deputyAssignedIds: [1],
    });
    renderOffice(<CoordinationListScreen />, { role: "DEPUTY" });
    expect(await screen.findByText("배정고객")).not.toBeNull();
    expect(screen.queryByText("비배정고객")).toBeNull();
    expect(screen.getByText("배정된 조율 건만 보입니다.")).not.toBeNull();
    expect(screen.queryByText("+ 조율 만들기")).toBeNull();
  });

  it("중개보조원에게 배정된 건이 없으면 전용 빈 문구를 보여준다", async () => {
    setMockVisitState({ callerRole: "DEPUTY", deputyAssignedIds: [] });
    renderOffice(<CoordinationListScreen />, { role: "DEPUTY" });
    expect(await screen.findByText("배정된 조율 건이 없습니다.")).not.toBeNull();
  });

  it("서버 오류가 나면 안내와 다시 시도 버튼을 보여주고 재시도한다", async () => {
    server.use(http.get("/api/visit-coordinations", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<CoordinationListScreen />, { role: "OWNER" });
    expect(await screen.findByText(/서버에서 요청을 처리하지 못했습니다/)).not.toBeNull();
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("김수요")).not.toBeNull();
  });

  it("권한이 없으면 접근 권한 화면을 보여준다", async () => {
    server.use(http.get("/api/visit-coordinations", () => mockErrors.forbidden()));
    renderOffice(<CoordinationListScreen />, { role: "OWNER" });
    expect(await screen.findByText("접근 권한이 없습니다")).not.toBeNull();
  });

  it("요청이 너무 많으면 잠시 후 다시 시도하라는 화면을 보여준다", async () => {
    server.use(http.get("/api/visit-coordinations", () => mockErrors.rateLimited(30)));
    renderOffice(<CoordinationListScreen />, { role: "OWNER" });
    expect(await screen.findByText("요청이 너무 많습니다")).not.toBeNull();
  });
});

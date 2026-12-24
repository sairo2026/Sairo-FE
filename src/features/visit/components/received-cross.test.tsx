// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { resetMockCustomerState } from "@/mocks/handlers/customer";
import { resetMockPropertyState } from "@/mocks/handlers/property";
import {
  buildMockCandidate,
  buildMockCoordination,
  getMockVisitState,
  resetMockVisitState,
  setMockVisitState,
} from "@/mocks/handlers/visit";
import type { MockGrant } from "@/mocks/handlers/visit";
import {
  resetMockVisitRequestState,
  setMockVisitRequestState,
} from "@/mocks/handlers/visit-request";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { CANDIDATE_ADDABLE_STATUSES, COORDINATION_STATUSES, statusLabel } from "../model/labels";
import { CrossOfficeScreen } from "./cross-office-screen";
import { ReceivedGrantsScreen } from "./received-grants-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/granted-properties",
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
  resetMockVisitRequestState();
  resetMockCustomerState();
  resetMockPropertyState();
});

afterAll(() => stopServer());

const grant: MockGrant = {
  grantId: 11,
  approvalId: 7101,
  propertyId: 901,
  ownerOfficeId: 31,
  ownerOfficeName: "행복공인중개사",
  scope: "OFFICE",
  granteeMembershipId: null,
  propertyName: "허용받은 오피스텔",
  propertyAddress: "서울특별시 성북구 보국문로",
  categoryName: "오피스텔",
  dealTypes: ["MONTHLY"],
  approvalValidUntil: "2026-12-31T18:00:00+09:00",
  grantExpiresAt: null,
  conditionRegistered: false,
  conditionAppliesUntil: null,
};

// 조율의 후보 수와 상태는 상세 조회로 확인된 뒤에만 담을 수 있으므로, 담기 전에 버튼이 켜지길 기다린다.
async function waitForAddEnabled(name: string) {
  await waitFor(() =>
    expect(screen.getByRole("button", { name }).getAttribute("aria-disabled")).not.toBe("true"),
  );
  return screen.getByRole("button", { name });
}

describe("허용받은 매물", () => {
  it("허용받은 매물이 없으면 빈 안내를 보여준다", async () => {
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    expect(screen.getByText("허용받은 매물을 불러오는 중입니다.")).not.toBeNull();
    expect(await screen.findByText("허용받은 매물이 없습니다.")).not.toBeNull();
  });

  it("검색창은 실제로 맞는 매물명 기준으로 안내하고 검색어를 서버에 보낸다", async () => {
    setMockVisitState({ receivedGrants: [grant] });
    const keywords: Array<string | null> = [];
    server.use(
      http.get("/api/apply-grants/received", ({ request }) => {
        keywords.push(new URL(request.url).searchParams.get("keyword"));
      }),
    );
    const user = userEvent.setup();
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    const search = await screen.findByPlaceholderText("매물명을 입력해 주세요.");
    expect(screen.queryByPlaceholderText(/사무소 이름/)).toBeNull();
    await screen.findByText("허용받은 오피스텔");
    await user.type(search, "오피스텔{Enter}");
    await waitFor(() => expect(keywords).toEqual([null, "오피스텔"]));
  });

  it("허용한 사무소와 조건 등록 여부, 안내 문구를 보여준다", async () => {
    setMockVisitState({ receivedGrants: [grant] });
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    expect(await screen.findByText("허용받은 오피스텔")).not.toBeNull();
    expect(screen.getByText("행복공인중개사")).not.toBeNull();
    expect(screen.getByText("사무소 전체")).not.toBeNull();
    expect(screen.getByText("승인자 조건이 아직 등록되지 않았습니다.")).not.toBeNull();
    expect(screen.getByText(/상세주소는 확정 신청이 생긴 뒤에만/)).not.toBeNull();
  });

  it("조율을 고르고 후보로 담으면 이미 담김으로 바뀐다", async () => {
    setMockVisitState({ receivedGrants: [grant] });
    const user = userEvent.setup();
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    const button = await screen.findByRole("button", { name: "허용받은 오피스텔 후보로 담기" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    await user.selectOptions(await screen.findByLabelText("담을 조율"), "801");
    await user.click(await waitForAddEnabled("허용받은 오피스텔 후보로 담기"));
    expect(await screen.findByText("후보 매물로 담았습니다.")).not.toBeNull();
    await waitFor(() =>
      expect(
        getMockVisitState().coordinations[0]?.candidateProperties.map((c) => c.propertyId),
      ).toContain(901),
    );
    expect(await screen.findByText("이미 담김")).not.toBeNull();
  });

  it("조율 상세를 확인하는 중에는 가득 찬 조율이어도 담기가 막히고 확인 중이라고 알린다", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    setMockVisitState({
      receivedGrants: [grant],
      coordinations: [
        buildMockCoordination({
          coordinationId: 801,
          candidateProperties: Array.from({ length: 20 }, (_, index) =>
            buildMockCandidate({ candidatePropertyId: 9000 + index, propertyId: 600 + index }),
          ),
        }),
      ],
    });
    server.use(
      http.get("/api/visit-coordinations/801", async () => {
        await gate;
      }),
    );
    const user = userEvent.setup({ delay: null });
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    await screen.findByText("허용받은 오피스텔");
    await user.selectOptions(await screen.findByLabelText("담을 조율"), "801");
    expect(await screen.findByText("조율 정보를 확인하는 중입니다.")).not.toBeNull();
    const button = screen.getByRole("button", { name: "허용받은 오피스텔 후보로 담기" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    await user.click(button);
    expect(getMockVisitState().coordinations[0]?.candidateProperties).toHaveLength(20);
    release();
    await waitFor(() => expect(screen.queryByText("조율 정보를 확인하는 중입니다.")).toBeNull());
    expect(screen.getByText(/가득 차 더 담을 수 없습니다/)).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "허용받은 오피스텔 후보로 담기" })
        .getAttribute("aria-disabled"),
    ).toBe("true");
  });

  it("조율 상세를 불러오지 못하면 담기를 막고 다시 시도로 확인한 뒤에만 켠다", async () => {
    setMockVisitState({ receivedGrants: [grant] });
    server.use(http.get("/api/visit-coordinations/801", () => mockErrors.server(), { once: true }));
    const user = userEvent.setup({ delay: null });
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    await screen.findByText("허용받은 오피스텔");
    await user.selectOptions(await screen.findByLabelText("담을 조율"), "801");
    const retry = await screen.findByRole("button", { name: "다시 시도" });
    expect(screen.getByRole("alert")).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "허용받은 오피스텔 후보로 담기" })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    await user.click(retry);
    await waitForAddEnabled("허용받은 오피스텔 후보로 담기");
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
  });

  it("조율을 고르기 전에는 담기가 막혀 있고, 담은 직후에는 이미 담김으로 바뀌어 다시 누를 수 없다", async () => {
    setMockVisitState({ receivedGrants: [grant] });
    const user = userEvent.setup({ delay: null });
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    await screen.findByText("허용받은 오피스텔");
    const name = "허용받은 오피스텔 후보로 담기";
    expect(screen.getByRole("button", { name }).getAttribute("aria-disabled")).toBe("true");
    await user.selectOptions(await screen.findByLabelText("담을 조율"), "801");
    await user.click(await waitForAddEnabled(name));
    // 담은 직후 상세를 다시 받는 동안에는 이미 담긴 매물을 다시 누를 수 없다.
    expect(await screen.findByText("이미 담김")).not.toBeNull();
    expect(screen.queryByRole("button", { name })).toBeNull();
  });

  const ADD_NAME = "허용받은 오피스텔 후보로 담기";

  function isAddDisabled() {
    return screen.getByRole("button", { name: ADD_NAME }).getAttribute("aria-disabled") === "true";
  }

  it("담은 직후 상세를 다시 받는 동안에는 캐시된 값이 있어도 담기를 막고 확인 중이라고 알린다", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    setMockVisitState({ receivedGrants: [grant] });
    server.use(
      http.get("/api/visit-coordinations/801", async () => {
        calls += 1;
        if (calls >= 2) await gate;
      }),
    );
    const user = userEvent.setup({ delay: null });
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    await screen.findByText("허용받은 오피스텔");
    await user.selectOptions(await screen.findByLabelText("담을 조율"), "801");
    await user.click(await waitForAddEnabled(ADD_NAME));
    expect(await screen.findByText("후보 매물로 담았습니다.")).not.toBeNull();
    expect(await screen.findByText("조율 정보를 확인하는 중입니다.")).not.toBeNull();
    expect(isAddDisabled()).toBe(true);
    release();
    expect(await screen.findByText("이미 담김")).not.toBeNull();
    expect(screen.queryByText("조율 정보를 확인하는 중입니다.")).toBeNull();
  });

  it("담은 직후 상세를 다시 받지 못하면 캐시된 값으로 켜지 않고 다시 시도로 확인한 뒤에만 켠다", async () => {
    let calls = 0;
    setMockVisitState({ receivedGrants: [grant] });
    server.use(
      http.get("/api/visit-coordinations/801", () => {
        calls += 1;
        if (calls === 2) return mockErrors.server();
      }),
    );
    const user = userEvent.setup({ delay: null });
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    await screen.findByText("허용받은 오피스텔");
    await user.selectOptions(await screen.findByLabelText("담을 조율"), "801");
    await user.click(await waitForAddEnabled(ADD_NAME));
    const retry = await screen.findByRole("button", { name: "다시 시도" });
    expect(screen.getByRole("alert")).not.toBeNull();
    expect(isAddDisabled()).toBe(true);
    expect(screen.queryByText("이미 담김")).toBeNull();
    await user.click(retry);
    expect(await screen.findByText("이미 담김")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
  });

  it("19개 찬 조율에 담은 직후 재확인이 실패하면 캐시된 19개로 켜지 않고, 다시 시도로 가득 참을 확인한다", async () => {
    let calls = 0;
    setMockVisitState({
      receivedGrants: [grant],
      coordinations: [
        buildMockCoordination({
          coordinationId: 801,
          candidateProperties: Array.from({ length: 19 }, (_, index) =>
            buildMockCandidate({ candidatePropertyId: 9000 + index, propertyId: 600 + index }),
          ),
        }),
      ],
    });
    server.use(
      http.get("/api/visit-coordinations/801", () => {
        calls += 1;
        if (calls === 2) return mockErrors.server();
      }),
    );
    const user = userEvent.setup({ delay: null });
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    await screen.findByText("허용받은 오피스텔");
    await user.selectOptions(await screen.findByLabelText("담을 조율"), "801");
    await user.click(await waitForAddEnabled(ADD_NAME));
    const retry = await screen.findByRole("button", { name: "다시 시도" });
    expect(isAddDisabled()).toBe(true);
    expect(screen.queryByText(/가득 차 더 담을 수 없습니다/)).toBeNull();
    await user.click(retry);
    expect(await screen.findByText("이미 담김")).not.toBeNull();
    expect(screen.getByText(/가득 차 더 담을 수 없습니다/)).not.toBeNull();
  });

  it("다른 조율로 바꾼 직후에는 이전 조율에서 확인한 값으로 켜지 않는다", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    setMockVisitState({
      receivedGrants: [grant],
      coordinations: [
        buildMockCoordination({ coordinationId: 801, customerName: "첫고객" }),
        buildMockCoordination({ coordinationId: 802, customerName: "둘째고객" }),
      ],
    });
    server.use(
      http.get("/api/visit-coordinations/802", async () => {
        await gate;
      }),
    );
    const user = userEvent.setup({ delay: null });
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    await screen.findByText("허용받은 오피스텔");
    const select = (await screen.findByLabelText("담을 조율")) as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBe(3));
    await user.selectOptions(select, "801");
    await waitForAddEnabled(ADD_NAME);
    await user.selectOptions(select, "802");
    expect(await screen.findByText("조율 정보를 확인하는 중입니다.")).not.toBeNull();
    expect(isAddDisabled()).toBe(true);
    release();
    await waitForAddEnabled(ADD_NAME);
  });

  it("조율 목록을 받지 못한 동안에는 100건 초과 안내를 단정하지 않는다", async () => {
    server.use(http.get("/api/visit-coordinations", () => mockErrors.server()));
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    expect(await screen.findByRole("button", { name: "조율 목록 다시 불러오기" })).not.toBeNull();
    expect(screen.queryByText(/건만 보입니다/)).toBeNull();
  });

  it("후보 담기가 거절되면 서버 안내를 보여준다", async () => {
    setMockVisitState({ receivedGrants: [grant] });
    server.use(
      http.post("/api/visit-coordinations/801/candidate-properties", () =>
        errorResponse(422, "CANDIDATE_NOT_ALLOWED", "허용 없음"),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    await screen.findByText("허용받은 오피스텔");
    await user.selectOptions(await screen.findByLabelText("담을 조율"), "801");
    await user.click(await waitForAddEnabled("허용받은 오피스텔 후보로 담기"));
    expect(await screen.findByText(/신청 권한이 없는 매물이 포함되어 있습니다/)).not.toBeNull();
  });

  it("후보가 20개면 담기 버튼이 막힌다", async () => {
    setMockVisitState({
      receivedGrants: [grant],
      coordinations: [
        buildMockCoordination({
          coordinationId: 801,
          candidateProperties: Array.from({ length: 20 }, (_, index) =>
            buildMockCandidate({ candidatePropertyId: 9000 + index, propertyId: 600 + index }),
          ),
        }),
      ],
    });
    const user = userEvent.setup();
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    await screen.findByText("허용받은 오피스텔");
    await user.selectOptions(await screen.findByLabelText("담을 조율"), "801");
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "허용받은 오피스텔 후보로 담기" })
          .getAttribute("aria-disabled"),
      ).toBe("true"),
    );
    // 막힌 이유를 알리고, 목록에서도 가득 찬 조율임을 구분해 보여준다.
    expect(screen.getByText(/후보 매물이 20개로 가득 차 더 담을 수 없습니다/)).not.toBeNull();
    expect(
      Array.from((screen.getByLabelText("담을 조율") as HTMLSelectElement).options).some((option) =>
        (option.textContent ?? "").includes("후보 매물 20개 (가득 참)"),
      ),
    ).toBe(true);
  });

  it("담을 조율은 진행 중 상태만 서버에 요청해 받고 기간과 후보 수로 구분해 보여준다", async () => {
    setMockVisitState({
      receivedGrants: [grant],
      coordinations: [
        buildMockCoordination({
          coordinationId: 801,
          status: "COORDINATABLE",
          periodStartDate: "2026-11-12",
          periodEndDate: "2026-11-14",
          candidateProperties: [
            buildMockCandidate({ candidatePropertyId: 1, propertyId: 501 }),
            buildMockCandidate({
              candidatePropertyId: 2,
              propertyId: 502,
              propertyName: "정릉 상가",
            }),
            buildMockCandidate({
              candidatePropertyId: 3,
              propertyId: 503,
              propertyName: "세 번째 매물",
            }),
          ],
        }),
        buildMockCoordination({
          coordinationId: 802,
          status: "CANCELLED",
          customerName: "종료고객",
        }),
      ],
    });
    const searches: URLSearchParams[] = [];
    server.events.on("request:start", ({ request }) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/visit-coordinations") searches.push(url.searchParams);
    });
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    const select = (await screen.findByLabelText("담을 조율")) as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBe(2));
    expect(searches).toHaveLength(1);
    expect(searches[0]?.get("status")?.split(",")).toEqual([
      "TIME_COLLECTING",
      "COORDINATABLE",
      "FINAL_CONFIRMATION_REQUIRED",
      "APPLYING",
    ]);
    expect(searches[0]?.get("page")).toBe("0");
    expect(searches[0]?.get("size")).toBe("100");
    const label = select.options[1]?.textContent ?? "";
    expect(label).toContain("김수요");
    expect(label).toContain("2026-11-12 ~ 2026-11-14");
    expect(label).toContain("후보 매물 3개");
    expect(screen.queryByText(/종료고객/)).toBeNull();
    server.events.removeAllListeners("request:start");
  });

  it("담을 조율은 조율 상세에서 후보를 추가할 수 있는 상태와 같은 집합만 요청하고 재조율 필요는 받지 않는다", async () => {
    setMockVisitState({
      receivedGrants: [grant],
      coordinations: COORDINATION_STATUSES.map((status, index) =>
        buildMockCoordination({
          coordinationId: 900 + index,
          status,
          customerName: `${status}고객`,
        }),
      ),
    });
    const searches: URLSearchParams[] = [];
    server.events.on("request:start", ({ request }) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/visit-coordinations") searches.push(url.searchParams);
    });
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    const select = (await screen.findByLabelText("담을 조율")) as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBe(CANDIDATE_ADDABLE_STATUSES.length + 1));
    expect(searches[0]?.get("status")?.split(",")).toEqual([...CANDIDATE_ADDABLE_STATUSES]);
    expect(searches[0]?.get("status")).not.toContain("RESCHEDULE_REQUIRED");
    const labels = Array.from(select.options).map((option) => option.textContent ?? "");
    expect(labels.some((label) => label.includes(statusLabel("RESCHEDULE_REQUIRED")))).toBe(false);
    expect(labels.some((label) => label.includes(statusLabel("CONFIRMED")))).toBe(false);
    server.events.removeAllListeners("request:start");
  });

  it("목록을 받은 뒤 상태가 바뀌어 후보를 담을 수 없게 된 조율은 담기를 막고 이유를 알린다", async () => {
    setMockVisitState({
      receivedGrants: [grant],
      coordinations: [buildMockCoordination({ coordinationId: 801, status: "COORDINATABLE" })],
    });
    const user = userEvent.setup();
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    await screen.findByText("허용받은 오피스텔");
    const select = (await screen.findByLabelText("담을 조율")) as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBe(2));
    // 목록은 이미 받아 둔 채로 그 사이 조율의 상태만 바뀐 상황이다.
    setMockVisitState({
      coordinations: [
        buildMockCoordination({ coordinationId: 801, status: "RESCHEDULE_REQUIRED" }),
      ],
    });
    await user.selectOptions(select, "801");
    expect(await screen.findByText(/지금 상태에서는 후보 매물을 담을 수 없습니다/)).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "허용받은 오피스텔 후보로 담기" })
        .getAttribute("aria-disabled"),
    ).toBe("true");
  });

  it("진행 중 조율이 한 쪽보다 많으면 일부만 보인다고 안내한다", async () => {
    server.use(
      http.get("/api/visit-coordinations", () =>
        HttpResponse.json({
          items: [],
          page: 0,
          size: 100,
          totalElements: 130,
          statusCounts: Object.fromEntries(COORDINATION_STATUSES.map((status) => [status, 0])),
        }),
      ),
    );
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    expect(await screen.findByText(/최근에 바뀐 0건만 보입니다/)).not.toBeNull();
    // 상세에서 추가할 수 있다는 식으로 가능 여부나 방법을 약속하지 않는다.
    expect(screen.getByText(/방문 조율 목록에서 해당 조율을 열어 확인해 주세요/)).not.toBeNull();
    expect(screen.queryByText(/상세 화면에서 후보 매물을 추가/)).toBeNull();
  });

  it("조율 목록을 불러오지 못하면 오류와 다시 불러오기를 보이고 누르면 목록을 채운다", async () => {
    server.use(http.get("/api/visit-coordinations", () => mockErrors.server(), { once: true }));
    const user = userEvent.setup();
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "조율 목록 다시 불러오기" }));
    await waitFor(() =>
      expect((screen.getByLabelText("담을 조율") as HTMLSelectElement).options.length).toBe(2),
    );
    expect(screen.queryByRole("button", { name: "조율 목록 다시 불러오기" })).toBeNull();
  });

  it("검색어를 바꾸면 아직 끝나지 않은 이전 목록 요청을 취소한다", async () => {
    let firstSignal: AbortSignal | undefined;
    server.use(
      http.get("/api/apply-grants/received", async ({ request }) => {
        firstSignal ??= request.signal;
        await new Promise<void>((resolve) => {
          if (request.signal.aborted) resolve();
          else request.signal.addEventListener("abort", () => resolve(), { once: true });
        });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
    await waitFor(() => expect(firstSignal).toBeDefined());
    await user.type(
      screen.getByRole("searchbox", { name: "허용받은 매물 검색" }),
      "오피스텔{Enter}",
    );
    await waitFor(() => expect(firstSignal?.aborted).toBe(true));
  });

  it("목록 조회 실패는 다시 시도를 보여주고 429는 대기 안내를 보여준다", async () => {
    // 남은 초는 시계에서 계산하므로 부하로 렌더가 늦어도 9초로 보이도록 Date만 멈춘다.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-24T00:00:00Z"));
    try {
      server.use(http.get("/api/apply-grants/received", () => mockErrors.rateLimited(9)));
      renderOffice(<ReceivedGrantsScreen />, { role: "AGENT" });
      expect((await screen.findAllByText(/9초/)).length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("중개보조원에게는 화면을 보여주지 않는다", async () => {
    renderOffice(<ReceivedGrantsScreen />, { role: "DEPUTY" });
    expect(await screen.findByText("이 화면은 이 계정에는 제공되지 않습니다.")).not.toBeNull();
  });
});

describe("다른 사무소 신청·확정 방문 현황", () => {
  function seed() {
    setMockVisitRequestState({
      crossRequests: [
        {
          requestId: 1,
          requestKind: "NEW",
          status: "EXPIRED",
          applicantOfficeName: "정릉부동산",
          applicantBrokerName: "박중개",
          requestedStartAt: "2026-11-12T10:00:00+09:00",
          requestedEndAt: "2026-11-12T10:30:00+09:00",
          expectedDurationMinutes: 30,
          submittedAt: "2026-11-10T09:00:00+09:00",
          closedAt: "2026-11-10T11:00:00+09:00",
          closeReasonCode: "GRANT_REVOKED",
        },
        {
          requestId: 2,
          requestKind: "CHANGE",
          status: "PENDING",
          applicantOfficeName: "한강공인중개사",
          applicantBrokerName: "최중개",
          requestedStartAt: "2026-11-13T10:00:00+09:00",
          requestedEndAt: "2026-11-13T10:30:00+09:00",
          expectedDurationMinutes: 30,
          submittedAt: "2026-11-10T09:30:00+09:00",
          closedAt: null,
          closeReasonCode: null,
        },
      ],
      crossSchedules: [
        {
          scheduleItemId: 7,
          scheduledStartAt: "2026-11-14T10:00:00+09:00",
          scheduledEndAt: "2026-11-14T10:30:00+09:00",
          result: "SCHEDULED",
          state: "RESCHEDULE_REQUIRED",
          applicantOfficeName: "정릉부동산",
          applicantBrokerName: "박중개",
          confirmedRequestId: 1,
        },
      ],
    });
  }

  it("신청 탭은 종결 사유와 상태 필터를 보여준다", async () => {
    seed();
    const user = userEvent.setup();
    renderOffice(<CrossOfficeScreen propertyId={501} />, { role: "OWNER" });
    expect(screen.getByText("신청 현황을 불러오는 중입니다.")).not.toBeNull();
    expect(await screen.findByText(/정릉부동산 · 박중개/)).not.toBeNull();
    expect(screen.getByText(/허용 회수/)).not.toBeNull();
    expect(screen.getByText(/고객 이름, 연락처, 인원, 요청사항은 보이지 않습니다/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "신청 대기" }));
    await waitFor(() => expect(screen.queryByText(/정릉부동산 · 박중개/)).toBeNull());
    expect(screen.getByText(/한강공인중개사 · 최중개/)).not.toBeNull();
  });

  it("확정 방문 탭은 방문별 상태 배지를 보여준다", async () => {
    seed();
    const user = userEvent.setup();
    renderOffice(<CrossOfficeScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("tab", { name: "확정 방문" }));
    expect(await screen.findByText("재조율 필요")).not.toBeNull();
    expect(screen.getByText("예정")).not.toBeNull();
  });

  it("들어온 신청이 없으면 빈 안내를 보여준다", async () => {
    renderOffice(<CrossOfficeScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByText("다른 사무소의 신청이 없습니다.")).not.toBeNull();
  });

  it("내 매물이 아니면 찾을 수 없음 화면을 보여준다", async () => {
    renderOffice(<CrossOfficeScreen propertyId={999} />, { role: "OWNER" });
    expect(await screen.findByText("페이지를 찾을 수 없습니다")).not.toBeNull();
  });

  it("권한이 없으면 접근 권한 화면을 보여준다", async () => {
    server.use(http.get("/api/properties/501/cross-office-requests", () => mockErrors.forbidden()));
    renderOffice(<CrossOfficeScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByText("접근 권한이 없습니다")).not.toBeNull();
  });

  it("중개보조원에게는 화면을 보여주지 않는다", async () => {
    renderOffice(<CrossOfficeScreen propertyId={501} />, { role: "DEPUTY" });
    expect(await screen.findByText("이 화면은 이 계정에는 제공되지 않습니다.")).not.toBeNull();
  });
});

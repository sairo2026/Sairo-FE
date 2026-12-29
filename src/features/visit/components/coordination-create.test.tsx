// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import {
  buildMockCustomer,
  getMockCustomerState,
  resetMockCustomerState,
  setMockCustomerState,
} from "@/mocks/handlers/customer";
import {
  getMockPropertyState,
  resetMockPropertyState,
  setMockPropertyState,
} from "@/mocks/handlers/property";
import {
  buildMockCoordination,
  getMockVisitState,
  resetMockVisitState,
  setMockVisitState,
} from "@/mocks/handlers/visit";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { addDays, todayKst } from "../model/time";
import { CoordinationCreateScreen } from "./coordination-create-screen";

const navigation = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
  usePathname: () => "/coordinations/new",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockVisitState();
  resetMockCustomerState();
  resetMockPropertyState();
  navigation.push.mockClear();
});

afterAll(() => stopServer());

const grant = {
  grantId: 31,
  approvalId: 7100,
  propertyId: 9001,
  ownerOfficeId: 77,
  ownerOfficeName: "행복공인중개사",
  scope: "OFFICE" as const,
  propertyName: "허용받은 오피스텔",
  propertyAddress: "서울특별시 종로구 세종로 1",
  categoryName: "오피스텔",
  dealTypes: [],
  approvalValidUntil: "2026-12-31T18:00:00+09:00",
  conditionRegistered: true,
};

type User = ReturnType<typeof userEvent.setup>;

/** 고객 검색칸에 입력해 서버가 준 후보 가운데 index번째를 고른다. */
async function pickCustomer(user: User, index = 0, keyword = "김수요") {
  await user.type(screen.getByRole("combobox", { name: "고객 검색" }), keyword);
  const options = await screen.findAllByRole("option", { name: /김수요/ });
  await user.click(options[index] as HTMLElement);
}

/** 매물 검색칸에 입력해 이름이 맞는 후보를 담는다. 목록은 열려 있어 이어서 더 고를 수 있다. */
async function pickCandidate(user: User, name = "국민대 앞 아파트", keyword = "국민대") {
  const input = screen.getByRole("combobox", { name: "매물 검색" });
  await user.clear(input);
  await user.type(input, keyword);
  await user.click(await screen.findByRole("option", { name: new RegExp(name) }));
}

async function pickBasics(user: User) {
  await pickCustomer(user);
  await pickCandidate(user);
}

describe("방문 조율 생성", () => {
  it("같은 고객 ID의 진행 중인 조율을 안내하고 기존 목록으로 이동할 수 있다", async () => {
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    await pickCustomer(user);
    expect(await screen.findByText(/이 고객의 진행 중인 조율이 \d+건 있습니다/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "기존 조율 보기" }).getAttribute("href")).toBe(
      "/coordinations",
    );
  });

  it("필수 항목이 남아 있으면 만들기 버튼을 실행할 수 있는 모양으로 보이지 않고 남은 항목을 알린다", async () => {
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    const button = screen.getByRole("button", { name: "조율 만들기" });
    expect(button.className).not.toContain("bg-primary ");
    expect(screen.getByText(/남은 항목: 고객, 후보 매물/).id).toBe(
      button.getAttribute("aria-describedby"),
    );
    await pickCustomer(user);
    expect(screen.getByText(/남은 항목: 후보 매물$/)).not.toBeNull();
    await pickCandidate(user);
    expect(screen.queryByText(/남은 항목/)).toBeNull();
    expect(button.className).toContain("bg-primary ");
  });

  it("동명이인의 다른 고객 ID에는 기존 조율 안내를 표시하지 않는다", async () => {
    setMockCustomerState({
      customers: [
        buildMockCustomer({ customerId: 301, name: "김수요" }),
        buildMockCustomer({ customerId: 999, name: "김수요", phone: "010-0000-0999" }),
      ],
    });
    setMockVisitState({
      coordinations: [
        buildMockCoordination({ coordinationId: 999, customerId: 999, customerName: "김수요" }),
      ],
    });
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    await pickCustomer(user, 1);
    expect(await screen.findByRole("link", { name: "기존 조율 보기" })).not.toBeNull();
    await pickCustomer(user, 0);
    expect(screen.queryByRole("link", { name: "기존 조율 보기" })).toBeNull();
  });

  it("사무소에 조율이 100건 넘게 있어도 선택한 고객의 기존 조율을 찾는다", async () => {
    setMockVisitState({
      coordinations: [
        ...Array.from({ length: 101 }, (_, index) =>
          buildMockCoordination({
            coordinationId: 1000 + index,
            customerId: 999,
            customerName: "다른 고객",
          }),
        ),
        buildMockCoordination({ coordinationId: 301, customerId: 301, customerName: "김수요" }),
      ],
    });
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    await pickCustomer(user);
    expect(await screen.findByRole("link", { name: "기존 조율 보기" })).not.toBeNull();
  });

  it("이전 백엔드가 고객 필터를 무시해도 다른 고객의 전체 건수를 표시하지 않는다", async () => {
    setMockCustomerState({
      customers: [
        buildMockCustomer({ customerId: 301, name: "김수요" }),
        buildMockCustomer({ customerId: 999, name: "김수요", phone: "010-0000-0999" }),
      ],
    });
    setMockVisitState({
      legacyListCustomerFilter: true,
      coordinations: [
        buildMockCoordination({ coordinationId: 999, customerId: 999, customerName: "김수요" }),
      ],
    });
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    await pickCustomer(user, 1);
    expect(await screen.findByRole("link", { name: "기존 조율 보기" })).not.toBeNull();
    await pickCustomer(user, 0);
    expect(screen.queryByRole("link", { name: "기존 조율 보기" })).toBeNull();
  });

  it("고객과 후보 매물을 고르지 않으면 제출하지 않고 안내한다", async () => {
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    await user.click(screen.getByRole("button", { name: "조율 만들기" }));
    expect(await screen.findByText("고객을 선택해 주세요.")).not.toBeNull();
    expect(screen.getByText("후보 매물을 1개 이상 선택해 주세요.")).not.toBeNull();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("머리말에 경로·제목·설명·진행 단계를 두고 만들기 전 확인 칩이 선택에 따라 바뀐다", async () => {
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    expect(screen.getByRole("link", { name: "방문 조율" }).getAttribute("href")).toBe(
      "/coordinations",
    );
    expect(screen.getByRole("heading", { level: 1, name: "조율 만들기" })).not.toBeNull();
    expect(screen.getByRole("list", { name: "조율 진행 단계" })).not.toBeNull();
    const check = screen.getByRole("complementary", { name: "조율 만들기 전 확인" });
    expect(within(check).getAllByText("필수")).toHaveLength(2);
    expect(within(check).getByText("입력됨")).not.toBeNull();
    await pickBasics(user);
    expect(within(check).queryByText("필수")).toBeNull();
    expect(within(check).getByText("선택됨")).not.toBeNull();
    expect(within(check).getByText("1개")).not.toBeNull();
    expect(within(check).getByRole("link", { name: "취소" }).getAttribute("href")).toBe(
      "/coordinations",
    );
  });

  it("종료일 입력에 오늘 + 30일 상한과 안내 문구가 있다", () => {
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    const max = (screen.getByLabelText("방문 가능 종료일") as HTMLInputElement).max;
    expect(max).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((screen.getByLabelText("방문 가능 시작일") as HTMLInputElement).max).toBe(max);
    expect(
      screen.getByText(
        new RegExp(
          `방문 가능 기간은 오늘부터 30일 안으로 정해 주세요. 종료일은 ${max}까지 고를 수 있습니다.`,
        ),
      ),
    ).not.toBeNull();
  });

  it("종료일이 30일을 넘으면 입력 오류를 보여준다", async () => {
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    await pickBasics(user);
    fireEvent.change(screen.getByLabelText("방문 가능 종료일"), {
      target: { value: "2099-01-01" },
    });
    await user.click(screen.getByRole("button", { name: "조율 만들기" }));
    expect(await screen.findByText("종료일은 오늘부터 30일 안이어야 합니다.")).not.toBeNull();
  });

  it("자정을 넘기면 이전 시작일로 제출하지 않고 선택한 고객과 매물을 유지한다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-27T23:59:59+09:00"));
      const user = userEvent.setup();
      renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
      await pickBasics(user);
      vi.setSystemTime(new Date("2026-12-28T00:00:01+09:00"));
      await user.click(screen.getByRole("button", { name: "조율 만들기" }));
      expect(await screen.findByText("시작일은 오늘 이후여야 합니다.")).not.toBeNull();
      expect(navigation.push).not.toHaveBeenCalled();
      fireEvent.change(screen.getByLabelText("방문 가능 시작일"), {
        target: { value: todayKst() },
      });
      await user.click(screen.getByRole("button", { name: "조율 만들기" }));
      await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
      const created = getMockVisitState().coordinations[0];
      expect(created?.customerName).toBe("김수요");
      expect(created?.candidateProperties).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("고객과 후보 매물을 골라 조율을 만들고 상세로 이동한다", async () => {
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    // 성공 경로가 한국 시각 자정에 걸려도 선택한 날짜는 유효해야 한다.
    fireEvent.change(screen.getByLabelText("방문 가능 시작일"), {
      target: { value: addDays(todayKst(), 1) },
    });
    await pickBasics(user);
    await user.click(screen.getByRole("button", { name: "조율 만들기" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
    const created = getMockVisitState().coordinations[0];
    expect(created?.customerName).toBe("김수요");
    expect(created?.candidateProperties).toHaveLength(1);
    expect(navigation.push).toHaveBeenCalledWith(`/coordinations/${created?.coordinationId}`);
  });

  it("허용받은 매물에는 허용한 사무소 이름 배지를 붙여 함께 보여준다", async () => {
    setMockVisitState({ receivedGrants: [grant] });
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "AGENT" });
    await user.type(screen.getByRole("combobox", { name: "매물 검색" }), "허용받은");
    const option = await screen.findByRole("option", { name: /허용받은 오피스텔/ });
    expect(within(option).getByText("행복공인중개사")).not.toBeNull();
    expect(within(option).getByText("허용받은 매물")).not.toBeNull();
    await user.click(option);
    expect(screen.getByText(/후보 매물 선택 \(1\/20\)/)).not.toBeNull();
    const chosen = screen.getByRole("list", { name: "선택한 후보 매물" });
    expect(within(chosen).getByText("행복공인중개사")).not.toBeNull();
  });

  it("후보 상한을 넘기는 서버 오류를 안내한다", async () => {
    server.use(
      http.post("/api/visit-coordinations", () =>
        errorResponse(422, "CANDIDATE_LIMIT_EXCEEDED", "상한"),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    await pickBasics(user);
    await user.click(screen.getByRole("button", { name: "조율 만들기" }));
    expect(await screen.findByText(/후보 매물은 자기 사무소 매물과/)).not.toBeNull();
  });

  it("신청 권한이 없는 매물이 포함되면 안내한다", async () => {
    server.use(
      http.post("/api/visit-coordinations", () =>
        errorResponse(422, "CANDIDATE_NOT_ALLOWED", "허용 없음"),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    await pickBasics(user);
    await user.click(screen.getByRole("button", { name: "조율 만들기" }));
    expect(await screen.findByText(/신청 권한이 없는 매물이 포함/)).not.toBeNull();
  });

  it("보관된 고객을 고르면 거절 안내를 보여주고 선택을 해제한다", async () => {
    server.use(
      http.post("/api/visit-coordinations", () => errorResponse(409, "CUSTOMER_ARCHIVED", "보관")),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    await pickBasics(user);
    await user.click(screen.getByRole("button", { name: "조율 만들기" }));
    expect(await screen.findByText(/보관된 고객은 선택할 수 없습니다/)).not.toBeNull();
    // 거절된 고객은 선택이 풀려 선택 줄이 사라지고 만들기 전 확인도 다시 필수가 된다.
    expect(screen.queryByRole("button", { name: /고객 검색 선택 해제/ })).toBeNull();
    const check = screen.getByRole("complementary", { name: "조율 만들기 전 확인" });
    expect(within(check).getByText("필수")).not.toBeNull();
  });

  it("방문업무가 잠긴 중개보조원의 생성은 안내로 막힌다", async () => {
    setMockVisitState({ callerRole: "DEPUTY", deputyLocked: true });
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "DEPUTY" });
    await pickBasics(user);
    await user.click(screen.getByRole("button", { name: "조율 만들기" }));
    expect(await screen.findByText(/지금은 이 방문 업무를 진행할 수 없습니다/)).not.toBeNull();
  });

  it("중개보조원은 담당자를 바꿀 수 없고 대표·중개사는 고를 수 있다", async () => {
    const { unmount } = renderOffice(<CoordinationCreateScreen />, { role: "DEPUTY" });
    expect(screen.getByText(/담당자를 바꿀 수 없어/)).not.toBeNull();
    expect(screen.queryByLabelText("담당자")).toBeNull();
    unmount();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    expect(screen.getByLabelText("담당자")).not.toBeNull();
  });

  it("고객 검색 결과가 없으면 빈 안내를 보여준다", async () => {
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    await user.type(screen.getByLabelText("고객 검색"), "없는이름");
    expect(await screen.findByText(/일치하는 고객 후보가 없습니다/)).not.toBeNull();
  });

  it("시작일이 오늘이면 고객 링크가 6시간만 유효하다고 알리고 모레 이후로 바꾸면 알림이 사라진다", async () => {
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    expect(
      screen.getByText(/발급한 뒤 7일 또는 방문 가능 시작일 24시간 전 중 빠른 시각/),
    ).not.toBeNull();
    expect(screen.getByText(/발급한 시각부터 6시간만 사용할 수 있습니다/)).not.toBeNull();
    fireEvent.change(screen.getByLabelText("방문 가능 시작일"), {
      target: { value: addDays(todayKst(), 2) },
    });
    fireEvent.change(screen.getByLabelText("방문 가능 종료일"), {
      target: { value: addDays(todayKst(), 9) },
    });
    await waitFor(() => expect(screen.queryByText(/발급한 시각부터 6시간만/)).toBeNull());
  });

  it("매물이나 고객이 없으면 등록 링크와 활성 등록 매물만 고를 수 있다는 안내를 보여준다", async () => {
    setMockPropertyState({ properties: [] });
    setMockCustomerState({ customers: [] });
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    await user.type(screen.getByRole("combobox", { name: "매물 검색" }), "아무거나");
    expect(await screen.findByText(/일치하는 매물 후보가 없습니다/)).not.toBeNull();
    await user.type(screen.getByRole("combobox", { name: "고객 검색" }), "아무거나");
    expect(await screen.findByText(/일치하는 고객 후보가 없습니다/)).not.toBeNull();
    expect(await screen.findByRole("link", { name: "매물 등록하기" })).not.toBeNull();
    expect(screen.getByRole("link", { name: "매물 등록하기" }).getAttribute("href")).toBe(
      "/properties/new",
    );
    expect(screen.getByRole("link", { name: "고객 등록하기" }).getAttribute("href")).toBe(
      "/customers/new",
    );
    expect(screen.getByText(/활성 등록된 매물만 선택할 수 있고/)).not.toBeNull();
  });

  it("주소의 매물 번호와 고객 번호로 후보 매물과 고객을 미리 고른다", async () => {
    const propertyId = getMockPropertyState().properties[0]?.propertyId ?? 0;
    const customerId = getMockCustomerState().customers[0]?.customerId ?? 0;
    const user = userEvent.setup();
    renderOffice(
      <CoordinationCreateScreen initialPropertyId={propertyId} initialCustomerId={customerId} />,
      { role: "OWNER" },
    );
    expect(await screen.findByText(/매물을 후보로 미리 골랐습니다/)).not.toBeNull();
    expect(await screen.findByText(/고객을 미리 골랐습니다/)).not.toBeNull();
    expect(screen.getByText(/후보 매물 선택 \(1\/20\)/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "조율 만들기" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
    const created = getMockVisitState().coordinations[0];
    expect(created?.candidateProperties.map((item) => item.propertyId)).toEqual([propertyId]);
    expect(created?.customerId).toBe(customerId);
  });

  it("미리 고른 매물은 해제 버튼으로 후보에서 뺄 수 있다", async () => {
    const propertyId = getMockPropertyState().properties[0]?.propertyId ?? 0;
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen initialPropertyId={propertyId} />, { role: "OWNER" });
    expect(await screen.findByText(/후보 매물 선택 \(1\/20\)/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "국민대 앞 아파트 선택 해제" }));
    expect(screen.getByText(/후보 매물 선택 \(0\/20\)/)).not.toBeNull();
  });

  it("주소로 미리 고른 고객도 해제할 수 있고 해제하면 사전 선택으로 되돌아가지 않는다", async () => {
    const customerId = getMockCustomerState().customers[0]?.customerId ?? 0;
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen initialCustomerId={customerId} />, { role: "OWNER" });
    expect(await screen.findByText(/고객을 미리 골랐습니다/)).not.toBeNull();
    const check = screen.getByRole("complementary", { name: "조율 만들기 전 확인" });
    expect(within(check).getByText("선택됨")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: /고객 검색 선택 해제/ }));
    expect(screen.queryByText(/고객을 미리 골랐습니다/)).toBeNull();
    expect(within(check).queryByText("선택됨")).toBeNull();
    await user.click(screen.getByRole("button", { name: "조율 만들기" }));
    expect(await screen.findByText("고객을 선택해 주세요.")).not.toBeNull();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("미리 고른 매물과 고객은 다른 검색을 해도 그대로 남고 이어서 더 담을 수 있다", async () => {
    const propertyId = getMockPropertyState().properties[0]?.propertyId ?? 0;
    const customerId = getMockCustomerState().customers[0]?.customerId ?? 0;
    setMockVisitState({ receivedGrants: [grant] });
    const user = userEvent.setup();
    renderOffice(
      <CoordinationCreateScreen initialPropertyId={propertyId} initialCustomerId={customerId} />,
      { role: "OWNER" },
    );
    expect(await screen.findByText(/후보 매물 선택 \(1\/20\)/)).not.toBeNull();
    await pickCandidate(user, "허용받은 오피스텔", "허용받은");
    expect(screen.getByText(/후보 매물 선택 \(2\/20\)/)).not.toBeNull();
    await user.type(screen.getByRole("combobox", { name: "고객 검색" }), "없는이름");
    await screen.findByText(/일치하는 고객 후보가 없습니다/);
    const chosen = screen.getByRole("list", { name: "선택한 후보 매물" });
    expect(within(chosen).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByRole("button", { name: /고객 검색 선택 해제/ })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "조율 만들기" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
    const created = getMockVisitState().coordinations[0];
    expect(created?.candidateProperties).toHaveLength(2);
    expect(created?.customerId).toBe(customerId);
  });

  it("활성 등록이 아닌 매물이나 없는 매물은 미리 고르지 않고 이유를 알린다", async () => {
    const properties = getMockPropertyState().properties;
    const inactive = properties.find((item) => item.registrationStage !== "ACTIVE");
    expect(inactive).toBeDefined();
    const { unmount } = renderOffice(
      <CoordinationCreateScreen initialPropertyId={inactive?.propertyId ?? 0} />,
      { role: "OWNER" },
    );
    expect(
      await screen.findByText(/활성 등록 상태가 아니어서 후보로 고르지 못했습니다/),
    ).not.toBeNull();
    expect(screen.getByText(/후보 매물 선택 \(0\/20\)/)).not.toBeNull();
    unmount();
    renderOffice(<CoordinationCreateScreen initialPropertyId={999999} />, { role: "OWNER" });
    expect(await screen.findByText(/미리 고를 매물을 불러오지 못했습니다/)).not.toBeNull();
  });

  it("읽기 전용 상태에서는 만들기 버튼이 막힌다", () => {
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER", isReadOnly: true });
    expect(screen.getByText(/읽기만 가능한 상태/)).not.toBeNull();
    expect(screen.getByRole("button", { name: "조율 만들기" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
  });
});

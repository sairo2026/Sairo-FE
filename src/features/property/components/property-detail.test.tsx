// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import {
  buildMockProperty,
  getMockPropertyState,
  resetMockPropertyState,
  setMockPropertyState,
} from "@/mocks/handlers/property";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { customerKeys } from "@/features/customer/hooks/customer-queries";
import { PropertyDetailScreen } from "./property-detail-screen";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => "/properties/501",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockPropertyState();
  navigation.push.mockClear();
});

afterAll(() => stopServer());

function withProperty(partial: Parameters<typeof buildMockProperty>[0]) {
  setMockPropertyState({ properties: [buildMockProperty(partial)] });
}

function conflict(code: string) {
  return errorResponse(409, code, "충돌");
}

describe("매물 상세", () => {
  it("불러오는 동안 로딩을 보여주고 기본 정보와 전용 정보를 표시한다", async () => {
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    expect(screen.getByText("매물 정보를 불러오는 중입니다.")).not.toBeNull();
    expect(await screen.findByRole("heading", { name: "국민대 앞 아파트" })).not.toBeNull();
    expect(screen.getByText("서울특별시 성북구 정릉로 77 101동 1201호")).not.toBeNull();
    expect(screen.getByText("해당층")).not.toBeNull();
    expect(screen.getByText("12")).not.toBeNull();
    expect(screen.getByText(/2027-03-31 · 계약/)).not.toBeNull();
  });

  it("외부에 공개되지 않는다는 안내와 방문 링크로 보이는 정보를 함께 알린다", async () => {
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    const note = await screen.findByText(/사무소 안에서 쓰며 외부에 공개되지 않습니다/);
    expect(note.textContent).toContain("방문 링크를 받은 사람에게는");
  });

  it("출입승인 화면으로 가는 링크를 보여준다", async () => {
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    const link = await screen.findByRole("link", { name: "출입 승인" });
    expect(link.getAttribute("href")).toBe("/properties/501/access-approvals");
  });

  it("면적 종류별로 저장된 제곱미터와 참고 평을 함께 표시한다", async () => {
    withProperty({
      propertyId: 501,
      name: "면적 확인 매물",
      exclusiveAreaSqm: 84.99,
      commonAreaSqm: 12.34,
      supplyAreaSqm: 110,
      landAreaSqm: null,
      grossFloorAreaSqm: 300,
    });
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    await screen.findByRole("heading", { name: "면적" });
    expect(screen.getByText("84.99㎡").parentElement?.textContent).toContain("약 25.71평");
    expect(screen.getByText("12.34㎡").parentElement?.textContent).toContain("약 3.73평");
    expect(screen.getByText("110.00㎡").parentElement?.textContent).toContain("약 33.28평");
    expect(screen.getByText("300.00㎡").parentElement?.textContent).toContain("약 90.75평");
    expect(screen.getByText("대지면적").nextElementSibling?.textContent).toBe("미확인");
  });

  it.each([
    [{ areaSource: "OFFICIAL", areaSourceDate: "2026-12-01" }, /건축물대장에서 가져온.*2026/],
    [{ areaSource: "MANUAL", areaSourceDate: null }, /직접 입력한 면적/],
  ])("면적을 어디서 가져왔는지 알려 준다: %o", async (source, expected) => {
    const [property] = getMockPropertyState().properties;
    if (!property) throw new Error("모의 매물이 없습니다.");
    Object.assign(property, source);
    renderOffice(<PropertyDetailScreen propertyId={property.propertyId} />, { role: "OWNER" });
    expect(await screen.findByText(expected)).not.toBeNull();
  });

  it("방문 조율 시작 링크는 매물을 지정해 조율 생성으로 보낸다", async () => {
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    const link = await screen.findByRole("link", { name: "방문 조율 시작" });
    expect(link.getAttribute("href")).toBe("/coordinations/new?propertyId=501");
    expect(screen.getByRole("link", { name: "다른 사무소 신청 현황" }).getAttribute("href")).toBe(
      "/properties/501/cross-office",
    );
  });

  it("보관된 매물에는 방문 조율 시작 링크가 없다", async () => {
    withProperty({ propertyId: 501, name: "보관 매물", deletedAt: "2026-11-01T09:00:00+09:00" });
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    await screen.findByText("보관됨");
    expect(screen.queryByRole("link", { name: "방문 조율 시작" })).toBeNull();
  });

  it("없는 매물이면 찾을 수 없음 화면을 보여준다", async () => {
    renderOffice(<PropertyDetailScreen propertyId={9999} />, { role: "OWNER" });
    expect(await screen.findByText("페이지를 찾을 수 없습니다")).not.toBeNull();
  });

  it("서버 오류가 나면 오류 화면을 보여준다", async () => {
    server.use(http.get("/api/properties/501", () => mockErrors.server()));
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByText("문제가 발생했습니다")).not.toBeNull();
  });

  it("카테고리 변경으로 보관된 이전 값을 따로 보여준다", async () => {
    withProperty({
      propertyId: 501,
      name: "변경된 매물",
      archivedCustomFields: [
        {
          fieldDefinitionId: 41,
          fieldName: "해당층",
          fieldType: "NUMBER",
          value: 7,
          previousCategoryId: 3,
          previousCategoryName: "상가·사무실",
        },
      ],
    });
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByText("이전 카테고리에서 보관된 값")).not.toBeNull();
    expect(screen.getByText("상가·사무실 · 해당층")).not.toBeNull();
  });

  it("소유·점유 관계와 방문 이력, 계약을 한 탭에서 보여준다", async () => {
    withProperty({
      propertyId: 501,
      name: "이력 매물",
      ownerOccupants: [
        {
          linkId: 1,
          customerId: 301,
          customerName: "김소유",
          role: "OWNER",
          startDate: "2024-01-01",
          endDate: null,
        },
      ],
      visits: [
        {
          scheduleItemId: 1,
          coordinationId: 9,
          customerId: 5,
          customerName: "이수요",
          scheduledStartAt: "2026-09-12T14:00:00+09:00",
          result: "COMPLETED",
          actualVisitedAt: "2026-09-12T14:03:00+09:00",
        },
      ],
      contracts: [
        {
          contractId: 7,
          dealType: "JEONSE",
          contractStatus: "SIGNED",
          signedDate: "2026-09-15",
          leaseStartDate: null,
          leaseEndDate: null,
        },
      ],
    });
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("tab", { name: "소유·점유·이력" }));
    expect(screen.getByRole("link", { name: "김소유" }).getAttribute("href")).toBe(
      "/customers/301",
    );
    expect(screen.getByRole("link", { name: "2026-09-12 14:00" }).getAttribute("href")).toBe(
      "/coordinations/9",
    );
    expect(screen.getByText(/이수요 · 방문 완료/)).not.toBeNull();
    expect(screen.getByText(/전세 · 체결/)).not.toBeNull();
  });

  describe("소유자·점유자 연락처", () => {
    const owner = {
      linkId: 1,
      customerId: 303,
      customerName: "박법인",
      role: "OWNER" as const,
      startDate: "2024-01-01",
      endDate: null,
    };

    function countCustomerReads() {
      const read = vi.fn();
      server.use(
        http.get("/api/customers/:customerId", ({ params }) => {
          read(params.customerId);
          return undefined;
        }),
      );
      return read;
    }

    it("중개사가 누를 때만 고객 상세를 읽어 번호와 전화·복사 단추를 보여준다", async () => {
      withProperty({ propertyId: 501, name: "연락처 매물", ownerOccupants: [owner] });
      const read = countCustomerReads();
      const user = userEvent.setup();
      renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "AGENT" });
      await user.click(await screen.findByRole("tab", { name: "소유·점유·이력" }));
      expect(read).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "박법인님 연락처 보기" }));
      expect(await screen.findByText("02-123-4567")).not.toBeNull();
      expect(screen.getByRole("link", { name: "박법인님께 전화" }).getAttribute("href")).toBe(
        "tel:021234567",
      );
      expect(screen.getByRole("button", { name: "박법인님 번호 복사" })).not.toBeNull();
      expect(read).toHaveBeenCalledTimes(1);
    });

    it("중개보조원에게는 연락처 단추를 보이지 않는다", async () => {
      withProperty({ propertyId: 501, name: "연락처 매물", ownerOccupants: [owner] });
      const user = userEvent.setup();
      renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "DEPUTY" });
      await user.click(await screen.findByRole("tab", { name: "소유·점유·이력" }));
      expect(screen.getByRole("link", { name: "박법인" })).not.toBeNull();
      expect(screen.queryByRole("button", { name: /연락처 보기/ })).toBeNull();
    });

    it("연락처를 읽지 못하면 알리고 다시 누르면 다시 읽는다", async () => {
      withProperty({ propertyId: 501, name: "연락처 매물", ownerOccupants: [owner] });
      server.use(
        http.get("/api/customers/:customerId", () => mockErrors.forbidden(), { once: true }),
      );
      const user = userEvent.setup();
      renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "AGENT" });
      await user.click(await screen.findByRole("tab", { name: "소유·점유·이력" }));
      const button = screen.getByRole("button", { name: "박법인님 연락처 보기" });
      await user.click(button);
      expect(await screen.findByRole("alert")).not.toBeNull();
      await user.click(button);
      expect(await screen.findByText("02-123-4567")).not.toBeNull();
    });

    it.each([
      { name: "권한을 잃으면 전에 받은 번호를 지운다", reply: mockErrors.forbidden, kept: false },
      { name: "고객이 없어지면 전에 받은 번호를 지운다", reply: mockErrors.notFound, kept: false },
      { name: "일시 오류면 전에 받은 번호를 남긴다", reply: mockErrors.server, kept: true },
    ])("다시 읽을 때 $name", async ({ reply, kept }) => {
      withProperty({ propertyId: 501, name: "연락처 매물", ownerOccupants: [owner] });
      const user = userEvent.setup();
      const { queryClient } = renderOffice(<PropertyDetailScreen propertyId={501} />, {
        role: "AGENT",
      });
      await user.click(await screen.findByRole("tab", { name: "소유·점유·이력" }));
      await user.click(screen.getByRole("button", { name: "박법인님 연락처 보기" }));
      await screen.findByText("02-123-4567");
      const asked = vi.fn();
      server.use(
        http.get("/api/customers/:customerId", () => {
          asked();
          return reply();
        }),
      );
      await act(() => queryClient.invalidateQueries({ queryKey: customerKeys.detail(303) }));
      expect(asked).toHaveBeenCalled();
      await waitFor(() =>
        expect(queryClient.getQueryState(customerKeys.detail(303))?.status).toBe(
          kept ? "error" : undefined,
        ),
      );
      expect(screen.queryByText("02-123-4567") !== null).toBe(kept);
      expect(screen.queryByRole("link", { name: "박법인님께 전화" }) !== null).toBe(kept);
      expect(screen.queryByRole("button", { name: "박법인님 연락처 보기" }) !== null).toBe(!kept);
    });

    it("권한을 잃은 뒤 다시 눌러 일시 오류가 나도 전에 받은 번호를 되살리지 않는다", async () => {
      withProperty({ propertyId: 501, name: "연락처 매물", ownerOccupants: [owner] });
      const user = userEvent.setup();
      const { queryClient } = renderOffice(<PropertyDetailScreen propertyId={501} />, {
        role: "AGENT",
      });
      await user.click(await screen.findByRole("tab", { name: "소유·점유·이력" }));
      await user.click(screen.getByRole("button", { name: "박법인님 연락처 보기" }));
      await screen.findByText("02-123-4567");
      let reply = mockErrors.forbidden;
      const asked = vi.fn();
      server.use(
        http.get("/api/customers/:customerId", () => {
          asked();
          return reply();
        }),
      );
      await act(() => queryClient.invalidateQueries({ queryKey: customerKeys.detail(303) }));
      const button = await screen.findByRole("button", { name: "박법인님 연락처 보기" });
      expect(queryClient.getQueryData(customerKeys.detail(303))).toBeUndefined();
      const before = asked.mock.calls.length;
      reply = mockErrors.server;
      await user.click(button);
      await waitFor(() => expect(asked.mock.calls.length).toBeGreaterThan(before));
      expect(await screen.findByRole("alert")).not.toBeNull();
      expect(screen.queryByText("02-123-4567")).toBeNull();
      expect(screen.queryByRole("link", { name: "박법인님께 전화" })).toBeNull();
    });
  });

  it("고객을 연결하지 않은 방문도 방문 이력에 고객 미지정으로 보여준다", async () => {
    withProperty({
      propertyId: 501,
      name: "이력 매물",
      visits: [],
      unlinkedVisits: [
        {
          scheduleItemId: 2,
          coordinationId: 10,
          scheduledStartAt: "2026-09-13T14:00:00+09:00",
          result: "COMPLETED",
          actualVisitedAt: "2026-09-13T14:00:00+09:00",
          directlyRecorded: true,
        },
      ],
    });
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("tab", { name: "소유·점유·이력" }));
    expect(screen.getByRole("link", { name: "2026-09-13 14:00" }).getAttribute("href")).toBe(
      "/coordinations/10",
    );
    expect(screen.getByText(/고객 미지정 · 방문 완료 · 직접 기록/)).not.toBeNull();
  });
});

describe("매물 연결 계약 상태", () => {
  it("해제된 계약을 계약 상세와 같은 해제 문구와 링크로 보여준다", async () => {
    withProperty({
      propertyId: 501,
      name: "합성 매물",
      contracts: [
        {
          contractId: 9101,
          dealType: "MONTHLY",
          contractStatus: "TERMINATED",
          signedDate: "2026-09-15",
          leaseStartDate: null,
          leaseEndDate: null,
        },
      ],
    });
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("tab", { name: "소유·점유·이력" }));
    expect(screen.getByRole("link", { name: "월세 · 해제" }).getAttribute("href")).toBe(
      "/contracts/9101",
    );
  });
});

describe("매물 진행 중인 방문 조율", () => {
  it("진행 중인 방문 조율 고객명이 조율 상세 링크가 된다", async () => {
    withProperty({
      propertyId: 501,
      name: "조율 매물",
      activeCoordinations: [{ coordinationId: 9, status: "CONFIRMED", customerName: "이수요" }],
    });
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("tab", { name: "소유·점유·이력" }));
    expect(screen.getByRole("heading", { name: "진행 중인 방문 조율" })).not.toBeNull();
    expect(screen.getByRole("link", { name: "이수요" }).getAttribute("href")).toBe(
      "/coordinations/9",
    );
  });
});

describe("⋯ 메뉴", () => {
  it("열면 첫 항목으로 포커스가 가고 Esc로 닫으면 ⋯ 버튼으로 돌아온다", async () => {
    withProperty({ propertyId: 501, name: "메뉴 매물" });
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    const trigger = await screen.findByRole("button", { name: "더보기" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await user.click(trigger);
    const item = await screen.findByRole("button", { name: "매물 보관" });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(item);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("button", { name: "매물 보관" })).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  it("메뉴 바깥을 누르면 닫힌다", async () => {
    withProperty({ propertyId: 501, name: "메뉴 매물" });
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "더보기" }));
    expect(await screen.findByRole("button", { name: "매물 보관" })).not.toBeNull();
    await user.click(screen.getByRole("heading", { level: 1, name: "메뉴 매물" }));
    expect(screen.queryByRole("button", { name: "매물 보관" })).toBeNull();
  });

  it("키보드로 보관 확인 창을 열었다 닫으면 ⋯ 버튼으로 포커스가 돌아온다", async () => {
    withProperty({ propertyId: 501, name: "메뉴 매물" });
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    const trigger = await screen.findByRole("button", { name: "더보기" });
    trigger.focus();
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(await screen.findByRole("button", { name: "매물 보관" }));
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("dialog")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "매물 보관" })).toBeNull();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe("매물 보관과 복원", () => {
  it("진행 중인 조율과 체결 계약이 있으면 정리할 대상을 보여주고 보관을 막는다", async () => {
    withProperty({
      propertyId: 501,
      name: "막힌 매물",
      activeCoordinations: [{ coordinationId: 9, status: "CONFIRMED", customerName: "이수요" }],
      contracts: [
        {
          contractId: 7,
          dealType: "JEONSE",
          contractStatus: "SIGNED",
          signedDate: "2026-09-15",
          leaseStartDate: null,
          leaseEndDate: null,
        },
      ],
    });
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByLabelText("더보기"));
    await user.click(await screen.findByRole("button", { name: "매물 보관" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/정리하기 전에는 보관할 수 없습니다/)).not.toBeNull();
    expect(within(dialog).getByText(/이수요 · 확정/)).not.toBeNull();
    expect(within(dialog).getByText(/계약 전세 · 체결/)).not.toBeNull();
    expect(within(dialog).getByRole("button", { name: "보관" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
  });

  it("방문 조율과 계약 상태를 영문 코드 없이 한글로 보여준다", async () => {
    withProperty({
      propertyId: 502,
      name: "상태 확인 매물",
      activeCoordinations: [
        { coordinationId: 11, status: "APPLYING", customerName: "김신청" },
        { coordinationId: 12, status: "PROPOSED", customerName: "박제안" },
      ],
      contracts: [
        {
          contractId: 8,
          dealType: "MONTHLY",
          contractStatus: "SIGNED",
          signedDate: "2026-09-15",
          leaseStartDate: null,
          leaseEndDate: null,
        },
      ],
    });
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={502} />, { role: "OWNER" });
    await user.click(await screen.findByLabelText("더보기"));
    await user.click(await screen.findByRole("button", { name: "매물 보관" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/김신청 · 신청 진행/)).not.toBeNull();
    expect(within(dialog).getByText(/박제안 · 진행 중/)).not.toBeNull();
    expect(within(dialog).getByText(/계약 월세 · 체결/)).not.toBeNull();
    expect(within(dialog).queryByText(/PROPOSED|APPLYING|SIGNED/)).toBeNull();
  });

  it("보관하면 완료 안내를 보여주고 확인을 누르면 목록으로 이동한다", async () => {
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByLabelText("더보기"));
    await user.click(await screen.findByRole("button", { name: "매물 보관" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "보관" }));
    const notice = await screen.findByRole("dialog", { name: "매물 보관이 완료되었습니다." });
    expect(navigation.push).not.toHaveBeenCalled();
    expect(getMockPropertyState().properties[0]?.deletedAt).toBeTruthy();
    await user.click(within(notice).getByRole("button", { name: "확인" }));
    expect(navigation.push).toHaveBeenCalledWith("/properties");
  });

  it("참조 없는 임시저장을 서버가 지워도 후속 404만으로 삭제 완료를 확정하지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={502} />, { role: "OWNER" });
    await user.click(await screen.findByLabelText("더보기"));
    await user.click(await screen.findByRole("button", { name: "매물 보관" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "보관" }));
    const notice = await screen.findByRole("dialog", { name: "매물 처리 결과를 확인해 주세요." });
    expect(within(notice).getByText(/보관된 매물만 보기/)).not.toBeNull();
    expect(getMockPropertyState().properties.some((item) => item.propertyId === 502)).toBe(false);
    await user.click(within(notice).getByRole("button", { name: "확인" }));
    expect(navigation.push).toHaveBeenCalledWith("/properties");
  });

  it("이전 계약이 있는 임시저장 매물은 삭제 대신 실제 보관 결과를 보여준다", async () => {
    withProperty({
      propertyId: 502,
      name: "이전 계약이 있는 임시저장 매물",
      registrationStage: "DRAFT",
      contracts: [
        {
          contractId: 8,
          dealType: "MONTHLY",
          contractStatus: "TERMINATED",
          signedDate: "2026-09-15",
          leaseStartDate: null,
          leaseEndDate: null,
        },
      ],
    });
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={502} />, { role: "OWNER" });
    await user.click(await screen.findByLabelText("더보기"));
    await user.click(await screen.findByRole("button", { name: "매물 보관" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "보관" }));
    expect(
      await screen.findByRole("dialog", { name: "매물 보관이 완료되었습니다." }),
    ).not.toBeNull();
    expect(getMockPropertyState().properties[0]?.deletedAt).toBeTruthy();
  });

  it("다른 사무소에서 보관 결과를 조회해 404를 받아도 삭제로 표시하지 않는다", async () => {
    withProperty({
      propertyId: 502,
      name: "참조가 남은 임시저장 매물",
      registrationStage: "DRAFT",
      contracts: [
        {
          contractId: 8,
          dealType: "MONTHLY",
          contractStatus: "TERMINATED",
          signedDate: "2026-09-15",
          leaseStartDate: null,
          leaseEndDate: null,
        },
      ],
    });
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={502} />, { role: "OWNER" });
    await user.click(await screen.findByLabelText("더보기"));
    await user.click(await screen.findByRole("button", { name: "매물 보관" }));

    // 보관은 원래 사무소에서 처리되지만 후속 상세 조회는 바뀐 사무소에서 처리된다.
    server.use(http.get("/api/properties/502", () => mockErrors.notFound()));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "보관" }));

    const notice = await screen.findByRole("dialog", { name: "매물 처리 결과를 확인해 주세요." });
    expect(within(notice).getByText(/보관된 매물만 보기/)).not.toBeNull();
    expect(screen.queryByText("매물 삭제가 완료되었습니다.")).toBeNull();
    expect(getMockPropertyState().properties[0]?.deletedAt).toBeTruthy();
  });

  it("임시저장의 결과 조회 실패는 삭제 완료로 표시하지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={502} />, { role: "OWNER" });
    await user.click(await screen.findByLabelText("더보기"));
    await user.click(await screen.findByRole("button", { name: "매물 보관" }));
    server.use(http.get("/api/properties/502", () => mockErrors.server()));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "보관" }));
    const notice = await screen.findByRole("dialog", { name: "매물 처리 결과를 확인해 주세요." });
    expect(within(notice).getByText(/보관된 매물만 보기/)).not.toBeNull();
    expect(getMockPropertyState().properties.some((item) => item.propertyId === 502)).toBe(false);
  });

  it("이미 바뀐 매물 버전은 표시한 상태로 보관할 수 없다", async () => {
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={502} />, { role: "OWNER" });
    await user.click(await screen.findByLabelText("더보기"));
    await user.click(await screen.findByRole("button", { name: "매물 보관" }));
    const newest = getMockPropertyState().properties.map((item) =>
      item.propertyId === 502 ? { ...item, version: item.version + 1 } : item,
    );
    setMockPropertyState({ properties: newest });
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "보관" }));
    expect(await screen.findByRole("alert")).not.toBeNull();
    const property = getMockPropertyState().properties.find((item) => item.propertyId === 502);
    expect(property).toBeDefined();
    expect(property?.deletedAt).toBeFalsy();
  });

  it("서버가 진행 중인 계약을 알려 오면 오류 문구를 보여준다", async () => {
    server.use(http.delete("/api/properties/501", () => conflict("PROPERTY_HAS_ACTIVE_CONTRACT")));
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByLabelText("더보기"));
    await user.click(await screen.findByRole("button", { name: "매물 보관" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "보관" }));
    expect(await screen.findByText(/진행 중인 계약이 있어 보관할 수 없습니다/)).not.toBeNull();
  });

  it("임시저장 매물은 완전 삭제된다는 안내를 보여준다", async () => {
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={502} />, { role: "OWNER" });
    await user.click(await screen.findByLabelText("더보기"));
    await user.click(await screen.findByRole("button", { name: "매물 보관" }));
    expect(screen.getByText(/완전히 삭제됩니다/)).not.toBeNull();
    expect(screen.getByText(/백업에서 개별 복구도 보장되지 않습니다/)).not.toBeNull();
    expect(screen.getByText(/‘보관된 매물만 보기’를 켜고 매물 상세에서 ‘복원’/)).not.toBeNull();
    expect(screen.getByText(/체결 상태의 계약/)).not.toBeNull();
  });

  it("보관된 매물은 복원 버튼만 보이고 복원하면 안내를 보여준다", async () => {
    withProperty({ propertyId: 501, name: "보관 매물", deletedAt: "2026-11-01T09:00:00+09:00" });
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByText("보관됨")).not.toBeNull();
    expect(screen.queryByRole("link", { name: "수정" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "복원" }));
    expect(await screen.findByText("매물을 복원했습니다.")).not.toBeNull();
  });

  it("이미 활성인 매물을 복원하면 충돌 문구를 보여준다", async () => {
    withProperty({ propertyId: 501, name: "보관 매물", deletedAt: "2026-11-01T09:00:00+09:00" });
    server.use(http.post("/api/properties/501/restore", () => conflict("PROPERTY_NOT_ARCHIVED")));
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "복원" }));
    expect(await screen.findByText(/이미 활성 상태인 매물입니다/)).not.toBeNull();
  });

  it("임시저장으로 되돌아온 복원 결과에는 주소와 담당자를 채우라고 안내한다", async () => {
    withProperty({
      propertyId: 501,
      name: "보관 매물",
      registrationStage: "DRAFT",
      deletedAt: "2026-11-01T09:00:00+09:00",
    });
    const user = userEvent.setup();
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "복원" }));
    expect(await screen.findByText(/임시저장 상태로 돌아왔습니다/)).not.toBeNull();
    expect(screen.getByText(/주소와 담당자를 채워/)).not.toBeNull();
  });

  it("읽기 전용 상태에서는 보관 버튼이 막힌다", async () => {
    renderOffice(<PropertyDetailScreen propertyId={501} />, { role: "OWNER", isReadOnly: true });
    await userEvent.setup().click(await screen.findByLabelText("더보기"));
    const button = await screen.findByRole("button", { name: "매물 보관" });
    expect(button.hasAttribute("disabled")).toBe(true);
  });
});

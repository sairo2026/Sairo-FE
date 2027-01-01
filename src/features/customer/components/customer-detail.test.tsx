// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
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
import { resetMockPropertyState } from "@/mocks/handlers/property";
import { launchAvailabilityFixture } from "@/mocks/handlers";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { CustomerDetailScreen } from "./customer-detail-screen";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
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
  navigation.push.mockClear();
});

afterAll(() => stopServer());

function conflict(code: string) {
  return errorResponse(409, code, "충돌");
}

async function openTab(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole("tab", { name }));
}

describe("고객 상세", () => {
  it("불러오는 동안 로딩을 보여주고 기본 정보와 개인정보 수집 안내를 표시한다", async () => {
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    expect(screen.getByText("고객 정보를 불러오는 중입니다.")).not.toBeNull();
    expect(await screen.findByRole("heading", { name: "김수요" })).not.toBeNull();
    expect(screen.getByText("010-1234-5678")).not.toBeNull();
    expect(await screen.findByText("이중개")).not.toBeNull();
    expect(screen.getByText("동의")).not.toBeNull();
    expect(screen.getByText("방문상담")).not.toBeNull();
    expect(screen.getByText("2029-11-10")).not.toBeNull();
    expect(screen.getByText(/소유 · 국민대 앞 아파트/)).not.toBeNull();
  });

  it("보관 기한이 30일 이내로 다가오면 파기 예정 안내를 보이고 멀면 보이지 않는다", async () => {
    const soon = new Date(new Date().getTime() + 10 * 86_400_000).toISOString().slice(0, 10);
    setMockCustomerState({
      customers: [buildMockCustomer({ customerId: 301, name: "김수요", retentionUntil: soon })],
    });
    const { unmount } = renderOffice(<CustomerDetailScreen customerId={301} />, {
      role: "AGENT",
    });
    await screen.findByRole("heading", { name: "김수요" });
    expect(
      screen.getByText(/보관 기한이 .+입니다\. 기한이 지나면 사무소에서 삭제하거나/),
    ).not.toBeNull();
    expect(screen.queryByText(/파기될 예정/)).toBeNull();
    unmount();
    setMockCustomerState({
      customers: [
        buildMockCustomer({ customerId: 301, name: "김수요", retentionUntil: "2099-11-10" }),
      ],
    });
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await screen.findByRole("heading", { name: "김수요" });
    expect(screen.queryByText(/보관 기한이 .+입니다|보관 기한\(.+\)이 지났습니다/)).toBeNull();
  });

  it("보관 기한이 지났으면 지났다고 알리고 자동 삭제를 단정하지 않는다", async () => {
    setMockCustomerState({
      customers: [
        buildMockCustomer({ customerId: 302, name: "박만료", retentionUntil: "2020-01-01" }),
      ],
    });
    renderOffice(<CustomerDetailScreen customerId={302} />, { role: "AGENT" });
    await screen.findByRole("heading", { name: "박만료" });
    expect(
      screen.getByText(/보관 기한\(.+\)이 지났습니다\. 사무소에서 삭제하거나 기한을 연장해 주세요/),
    ).not.toBeNull();
    expect(screen.queryByText(/자동|파기될 예정/)).toBeNull();
  });

  it("연락처와 보조 연락처에 전화 연결을 붙이고 번호는 새로 늘어놓지 않는다", async () => {
    setMockCustomerState({
      customers: [
        buildMockCustomer({
          customerId: 301,
          name: "김수요",
          phone: "010-1234-5678",
          secondaryPhone: "+82 2-123-4567",
        }),
      ],
    });
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await screen.findByRole("heading", { name: "김수요" });
    const main = screen.getByRole("link", { name: "김수요님께 전화" });
    expect(main.getAttribute("href")).toBe("tel:01012345678");
    expect(main.textContent).toBe("전화");
    const secondary = screen.getByRole("link", { name: "김수요님께 보조 연락처로 전화" });
    expect(secondary.getAttribute("href")).toBe("tel:021234567");
    // 번호 글자는 연락처 칸에 이미 있던 것만 보인다.
    expect(screen.getByText("010-1234-5678")).not.toBeNull();
  });

  it("연락처가 없거나 전화번호 형식이 아니면 전화 연결을 그리지 않는다", async () => {
    setMockCustomerState({
      customers: [
        buildMockCustomer({
          customerId: 301,
          name: "김수요",
          phone: "연락처 확인 중",
          secondaryPhone: null,
        }),
      ],
    });
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await screen.findByRole("heading", { name: "김수요" });
    expect(screen.getByText("연락처 확인 중")).not.toBeNull();
    expect(screen.queryByRole("link", { name: /전화/ })).toBeNull();
  });

  it("접수가 닫혀도 기존 자료를 확인할 수 있습니다", async () => {
    server.use(
      http.get("/api/public/launch-availability", () =>
        HttpResponse.json({ ...launchAvailabilityFixture, customerIntake: false }),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await screen.findByText(/현재 고객·계약 자료를 등록하거나 수정할 수 없고/);
    expect(screen.getByText("010-1234-5678")).not.toBeNull();
    expect(screen.queryByRole("link", { name: "수정" })).toBeNull();
    await openTab(user, "상담 이력");
    expect(screen.queryByRole("button", { name: "상담 등록" })).toBeNull();
  });

  it("없는 고객이면 찾을 수 없음 화면을 보여준다", async () => {
    renderOffice(<CustomerDetailScreen customerId={9999} />, { role: "AGENT" });
    expect(await screen.findByText("페이지를 찾을 수 없습니다")).not.toBeNull();
  });

  it("서버 오류가 나면 오류 화면을 보여준다", async () => {
    server.use(http.get("/api/customers/301", () => mockErrors.server()));
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    expect(await screen.findByText("문제가 발생했습니다")).not.toBeNull();
  });

  it("병합된 고객은 병합됨 안내와 남은 고객 링크만 보여준다", async () => {
    setMockCustomerState({
      customers: [
        buildMockCustomer({
          customerId: 302,
          name: "병합된고객",
          status: "MERGED",
          mergedIntoCustomerId: 301,
        }),
      ],
    });
    renderOffice(<CustomerDetailScreen customerId={302} />, { role: "AGENT" });
    expect(await screen.findByText(/다른 고객으로 병합된 고객입니다/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "남은 고객으로 이동" }).getAttribute("href")).toBe(
      "/customers/301",
    );
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("link", { name: "수정" })).toBeNull();
  });

  it("계약과 방문·업무 탭에 지난 기록을 보여준다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "계약");
    expect(screen.getByRole("link", { name: "국민대 앞 아파트" })).not.toBeNull();
    expect(screen.getByText(/· 전세 · 초안/)).not.toBeNull();
    expect(screen.getByText("지난 계약")).not.toBeNull();
    expect(screen.getByRole("link", { name: "길음역 오피스텔" }).getAttribute("href")).toBe(
      "/contracts/6",
    );
    expect(screen.getByText(/· 월세 · 초안 · 체결일 미정/)).not.toBeNull();
    await openTab(user, "방문·업무");
    expect(screen.getByText("확정 완료")).not.toBeNull();
    expect(screen.getByRole("link", { name: "2026-11-12 ~ 2026-11-14" })).not.toBeNull();
    expect(screen.getByText("후보 매물 3개")).not.toBeNull();
    expect(screen.getByText(/계약서 초안 확인 · 기한 2026-11-15 · 할 일/)).not.toBeNull();
  });

  it("해제된 계약을 지난 계약에서 해제로 보여주고 상세로 연결한다", async () => {
    setMockCustomerState({
      customers: [
        buildMockCustomer({
          customerId: 301,
          name: "합성 고객",
          pastContracts: [
            {
              contractId: 9101,
              propertyId: 501,
              propertyName: "합성 매물",
              dealType: "MONTHLY",
              contractStatus: "TERMINATED",
              signedDate: "2026-09-15",
              leaseStartDate: null,
              leaseEndDate: null,
            },
          ],
        }),
      ],
    });
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "계약");
    expect(screen.getByRole("link", { name: "합성 매물" }).getAttribute("href")).toBe(
      "/contracts/9101",
    );
    expect(screen.getByText(/월세 · 해제/)).not.toBeNull();
  });

  it("체결일이 없는 초안 계약은 체결일 미정으로 보여준다", async () => {
    const base = getMockCustomerState().customers.find((item) => item.customerId === 301);
    server.use(
      http.get("/api/customers/301", () =>
        HttpResponse.json({
          ...base,
          upcomingContracts: (base?.upcomingContracts ?? []).map((item) => ({
            ...item,
            signedDate: null,
          })),
        }),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "계약");
    expect(screen.getByText(/· 전세 · 초안 · 체결일 미정/)).not.toBeNull();
  });
});

describe("고객 상세 연결 링크", () => {
  it("방문 조율 시작 링크는 고객을 지정해 조율 생성으로 보낸다", async () => {
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    const link = await screen.findByRole("link", { name: "방문 조율 시작" });
    expect(link.getAttribute("href")).toBe("/coordinations/new?customerId=301");
  });

  it("방문 탭에서 그 고객의 방문 조율 전체 보기로 갈 수 있다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "방문·업무");
    const link = await screen.findByRole("link", { name: "이 고객의 방문 조율 전체 보기" });
    expect(link.getAttribute("href")).toBe("/coordinations?customerId=301");
  });

  it("방문 이력과 계약 항목이 상세 화면으로 가는 링크가 된다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "계약");
    expect(screen.getByRole("link", { name: "국민대 앞 아파트" }).getAttribute("href")).toBe(
      "/contracts/7",
    );
    await openTab(user, "방문·업무");
    expect(screen.getByRole("link", { name: "2026-11-12 ~ 2026-11-14" }).getAttribute("href")).toBe(
      "/coordinations/9",
    );
  });

  it("보관된 고객에게는 방문 조율 시작 링크가 없다", async () => {
    setMockCustomerState({
      customers: [
        buildMockCustomer({
          customerId: 301,
          name: "보관고객",
          status: "ARCHIVED",
          deletedAt: "2026-11-01T09:00:00+09:00",
        }),
      ],
    });
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await screen.findByText("보관됨");
    expect(screen.queryByRole("link", { name: "방문 조율 시작" })).toBeNull();
  });
});

describe("고객 보관·삭제·복원", () => {
  it("참조가 있는 고객은 보관 안내를 보여주고 보관하면 목록으로 이동한다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "보관" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/삭제하지 않고 보관합니다/)).not.toBeNull();
    expect(within(dialog).getByText(/‘보관 고객 보기’를 켜고 고객 상세에서 ‘복원’/)).not.toBeNull();
    expect(within(dialog).getByText(/연결 기록이 남아 있으면 보관/)).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "보관" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/customers"));
    expect(getMockCustomerState().customers[0]?.deletedAt).toBeTruthy();
  });

  it("참조가 없는 고객은 오입력 삭제 안내를 보여주고 삭제한다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={302} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "오입력 삭제" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/완전히 삭제됩니다/)).not.toBeNull();
    expect(within(dialog).getByText(/백업에서 개별 복구도 보장되지 않습니다/)).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "삭제" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/customers"));
    expect(getMockCustomerState().customers.some((item) => item.customerId === 302)).toBe(false);
  });

  it("처리에 실패하면 대화상자 안에 오류를 보여준다", async () => {
    server.use(http.delete("/api/customers/301", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "보관" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "보관" }));
    expect(await within(screen.getByRole("dialog")).findByRole("alert")).not.toBeNull();
  });

  it("보관된 고객은 복원 버튼만 보이고 복원하면 안내를 보여준다", async () => {
    setMockCustomerState({
      customers: [
        buildMockCustomer({
          customerId: 301,
          name: "보관고객",
          status: "ARCHIVED",
          deletedAt: "2026-11-01T09:00:00+09:00",
        }),
      ],
    });
    const user = userEvent.setup();
    let allow!: () => void;
    const pending = new Promise<void>((resolve) => {
      allow = resolve;
    });
    server.use(
      http.get("/api/work/features", async () => {
        await pending;
        return HttpResponse.json({ recordScope: false, myRecordScope: "ALL" });
      }),
    );
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    try {
      expect(await screen.findByText("보관됨")).not.toBeNull();
      expect(screen.queryByRole("button", { name: "복원" })).toBeNull();
    } finally {
      allow();
    }
    const restore = await screen.findByRole("button", { name: "복원" });
    expect(screen.queryByRole("link", { name: "수정" })).toBeNull();
    await user.click(restore);
    expect(await screen.findByText("고객을 복원했습니다.")).not.toBeNull();
  });

  it("이미 사용 중인 고객을 복원하면 충돌 문구를 보여준다", async () => {
    setMockCustomerState({
      customers: [
        buildMockCustomer({
          customerId: 301,
          name: "보관고객",
          status: "ARCHIVED",
          deletedAt: "2026-11-01T09:00:00+09:00",
        }),
      ],
    });
    server.use(http.post("/api/customers/301/restore", () => conflict("CUSTOMER_NOT_ARCHIVED")));
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "복원" }));
    expect(await screen.findByText(/이미 사용 중인 고객입니다/)).not.toBeNull();
  });

  it("읽기 전용 상태에서는 보관 버튼이 막힌다", async () => {
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT", isReadOnly: true });
    expect((await screen.findByRole("button", { name: "보관" })).hasAttribute("disabled")).toBe(
      true,
    );
  });
});

/** 매물 후보 목록(listbox)에서 이름이 맞는 후보. 다른 <select>의 <option>과 섞이지 않게 목록 안에서만 찾는다. */
async function pickCandidate(name: RegExp) {
  const listbox = await screen.findByRole("listbox", { name: "매물 후보" });
  const found = within(listbox)
    .getAllByRole("option")
    .find((option) => name.test(option.textContent ?? ""));
  if (!found) throw new Error("후보가 없습니다.");
  return found;
}

describe("관련 매물", () => {
  it("관심·소유 관계를 매물 링크와 기간으로 보여준다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "관련 매물");
    expect(screen.getByRole("link", { name: "정릉 상가" }).getAttribute("href")).toBe(
      "/properties/502",
    );
    expect(screen.getByText(/메모: 가격 협의 가능/)).not.toBeNull();
    expect(screen.getByText(/2024-01-01 ~ 현재/)).not.toBeNull();
  });

  it("종료일이 시작일보다 앞서면 저장하지 않고 안내한다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "관련 매물");
    const row = screen.getByRole("link", { name: "정릉 상가" }).closest("li") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "종료일·메모 수정" }));
    await user.type(within(row).getByLabelText("종료일"), "2026-01-01");
    await user.click(within(row).getByRole("button", { name: "저장" }));
    expect(await within(row).findByText("종료일은 시작일보다 앞설 수 없습니다.")).not.toBeNull();
  });

  it("관심 매물의 종료일과 메모를 고쳐 저장하면 고객 버전을 함께 보낸다", async () => {
    let ifMatch: string | null = null;
    server.use(
      http.patch("/api/customer-property-interests/61", ({ request }) => {
        ifMatch = request.headers.get("If-Match");
        return errorResponse(429, "RATE_LIMITED", "많음", { retryAfterSeconds: 10 });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "관련 매물");
    const row = screen.getByRole("link", { name: "정릉 상가" }).closest("li") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "종료일·메모 수정" }));
    await user.type(within(row).getByLabelText("종료일"), "2026-12-31");
    await user.click(within(row).getByRole("button", { name: "저장" }));
    expect(await within(row).findByText(/요청이 너무 많습니다/)).not.toBeNull();
    expect(ifMatch).toBe("1");
  });

  it("종료일을 정상으로 저장하면 안내를 보여준다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "관련 매물");
    const row = screen.getByRole("link", { name: "정릉 상가" }).closest("li") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "종료일·메모 수정" }));
    await user.type(within(row).getByLabelText("종료일"), "2026-12-31");
    await user.click(within(row).getByRole("button", { name: "저장" }));
    expect(await screen.findByText("관계를 수정했습니다.")).not.toBeNull();
  });

  it("매물을 검색해 관심 매물로 연결한다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "관련 매물");
    await user.click(screen.getByRole("button", { name: "연결 추가" }));
    expect(await screen.findByText("연결할 매물을 선택해 주세요.")).not.toBeNull();
    await user.type(screen.getByRole("combobox", { name: "매물 검색" }), "국민대");
    await user.click(await pickCandidate(/국민대 앞 아파트/));
    expect(screen.getByText("선택한 매물").parentElement?.textContent).toContain(
      "국민대 앞 아파트",
    );
    await user.click(screen.getByRole("button", { name: "연결 추가" }));
    expect(await screen.findByText("관계를 추가했습니다.")).not.toBeNull();
    expect(
      getMockCustomerState().customers[0]?.relatedProperties.some(
        (item) => item.role === "INTEREST" && item.propertyId === 501,
      ),
    ).toBe(true);
  });

  it("소유 관계는 담당자가 확인한 기록이라는 안내와 함께 추가한다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "관련 매물");
    await user.selectOptions(screen.getByLabelText("관계"), "OCCUPANT");
    expect(screen.getByText(/계약 체결이 자동으로 바꾸지 않습니다/)).not.toBeNull();
    await user.type(screen.getByRole("combobox", { name: "매물 검색" }), "정릉");
    await user.click(await pickCandidate(/정릉 상가/));
    await user.click(screen.getByRole("button", { name: "연결 추가" }));
    expect(await screen.findByText("관계를 추가했습니다.")).not.toBeNull();
  });

  it("검색 결과가 없으면 안내한다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "관련 매물");
    await user.type(screen.getByRole("combobox", { name: "매물 검색" }), "없는이름");
    expect(await screen.findByText(/일치하는 매물 후보가 없습니다/)).not.toBeNull();
    expect(screen.getByText(/매물 관리에서 먼저 등록한 뒤 연결해 주세요/)).not.toBeNull();
  });
});

describe("희망조건", () => {
  it("보관한 고객에게는 추천하지 않는 이유를 알리고 후보를 묻지 않는다", async () => {
    const state = getMockCustomerState();
    setMockCustomerState({
      customers: state.customers.map((item) =>
        item.customerId === 301
          ? { ...item, status: "ARCHIVED", deletedAt: "2026-11-01T09:00:00+09:00" }
          : item,
      ),
    });
    const asked = vi.fn();
    server.use(http.get(/\/(candidate|matching)-properties/, asked));
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "희망조건");
    expect(await screen.findByText(/보관한 고객에게는 매물을 추천하지 않습니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "후보 매물 보기" })).toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });

  it("등록된 희망조건을 범위로 보여주고 후보 매물에 보증하지 않는다는 문구를 함께 보여준다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "희망조건");
    expect(screen.getByText("1,000만원 ~ 3,000만원")).not.toBeNull();
    expect(screen.getByText("40㎡ ~ 80㎡")).not.toBeNull();
    expect(screen.getByText("성북구")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "후보 매물 보기" }));
    expect(await screen.findByText(/적합성을 보증하지 않습니다/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "국민대 앞 아파트" })).not.toBeNull();
  });

  it("후보 매물에서 고객과 매물을 채운 방문 조율과 업무를 바로 만든다", async () => {
    const bodies: unknown[] = [];
    server.use(
      // 새 업무의 기본 담당자는 내 소속 정보에서 온다.
      http.get("/api/memberships/me", () =>
        HttpResponse.json({
          membershipId: 1,
          officeId: 12,
          officeName: "사이로 공인중개사사무소",
          role: "OWNER",
          status: "APPROVED",
          requestSource: "REQUEST",
          createdAt: "2026-11-10T09:00:00+09:00",
          updatedAt: "2026-11-10T09:00:00+09:00",
          version: 1,
        }),
      ),
      http.post("/api/tasks", async ({ request }) => {
        bodies.push(await request.clone().json());
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "OWNER" });
    await openTab(user, "희망조건");
    await user.click(screen.getByRole("button", { name: "후보 매물 보기" }));
    const link = await screen.findByRole("link", { name: "국민대 앞 아파트" });
    const propertyId = Number(link.getAttribute("href")?.split("/").pop());
    const row = link.closest("li");
    if (!row) throw new Error("후보 매물 행이 없습니다.");
    expect(within(row).getByRole("link", { name: "방문 조율 만들기" }).getAttribute("href")).toBe(
      `/coordinations/new?customerId=301&propertyId=${propertyId}`,
    );
    await user.click(within(row).getByRole("button", { name: "업무 만들기" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^할 일 제목/), "매물 안내 전화");
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/담당자/) as HTMLSelectElement).value).not.toBe(""),
    );
    await user.click(within(dialog).getByRole("button", { name: "업무 생성" }));
    expect(await screen.findByText(/업무를 만들었습니다/)).not.toBeNull();
    expect(bodies).toEqual([
      expect.objectContaining({
        title: "매물 안내 전화",
        assigneeMembershipId: 1,
        relatedCustomerId: 301,
        relatedPropertyId: propertyId,
      }),
    ]);
  });

  it("읽기 전용이면 후보 매물에서 조율과 업무를 만들 수 없다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "OWNER", isReadOnly: true });
    await openTab(user, "희망조건");
    await user.click(screen.getByRole("button", { name: "후보 매물 보기" }));
    expect(await screen.findByRole("link", { name: "국민대 앞 아파트" })).not.toBeNull();
    expect(screen.queryByRole("link", { name: "방문 조율 만들기" })).toBeNull();
    expect(screen.queryByRole("button", { name: "업무 만들기" })).toBeNull();
  });

  it("하한이 상한보다 크면 저장하지 않고 항목에 오류를 보여준다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={302} />, { role: "AGENT" });
    await openTab(user, "희망조건");
    await user.click(await screen.findByRole("button", { name: "희망조건 추가" }));
    await user.type(screen.getByLabelText("보증금 하한 (만원)"), "5000");
    await user.type(screen.getByLabelText("보증금 상한 (만원)"), "1000");
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(await screen.findByText("보증금 하한이 상한보다 클 수 없습니다.")).not.toBeNull();
    expect(
      getMockCustomerState().customers.find((item) => item.customerId === 302)?.demandConditions,
    ).toHaveLength(0);
  });

  it("서버가 범위 오류를 알려 오면 문구를 보여준다", async () => {
    server.use(
      http.post("/api/customers/302/demand-conditions", () =>
        errorResponse(400, "INVALID_RANGE", "범위"),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={302} />, { role: "AGENT" });
    await openTab(user, "희망조건");
    await user.click(await screen.findByRole("button", { name: "희망조건 추가" }));
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(await screen.findByText(/하한이 상한보다 클 수 없고/)).not.toBeNull();
  });

  it("희망 지역에 태그 문자가 있으면 저장하지 않고 이유를 알려 준다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={302} />, { role: "AGENT" });
    await openTab(user, "희망조건");
    await user.click(await screen.findByRole("button", { name: "희망조건 추가" }));
    await user.type(screen.getByLabelText("희망 지역"), "<i>강남</i>");
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(
      await screen.findByText("특수한 태그 문자는 쓸 수 없습니다. 일반 글자로 입력해 주세요."),
    ).not.toBeNull();
  });

  it("희망조건을 등록하면 안내를 보여주고 수요 고객 역할이 생긴다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={302} />, { role: "AGENT" });
    await openTab(user, "희망조건");
    await user.click(await screen.findByRole("button", { name: "희망조건 추가" }));
    await user.selectOptions(screen.getByLabelText("거래유형"), "SALE");
    await user.type(screen.getByLabelText("매매가 하한 (만원)"), "10000");
    await user.type(screen.getByLabelText("희망 지역"), "성북구, 종로구");
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(await screen.findByText("희망조건을 등록했습니다.")).not.toBeNull();
    const saved = getMockCustomerState().customers.find((item) => item.customerId === 302);
    expect(saved?.demandConditions[0]?.priceMin).toBe(100_000_000);
    expect(saved?.demandConditions[0]?.regions).toHaveLength(2);
  });

  it("희망조건을 수정할 때 조건 버전을 보내고 충돌을 안내한다", async () => {
    let ifMatch: string | null = null;
    server.use(
      http.patch("/api/demand-conditions/81", ({ request }) => {
        ifMatch = request.headers.get("If-Match");
        return mockErrors.versionConflict(5);
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "희망조건");
    await user.click(screen.getByRole("button", { name: "희망조건 수정" }));
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(await screen.findByText(/다른 사용자가 먼저 수정했습니다/)).not.toBeNull();
    expect(ifMatch).toBe("1");
  });
});

describe("상담 이력", () => {
  it("최신 상담부터 작성자와 구분을 보여주고 정정된 상담은 이력을 열 수 있다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "상담 이력");
    expect(await screen.findByText("역세권 원룸을 찾는다고 문의했다.")).not.toBeNull();
    expect(screen.getAllByText(/작성 이중개/)).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "정정됨 1회" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/사유: 유형 오입력 정정/)).not.toBeNull();
    expect(within(dialog).getByText(/이전 내용: 문의 내용/)).not.toBeNull();
  });

  it("상담을 등록하면 목록에 나타난다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "상담 이력");
    await screen.findByText("예산을 다시 확인했다.");
    await user.click(screen.getByRole("button", { name: "상담 등록" }));
    const dialog = await screen.findByRole("dialog", { name: "상담 이력 등록" });
    await user.click(within(dialog).getByRole("button", { name: "등록" }));
    expect(await within(dialog).findByText("상담 내용을 입력해 주세요.")).not.toBeNull();
    await user.type(within(dialog).getByLabelText("상담 내용"), "계약 일정을 조율했다.");
    await user.click(within(dialog).getByRole("button", { name: "등록" }));
    expect(await screen.findByText("상담 이력을 등록했습니다.")).not.toBeNull();
    expect(await screen.findByText("계약 일정을 조율했다.")).not.toBeNull();
  });

  it("작성자 입력란이 없고 자동 기록된다는 안내를 보여준다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "상담 이력");
    await user.click(await screen.findByRole("button", { name: "상담 등록" }));
    expect(await screen.findByText(/로그인한 구성원이 자동으로 기록됩니다/)).not.toBeNull();
    expect(screen.queryByLabelText(/작성자/)).toBeNull();
  });

  it("이미 최초문의가 있는 고객에게 최초문의를 등록하면 충돌을 안내한다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "상담 이력");
    await screen.findByText("예산을 다시 확인했다.");
    await user.click(screen.getByRole("button", { name: "상담 등록" }));
    const dialog = await screen.findByRole("dialog", { name: "상담 이력 등록" });
    await user.selectOptions(within(dialog).getByLabelText("상담 구분"), "FIRST_INQUIRY");
    await user.type(within(dialog).getByLabelText("상담 내용"), "또 최초문의");
    await user.click(within(dialog).getByRole("button", { name: "등록" }));
    expect(await within(dialog).findByText(/이미 최초문의가 있습니다/)).not.toBeNull();
  });

  it("상담 정정에는 사유가 필요하고 정정하면 이력 횟수가 늘어난다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "상담 이력");
    const item = (await screen.findByText("예산을 다시 확인했다.")).closest("li") as HTMLElement;
    await user.click(within(item).getByRole("button", { name: "정정" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "정정 저장" }));
    expect(await within(dialog).findByText("정정 사유를 입력해 주세요.")).not.toBeNull();
    await user.type(within(dialog).getByLabelText(/정정 사유/), "내용 보완");
    await user.click(within(dialog).getByRole("button", { name: "정정 저장" }));
    expect(await screen.findByText(/이전 값은 정정 이력에 남습니다/)).not.toBeNull();
    expect(await screen.findAllByRole("button", { name: /정정됨/ })).toHaveLength(2);
  });

  it("정정이 충돌하면 대화상자 안에 안내한다", async () => {
    server.use(http.patch("/api/customer-consultations/2", () => mockErrors.versionConflict(3)));
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "상담 이력");
    const item = (await screen.findByText("예산을 다시 확인했다.")).closest("li") as HTMLElement;
    await user.click(within(item).getByRole("button", { name: "정정" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/정정 사유/), "사유");
    await user.click(within(dialog).getByRole("button", { name: "정정 저장" }));
    expect(await within(dialog).findByText(/다른 사용자가 먼저 수정했습니다/)).not.toBeNull();
  });

  it("상담 목록 조회가 실패하면 오류 화면을 보여준다", async () => {
    server.use(http.get("/api/customers/301/consultations", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await openTab(user, "상담 이력");
    expect(await screen.findByText("문제가 발생했습니다")).not.toBeNull();
  });
});

// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within as inside } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import {
  buildMockContract,
  getMockContractState,
  resetMockContractState,
  setMockContractState,
} from "@/mocks/handlers/contract";
import { server, startMockServer } from "@/mocks/server";
import { mockPropertyListItems } from "@/mocks/handlers/property";
import { renderOffice } from "@/shared/testing/office-render";
import { ContractCreateScreen, ContractDraftEditScreen } from "./contract-form-screen";

const navigation = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
  usePathname: () => "/contracts/new",
  useSearchParams: () => new URLSearchParams(),
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockContractState();
  navigation.push.mockClear();
});

afterAll(() => stopServer());

type User = ReturnType<typeof userEvent.setup>;

it.each([408, 503])(
  "초안 응답이 미확정이면 목록 확인 전 다시 저장하거나 체결할 수 없다 (%i)",
  async (status) => {
    let posts = 0;
    server.use(
      http.post("/api/properties/501/contracts/drafts", () => {
        posts++;
        return new HttpResponse(null, { status });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<ContractCreateScreen propertyId={501} />, { role: "OWNER" });
    await pickManager(user);
    await user.selectOptions(screen.getByLabelText(/거래 유형/), "SALE");
    const save = screen.getByRole("button", { name: "초안 저장" });
    await user.click(save);
    await screen.findByText(/저장 결과를 확인하지 못했습니다.*계약 목록/);
    await user.click(save);
    expect(posts).toBe(1);
    expect(save.hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "체결 등록" }).hasAttribute("disabled")).toBe(true);
    const check = screen.getByRole("button", { name: /변경이 반영되지/ });
    expect(check.hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("link", { name: /계약 목록에서 확인하기/ }));
    await waitFor(() => expect(check.hasAttribute("disabled")).toBe(false));
    await user.click(check);
    expect(save.hasAttribute("disabled")).toBe(false);
    expect(posts).toBe(1);
    expect((screen.getByLabelText(/거래 유형/) as HTMLSelectElement).value).toBe("SALE");
  },
);

async function pickManager(user: User) {
  const select = await screen.findByLabelText(/담당자/);
  await waitFor(() => expect(within(select).length).toBeGreaterThan(1));
  await user.selectOptions(select, "2");
}

function within(select: HTMLElement) {
  return (select as HTMLSelectElement).options;
}

function setDate(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

/** 열려 있는 후보 목록(listbox)의 후보들. 거래 유형·담당자의 <option>과 섞이지 않게 목록 안에서만 찾는다. */
function candidates() {
  const listbox = screen.queryByRole("listbox");
  return listbox ? inside(listbox).queryAllByRole("option") : [];
}

async function firstCandidate() {
  const listbox = await screen.findByRole("listbox");
  return inside(listbox).getAllByRole("option")[0] as HTMLElement;
}

async function fillLease(user: User) {
  await user.selectOptions(screen.getByLabelText(/거래 유형/), "JEONSE");
  await user.type(screen.getByLabelText("매도·임대인 1 이름"), "박임대");
  await user.type(screen.getByLabelText("매수·임차인 1 이름"), "최임차");
  await user.type(screen.getByLabelText("보증금 (원)"), "300000000");
  setDate("체결일", "2026-11-01");
  setDate("임대 시작일", "2026-12-01");
  setDate("임대 만기일", "2028-11-30");
  setDate("잔금 예정일", "2026-12-01");
}

describe("계약 등록", () => {
  it("이전 고객 검색을 취소하고 요청 실패와 빈 결과를 구분한다", async () => {
    const terms: string[] = [];
    let firstSignal: AbortSignal | undefined;
    server.use(
      http.post("/api/customers/slice", async ({ request }) => {
        expect(new URL(request.url).search).toBe("");
        const { criteria } = (await request.json()) as { criteria: { keyword: string } };
        const term = criteria.keyword;
        if (!term) return;
        terms.push(term);
        if (term === "먼저") {
          firstSignal = request.signal;
          await new Promise<void>((resolve) => {
            if (request.signal.aborted) resolve();
            else request.signal.addEventListener("abort", () => resolve(), { once: true });
          });
        }
        if (terms.length < 3) return mockErrors.server();
        return HttpResponse.json({ page: 0, size: 25, hasNext: false, items: [] });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<ContractCreateScreen propertyId={501} />, { role: "OWNER" });
    const field = await screen.findByRole("combobox", { name: "매도·임대인 1 고객 연결" });
    await user.type(field, "먼저");
    await waitFor(() => expect(terms).toEqual(["먼저"]));
    await user.clear(field);
    await user.type(field, "나중");
    await waitFor(() => expect(firstSignal?.aborted).toBe(true));
    expect(await screen.findByText(/서버에서 고객 후보를 찾지 못했습니다/)).toBeTruthy();
    expect(terms).toEqual(["먼저", "나중"]);
    expect(screen.queryByText(/일치하는 고객 후보가 없습니다/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText(/일치하는 고객 후보가 없습니다/)).toBeTruthy();
    expect(terms).toEqual(["먼저", "나중", "나중"]);
  });

  it("열 때는 고객 목록을 받아 오지 않고, 고른 고객의 이름과 연락처가 빈 당사자 칸에 채워지며 연결 번호가 저장된다", async () => {
    setMockContractState({ contracts: [] });
    let customerCalls = 0;
    server.use(
      http.post("/api/customers/slice", () => {
        customerCalls += 1;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<ContractCreateScreen propertyId={501} />, { role: "OWNER" });
    await screen.findByLabelText(/거래 유형/);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(customerCalls).toBe(0);
    await pickManager(user);
    await fillLease(user);
    // 임대인은 이름을 직접 입력했으므로 연결해도 그 이름과 연락처를 덮어쓰지 않는다.
    const landlord = await screen.findByRole("combobox", { name: "매도·임대인 1 고객 연결" });
    await user.type(landlord, "김수요");
    await screen.findByRole("listbox", { name: "고객 후보" });
    const landlordOptions = candidates();
    expect(landlordOptions).toHaveLength(2);
    // 같은 이름은 연락처 끝 네 자리를 함께 보이며 전체 번호는 보이지 않는다.
    expect(landlordOptions.map((option) => option.textContent).join("|")).toContain("끝자리 5678");
    expect(document.body.textContent).not.toContain("010-1234-5678");
    await user.click(landlordOptions[1] as HTMLElement);
    expect((screen.getByLabelText("매도·임대인 1 이름") as HTMLInputElement).value).toBe("박임대");
    // 임차인은 이름이 비어 있으므로 고른 고객의 이름과 연락처가 채워진다.
    await user.clear(screen.getByLabelText("매수·임차인 1 이름"));
    const tenant = screen.getByRole("combobox", { name: "매수·임차인 1 고객 연결" });
    await user.type(tenant, "박법인");
    await user.click(await firstCandidate());
    expect((screen.getByLabelText("매수·임차인 1 이름") as HTMLInputElement).value).toBe("박법인");
    expect((screen.getByLabelText("매수·임차인 1 연락처") as HTMLInputElement).value).toBe(
      "02-123-4567",
    );
    await user.click(screen.getByRole("button", { name: "체결 등록" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
    const created = getMockContractState().contracts.at(-1)?.detail;
    expect(created?.sellerLandlordParties[0]).toMatchObject({ name: "박임대", customerId: 302 });
    expect(created?.buyerTenantParties[0]).toMatchObject({ name: "박법인", customerId: 303 });
  });

  it("연결한 고객을 해제하면 연결 번호 없이 저장된다", async () => {
    setMockContractState({ contracts: [] });
    const user = userEvent.setup();
    renderOffice(<ContractCreateScreen propertyId={501} />, { role: "OWNER" });
    await screen.findByLabelText(/거래 유형/);
    await pickManager(user);
    await fillLease(user);
    await user.type(screen.getByRole("combobox", { name: "매도·임대인 1 고객 연결" }), "박법인");
    await user.click(await firstCandidate());
    await user.click(screen.getByRole("button", { name: /매도·임대인 1 고객 연결 선택 해제/ }));
    expect(screen.queryByText("선택한 고객")).toBeNull();
    await user.click(screen.getByRole("button", { name: "체결 등록" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
    expect(getMockContractState().contracts.at(-1)?.detail.sellerLandlordParties[0]).toMatchObject({
      name: "박임대",
      customerId: null,
    });
  });

  it("매물 이름을 보여주고 거래유형에 따라 입력 항목이 바뀐다", async () => {
    const user = userEvent.setup();
    renderOffice(<ContractCreateScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByRole("link", { name: /국민대 앞 아파트/ })).not.toBeNull();
    expect(screen.queryByLabelText("매매가 (원)")).toBeNull();
    await user.selectOptions(screen.getByLabelText(/거래 유형/), "SALE");
    expect(screen.getByLabelText("매매가 (원)")).not.toBeNull();
    expect(screen.queryByLabelText("보증금 (원)")).toBeNull();
    await user.selectOptions(screen.getByLabelText(/거래 유형/), "MONTHLY");
    expect(screen.getByLabelText("월세 (원)")).not.toBeNull();
    expect(screen.getByLabelText("임대 시작일")).not.toBeNull();
  });

  it("필수값이 빠지면 항목별 오류를 보이고 요청을 보내지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<ContractCreateScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "체결 등록" }));
    expect(await screen.findByText("거래유형을 선택해 주세요.")).not.toBeNull();
    expect(screen.getByText("담당자를 선택해 주세요.")).not.toBeNull();
    expect(screen.getByText("체결일을 입력해 주세요.")).not.toBeNull();
    expect(screen.getByText("매도·임대인을 한 명 이상 입력해 주세요.")).not.toBeNull();
    expect(screen.getByText("매수·임차인을 한 명 이상 입력해 주세요.")).not.toBeNull();
    expect(screen.getAllByText(/임의 날짜로 채우지 않습니다/).length).toBeGreaterThan(0);
    expect(getMockContractState().contracts).toHaveLength(1);
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("임대 만기가 시작보다 이르면 오류로 표시한다", async () => {
    const user = userEvent.setup();
    renderOffice(<ContractCreateScreen propertyId={501} />, { role: "OWNER" });
    await screen.findByLabelText(/거래 유형/);
    await fillLease(user);
    setDate("임대 만기일", "2026-01-01");
    await user.click(screen.getByRole("button", { name: "체결 등록" }));
    expect(await screen.findByText("임대 만기일이 시작일보다 이릅니다.")).not.toBeNull();
  });

  it("업무 메모가 2000자를 넘으면 막는다", async () => {
    const user = userEvent.setup();
    renderOffice(<ContractCreateScreen propertyId={501} />, { role: "OWNER" });
    const memo = await screen.findByLabelText("업무 메모");
    await user.click(memo);
    await user.paste("가".repeat(2001));
    await user.click(screen.getByRole("button", { name: "초안 저장" }));
    expect(await screen.findByText("업무 메모는 2000자까지 입력할 수 있습니다.")).not.toBeNull();
  });

  it("전세 계약을 체결 등록하면 상세로 이동한다", async () => {
    setMockContractState({ contracts: [] });
    const user = userEvent.setup();
    renderOffice(<ContractCreateScreen propertyId={501} />, { role: "OWNER" });
    await screen.findByLabelText(/거래 유형/);
    await pickManager(user);
    await fillLease(user);
    await user.click(screen.getByRole("button", { name: "체결 등록" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
    const created = getMockContractState().contracts.at(-1);
    expect(created?.detail.contractStatus).toBe("SIGNED");
    expect(created?.detail.depositAmount).toBe(300000000);
    expect(navigation.push).toHaveBeenCalledWith(`/contracts/${created?.detail.contractId}`);
  });

  it("잔금 날짜를 모르면 사유만 받고 체결 등록한다", async () => {
    setMockContractState({ contracts: [] });
    const user = userEvent.setup();
    renderOffice(<ContractCreateScreen propertyId={501} />, { role: "OWNER" });
    await screen.findByLabelText(/거래 유형/);
    await pickManager(user);
    await fillLease(user);
    setDate("잔금 예정일", "");
    await user.type(screen.getByLabelText("잔금 예정일을 모르는 사유"), "잔금일 협의 중");
    await user.click(screen.getByRole("button", { name: "체결 등록" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalled());
    const created = getMockContractState().contracts.at(-1);
    expect(created?.detail.balanceDueDate).toBeNull();
    expect(created?.detail.balanceDueDatePendingReason).toBe("잔금일 협의 중");
  });

  it("초안은 거래유형과 담당자만 있어도 저장된다", async () => {
    const user = userEvent.setup();
    renderOffice(<ContractCreateScreen propertyId={501} />, { role: "OWNER" });
    await screen.findByLabelText(/거래 유형/);
    await pickManager(user);
    await user.selectOptions(screen.getByLabelText(/거래 유형/), "SALE");
    await user.click(screen.getByRole("button", { name: "초안 저장" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalled());
    expect(getMockContractState().contracts.at(-1)?.detail.contractStatus).toBe("DRAFT");
  });

  it("서버가 체결 조건 부족을 필드별로 알려 주면 해당 입력 아래에 보인다", async () => {
    server.use(
      http.post("/api/properties/501/contracts", () =>
        errorResponse(400, "INCOMPLETE_FOR_SIGNING", "부족", {
          fieldErrors: [
            { field: "depositAmount", code: "REQUIRED", message: "서버: 보증금이 필요합니다." },
          ],
        }),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<ContractCreateScreen propertyId={501} />, { role: "OWNER" });
    await screen.findByLabelText(/거래 유형/);
    await pickManager(user);
    await fillLease(user);
    await user.click(screen.getByRole("button", { name: "체결 등록" }));
    expect(await screen.findByText("필수 입력입니다.")).not.toBeNull();
    expect(screen.queryByText(/서버:/)).toBeNull();
    expect(screen.getByText(/체결에 필요한 값이 빠져 있습니다/)).not.toBeNull();
  });

  it("같은 매물에 기간이 겹치는 체결 계약이 있으면 409 안내를 보여준다", async () => {
    const user = userEvent.setup();
    renderOffice(<ContractCreateScreen propertyId={501} />, { role: "OWNER" });
    await screen.findByLabelText(/거래 유형/);
    await pickManager(user);
    await fillLease(user);
    setDate("임대 시작일", "2027-01-01");
    setDate("임대 만기일", "2027-12-31");
    await user.click(screen.getByRole("button", { name: "체결 등록" }));
    expect(await screen.findByText(/기간이 겹치는 체결 계약이 이미 있습니다/)).not.toBeNull();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("보관된 매물은 등록할 수 없다는 안내를 보여준다", async () => {
    setMockContractState({ archivedPropertyIds: [501] });
    const user = userEvent.setup();
    renderOffice(<ContractCreateScreen propertyId={501} />, { role: "OWNER" });
    await screen.findByLabelText(/거래 유형/);
    await pickManager(user);
    await user.selectOptions(screen.getByLabelText(/거래 유형/), "SALE");
    await user.click(screen.getByRole("button", { name: "초안 저장" }));
    expect(await screen.findByText(/보관된 매물에는 계약을 등록할 수 없습니다/)).not.toBeNull();
  });

  it("요청이 너무 잦으면 429 안내를 보여준다", async () => {
    server.use(http.post("/api/properties/501/contracts/drafts", () => mockErrors.rateLimited(20)));
    const user = userEvent.setup();
    renderOffice(<ContractCreateScreen propertyId={501} />, { role: "OWNER" });
    await screen.findByLabelText(/거래 유형/);
    await pickManager(user);
    await user.selectOptions(screen.getByLabelText(/거래 유형/), "SALE");
    await user.click(screen.getByRole("button", { name: "초안 저장" }));
    expect(await screen.findByText(/요청이 너무 많습니다/)).not.toBeNull();
  });

  it("매물 없이 들어오면 매물을 고르게 하고 고르지 않으면 오류를 보인다", async () => {
    const user = userEvent.setup();
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    await screen.findByRole("combobox", { name: /매물 선택/ });
    await user.click(screen.getByRole("button", { name: "초안 저장" }));
    expect(await screen.findByText("매물을 선택해 주세요.")).not.toBeNull();
  });

  it("매물 선택만 바꿔도 떠나기 전에 확인을 요구한다", async () => {
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const user = userEvent.setup();
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    const field = await screen.findByRole("combobox", { name: /매물 선택/ });
    expect(leave()).toBe(false);
    await user.type(field, "국민");
    await user.click(await firstCandidate());
    expect(leave()).toBe(true);
  });

  it("중개보조원은 접근 권한 화면을 본다", async () => {
    renderOffice(<ContractCreateScreen propertyId={501} />, { role: "DEPUTY" });
    expect(await screen.findByText("접근 권한이 없습니다")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "체결 등록" })).toBeNull();
  });

  it("읽기 전용 상태에서는 저장 버튼이 비활성이다", async () => {
    renderOffice(<ContractCreateScreen propertyId={501} />, { role: "OWNER", isReadOnly: true });
    const button = await screen.findByRole("button", { name: "체결 등록" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("계약 등록 매물 검색", () => {
  type SliceCall = { keyword: string | undefined; signal: AbortSignal; search: string };

  function recordSlice(onCall?: (call: SliceCall) => Promise<void> | void) {
    const calls: SliceCall[] = [];
    server.use(
      http.post("/api/properties/slice", async ({ request }) => {
        const { criteria } = (await request.clone().json()) as { criteria: { keyword?: string } };
        const call = {
          keyword: criteria.keyword,
          signal: request.signal,
          search: new URL(request.url).search,
        };
        calls.push(call);
        await onCall?.(call);
      }),
    );
    return calls;
  }

  const keywords = (calls: SliceCall[]) => calls.map((call) => call.keyword);
  const settle = (ms = 500) => new Promise((resolve) => setTimeout(resolve, ms));

  /** 목록에 보이는 후보 한 줄 한 줄의 글자. */
  function optionLabels() {
    return candidates().map((option) => option.textContent ?? "");
  }

  /** 입력칸 아래에 남아 있는 선택한 매물 줄. */
  function pickedSummary() {
    return screen.queryByText("선택한 매물")?.parentElement?.textContent ?? null;
  }

  // 이전 응답의 매물명·주소는 후보에도 화면 어디에도 남지 않아야 한다.
  function expectNoStaleOption(label: string) {
    expect(document.body.textContent ?? "").not.toContain(label);
  }

  it("열 때는 매물 목록을 받아 오지 않고 입력하기 전에는 요청하지 않는다", async () => {
    const calls = recordSlice();
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    await screen.findByRole("combobox", { name: /매물 선택/ });
    await settle();
    expect(calls).toHaveLength(0);
  });

  it("연속으로 입력해도 입력이 멈춘 뒤 한 번만 본문으로 검색한다", async () => {
    const calls = recordSlice();
    const user = userEvent.setup({ delay: null });
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    const field = await screen.findByRole("combobox", { name: /매물 선택/ });
    await user.type(field, "국민대");
    await waitFor(() => expect(keywords(calls)).toEqual(["국민대"]));
    await settle();
    expect(keywords(calls)).toEqual(["국민대"]);
    expect(calls[0]?.search).toBe("");
    await waitFor(() =>
      expect(optionLabels()).toEqual([expect.stringContaining("국민대 앞 아파트")]),
    );
  });

  it("한 글자만 입력하면 검색하지 않고 두 글자 이상 안내를 보인다", async () => {
    const calls = recordSlice();
    const user = userEvent.setup({ delay: null });
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    const field = await screen.findByRole("combobox", { name: /매물 선택/ });
    await user.type(field, "국");
    await settle();
    expect(calls).toHaveLength(0);
    expect(screen.getByText("두 글자 이상 입력하면 매물 후보를 찾습니다.")).toBeTruthy();
    await user.type(field, "민");
    await waitFor(() => expect(keywords(calls)).toEqual(["국민"]));
    expect(screen.queryByText("두 글자 이상 입력하면 매물 후보를 찾습니다.")).toBeNull();
  });

  it("검색어를 지우거나 한 글자로 줄여도 한 글자 요청은 보내지 않고 후보도 비운다", async () => {
    const calls = recordSlice();
    const user = userEvent.setup({ delay: null });
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    const field = await screen.findByRole("combobox", { name: /매물 선택/ });
    await user.type(field, "국민");
    await waitFor(() => expect(optionLabels()).toHaveLength(1));
    await user.type(field, "{Backspace}");
    await settle();
    expect(keywords(calls)).toEqual(["국민"]);
    expect(optionLabels()).toEqual([]);
    await user.clear(field);
    await settle();
    expect(keywords(calls).filter((keyword) => keyword?.length === 1)).toEqual([]);
    expect(keywords(calls)).toEqual(["국민"]);
    expect(optionLabels()).toEqual([]);
  });

  it("이전 검색 요청을 취소하고 늦게 도착한 응답이 최신 결과를 덮지 못한다", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls = recordSlice(async (call) => {
      if (call.keyword === "상가") await gate;
    });
    const user = userEvent.setup({ delay: null });
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    const field = await screen.findByRole("combobox", { name: /매물 선택/ });
    await user.type(field, "상가");
    await waitFor(() => expect(keywords(calls)).toEqual(["상가"]));
    await user.clear(field);
    await user.type(field, "국민");
    await waitFor(() => expect(keywords(calls)).toEqual(["상가", "국민"]));
    await waitFor(() => expect(calls[0]?.signal.aborted).toBe(true));
    await waitFor(() =>
      expect(optionLabels()).toEqual([expect.stringContaining("국민대 앞 아파트")]),
    );
    release();
    await settle(200);
    expect(optionLabels()).toEqual([expect.stringContaining("국민대 앞 아파트")]);
  });

  it("입력이 멈추길 기다리는 동안과 새 결과를 기다리는 동안에는 이전 결과의 매물을 보이지 않고 틀린 안내도 띄우지 않는다", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls = recordSlice(async (call) => {
      if (call.keyword === "상가") await gate;
    });
    const user = userEvent.setup({ delay: null });
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    const field = await screen.findByRole("combobox", { name: /매물 선택/ });
    await user.type(field, "국민");
    await waitFor(() =>
      expect(optionLabels()).toEqual([expect.stringContaining("국민대 앞 아파트")]),
    );
    const staleLabel = optionLabels()[0] ?? "";
    expect(staleLabel).not.toBe("");
    // 검색어를 바꾼 직후(입력이 멈추길 기다리는 중)
    fireEvent.change(field, { target: { value: "상가" } });
    expect(optionLabels()).toEqual([]);
    expectNoStaleOption(staleLabel);
    // 새 요청이 진행 중인 동안
    await waitFor(() => expect(keywords(calls)).toContain("상가"));
    expect(optionLabels()).toEqual([]);
    expectNoStaleOption(staleLabel);
    expect(screen.getByText("매물 후보를 찾는 중입니다.")).toBeTruthy();
    expect(screen.queryByText(/일치하는 매물 후보가 없습니다/)).toBeNull();
    release();
    await waitFor(() => expect(optionLabels()).toEqual([expect.stringContaining("정릉 상가")]));
    // 후보를 눌러 고를 수 있다.
    await user.click(await firstCandidate());
    expect(pickedSummary()).toContain("정릉 상가");
  });

  it("한 글자로 줄이면 이전 검색어의 매물은 보이지 않고 두 글자 이상 입력 안내만 보인다", async () => {
    const calls = recordSlice();
    const user = userEvent.setup({ delay: null });
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    const field = await screen.findByRole("combobox", { name: /매물 선택/ });
    await user.type(field, "국민");
    await waitFor(() =>
      expect(optionLabels()).toEqual([expect.stringContaining("국민대 앞 아파트")]),
    );
    const staleLabel = optionLabels()[0] ?? "";
    fireEvent.change(field, { target: { value: "국" } });
    await settle();
    expect(keywords(calls)).toEqual(["국민"]);
    expect(optionLabels()).toEqual([]);
    expectNoStaleOption(staleLabel);
    // 이전 응답은 화면에 없으므로 그것을 가리키는 문구 없이 입력 안내만 보인다.
    const hint = screen.getByText("두 글자 이상 입력하면 매물 후보를 찾습니다.");
    // 안내는 스크린리더가 읽는 영역에도 그대로 나온다(처음 시험의 영역 단언 유지).
    expect(hint.closest("[role=status]")?.textContent).toBe(hint.textContent);
    expect(screen.queryByText(/이전 검색어의 결과/)).toBeNull();
  });

  it("이미 고른 매물은 새 결과를 기다리는 동안에도 그대로 유지되고 다른 매물은 보이지 않는다", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    recordSlice(async (call) => {
      if (call.keyword === "상가") await gate;
    });
    const user = userEvent.setup({ delay: null });
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    const field = await screen.findByRole("combobox", { name: /매물 선택/ });
    await user.type(field, "국민");
    await user.click(await firstCandidate());
    expect(pickedSummary()).toContain("국민대 앞 아파트");
    fireEvent.change(field, { target: { value: "상가" } });
    await waitFor(() => expect(screen.getByText("매물 후보를 찾는 중입니다.")).toBeTruthy());
    expect(optionLabels()).toEqual([]);
    expect(pickedSummary()).toContain("국민대 앞 아파트");
    release();
    await waitFor(() => expect(optionLabels()).toEqual([expect.stringContaining("정릉 상가")]));
    expect(pickedSummary()).toContain("국민대 앞 아파트");
    // 해제하면 선택이 비워진다.
    await user.click(screen.getByRole("button", { name: /선택 해제/ }));
    expect(pickedSummary()).toBeNull();
  });

  it("같은 검색어 재조회가 실패해 오류를 보이는 동안에는 이전에 받은 매물을 보이지 않고, 다시 시도에 성공하면 보인다", async () => {
    let failNext = false;
    const calls = recordSlice((call) => {
      if (failNext && call.keyword === "국민") throw mockErrors.server();
    });
    const user = userEvent.setup({ delay: null });
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    const field = await screen.findByRole("combobox", { name: /매물 선택/ });
    await user.type(field, "국민");
    await waitFor(() =>
      expect(optionLabels()).toEqual([expect.stringContaining("국민대 앞 아파트")]),
    );
    const staleLabel = optionLabels()[0] ?? "";
    // 검색어를 지웠다가 같은 검색어를 다시 입력하면 새로 받는다(이전 응답을 쌓아 두지 않는다). 이번에는 실패한다.
    failNext = true;
    await user.clear(field);
    await user.type(field, "국민");
    expect(await screen.findByRole("button", { name: "다시 시도" })).not.toBeNull();
    expect(optionLabels()).toEqual([]);
    expectNoStaleOption(staleLabel);
    failNext = false;
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    await waitFor(() =>
      expect(optionLabels()).toEqual([expect.stringContaining("국민대 앞 아파트")]),
    );
    expect(keywords(calls)).toEqual(["국민", "국민", "국민"]);
  });

  it("요청 중에 한 글자로 줄였다가 그 요청이 실패해도 오류와 다시 시도 대신 두 글자 안내를 보이고 후보는 막혀 있다", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls = recordSlice(async (call) => {
      if (call.keyword === "국민") {
        await gate;
        throw mockErrors.server();
      }
    });
    const user = userEvent.setup({ delay: null });
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    const field = await screen.findByRole("combobox", { name: /매물 선택/ });
    await user.type(field, "국민");
    await waitFor(() => expect(keywords(calls)).toContain("국민"));
    fireEvent.change(field, { target: { value: "국" } });
    release();
    await settle();
    expect(screen.getByText(/두 글자 이상 입력하면 매물 후보를 찾습니다/)).not.toBeNull();
    expect(screen.queryByText(/서버에서 매물 후보를 찾지 못했습니다/)).toBeNull();
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
    expect(optionLabels()).toEqual([]);
    // 다시 두 글자를 입력하면 그 검색어 기준으로 오류와 다시 시도가 나온다.
    fireEvent.change(field, { target: { value: "국민" } });
    expect(await screen.findByRole("button", { name: "다시 시도" })).not.toBeNull();
    const before = calls.length;
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    await waitFor(() => expect(calls.length).toBeGreaterThan(before));
    expect(calls.slice(before).every((call) => call.keyword === "국민")).toBe(true);
  });

  it("실패 화면에서 입력을 바꾸면 다시 시도 버튼이 사라지고 새 검색어로만 요청한다", async () => {
    const calls = recordSlice((call) => {
      if (call.keyword === "국민") throw mockErrors.server();
    });
    const user = userEvent.setup({ delay: null });
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    const field = await screen.findByRole("combobox", { name: /매물 선택/ });
    await user.type(field, "국민");
    expect(await screen.findByRole("button", { name: "다시 시도" })).not.toBeNull();
    // 입력이 멈추길 기다리는 동안에는 이전 검색어의 오류와 다시 시도를 보이지 않는다.
    fireEvent.change(field, { target: { value: "상가" } });
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
    await waitFor(() => expect(keywords(calls)).toContain("상가"));
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
    // 앞뒤 공백은 같은 검색어로 본다.
    const before = calls.length;
    fireEvent.change(field, { target: { value: " 상가 " } });
    await settle();
    expect(calls.length).toBe(before);
  });

  it("검색 상태 안내는 스크린리더에 알리는 영역에 나온다", async () => {
    recordSlice();
    const user = userEvent.setup({ delay: null });
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    const field = await screen.findByRole("combobox", { name: /매물 선택/ });
    await user.type(field, "국");
    // 두 글자 안내가 눈에 보이는 문구 그대로 스크린리더 영역에 나온다.
    const hint = screen.getByText("두 글자 이상 입력하면 매물 후보를 찾습니다.");
    expect(
      screen.getAllByRole("status").some((node) => node.textContent === hint.textContent),
    ).toBe(true);
    await user.type(field, "민");
    await waitFor(() =>
      expect(
        screen.getAllByRole("status").some((node) => node.textContent?.includes("매물 후보 1건")),
      ).toBe(true),
    );
  });

  it("검색 결과가 없으면 없다고 안내하고 오류와 구분한다", async () => {
    recordSlice();
    const user = userEvent.setup({ delay: null });
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    await user.type(await screen.findByRole("combobox", { name: /매물 선택/ }), "없는이름");
    expect(await screen.findByText(/일치하는 매물 후보가 없습니다/)).toBeTruthy();
    expect(screen.getByText(/매물 관리에서 먼저 등록한 뒤 선택해 주세요/)).toBeTruthy();
    expect(screen.queryByText(/서버에서 매물 후보를 찾지 못했습니다/)).toBeNull();
  });

  it("이미 고른 매물이 있어도 검색 결과가 없으면 없다고 안내한다", async () => {
    recordSlice();
    const user = userEvent.setup({ delay: null });
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    const field = await screen.findByRole("combobox", { name: /매물 선택/ });
    await user.type(field, "국민");
    await user.click(await firstCandidate());
    await user.type(field, "없는이름");
    expect(await screen.findByText(/일치하는 매물 후보가 없습니다/)).toBeTruthy();
    expect(pickedSummary()).toContain("국민대 앞 아파트");
  });

  it("검색이 실패하면 오류와 다시 시도 버튼을 보이고 다시 시도하면 결과를 보인다", async () => {
    let fail = true;
    const calls = recordSlice((call) => {
      if (call.keyword === "국민" && fail) throw mockErrors.server();
    });
    const user = userEvent.setup({ delay: null });
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    await user.type(await screen.findByRole("combobox", { name: /매물 선택/ }), "국민");
    expect(await screen.findByText(/서버에서 매물 후보를 찾지 못했습니다/)).toBeTruthy();
    expect(screen.queryByText(/일치하는 매물 후보가 없습니다/)).toBeNull();
    fail = false;
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    await waitFor(() =>
      expect(optionLabels()).toEqual([expect.stringContaining("국민대 앞 아파트")]),
    );
    expect(screen.queryByText(/서버에서 매물 후보를 찾지 못했습니다/)).toBeNull();
    expect(keywords(calls).filter((keyword) => keyword === "국민")).toHaveLength(2);
  });

  it("101번째 이후 매물도 이름으로 찾아 골라 그 매물로 초안을 저장한다", async () => {
    const template = mockPropertyListItems()[0];
    if (!template) throw new Error("모의 매물이 없습니다.");
    const all = Array.from({ length: 150 }, (_, index) => ({
      ...template,
      propertyId: 8000 + index + 1,
      name: `계약후보 ${String(index + 1).padStart(3, "0")}`,
      address: `서울 성북구 정릉로 ${index + 1}`,
    }));
    server.use(
      http.post("/api/properties/slice", async ({ request }) => {
        const { criteria, size } = (await request.clone().json()) as {
          criteria: { keyword?: string };
          size: number;
        };
        const matched = all.filter((item) => item.name.includes(criteria.keyword ?? ""));
        return HttpResponse.json({
          items: matched.slice(0, size),
          page: 0,
          size,
          hasNext: matched.length > size,
        });
      }),
    );
    let savedPropertyId = 0;
    server.use(
      http.post("/api/properties/:propertyId/contracts/drafts", ({ params }) => {
        savedPropertyId = Number(params.propertyId);
        return undefined;
      }),
    );
    const user = userEvent.setup({ delay: null });
    renderOffice(<ContractCreateScreen propertyId={null} />, { role: "OWNER" });
    await pickManager(user);
    await user.selectOptions(screen.getByLabelText(/거래 유형/), "SALE");
    await user.type(screen.getByRole("combobox", { name: /매물 선택/ }), "계약후보 137");
    await user.click(await firstCandidate());
    expect(pickedSummary()).toContain("계약후보 137");
    await user.click(screen.getByRole("button", { name: "초안 저장" }));
    await waitFor(() => expect(savedPropertyId).toBe(8137));
  });
});

describe("계약 초안 수정", () => {
  const draft = () =>
    buildMockContract({
      contractId: 9300,
      contractStatus: "DRAFT",
      leasePeriodStatus: null,
      settlementStatus: "UNDECIDED",
      currentRevisionId: null,
      memo: "초안 메모",
    });

  it("저장된 값을 채워 보여주고 초안 저장은 같은 초안을 고친다", async () => {
    setMockContractState({ contracts: [draft()] });
    const user = userEvent.setup();
    renderOffice(<ContractDraftEditScreen contractId={9300} />, { role: "OWNER" });
    expect(await screen.findByDisplayValue("박임대")).not.toBeNull();
    expect(screen.getByDisplayValue("초안 메모")).not.toBeNull();
    await user.clear(screen.getByLabelText("업무 메모"));
    await user.type(screen.getByLabelText("업무 메모"), "고친 메모");
    await user.click(screen.getByRole("button", { name: "초안 저장" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/contracts/9300"));
    expect(getMockContractState().contracts[0]?.detail.memo).toBe("고친 메모");
  });

  it("체결 등록은 초안을 고친 뒤 체결한다", async () => {
    setMockContractState({ contracts: [draft()] });
    const user = userEvent.setup();
    renderOffice(<ContractDraftEditScreen contractId={9300} />, { role: "OWNER" });
    await screen.findByDisplayValue("박임대");
    await user.click(screen.getByRole("button", { name: "체결 등록" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/contracts/9300"));
    const saved = getMockContractState().contracts[0]?.detail;
    expect(saved?.contractStatus).toBe("SIGNED");
    expect(saved?.currentRevisionId).not.toBeNull();
  });

  it("확인 뒤 초안을 삭제하고 목록으로 돌아간다", async () => {
    setMockContractState({ contracts: [draft()] });
    const user = userEvent.setup();
    renderOffice(<ContractDraftEditScreen contractId={9300} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "초안 삭제" }));
    await user.click(await screen.findByRole("button", { name: "삭제" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/contracts"));
    expect(getMockContractState().contracts).toHaveLength(0);
  });

  it("초안은 저장됐지만 체결이 실패하면 저장된 값에는 떠나기 전 확인을 요구하지 않는다", async () => {
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    setMockContractState({ contracts: [draft()] });
    server.use(http.post("/api/contracts/9300/sign", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<ContractDraftEditScreen contractId={9300} />, { role: "OWNER" });
    await screen.findByDisplayValue("박임대");
    await user.clear(screen.getByLabelText("업무 메모"));
    await user.type(screen.getByLabelText("업무 메모"), "고친 메모");
    expect(leave()).toBe(true);
    await user.click(screen.getByRole("button", { name: "체결 등록" }));
    expect(await screen.findByText(/초안은 저장했습니다/)).not.toBeNull();
    expect(getMockContractState().contracts[0]?.detail.memo).toBe("고친 메모");
    expect(leave()).toBe(false);
  });

  it("다른 사용자가 먼저 고쳤으면 버전 충돌 안내를 보여준다", async () => {
    setMockContractState({ contracts: [draft()] });
    server.use(http.patch("/api/contracts/9300/draft", () => mockErrors.versionConflict(3)));
    const user = userEvent.setup();
    renderOffice(<ContractDraftEditScreen contractId={9300} />, { role: "OWNER" });
    await screen.findByDisplayValue("박임대");
    await user.click(screen.getByRole("button", { name: "초안 저장" }));
    expect(await screen.findByText(/다른 사용자가 먼저 수정했습니다/)).not.toBeNull();
  });

  it("체결된 계약은 초안으로 수정할 수 없다고 안내한다", async () => {
    renderOffice(<ContractDraftEditScreen contractId={9101} />, { role: "OWNER" });
    expect(await screen.findByText(/체결된 계약은 초안으로 수정할 수 없습니다/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "계약 상세로 이동" })).not.toBeNull();
  });

  it("없는 계약은 찾을 수 없음 화면을 보여준다", async () => {
    renderOffice(<ContractDraftEditScreen contractId={1} />, { role: "OWNER" });
    expect(await screen.findByText("페이지를 찾을 수 없습니다")).not.toBeNull();
  });

  it("중개보조원은 접근 권한 화면을 본다", async () => {
    renderOffice(<ContractDraftEditScreen contractId={9300} />, { role: "DEPUTY" });
    expect(await screen.findByText("접근 권한이 없습니다")).not.toBeNull();
  });
});

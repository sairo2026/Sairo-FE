// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, delay, http } from "msw";
import { useState } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockCustomerState } from "@/mocks/handlers/customer";
import { mockPropertyListItems, resetMockPropertyState } from "@/mocks/handlers/property";
import { resetMockVisitState } from "@/mocks/handlers/visit";
import { server, startMockServer } from "@/mocks/server";
import { ENTITY_SEARCH_LIMIT } from "@/shared/hooks/use-entity-search";
import { renderOffice } from "@/shared/testing/office-render";
import { CandidatePicker, CustomerPicker } from "./pickers";
import type { CandidateChoice, PickedCustomer } from "./pickers";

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
});

afterAll(() => stopServer());

type SliceBody = { criteria: { keyword?: string; registrationStage?: string }; size: number };

function propertyRow(propertyId: number, name: string) {
  const base = mockPropertyListItems()[0];
  if (!base) throw new Error("mock property missing");
  return { ...base, propertyId, name, address: `서울 ${name}길` };
}

function grantRow(grantId: number, propertyId: number, name: string) {
  return {
    grantId,
    approvalId: 7000 + grantId,
    propertyId,
    ownerOfficeId: 77,
    ownerOfficeName: "행복공인중개사",
    scope: "OFFICE" as const,
    propertyName: name,
    propertyAddress: `부산 ${name}길`,
    categoryName: "오피스텔",
    dealTypes: [],
    approvalValidUntil: "2026-12-31T18:00:00+09:00",
    conditionRegistered: true,
  };
}

/** 자사 매물 own개와 허용받은 매물 granted개를 서버에 두고 키워드로 걸러 돌려준다. 요청 본문과 주소를 기록한다. */
function mockCandidateServer(own: number, granted: number) {
  const bodies: SliceBody[] = [];
  const urls: string[] = [];
  const ownRows = Array.from({ length: own }, (_, index) =>
    propertyRow(1000 + index, `자사매물 ${String(index + 1).padStart(3, "0")}`),
  );
  const grantRows = Array.from({ length: granted }, (_, index) =>
    grantRow(5000 + index, 8000 + index, `허용매물 ${String(index + 1).padStart(3, "0")}`),
  );
  server.use(
    http.post("/api/properties/slice", async ({ request }) => {
      const body = (await request.json()) as SliceBody;
      bodies.push(body);
      urls.push(request.url);
      const matched = ownRows.filter((row) => row.name.includes(body.criteria.keyword ?? ""));
      const items = matched.slice(0, body.size);
      return HttpResponse.json({
        items,
        page: 0,
        size: body.size,
        hasNext: matched.length > items.length,
      });
    }),
    http.get("/api/apply-grants/received", ({ request }) => {
      const url = new URL(request.url);
      urls.push(request.url);
      const keyword = url.searchParams.get("keyword") ?? "";
      const size = Number(url.searchParams.get("size") ?? 25);
      const matched = grantRows.filter((row) => row.propertyName.includes(keyword));
      return HttpResponse.json({
        items: matched.slice(0, size),
        page: 0,
        size,
        totalElements: matched.length,
      });
    }),
  );
  return { bodies, urls };
}

function CandidateHarness({
  initial = [],
  max = 20,
  excludedIds,
  onToggle,
}: {
  initial?: CandidateChoice[];
  max?: number;
  excludedIds?: number[];
  onToggle?: (choice: CandidateChoice) => void;
}) {
  const [selected, setSelected] = useState<CandidateChoice[]>(initial);
  return (
    <CandidatePicker
      selected={selected}
      max={max}
      excludedIds={excludedIds}
      onToggle={(choice) => {
        onToggle?.(choice);
        setSelected((current) =>
          current.some((item) => item.propertyId === choice.propertyId)
            ? current.filter((item) => item.propertyId !== choice.propertyId)
            : [...current, choice],
        );
      }}
    />
  );
}

function CustomerHarness({
  initial = null,
  onChange,
  onClear,
}: {
  initial?: PickedCustomer | null;
  onChange?: (customer: PickedCustomer) => void;
  onClear?: () => void;
}) {
  const [value, setValue] = useState<PickedCustomer | null>(initial);
  return (
    <CustomerPicker
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
      onClear={() => {
        setValue(null);
        onClear?.();
      }}
    />
  );
}

const candidateInput = () => screen.getByRole("combobox", { name: "매물 검색" });
const customerInput = () => screen.getByRole("combobox", { name: "고객 검색" });

describe("방문 조율 고객 선택", () => {
  it("한 글자에는 묻지 않고 두 글자부터 디바운스 뒤 본문 키워드로 한 번만 묻는다", async () => {
    const seen: { keyword?: string; search: string }[] = [];
    server.use(
      http.post("/api/customers/slice", async ({ request }) => {
        const body = (await request.clone().json()) as { criteria: { keyword?: string } };
        seen.push({ keyword: body.criteria.keyword, search: new URL(request.url).search });
        return HttpResponse.json({ items: [], page: 0, size: 25, hasNext: false });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerHarness />, { role: "OWNER" });
    await user.type(customerInput(), "김");
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(seen).toHaveLength(0);
    await user.type(customerInput(), "수");
    await user.type(customerInput(), "요");
    await screen.findByText(/일치하는 고객 후보가 없습니다/);
    expect(seen).toEqual([{ keyword: "김수요", search: "" }]);
  });

  it("고른 고객은 입력칸 아래에 남고 새 검색과 검색 실패 중에도 지워지지 않으며 해제할 수 있다", async () => {
    const onClear = vi.fn();
    const user = userEvent.setup();
    renderOffice(<CustomerHarness onClear={onClear} />, { role: "OWNER" });
    await user.type(customerInput(), "김수요");
    await user.click((await screen.findAllByRole("option", { name: /김수요/ }))[0] as HTMLElement);
    expect(screen.getByText("선택한 고객")).toBeTruthy();
    server.use(http.post("/api/customers/slice", () => mockErrors.server()));
    await user.type(customerInput(), "박법인");
    expect(await screen.findByText(/서버에서 고객 후보를 찾지 못했습니다/)).toBeTruthy();
    expect(screen.getByText("선택한 고객")).toBeTruthy();
    expect(screen.getByRole("button", { name: "다시 시도" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /고객 검색 선택 해제/ }));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("선택한 고객")).toBeNull();
  });

  it("한글 조합 중에 누른 Enter는 고객을 고르지 않는다", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderOffice(<CustomerHarness onChange={onChange} />, { role: "OWNER" });
    await user.type(customerInput(), "김수요");
    await screen.findAllByRole("option", { name: /김수요/ });
    await user.keyboard("{ArrowDown}");
    fireEvent.keyDown(customerInput(), { key: "Enter", isComposing: true });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(customerInput(), { key: "Enter" });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toMatchObject({ name: "김수요" });
  });

  it("이름과 끝자리가 한 후보로 묶여 보이도록 후보 사이를 선으로 나눈다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerHarness />, { role: "OWNER" });
    await user.type(customerInput(), "김수요");
    const option = (await screen.findAllByRole("option", { name: /김수요/ }))[0] as HTMLElement;
    expect(option.textContent).toMatch(/김수요끝자리 \d{4}/);
    expect(option.closest("ul")?.className).toContain("divide-y");
  });

  it("결과가 없으면 다시 찾는 방법과 기존 목록을 먼저 알려 중복 등록을 부르지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerHarness />, { role: "OWNER" });
    await user.type(customerInput(), "없는이름");
    const guide = await screen.findByText(/일치하는 고객 후보가 없습니다/);
    expect(guide.textContent).toMatch(
      /이름 일부나 연락처 뒤 네 자리로 다시 찾아 보세요.*보관한 고객은 검색되지 않습니다.*등록한 적이 없는 고객만 새로 등록/,
    );
    expect(screen.getByRole("link", { name: "고객 목록에서 확인" }).getAttribute("href")).toBe(
      "/customers",
    );
  });

  it("고객 등록 링크는 검색 결과와 관계없이 항상 보인다", () => {
    renderOffice(<CustomerHarness />, { role: "OWNER" });
    expect(screen.getByRole("link", { name: "고객 등록하기" }).getAttribute("href")).toBe(
      "/customers/new",
    );
  });
});

describe("읽기만 가능한 상태의 등록 링크", () => {
  it("고객·매물 등록 링크를 보이지 않고 검색은 그대로 된다", () => {
    renderOffice(
      <>
        <CustomerHarness />
        <CandidateHarness />
      </>,
      { role: "OWNER", isReadOnly: true },
    );
    expect(screen.queryByRole("link", { name: "고객 등록하기" })).toBeNull();
    expect(screen.queryByRole("link", { name: "매물 등록하기" })).toBeNull();
    expect(customerInput()).toBeTruthy();
    expect(candidateInput()).toBeTruthy();
  });
});

describe("방문 조율 후보 매물 선택", () => {
  it("우리 사무소 매물과 허용받은 매물을 한 목록으로 합쳐 출처를 구분하고 본문으로만 묻는다", async () => {
    const { bodies, urls } = mockCandidateServer(2, 2);
    const user = userEvent.setup();
    renderOffice(<CandidateHarness />, { role: "OWNER" });
    await user.type(candidateInput(), "매물");
    const listbox = await screen.findByRole("listbox", { name: "매물 후보" });
    const options = within(listbox).getAllByRole("option");
    expect(options).toHaveLength(4);
    expect(
      options.slice(0, 2).every((option) => /우리 사무소 매물/.test(option.textContent ?? "")),
    ).toBe(true);
    expect(options.slice(2).every((option) => /허용받은 매물/.test(option.textContent ?? ""))).toBe(
      true,
    );
    expect(within(options[2] as HTMLElement).getByText("행복공인중개사")).toBeTruthy();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({
      criteria: { keyword: "매물", registrationStage: "ACTIVE" },
      size: ENTITY_SEARCH_LIMIT,
    });
    // 우리 사무소 매물 검색어는 주소창에 싣지 않는다. 허용받은 매물만 기존 쿼리 계약을 유지한다.
    const sliceUrl = urls.find((url) => url.includes("/api/properties/slice"));
    expect(sliceUrl).toBeDefined();
    expect(new URL(sliceUrl ?? "http://x").search).toBe("");
    const grantUrl = new URL(urls.find((url) => url.includes("/api/apply-grants/received")) ?? "");
    expect(grantUrl.searchParams.get("keyword")).toBe("매물");
  });

  it("처음 몇 건만 보이고 못 찾는 일이 없도록 더 있으면 더 입력하도록 안내한다", async () => {
    mockCandidateServer(60, 60);
    const user = userEvent.setup();
    renderOffice(<CandidateHarness />, { role: "OWNER" });
    await user.type(candidateInput(), "매물");
    const listbox = await screen.findByRole("listbox", { name: "매물 후보" });
    expect(within(listbox).getAllByRole("option")).toHaveLength(ENTITY_SEARCH_LIMIT * 2);
    expect(screen.getByText("더 많은 결과가 있습니다. 검색어를 더 입력해 주세요.")).toBeTruthy();
    // 더 입력하면 26번째 이후 매물도 찾아 고른다.
    await user.clear(candidateInput());
    await user.type(candidateInput(), "자사매물 058");
    await user.click(await screen.findByRole("option", { name: /자사매물 058/ }));
    expect(
      within(screen.getByRole("list", { name: "선택한 후보 매물" })).getByText("자사매물 058"),
    ).toBeTruthy();
    expect(screen.queryByText("더 많은 결과가 있습니다. 검색어를 더 입력해 주세요.")).toBeNull();
  });

  it("합친 목록이 한 출처의 상한을 넘어도 끝까지 보이면 안내하지 않고, 어느 출처든 더 있으면 안내한다", async () => {
    const notice = "더 많은 결과가 있습니다. 검색어를 더 입력해 주세요.";
    const optionCount = async (own: number, granted: number) => {
      server.resetHandlers();
      mockCandidateServer(own, granted);
      const user = userEvent.setup();
      const view = renderOffice(<CandidateHarness />, { role: "OWNER" });
      await user.type(candidateInput(), "매물");
      const listbox = await screen.findByRole("listbox", { name: "매물 후보" });
      const count = within(listbox).getAllByRole("option").length;
      const hasNotice = screen.queryByText(notice) !== null;
      view.unmount();
      return { count, hasNotice };
    };
    // 두 출처가 정확히 한 쪽(25건)씩 가득 차고 더 없다: 50건 모두 보이고 안내는 없다.
    expect(await optionCount(25, 25)).toEqual({ count: 50, hasNotice: false });
    // 합쳐서 30건이고 더 없다: 안내가 없다.
    expect(await optionCount(15, 15)).toEqual({ count: 30, hasNotice: false });
    // 자사만 한 쪽을 넘는다: 안내가 있다.
    expect(await optionCount(26, 3)).toEqual({ count: 28, hasNotice: true });
    // 허용받은 쪽만 한 쪽을 넘는다: 안내가 있다.
    expect(await optionCount(3, 26)).toEqual({ count: 28, hasNotice: true });
    // 둘 다 한 쪽을 넘는다: 50건이 보이고 안내가 있다.
    expect(await optionCount(40, 40)).toEqual({ count: 50, hasNotice: true });
  });

  it("고른 매물은 다른 검색을 하거나 검색이 실패해도 남고 해제 버튼으로 뺀다", async () => {
    mockCandidateServer(5, 5);
    const user = userEvent.setup();
    renderOffice(<CandidateHarness />, { role: "OWNER" });
    await user.type(candidateInput(), "자사매물 001");
    await user.click(await screen.findByRole("option", { name: /자사매물 001/ }));
    await user.clear(candidateInput());
    await user.type(candidateInput(), "허용매물 002");
    await user.click(await screen.findByRole("option", { name: /허용매물 002/ }));
    const chosen = () => screen.getByRole("list", { name: "선택한 후보 매물" });
    expect(within(chosen()).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText(/후보 매물 선택 \(2\/20\)/)).toBeTruthy();

    server.use(
      http.post("/api/properties/slice", () => mockErrors.server()),
      http.get("/api/apply-grants/received", () => mockErrors.server()),
    );
    await user.clear(candidateInput());
    await user.type(candidateInput(), "없는매물");
    expect(await screen.findByText(/서버에서 매물 후보를 찾지 못했습니다/)).toBeTruthy();
    expect(within(chosen()).getAllByRole("listitem")).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "자사매물 001 선택 해제" }));
    expect(within(chosen()).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText(/후보 매물 선택 \(1\/20\)/)).toBeTruthy();
  });

  it("목록에서 이미 고른 항목을 다시 고르면 해제되고 선택 상태가 aria-selected로 읽힌다", async () => {
    mockCandidateServer(3, 0);
    const user = userEvent.setup();
    renderOffice(<CandidateHarness />, { role: "OWNER" });
    await user.type(candidateInput(), "자사매물");
    const listbox = await screen.findByRole("listbox", { name: "매물 후보" });
    expect(listbox.getAttribute("aria-multiselectable")).toBe("true");
    await user.click(within(listbox).getAllByRole("option")[1] as HTMLElement);
    const selectedFlags = () =>
      within(screen.getByRole("listbox", { name: "매물 후보" }))
        .getAllByRole("option")
        .map((option) => option.getAttribute("aria-selected"));
    expect(selectedFlags()).toEqual(["false", "true", "false"]);
    await user.click(within(screen.getByRole("listbox")).getAllByRole("option")[1] as HTMLElement);
    expect(selectedFlags()).toEqual(["false", "false", "false"]);
    expect(screen.queryByRole("list", { name: "선택한 후보 매물" })).toBeNull();
  });

  it("후보 한도에 닿으면 나머지 후보를 비활성으로 두고 담은 항목만 뺄 수 있다", async () => {
    mockCandidateServer(4, 0);
    const onToggle = vi.fn();
    const user = userEvent.setup();
    renderOffice(<CandidateHarness max={2} onToggle={onToggle} />, { role: "OWNER" });
    await user.type(candidateInput(), "자사매물");
    await user.click((await screen.findAllByRole("option"))[0] as HTMLElement);
    await user.click(screen.getAllByRole("option")[1] as HTMLElement);
    expect(onToggle).toHaveBeenCalledTimes(2);
    const options = screen.getAllByRole("option");
    expect(options.map((option) => option.getAttribute("aria-disabled"))).toEqual([
      null,
      null,
      "true",
      "true",
    ]);
    expect(screen.getByText("후보는 최대 2개까지 고를 수 있습니다.")).toBeTruthy();
    await user.click(options[2] as HTMLElement);
    expect(onToggle).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/후보 매물 선택 \(2\/2\)/)).toBeTruthy();
  });

  it("이미 조율에 담긴 매물은 담김으로 표시하고 고를 수 없다", async () => {
    mockCandidateServer(2, 0);
    const onToggle = vi.fn();
    const user = userEvent.setup();
    renderOffice(<CandidateHarness excludedIds={[1000]} onToggle={onToggle} />, { role: "OWNER" });
    await user.type(candidateInput(), "자사매물");
    const taken = await screen.findByRole("option", { name: /자사매물 001/ });
    expect(taken.textContent).toContain("이미 담김");
    expect(taken.getAttribute("aria-disabled")).toBe("true");
    expect(taken.getAttribute("aria-selected")).toBe("true");
    await user.click(taken);
    expect(onToggle).not.toHaveBeenCalled();
    expect(screen.getByText(/후보 매물 선택 \(0\/20\)/)).toBeTruthy();
  });

  it("이미 정해진 선택이 있어도 후보 목록이 바뀌면 그 선택을 지우지 않는다", async () => {
    mockCandidateServer(3, 0);
    const user = userEvent.setup();
    renderOffice(
      <CandidateHarness
        initial={[{ propertyId: 999, name: "미리 고른 매물", address: "서울 어딘가" }]}
      />,
      { role: "OWNER" },
    );
    await user.type(candidateInput(), "자사매물 001");
    await user.click(await screen.findByRole("option", { name: /자사매물 001/ }));
    await user.clear(candidateInput());
    await user.type(candidateInput(), "일치하는것없음");
    await screen.findByText(/일치하는 매물 후보가 없습니다/);
    const chosen = screen.getByRole("list", { name: "선택한 후보 매물" });
    expect(within(chosen).getByText("미리 고른 매물")).toBeTruthy();
    expect(within(chosen).getByText("자사매물 001")).toBeTruthy();
  });

  it("먼저 보낸 검색의 늦은 응답은 지금 입력의 후보를 덮지 않는다", async () => {
    server.use(
      http.post("/api/properties/slice", async ({ request }) => {
        const body = (await request.json()) as SliceBody;
        if (body.criteria.keyword === "느린") await delay(700);
        const name = body.criteria.keyword === "느린" ? "느린 응답 매물" : "빠른 응답 매물";
        return HttpResponse.json({
          items: [propertyRow(77, name)],
          page: 0,
          size: 25,
          hasNext: false,
        });
      }),
      http.get("/api/apply-grants/received", () =>
        HttpResponse.json({ items: [], page: 0, size: 25, totalElements: 0 }),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CandidateHarness />, { role: "OWNER" });
    await user.type(candidateInput(), "느린");
    // 디바운스가 지나 느린 요청이 나간 뒤에 입력을 바꾼다.
    await new Promise((resolve) => setTimeout(resolve, 450));
    await user.clear(candidateInput());
    await user.type(candidateInput(), "빠른");
    expect(await screen.findByRole("option", { name: /빠른 응답 매물/ })).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(screen.queryByRole("option", { name: /느린 응답 매물/ })).toBeNull();
    expect(screen.getByRole("option", { name: /빠른 응답 매물/ })).toBeTruthy();
  });

  it("한쪽 출처만 실패하면 받은 후보를 보이며 일부만 찾았다고 알리고 다시 시도할 수 있다", async () => {
    mockCandidateServer(2, 2);
    let failGrants = true;
    server.use(
      http.get("/api/apply-grants/received", () =>
        failGrants
          ? mockErrors.server()
          : HttpResponse.json({
              items: [grantRow(1, 8001, "허용매물 001")],
              page: 0,
              size: 25,
              totalElements: 1,
            }),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CandidateHarness />, { role: "OWNER" });
    await user.type(candidateInput(), "매물");
    expect(await screen.findByRole("option", { name: /자사매물 001/ })).toBeTruthy();
    // 화면의 안내와 스크린리더 알림 영역이 같은 안내를 한 번씩 갖는다.
    expect(
      screen.getAllByText(/허용받은 매물을 불러오지 못해 우리 사무소 매물만 보입니다/).length,
    ).toBeGreaterThanOrEqual(1);
    failGrants = false;
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByRole("option", { name: /허용매물 001/ })).toBeTruthy();
    expect(screen.queryByText(/불러오지 못해/)).toBeNull();
  });

  it("연결이 끊기면 개발용 문구 없이 안내하고 다시 시도하면 후보를 보인다", async () => {
    let offline = true;
    mockCandidateServer(2, 0);
    server.use(
      http.post("/api/properties/slice", () =>
        offline
          ? HttpResponse.error()
          : HttpResponse.json({
              items: [propertyRow(1, "자사매물 001")],
              page: 0,
              size: 25,
              hasNext: false,
            }),
      ),
      http.get("/api/apply-grants/received", () =>
        offline ? HttpResponse.error() : mockErrors.server(),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CandidateHarness />, { role: "OWNER" });
    await user.type(candidateInput(), "자사");
    expect(await screen.findByText(/서버에 연결하지 못했습니다|인터넷 연결이 끊긴/)).toBeTruthy();
    expect(document.body.textContent).not.toContain("Failed to fetch");
    offline = false;
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByRole("option", { name: /자사매물 001/ })).toBeTruthy();
  });

  it("키보드만으로 방향키와 Enter로 담고 Esc로 목록을 닫는다", async () => {
    mockCandidateServer(3, 0);
    const user = userEvent.setup();
    renderOffice(<CandidateHarness />, { role: "OWNER" });
    await user.type(candidateInput(), "자사매물");
    await screen.findByRole("listbox", { name: "매물 후보" });
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(
      within(screen.getByRole("list", { name: "선택한 후보 매물" })).getByText("자사매물 002"),
    ).toBeTruthy();
    expect(candidateInput().getAttribute("aria-expanded")).toBe("true");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(candidateInput().getAttribute("aria-expanded")).toBe("false");
  });
});

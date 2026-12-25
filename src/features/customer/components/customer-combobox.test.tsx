// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { useState } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { server, startMockServer } from "@/mocks/server";
import type { EntityChoice } from "@/shared/components/ui/entity-combobox";
import { ENTITY_SEARCH_LIMIT } from "@/shared/hooks/use-entity-search";
import { CustomerCombobox, customerChoice } from "./customer-combobox";
import type { CustomerCandidate } from "./customer-combobox";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
});

afterAll(() => stopServer());

function customer(id: number, name: string, phone: string | null = null) {
  return {
    customerId: id,
    name,
    isCorporation: false,
    phone,
    roles: [],
    updatedAt: "2026-12-01T00:00:00+09:00",
    officeId: 12,
    createdAt: "2026-12-01T00:00:00+09:00",
    version: 1,
  };
}

type SliceBody = { criteria: { keyword?: string }; size: number; page?: number };
type Seen = { keyword: string | undefined; size: number; search: string; signal: AbortSignal };

/** 고객 150명을 서버에 두고 키워드로 걸러 돌려준다. 요청 내용을 기록한다. */
function useCustomerServer(
  options: { total?: number; phone?: (id: number) => string | null; hasNext?: boolean } = {},
) {
  const total = options.total ?? 150;
  const all = Array.from({ length: total }, (_, index) =>
    customer(
      index + 1,
      `연결고객 ${String(index + 1).padStart(3, "0")}`,
      options.phone?.(index + 1) ?? null,
    ),
  );
  const seen: Seen[] = [];
  server.use(
    http.post("/api/customers/slice", async ({ request }) => {
      const body = (await request.clone().json()) as SliceBody;
      seen.push({
        keyword: body.criteria.keyword,
        size: body.size,
        search: new URL(request.url).search,
        signal: request.signal,
      });
      const keyword = body.criteria.keyword;
      const matched = keyword ? all.filter((item) => item.name.includes(keyword)) : all;
      const items = matched.slice(0, body.size);
      return HttpResponse.json({
        items,
        page: 0,
        size: body.size,
        hasNext: options.hasNext ?? matched.length > items.length,
      });
    }),
  );
  return seen;
}

function Harness({
  onSelect,
  onClear,
  initial = null,
  disabled,
  emptyGuide,
}: {
  onSelect?: (customer: CustomerCandidate) => void;
  onClear?: () => void;
  initial?: EntityChoice | null;
  disabled?: boolean;
  emptyGuide?: string;
}) {
  const [value, setValue] = useState<EntityChoice | null>(initial);
  return (
    <CustomerCombobox
      label="관련 고객"
      value={value}
      disabled={disabled}
      emptyGuide={emptyGuide}
      onSelect={(item) => {
        setValue(customerChoice(item));
        onSelect?.(item);
      }}
      onClear={() => {
        setValue(null);
        onClear?.();
      }}
    />
  );
}

const input = () => screen.getByRole("combobox", { name: "관련 고객" });

describe("고객 입력 중 검색", () => {
  it("열 때는 서버에 묻지 않고 한 글자에도 묻지 않으며 두 글자부터 본문으로만 한 번 묻는다", async () => {
    const seen = useCustomerServer();
    const user = userEvent.setup();
    render(<Harness />);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(seen).toHaveLength(0);
    await user.type(input(), "연");
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(seen).toHaveLength(0);
    expect(await screen.findByText("두 글자 이상 입력하면 고객 후보를 찾습니다.")).toBeTruthy();
    // 눈으로 보이는 안내를 스크린리더 영역도 그대로 읽는다.
    expect(screen.getByRole("status").textContent).toBe(
      "두 글자 이상 입력하면 고객 후보를 찾습니다.",
    );
    await user.type(input(), "결");
    await screen.findByRole("listbox", { name: "고객 후보" });
    expect(seen.map((call) => call.keyword)).toEqual(["연결"]);
    expect(seen[0]?.search).toBe("");
    expect(seen[0]?.size).toBeLessThanOrEqual(25);
    expect(seen[0]?.size).toBe(ENTITY_SEARCH_LIMIT);
  });

  it("101번째 이후 고객도 이름으로 찾아 고르고, 고른 항목의 원본을 돌려준다", async () => {
    useCustomerServer();
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<Harness onSelect={onSelect} />);
    await user.type(input(), "연결고객 137");
    const listbox = await screen.findByRole("listbox", { name: "고객 후보" });
    const options = within(listbox).getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]?.textContent).toContain("연결고객 137");
    await user.click(options[0] as HTMLElement);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]?.[0]).toMatchObject({ customerId: 137, name: "연결고객 137" });
    expect(screen.getByText("연결고객 137", { selector: "span.font-semibold" })).toBeTruthy();
    expect((input() as HTMLInputElement).value).toBe("");
  });

  it("후보는 한도까지만 보이고 더 있으면 더 입력하도록 알린다", async () => {
    useCustomerServer();
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(input(), "연결고객");
    const listbox = await screen.findByRole("listbox", { name: "고객 후보" });
    expect(within(listbox).getAllByRole("option")).toHaveLength(ENTITY_SEARCH_LIMIT);
    expect(screen.getByText(/후보가 더 있습니다/)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain(`후보 ${ENTITY_SEARCH_LIMIT}건 이상`);
  });

  it("연락처는 끝 네 자리만 보이고 전체 번호는 화면 어디에도 없다", async () => {
    useCustomerServer({ total: 3, phone: (id) => `010-1234-56${String(id).padStart(2, "0")}` });
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(input(), "연결");
    const listbox = await screen.findByRole("listbox", { name: "고객 후보" });
    expect(listbox.textContent).toContain("끝자리 5601");
    expect(document.body.textContent).not.toContain("1234");
    expect(document.body.innerHTML).not.toContain("010-1234");
  });

  it("검색어와 겹치는 글자를 강조하되 글자 내용은 그대로이다", async () => {
    useCustomerServer({ total: 3 });
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(input(), "고객 00");
    const listbox = await screen.findByRole("listbox", { name: "고객 후보" });
    const options = within(listbox).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "연결고객 001",
      "연결고객 002",
      "연결고객 003",
    ]);
    const marked = options[0]?.querySelector("span.text-primary");
    expect(marked?.textContent).toBe("고객 00");
  });

  it("화살표와 Enter로 고르고 콤보박스 접근성 속성을 갖는다", async () => {
    useCustomerServer({ total: 3 });
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<Harness onSelect={onSelect} />);
    expect(input().getAttribute("aria-autocomplete")).toBe("list");
    await user.type(input(), "연결");
    const listbox = await screen.findByRole("listbox", { name: "고객 후보" });
    expect(input().getAttribute("aria-expanded")).toBe("true");
    expect(input().getAttribute("aria-controls")).toBe(listbox.id);
    await user.keyboard("{ArrowDown}{ArrowDown}");
    const options = screen.getAllByRole("option");
    expect(options[1]?.getAttribute("aria-selected")).toBe("true");
    expect(input().getAttribute("aria-activedescendant")).toBe(options[1]?.id);
    await user.keyboard("{Enter}");
    expect(onSelect.mock.calls[0]?.[0]).toMatchObject({ customerId: 2 });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("화살표로 옮긴 후보가 보이는 곳까지 목록을 움직인다", async () => {
    useCustomerServer({ total: 30 });
    const scrolled: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
      scrolled.push(this.textContent ?? "");
    };
    try {
      const user = userEvent.setup();
      render(<Harness />);
      await user.type(input(), "연결");
      await screen.findByRole("listbox", { name: "고객 후보" });
      await user.keyboard("{ArrowUp}");
      const options = screen.getAllByRole("option");
      const last = options[options.length - 1] as HTMLElement;
      expect(input().getAttribute("aria-activedescendant")).toBe(last.id);
      expect(scrolled).toEqual([last.textContent]);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("한글 조합 중에 누른 Enter는 후보를 고르지 않는다", async () => {
    useCustomerServer({ total: 3 });
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<Harness onSelect={onSelect} />);
    await user.type(input(), "연결");
    await screen.findByRole("listbox", { name: "고객 후보" });
    await user.keyboard("{ArrowDown}");
    fireEvent.keyDown(input(), { key: "Enter", isComposing: true });
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("연결이 끊기면 서버 오류와 다른 연결 안내를 보이고 다시 시도할 수 있다", async () => {
    server.use(http.post("/api/customers/slice", () => HttpResponse.error()));
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(input(), "연결");
    expect(await screen.findByText(/서버에 연결하지 못했습니다|인터넷 연결이 끊긴/)).toBeTruthy();
    expect(screen.queryByText(/서버에서 고객 후보를 찾지 못했습니다/)).toBeNull();
    expect(screen.getByRole("button", { name: "다시 시도" })).toBeTruthy();
  });

  it("키보드로 다시 시도하면 초점이 검색 입력으로 돌아와 화살표와 Enter로 후보를 고를 수 있다", async () => {
    let fail = true;
    server.use(
      http.post("/api/customers/slice", () => {
        if (fail) return mockErrors.server();
        return HttpResponse.json({
          items: [customer(1, "연결고객 001")],
          page: 0,
          size: 25,
          hasNext: false,
        });
      }),
    );
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<Harness onSelect={onSelect} />);
    await user.type(input(), "연결");
    await screen.findByRole("button", { name: "다시 시도" });
    fail = false;
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "다시 시도" }));
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(input());
    await screen.findByRole("option");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("후보 한 줄은 터치하기 충분한 높이를 갖는다", async () => {
    useCustomerServer({ total: 2 });
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(input(), "연결");
    const option = (await screen.findAllByRole("option"))[0] as HTMLElement;
    expect(option.className).toContain("min-h-11");
  });

  it("일치하는 고객이 없으면 오류와 구분해 알리고 다음 행동을 안내한다", async () => {
    useCustomerServer();
    const user = userEvent.setup();
    render(<Harness emptyGuide="고객 관리에서 먼저 등록한 뒤 연결해 주세요." />);
    await user.type(input(), "없는이름");
    expect(await screen.findByText(/일치하는 고객 후보가 없습니다/)).toBeTruthy();
    expect(screen.getByText(/고객 관리에서 먼저 등록/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
    expect(screen.getByRole("status").textContent).toBe(
      "일치하는 고객 후보가 없습니다. 고객 관리에서 먼저 등록한 뒤 연결해 주세요.",
    );
  });

  it("실패하면 한국어 오류와 다시 시도를 보이고 다시 시도하면 결과를 보인다", async () => {
    const seen = useCustomerServer({ total: 3 });
    let fail = true;
    server.use(
      http.post("/api/customers/slice", async ({ request }) => {
        const body = (await request.clone().json()) as SliceBody;
        seen.push({
          keyword: body.criteria.keyword,
          size: body.size,
          search: "",
          signal: request.signal,
        });
        if (fail) return mockErrors.server();
        return HttpResponse.json({
          items: [customer(1, "연결고객 001")],
          page: 0,
          size: 25,
          hasNext: false,
        });
      }),
    );
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(input(), "연결");
    expect(
      await screen.findByText("서버에서 고객 후보를 찾지 못했습니다. 잠시 후 다시 시도해 주세요."),
    ).toBeTruthy();
    expect(screen.queryByText(/일치하는 고객 후보가 없습니다/)).toBeNull();
    expect(document.body.textContent).not.toContain("Failed to fetch");
    fail = false;
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    const option = await screen.findByRole("option");
    expect(option.textContent).toBe("연결고객 001");
    expect(seen.filter((call) => call.keyword === "연결")).toHaveLength(2);
  });

  it("429는 알려 준 대기 동안 다시 검색을 막고 새로 묻지 않는다", async () => {
    let calls = 0;
    server.use(
      http.post("/api/customers/slice", () => {
        calls += 1;
        return mockErrors.rateLimited(30);
      }),
    );
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(input(), "연결");
    const retry = await screen.findByRole("button", { name: /다시 검색/ });
    expect(retry.getAttribute("aria-disabled")).toBe("true");
    expect(retry.textContent).toMatch(/\(\d+초\)/);
    const status = screen.getByText(/요청이 너무 많습니다/).closest("[role=status]");
    // 대기 시간은 버튼의 알림 한 곳에서만 알리고, 문구 영역에는 시간이 없으며 버튼도 그 안에 없다.
    expect(status?.textContent).not.toMatch(/\d+초/);
    expect(status?.contains(retry)).toBe(false);
    await user.type(input(), "고");
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(calls).toBe(1);
  });

  it("권한이 없으면 재시도 버튼 없이 권한 안내만 보인다", async () => {
    server.use(http.post("/api/customers/slice", () => mockErrors.forbidden()));
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(input(), "연결");
    const visible = await screen.findByText(/권한/);
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
    // 권한 사유를 스크린리더 영역도 그대로 읽는다.
    expect(screen.getByRole("status").textContent).toBe(visible.textContent);
  });

  it("이미 고른 고객은 새로 검색하는 동안에도 남고, 해제하면 비워 알린다", async () => {
    useCustomerServer({ total: 5 });
    const onClear = vi.fn();
    const user = userEvent.setup();
    render(
      <Harness
        initial={{ id: "3", label: "연결고객 003", description: "끝자리 1111" }}
        onClear={onClear}
      />,
    );
    expect(screen.getByText("연결고객 003")).toBeTruthy();
    await user.type(input(), "연결고객 00");
    expect(screen.getByText("연결고객 003", { selector: "span.font-semibold" })).toBeTruthy();
    await screen.findByRole("listbox", { name: "고객 후보" });
    expect(screen.getByText("연결고객 003", { selector: "span.font-semibold" })).toBeTruthy();
    const clear = screen.getByRole("button", { name: /관련 고객 선택 해제: 연결고객 003/ });
    expect(clear.className).toContain("min-h-11");
    await user.click(clear);
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("끝자리 1111")).toBeNull();
  });

  it("요청 실패 응답 문구에 개발용 영어 문구가 새지 않는다", async () => {
    server.use(
      http.post("/api/customers/slice", () =>
        errorResponse(400, "INVALID_REQUEST", "keyword too long"),
      ),
    );
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(input(), "연결");
    const retry = await screen.findByRole("button", { name: "다시 시도" });
    const status = screen.getByRole("status");
    // 보이는 오류 사유를 스크린리더 영역이 그대로 읽고, 다시 시도 버튼은 그 영역 밖에 둔다.
    expect(status.textContent).not.toBe("");
    expect(status.contains(retry)).toBe(false);
    expect(document.body.textContent).not.toContain("keyword too long");
  });

  it("검색 상태를 스크린리더 영역에 알린다", async () => {
    useCustomerServer({ total: 2 });
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(input(), "연결");
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("고객 후보 2건"));
  });
});

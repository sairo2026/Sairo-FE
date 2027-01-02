// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { setMockAddressSearchMode } from "@/mocks/handlers/address";
import { getMockPropertyState, resetMockPropertyState } from "@/mocks/handlers/property";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { PropertyCreateScreen, PropertyEditScreen } from "./property-form-screen";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => "/properties/new",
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

const WAIT = { timeout: 4000 };
const GANGNAM = {
  roadAddress: "서울특별시 강남구 테헤란로 152",
  jibunAddress: "서울특별시 강남구 역삼동 737",
};

function useSearch(
  respond: (query: string) => Response | Promise<Response>,
  seen: string[] = [],
): string[] {
  server.use(
    http.post("/api/addresses/search", async ({ request }) => {
      expect(new URL(request.url).search).toBe("");
      const { query } = (await request.json()) as { query: string };
      seen.push(query);
      return respond(query);
    }),
  );
  return seen;
}

/** 같은 문구가 스크린리더용 상태 영역에도 있으므로 화면에 보이는 쪽만 고른다. */
async function visibleText(pattern: RegExp): Promise<HTMLElement> {
  const matches = await screen.findAllByText(pattern, {}, WAIT);
  const shown = matches.find((element) => !element.closest(".sr-only"));
  if (!shown) throw new Error("화면에 보이는 안내를 찾지 못했습니다.");
  return shown;
}

const found = () => HttpResponse.json({ available: true, items: [GANGNAM] });

describe("매물 등록 화면의 공개 범위 안내", () => {
  it("입력하기 전에 외부에 공개되지 않는다고 알린다", () => {
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    expect(screen.getByText(/사무소 안에서 쓰며 외부에 공개되지 않습니다/)).not.toBeNull();
  });
});

describe("매물 주소 입력 중 자동 추천", () => {
  it("입력이 멈춘 뒤 한 번만 묻고 방향키와 Enter로 고르며 상세 주소는 건드리지 않는다", async () => {
    const seen = useSearch(found);
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const detail = screen.getByLabelText<HTMLInputElement>("상세 주소 (선택)");
    await user.type(detail, "101동 202호");
    const address = screen.getByRole<HTMLInputElement>("combobox", { name: "매물 주소" });
    await user.type(address, "테헤란로 152");
    const option = await screen.findByRole(
      "option",
      { name: /서울특별시 강남구 테헤란로 152/ },
      WAIT,
    );
    expect(seen).toEqual(["테헤란로 152"]);
    expect(address.getAttribute("aria-expanded")).toBe("true");
    expect(address.getAttribute("aria-autocomplete")).toBe("list");
    expect(option.textContent).toContain("지번 서울특별시 강남구 역삼동 737");

    await user.keyboard("{ArrowDown}");
    expect(address.getAttribute("aria-activedescendant")).toBe(option.id);
    await user.keyboard("{Enter}");

    expect(address.value).toBe("서울특별시 강남구 테헤란로 152");
    expect(detail.value).toBe("101동 202호");
    expect(screen.queryByRole("dialog")).toBeNull();
    // 후보를 고른 직후에는 선택한 주소로 다시 묻지 않는다.
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(seen).toEqual(["테헤란로 152"]);
    expect(screen.queryByRole("listbox", { name: "주소 후보" })).toBeNull();
  });

  it("마우스나 터치로 고른 후보도 주소 칸을 채운다", async () => {
    useSearch(found);
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const address = screen.getByLabelText<HTMLInputElement>("매물 주소");
    await user.type(address, "테헤란로 152");
    await user.click(await screen.findByRole("option", { name: /테헤란로 152/ }, WAIT));
    expect(address.value).toBe("서울특별시 강남구 테헤란로 152");
  });

  it("한 글자만 있거나 허용되지 않는 글자가 있으면 묻지 않고 입력 도움말만 보인다", async () => {
    const seen = useSearch(found);
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const address = screen.getByLabelText<HTMLInputElement>("매물 주소");
    await user.type(address, "한");
    await new Promise((resolve) => setTimeout(resolve, 700));
    await user.type(address, "누리대로, 1811");
    expect(await screen.findByText(/글자·숫자·공백·괄호·하이픈으로 찾고/)).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(seen).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(address.value).toBe("한누리대로, 1811");
  });

  it("입력이 바뀌면 이전 요청을 취소하고 이전 입력의 결과는 보이지 않는다", async () => {
    const aborted: string[] = [];
    let release: () => void = () => undefined;
    const slowStarted = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post("/api/addresses/search", async ({ request }) => {
        const { query } = (await request.json()) as { query: string };
        if (query === "한누리") {
          release();
          await new Promise<void>((resolve) =>
            request.signal.addEventListener("abort", () => {
              aborted.push(query);
              resolve();
            }),
          );
          return HttpResponse.json({
            available: true,
            items: [{ roadAddress: "이전 입력의 결과 주소", jibunAddress: null }],
          });
        }
        return HttpResponse.json({
          available: true,
          items: [{ roadAddress: "세종특별자치시 한누리대로 1811", jibunAddress: null }],
        });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const address = screen.getByLabelText<HTMLInputElement>("매물 주소");
    await user.type(address, "한누리");
    await slowStarted;
    await user.type(address, "대로");
    expect(await screen.findByRole("option", { name: /한누리대로 1811/ }, WAIT)).toBeTruthy();
    expect(aborted).toEqual(["한누리"]);
    expect(screen.queryByText("이전 입력의 결과 주소")).toBeNull();
  });

  it("후보가 없으면 안내하고 입력한 주소는 그대로 둔다", async () => {
    useSearch(() => HttpResponse.json({ available: true, items: [] }));
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const address = screen.getByLabelText<HTMLInputElement>("매물 주소");
    await user.type(address, "없는길 999");
    expect(await screen.findByText(/일치하는 주소 후보가 없습니다/, {}, WAIT)).toBeTruthy();
    expect(address.value).toBe("없는길 999");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("서버가 후보를 만들 수 없다고 답해도 원인을 단정하지 않고 직접 입력하게 한다", async () => {
    setMockAddressSearchMode("unavailable");
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const address = screen.getByLabelText<HTMLInputElement>("매물 주소");
    await user.type(address, "한누리대로");
    const hint = await visibleText(/지금은 주소를 검색할 수 없습니다/);
    expect(hint.textContent).toContain("직접 입력해 주세요");
    expect(hint.textContent).not.toMatch(/점검|장애|인터넷/);
    expect(screen.queryByRole("alert")).toBeNull();
    await user.type(address, " 1811");
    expect(address.value).toBe("한누리대로 1811");
  });

  it("입력 중 400은 오류로 보이지 않는 입력 도움말이다", async () => {
    useSearch(() =>
      mockErrors.validation([{ field: "query", code: "INVALID_VALUE", message: "형식" }]),
    );
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const address = screen.getByLabelText<HTMLInputElement>("매물 주소");
    await user.type(address, "한누리대로1811");
    expect(
      await screen.findByText(/조금 더 입력하면 후보를 찾을 수 있습니다/, {}, WAIT),
    ).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(address.value).toBe("한누리대로1811");
  });

  it("429를 받으면 알려 준 시간 동안은 검색어를 바꿔도 새로 묻지 않는다", async () => {
    const seen = useSearch(() => mockErrors.rateLimited(60));
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const address = screen.getByLabelText<HTMLInputElement>("매물 주소");
    await user.type(address, "한누리대로");
    expect(await screen.findByText(/요청이 많아 잠시 쉬고 있습니다/, {}, WAIT)).toBeTruthy();
    const retry = await screen.findByRole("button", { name: /다시 검색/ }, WAIT);
    expect(retry.getAttribute("aria-disabled")).toBe("true");
    // 대기 시간을 알리는 버튼은 알림 영역 안에 들어가지 않아 같은 대기 시간이 두 번 읽히지 않는다.
    expect(retry.closest('[role="status"]')).toBeNull();
    await user.type(address, " 1811");
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(seen).toEqual(["한누리대로"]);
    expect(address.value).toBe("한누리대로 1811");
  });

  it("서버 오류와 연결 실패는 원인을 단정하지 않는 문구와 다시 시도를 보이고 다시 시도하면 후보를 받는다", async () => {
    let calls = 0;
    useSearch(() => {
      calls += 1;
      return calls === 1 ? errorResponse(500, "INTERNAL_ERROR", "내부") : found();
    });
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const address = screen.getByLabelText<HTMLInputElement>("매물 주소");
    await user.type(address, "테헤란로 152");
    const message = await visibleText(/주소 검색을 처리하지 못했습니다/);
    expect(message.textContent).not.toMatch(/인터넷|점검|내부/);
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByRole("option", { name: /테헤란로 152/ }, WAIT)).toBeTruthy();
    expect(calls).toBe(2);
  });

  it("서버에 연결하지 못하면 인터넷 문제라고 단정하지 않는다", async () => {
    useSearch(() => HttpResponse.error());
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    await user.type(screen.getByLabelText("매물 주소"), "테헤란로 152");
    const message = await visibleText(/주소 검색 서버에 연결하지 못했습니다/);
    expect(message.textContent).toContain("직접 입력해 주세요");
    expect(message.textContent).not.toContain("인터넷");
  });
});

describe("이미 입력된 주소 덮어쓰기", () => {
  it("저장된 주소 위에 입력해 후보를 고르면 바꾸기 전에 확인하고 그대로 둘 수 있다", async () => {
    useSearch(() =>
      HttpResponse.json({
        available: true,
        items: [{ roadAddress: "서울특별시 성북구 장위로 200", jibunAddress: null }],
      }),
    );
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    const address =
      await screen.findByDisplayValue<HTMLInputElement>("서울특별시 성북구 정릉로 77");
    await user.type(address, " 장위로");
    await user.click(await screen.findByRole("option", { name: /장위로 200/ }, WAIT));

    const dialog = await screen.findByRole("dialog", { name: "입력된 주소를 바꿀까요?" });
    expect(within(dialog).getByText("서울특별시 성북구 장위로 200")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "그대로 두기" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(address.value).toBe("서울특별시 성북구 정릉로 77 장위로");

    await user.type(address, "x");
    await user.click(await screen.findByRole("option", { name: /장위로 200/ }, WAIT));
    await user.click(
      within(await screen.findByRole("dialog", { name: "입력된 주소를 바꿀까요?" })).getByRole(
        "button",
        { name: "선택한 주소로 바꾸기" },
      ),
    );
    expect(address.value).toBe("서울특별시 성북구 장위로 200");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("저장된 주소를 열기만 하거나 포커스만 두면 묻지도 바꾸지도 않는다", async () => {
    const seen = useSearch(found);
    const user = userEvent.setup();
    renderOffice(<PropertyEditScreen propertyId={501} />, { role: "OWNER" });
    const address =
      await screen.findByDisplayValue<HTMLInputElement>("서울특별시 성북구 정릉로 77");
    await user.click(address);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(seen).toEqual([]);
    expect(screen.queryByRole("listbox", { name: "주소 후보" })).toBeNull();
    expect(address.value).toBe("서울특별시 성북구 정릉로 77");
  });

  it("검색 대화상자에서 고른 주소도 칸에 다른 값이 있으면 확인한 뒤에만 바꾼다", async () => {
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const address = screen.getByLabelText<HTMLInputElement>("매물 주소");
    await user.type(address, "직접 입력한 주소");
    await user.click(screen.getByRole("button", { name: "주소 검색" }));
    const lookup = screen.getByRole("dialog", { name: "기본 주소 검색" });
    await user.type(within(lookup).getByRole("searchbox"), "한누리대로 1811{Enter}");
    await user.click(
      await within(lookup).findByRole("button", {
        name: "도로명 주소 선택 세종특별자치시 한누리대로 1811",
      }),
    );
    const confirm = await screen.findByRole("dialog", { name: "입력된 주소를 바꿀까요?" });
    expect(address.value).toBe("직접 입력한 주소");
    await user.click(within(confirm).getByRole("button", { name: "선택한 주소로 바꾸기" }));
    expect(address.value).toBe("세종특별자치시 한누리대로 1811");
  });
});

describe("Enter와 한도와 디바운스 경계", () => {
  it("입력 중인 주소 칸에서 후보를 고르지 않고 Enter를 눌러도 매물이 저장되지 않는다", async () => {
    useSearch(() => HttpResponse.json({ available: true, items: [] }));
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    await screen.findByRole("option", { name: "아파트" });
    await user.type(screen.getByLabelText(/매물명/), "Enter 시험 매물");
    await user.selectOptions(screen.getByLabelText(/카테고리/), "6");
    const before = getMockPropertyState().properties.length;
    const address = screen.getByLabelText("매물 주소");
    await user.type(address, "없는길 999{Enter}");
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(getMockPropertyState().properties).toHaveLength(before);
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("입력 중 추천이 받은 429는 검색 대화상자도 같은 시간 동안 묻지 않고 대기를 안내한다", async () => {
    const seen = useSearch(() => mockErrors.rateLimited(60));
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    await user.type(screen.getByLabelText("매물 주소"), "한누리대로");
    await screen.findByText(/요청이 많아 잠시 쉬고 있습니다/, {}, WAIT);
    await user.click(screen.getByRole("button", { name: "주소 검색" }));
    const dialog = screen.getByRole("dialog", { name: "기본 주소 검색" });
    await user.type(within(dialog).getByRole("searchbox"), "한누리대로 1811{Enter}");
    expect(await within(dialog).findByText(/주소 검색 요청이 많습니다. 1분 뒤에/)).toBeTruthy();
    await user.click(await within(dialog).findByRole("button", { name: /다시 검색/ }));
    expect(seen).toEqual(["한누리대로"]);
  });

  it("검색 대화상자가 받은 429는 입력 중 추천도 같은 시간 동안 멈춘다", async () => {
    const seen = useSearch(() => mockErrors.rateLimited(60));
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    await user.click(screen.getByRole("button", { name: "주소 검색" }));
    const dialog = screen.getByRole("dialog", { name: "기본 주소 검색" });
    await user.type(within(dialog).getByRole("searchbox"), "한누리대로 1811{Enter}");
    await within(dialog).findByText(/주소 검색 요청이 많습니다/);
    await user.click(within(dialog).getByRole("button", { name: "주소 직접 입력" }));
    await user.type(screen.getByLabelText("매물 주소"), "테헤란로 152");
    expect(await screen.findByText(/요청이 많아 잠시 쉬고 있습니다/, {}, WAIT)).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(seen).toEqual(["한누리대로 1811"]);
  });

  it("직전에 묻던 검색어로 빠르게 돌아와도 마지막 입력 뒤 400ms가 지나야 다시 묻는다", async () => {
    const arrivals: { query: string; at: number }[] = [];
    let firstStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    server.use(
      http.post("/api/addresses/search", async ({ request }) => {
        const { query } = (await request.json()) as { query: string };
        arrivals.push({ query, at: performance.now() });
        if (arrivals.length === 1) {
          firstStarted();
          await new Promise<void>((resolve) =>
            request.signal.addEventListener("abort", () => resolve()),
          );
        }
        return HttpResponse.json({ available: true, items: [GANGNAM] });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const address = screen.getByLabelText("매물 주소");
    await user.type(address, "테헤란로 152");
    await started;
    await user.type(address, "0");
    await user.keyboard("{Backspace}");
    const returnedAt = performance.now();
    await waitFor(() => expect(arrivals).toHaveLength(2), WAIT);
    expect(arrivals[1]?.query).toBe("테헤란로 152");
    expect((arrivals[1]?.at ?? 0) - returnedAt).toBeGreaterThanOrEqual(350);
  });

  it("주소를 모두 지운 뒤 Enter를 눌러도 매물이 저장되지 않는다", async () => {
    useSearch(() => HttpResponse.json({ available: true, items: [] }));
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    await screen.findByRole("option", { name: "아파트" });
    await user.type(screen.getByLabelText(/매물명/), "Enter 시험 매물");
    await user.selectOptions(screen.getByLabelText(/카테고리/), "6");
    const before = getMockPropertyState().properties.length;
    const address = screen.getByLabelText("매물 주소");
    await user.type(address, "없는길 999");
    await user.clear(address);
    await user.keyboard("{Enter}");
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(getMockPropertyState().properties).toHaveLength(before);
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("한글 조합을 확정하는 Enter는 막지 않고 조합 중이 아닌 Enter만 제출을 막는다", async () => {
    useSearch(() => HttpResponse.json({ available: true, items: [] }));
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const address = screen.getByLabelText("매물 주소");
    // fireEvent는 기본 동작이 막히면 false를 돌려준다.
    expect(fireEvent.keyDown(address, { key: "Enter", isComposing: true })).toBe(true);
    expect(fireEvent.keyDown(address, { key: "Enter" })).toBe(false);
  });

  it("검색어 끝에 공백만 더해도 마지막 입력 뒤 400ms가 지나야 묻는다", async () => {
    const arrivals: number[] = [];
    server.use(
      http.post("/api/addresses/search", () => {
        arrivals.push(performance.now());
        return HttpResponse.json({ available: true, items: [GANGNAM] });
      }),
    );
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const address = screen.getByLabelText("매물 주소");
    // 타이밍을 입력 도구의 지연에 맡기지 않도록 입력 이벤트를 직접 보낸다.
    fireEvent.change(address, { target: { value: "테헤란로" } });
    await new Promise((resolve) => setTimeout(resolve, 150));
    fireEvent.change(address, { target: { value: "테헤란로 " } });
    const typedAt = performance.now();
    await waitFor(() => expect(arrivals).toHaveLength(1), WAIT);
    expect((arrivals[0] ?? 0) - typedAt).toBeGreaterThanOrEqual(350);
  });
  it("계정이 바뀌어 조회 결과를 비운 뒤에는 이전 계정에서 입력한 검색어를 다시 보내지 않는다", async () => {
    const seen = useSearch(() => HttpResponse.json({ available: true, items: [GANGNAM] }));
    const user = userEvent.setup();
    const { queryClient } = renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const address = screen.getByLabelText("매물 주소");
    await user.type(address, "테헤란로");
    await screen.findByRole("option", { name: /테헤란로 152/ }, WAIT);
    expect(seen).toEqual(["테헤란로"]);
    act(() => queryClient.clear());
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(seen).toEqual(["테헤란로"]);
    await user.type(address, " 152");
    await waitFor(() => expect(seen).toEqual(["테헤란로", "테헤란로 152"]), WAIT);
  });

  it("저장 중에 계정이 바뀌어 조회 결과를 비워도 저장이 끝난 뒤 이전 검색어를 다시 보내지 않는다", async () => {
    const seen = useSearch(() => HttpResponse.json({ available: true, items: [GANGNAM] }));
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post("/api/properties", async () => {
        await gate;
        return errorResponse(500, "INTERNAL_ERROR", "저장 실패");
      }),
    );
    const user = userEvent.setup();
    const { queryClient } = renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    await screen.findByRole("option", { name: "아파트" });
    await user.type(screen.getByLabelText(/매물명/), "저장 중 계정 전환");
    await user.selectOptions(screen.getByLabelText(/카테고리/), "6");
    const address = screen.getByLabelText("매물 주소");
    await user.type(address, "테헤란로 152");
    await screen.findByRole("option", { name: /테헤란로 152/ }, WAIT);
    expect(seen).toEqual(["테헤란로 152"]);
    await user.click(screen.getByRole("button", { name: "임시저장" }));
    act(() => queryClient.clear());
    release();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(seen).toEqual(["테헤란로 152"]);
  });

  it("계정이 바뀌어 조회 결과를 비우면 이전 계정의 429 대기는 이어지지 않는다", async () => {
    let limited = true;
    const seen = useSearch(() =>
      limited
        ? mockErrors.rateLimited(60)
        : HttpResponse.json({ available: true, items: [GANGNAM] }),
    );
    const user = userEvent.setup();
    const { queryClient } = renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const address = screen.getByLabelText("매물 주소");
    await user.type(address, "한누리대로");
    await screen.findByText(/요청이 많아 잠시 쉬고 있습니다/, {}, WAIT);
    limited = false;
    act(() => queryClient.clear());
    await user.type(address, " 1811");
    expect(await screen.findByRole("option", { name: /테헤란로 152/ }, WAIT)).toBeTruthy();
    expect(seen.at(-1)).toBe("한누리대로 1811");
  });
});

describe("주소 검색 대화상자의 오류 구분", () => {
  async function openLookup(user: ReturnType<typeof userEvent.setup>) {
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    await user.click(screen.getByRole("button", { name: "주소 검색" }));
    return screen.getByRole("dialog", { name: "기본 주소 검색" });
  }

  it("400은 입력 형식 안내, 429는 대기 안내로 나눈다", async () => {
    const user = userEvent.setup();
    const dialog = await openLookup(user);
    const box = within(dialog).getByRole("searchbox");
    await user.type(box, "한누리대로, 1{Enter}");
    expect(await within(dialog).findByText(/쉼표나 마침표 같은 기호는 지우고/)).toBeTruthy();

    await user.clear(box);
    setMockAddressSearchMode("rate-limited");
    await user.type(box, "한누리대로 1811{Enter}");
    expect(await within(dialog).findByText(/주소 검색 요청이 많습니다. 1분 뒤에/)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: /다시 검색/ })).toBeTruthy();
  });

  it("서버 오류는 원인을 단정하지 않고 직접 입력 경로를 남긴다", async () => {
    setMockAddressSearchMode("server-error");
    const user = userEvent.setup();
    const dialog = await openLookup(user);
    await user.type(within(dialog).getByRole("searchbox"), "한누리대로 1811{Enter}");
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toContain("주소 검색을 처리하지 못했습니다");
    expect(alert.textContent).not.toContain("인터넷");
    expect(within(dialog).getByRole("button", { name: "주소 직접 입력" })).toBeTruthy();
  });

  it("후보가 없는 응답은 오류가 아닌 안내로 보인다", async () => {
    const user = userEvent.setup();
    const dialog = await openLookup(user);
    await user.type(within(dialog).getByRole("searchbox"), "없는길 999{Enter}");
    expect(await within(dialog).findByText(/일치하는 주소 후보가 없습니다/)).toBeTruthy();
    expect(within(dialog).queryByRole("alert")).toBeNull();
    await waitFor(() => expect(within(dialog).queryByText("주소를 찾는 중입니다.")).toBeNull());
  });
});

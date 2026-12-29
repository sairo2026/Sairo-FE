// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { PropertyCreateScreen } from "./property-form-screen";
import { ADDRESS_DEBOUNCE_MS } from "../hooks/use-address-autocomplete";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/properties/new",
}));
let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => stop());

const key = "1234567890123456789012345";
const candidate = {
  buildingKey: key,
  buildingName: "테스트타워",
  roadAddress: "가상로 23",
  jibunAddress: "가상동 23",
};
const identity = { buildingName: "테스트타워", dongName: "101동", unitName: "503호" };
const area = { sqm: 80, pyeong: 24.2 };
const missing = { sqm: null, pyeong: null, reasonCode: "NOT_PROVIDED" };
const WAIT = { timeout: 6000 };
function mockLookup(mode: "ok" | "unavailable" | "ambiguous" | "conflict" | "manual") {
  const calls: unknown[] = [];
  const send = (items: unknown[]) =>
    HttpResponse.json({
      available: true,
      source: "OFFICIAL",
      status: "OK",
      complete: true,
      items,
      dongNames: ["101동"],
    });
  server.use(
    http.post("/api/addresses/buildings/:action", async ({ params, request }) => {
      expect(new URL(request.url).search).toBe("");
      calls.push([params.action, await request.json()]);
      if (mode === "unavailable")
        return HttpResponse.json({
          available: false,
          source: "OFFICIAL",
          status: "LOOKUP_UNAVAILABLE",
          items: [],
        });
      switch (params.action) {
        case "search":
          return send([candidate]);
        case "register":
          return send([
            {
              ...identity,
              roadAddress: mode === "conflict" ? "가상로 52" : candidate.roadAddress,
              jibunAddress: candidate.jibunAddress,
              landArea: area,
              grossFloorArea: mode === "manual" ? { sqm: 10_000_000_000 } : missing,
            },
          ]);
        case "units":
          return send([{ ...identity, floorNames: ["5층"] }]);
        case "unit-area": {
          const result = {
            ...identity,
            exclusiveArea: mode === "manual" ? { sqm: 84.1234, pyeong: 25.45 } : area,
            supplyArea: missing,
          };
          return send(mode === "ambiguous" ? [result, result] : [result]);
        }
        default:
          return new HttpResponse(null, { status: 404 });
      }
    }),
  );
  return calls;
}
function input(label: string) {
  return screen.getByLabelText<HTMLInputElement>(label);
}
function offerLookup(available?: unknown) {
  server.use(
    http.get("/api/public/launch-availability", () =>
      HttpResponse.json({
        memberSignup: true,
        officeAdmission: true,
        customerIntake: true,
        customerEmailVerification: true,
        buildingLookupAvailable: available,
      }),
    ),
  );
}

async function open(duringComposition?: () => Promise<void>) {
  offerLookup(true);
  const user = userEvent.setup({ delay: null });
  renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
  expect(screen.queryByRole("dialog", { name: "건물·면적 조회" })).toBeNull();
  fireEvent.change(input("전용면적"), { target: { value: "71" } });
  fireEvent.change(input("공급면적"), { target: { value: "90" } });
  await user.click(await screen.findByRole("button", { name: "건물·면적 조회" }, WAIT));
  const query = screen.getByRole("combobox", { name: "주소 또는 건물명" });
  await user.click(query);
  fireEvent.compositionStart(query);
  fireEvent.change(query, { target: { value: "테스트" } });
  await duringComposition?.();
  fireEvent.compositionEnd(query);
  return user;
}
async function selectUnit() {
  const user = await open();
  await screen.findByRole("option", { name: /가상로 23/ }, WAIT);
  await user.keyboard("{ArrowDown}{Enter}");
  await screen.findByRole("option", { name: /101동.*503호/ }, WAIT);
  await user.selectOptions(input("건축물대장 동 선택"), "0");
  await screen.findByRole("option", { name: /101동.*503호/ }, WAIT);
  await user.selectOptions(input("호실 선택"), "0");
  return user;
}
it("공식 자료를 확인하고 기존 값 교체에 동의할 때만 양식에 반영하며 미제공 면적은 유지한다", async () => {
  const calls = mockLookup("ok");
  const user = await selectUnit();
  await waitFor(() => expect(screen.getAllByText(/24.2평/)).toHaveLength(2), WAIT);
  expect(calls).toContainEqual(["search", { query: "테스트", page: 0 }]);
  expect(calls).toContainEqual(["unit-area", { buildingKey: key, ...identity }]);
  const apply = screen.getByRole<HTMLButtonElement>("button", { name: "매물에 반영" });
  expect(apply.disabled).toBe(true);
  expect(input("전용면적").value).toBe("71");
  await user.click(screen.getByRole("checkbox", { name: /기존 값/ }));
  await user.click(apply);
  expect(input("전용면적").value).toBe("80");
  expect(input("대지면적").value).toBe("80");
  expect(input("공급면적").value).toBe("90");
  expect(input("연면적").value).toBe("");
  expect(input("상세 주소 (선택)").value).toBe("101동 503호");
  expect(input("매물 주소").value).toBe("가상로 23");
});
it("전용면적 반영을 빼도 대지면적은 선택할 수 있고 공용면적을 계산해 넣지 않는다", async () => {
  mockLookup("ok");
  const user = await selectUnit();
  await user.click(await screen.findByRole("checkbox", { name: "전용면적 반영" }, WAIT));
  await user.click(screen.getByRole("button", { name: "매물에 반영" }));
  expect(input("전용면적").value).toBe("71");
  expect(input("공용면적").value).toBe("");
  expect(input("공급면적").value).toBe("90");
  expect(input("대지면적").value).toBe("80");
});

it("저장할 수 없는 공식 면적은 원값을 보여 주고 기존 입력을 바꾸지 않는다", async () => {
  mockLookup("manual");
  const user = await selectUnit();
  await screen.findByText(/84\.1234㎡.*25\.45평.*자동 반영 제외.*소수 둘째/, {}, WAIT);
  expect(screen.getByText(/10000000000㎡.*자동 반영 제외.*9,999,999,999\.99㎡/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "매물에 반영" }));
  expect(input("전용면적").value).toBe("71");
  expect(input("연면적").value).toBe("");
  expect(input("대지면적").value).toBe("80");
  expect(input("상세 주소 (선택)").value).toBe("101동 503호");
});

it("조회 불가 응답에서 직접 입력을 안내하고 닫아도 입력값을 지키며 저장하지 않는다", async () => {
  mockLookup("unavailable");
  const user = await open();
  await screen.findByText(/지금은 공식 자료를 조회할 수 없습니다/, {}, WAIT);
  await user.click(screen.getByRole("button", { name: "닫기" }));
  expect(input("전용면적").value).toBe("71");
  expect(input("매물 주소").value).toBe("");
});
it("호실을 하나로 특정할 수 없으면 전용면적을 가져오지 않는다", async () => {
  mockLookup("ambiguous");
  await selectUnit();
  await screen.findByText(/호실을 하나로 확인할 수 없습니다/, {}, WAIT);
  expect(screen.getAllByText(/24.2평/)).toHaveLength(1);
  expect(input("전용면적").value).toBe("71");
});

it("검색어가 바뀌면 이전 후보를 제거하고 늦게 도착한 응답을 버린다", async () => {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  let first = false;
  server.use(
    http.post("/api/addresses/buildings/search", async ({ request }) => {
      const { query } = (await request.json()) as { query: string };
      if (query === "테스트") {
        first = true;
        await wait;
      }
      return HttpResponse.json({
        available: true,
        status: "OK",
        source: "OFFICIAL",
        items: [{ ...candidate, buildingName: query }],
      });
    }),
  );
  await open();
  try {
    await waitFor(() => expect(first).toBe(true), WAIT);
    fireEvent.change(screen.getByRole("combobox", { name: "주소 또는 건물명" }), {
      target: { value: "다른건물" },
    });
    await screen.findByRole("option", { name: /다른건물/ }, WAIT);
  } finally {
    release();
  }
  await waitFor(() => expect(screen.queryByRole("option", { name: /테스트/ })).toBeNull(), WAIT);
  expect(screen.getByRole("option", { name: /다른건물/ })).toBeTruthy();
});

it("도로명 주소가 다른 대장 행은 같은 지번이라도 면적을 반영할 수 없다", async () => {
  mockLookup("conflict");
  const user = await open();
  await screen.findByRole("option", { name: /가상로 23/ }, WAIT);
  await user.keyboard("{ArrowDown}{Enter}");
  await screen.findByRole("option", { name: /가상로 52/ }, WAIT);
  await user.selectOptions(input("건축물대장 동 선택"), "0");
  expect(screen.getByText(/검색한 주소와 건축물대장 주소가 달라/)).toBeTruthy();
  expect(screen.getByText(/건축물대장 주소 · 가상로 52/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "매물에 반영" })).toBeNull();
  expect(input("전용면적").value).toBe("71");
});
it("한글 조합이 끝나기 전에는 디바운스 시간이 지나도 건물 검색을 보내지 않는다", async () => {
  const calls = mockLookup("ok");
  await open(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ADDRESS_DEBOUNCE_MS + 250));
    });
    expect(calls).toEqual([]);
  });
  await screen.findByRole("option", { name: /가상로 23/ }, WAIT);
  expect(calls).toEqual([["search", { query: "테스트", page: 0 }]]);
});

it.each([undefined, false, "true"])(
  "서버가 공식 조회를 개방하지 않으면(%s) 직접 입력과 주소 검색만 제공한다",
  async (available) => {
    offerLookup(available);
    const { queryClient } = renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    await waitFor(
      () =>
        expect(queryClient.getQueryState(["public", "launch-availability"])?.status).toBe(
          "success",
        ),
      WAIT,
    );
    expect(screen.queryByRole("button", { name: "건물·면적 조회" })).toBeNull();
    expect(screen.getByRole("button", { name: "주소 검색" })).toBeTruthy();
    fireEvent.change(input("전용면적"), { target: { value: "71" } });
    expect(input("전용면적").value).toBe("71");
  },
);

it("첫 페이지가 비어도 hasNext로 다음 페이지에 이동하고 새 검색은 0쪽부터 시작한다", async () => {
  const pages: number[] = [];
  server.use(
    http.post("/api/addresses/buildings/search", async ({ request }) => {
      const { page } = (await request.json()) as { page: number };
      pages.push(page);
      return HttpResponse.json({
        available: true,
        source: "OFFICIAL",
        status: "OK",
        page,
        hasNext: page === 0,
        items: page === 0 ? [] : [candidate],
      });
    }),
  );
  const user = await open();
  await screen.findByText(/이 페이지에는 표시할 후보가 없습니다/, {}, WAIT);
  await user.click(screen.getByRole("button", { name: "다음" }));
  await screen.findByRole("option", { name: /가상로 23/ }, WAIT);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "다음" }).disabled).toBe(true);
  const query = screen.getByRole("combobox", { name: "주소 또는 건물명" });
  expect(document.activeElement).toBe(query);
  fireEvent.change(query, { target: { value: "다른타워" } });
  expect(screen.queryByRole("option", { name: /가상로 23/ })).toBeNull();
  await screen.findByText(/이 페이지에는 표시할 후보가 없습니다/, {}, WAIT);
  expect(pages).toEqual([0, 1, 0]);
});

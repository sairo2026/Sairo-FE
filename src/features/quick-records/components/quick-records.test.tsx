// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { getMockCustomerState, resetMockCustomerState } from "@/mocks/handlers/customer";
import { getMockPropertyState, resetMockPropertyState } from "@/mocks/handlers/property";
import {
  MOCK_CUSTOMER_DEFAULTS,
  buildMockQuickRecord,
  getMockQuickRecords,
  resetMockQuickRecords,
  setMockQuickRecords,
} from "@/mocks/handlers/quick-records";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import type { RenderOptions } from "@/shared/testing/office-render";
import { expectNoAxeViolations } from "@/shared/testing/route-a11y";
import { PendingRecordsScreen } from "./pending-records-screen";
import { QuickRecordsLink } from "./quick-records-link";
import { QuickSaveLauncher } from "./quick-save-launcher";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/home",
}));

const CUSTOMERS_URL = "/api/quick-records/customers";
const DEFAULTS_URL = "/api/quick-records/customer-defaults";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  setMockWorkFeatures({ quickRecords: true, unclassifiedProperty: true });
  setMockQuickRecords({ defaults: MOCK_CUSTOMER_DEFAULTS });
});

afterEach(() => {
  cleanup();
  server.events.removeAllListeners();
  server.resetHandlers();
  resetMockWorkFeatures();
  resetMockQuickRecords();
  resetMockCustomerState();
  resetMockPropertyState();
});

afterAll(() => stopServer());

async function openDialog(options: RenderOptions = { role: "AGENT" }, waitsForDefaults = true) {
  const user = userEvent.setup();
  renderOffice(<QuickSaveLauncher />, options);
  await user.click(await screen.findByRole("button", { name: "빠른 저장" }));
  const dialog = await screen.findByRole("dialog", { name: "빠른 저장" });
  if (waitsForDefaults) {
    await waitFor(() => expect(within(dialog).queryByText(CHECKING_DEFAULTS)).toBeNull());
  }
  return { user, dialog };
}

const CHECKING_DEFAULTS = "수집 안내 기본값을 확인하는 중입니다.";

function saveButton() {
  return screen.getByRole<HTMLButtonElement>("button", { name: "저장" });
}

/** 저장하려고 보낸 요청의 본문을 순서대로 모은다. */
function recordBodies(method: string, url: string) {
  const sent: Array<{ body: unknown; version: string | null; key: string | null }> = [];
  server.events.on("request:start", async ({ request }) => {
    if (request.method !== method || new URL(request.url).pathname !== url) return;
    const { headers } = request;
    const body: unknown = await request.clone().json();
    sent.push({ body, version: headers.get("If-Match"), key: headers.get("Idempotency-Key") });
  });
  return sent;
}

function customersNamed(name: string) {
  return getMockCustomerState().customers.filter((item) => item.name === name);
}

describe("빠른 저장 버튼", () => {
  it.each([
    ["기능이 없는 서버", { role: "OWNER" as const }, null],
    ["꺼진 기능", { role: "OWNER" as const }, { quickRecords: false }],
    ["중개보조원", { role: "DEPUTY" as const }, { quickRecords: true }],
    ["읽기 전용", { role: "OWNER" as const, isReadOnly: true }, { quickRecords: true }],
  ])("%s에서는 보이지 않는다", async (_, options, features) => {
    setMockWorkFeatures(features);
    let asked = 0;
    server.events.on("response:mocked", ({ request }) => {
      if (new URL(request.url).pathname === "/api/work/features") asked += 1;
    });
    renderOffice(<QuickSaveLauncher />, options);
    await waitFor(() => expect(asked).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 30));
    server.events.removeAllListeners();
    expect(screen.queryByRole("button", { name: "빠른 저장" })).toBeNull();
  });
});

describe("고객 빠른 저장", () => {
  it("연락처만으로 저장하고 같은 번호의 기존 고객을 합치지 않고 알린다", async () => {
    let body: unknown;
    let key: string | null = null;
    server.events.on("request:start", async ({ request }) => {
      if (request.method !== "POST" || !request.url.endsWith(CUSTOMERS_URL)) return;
      key = request.headers.get("Idempotency-Key");
      body = await request.clone().json();
    });
    const before = getMockCustomerState().customers.length;
    const same = getMockCustomerState().customers.filter((item) => item.phone === "010-1234-5678");
    const { user, dialog } = await openDialog();
    await expectNoAxeViolations(dialog);
    expect(document.activeElement).toBe(within(dialog).getByLabelText("이름"));
    await user.type(within(dialog).getByLabelText("연락처"), "01012345678");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));

    const result = await screen.findByRole("dialog", { name: "저장했습니다" });
    server.events.removeAllListeners();
    expect(body).toEqual({ phone: "010-1234-5678" });
    expect(key).toMatch(/^\S{1,100}$/);
    expect(getMockCustomerState().customers).toHaveLength(before + 1);
    expect(same.length).toBeGreaterThan(0);
    const region = within(result).getByRole("region", { name: "같은 연락처의 기존 고객" });
    expect(within(region).getByText(/자동으로 합치지 않았습니다/)).toBeTruthy();
    expect(within(region).getAllByRole("link")[0]?.getAttribute("href")).toMatch(
      /^\/customers\/\d+$/,
    );
    await expectNoAxeViolations(result);
  });

  it("이름과 연락처가 모두 비었거나 번호 형식이 틀리면 보내지 않는다", async () => {
    let calls = 0;
    server.use(
      http.post(CUSTOMERS_URL, () => {
        calls += 1;
        return mockErrors.server();
      }),
    );
    const { user, dialog } = await openDialog();
    const save = within(dialog).getByRole("button", { name: "저장" });
    await user.click(save);
    expect(within(dialog).getByText("이름이나 연락처 중 하나를 입력해 주세요.")).toBeTruthy();
    await user.type(within(dialog).getByLabelText("연락처"), "12");
    await user.click(save);
    expect(within(dialog).getByText("연락처는 숫자 7~15자리로 입력해 주세요.")).toBeTruthy();
    expect(calls).toBe(0);
  });

  it("연달아 눌러도 한 번만 저장한다", async () => {
    const { user, dialog } = await openDialog();
    await user.type(within(dialog).getByLabelText("이름"), "연타고객");
    await user.dblClick(within(dialog).getByRole("button", { name: "저장" }));
    await screen.findByRole("dialog", { name: "저장했습니다" });
    expect(customersNamed("연타고객")).toHaveLength(1);
  });

  it("응답이 끊기면 실패라고 하지 않고, 같은 키로 다시 확인해 한 번만 저장한다", async () => {
    const keys: Array<string | null> = [];
    let mode: "lost" | "limited" | "normal" = "lost";
    let isInner = false;
    server.use(
      http.post(CUSTOMERS_URL, async ({ request }) => {
        // 안쪽 요청은 아무것도 돌려주지 않아 기본 모의 서버가 실제로 저장하게 한다.
        if (isInner) {
          isInner = false;
          return undefined;
        }
        keys.push(request.headers.get("Idempotency-Key"));
        if (mode === "limited") return mockErrors.rateLimited(3);
        isInner = true;
        const response = await fetch(request.clone());
        if (mode === "normal") return HttpResponse.json(await response.json(), { status: 201 });
        // 서버는 저장했지만 응답이 돌아오지 못했다.
        return HttpResponse.error();
      }),
    );
    const { user, dialog } = await openDialog();
    await user.type(within(dialog).getByLabelText("이름"), "끊긴고객");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await within(dialog).findByText("저장되었는지 아직 확인하지 못했습니다.")).toBeTruthy();
    expect(within(dialog).queryByText(/저장하지 못했습니다/)).toBeNull();
    const nameField = within(dialog).getByLabelText<HTMLInputElement>("이름");
    expect(nameField.matches(":disabled")).toBe(true);

    // 다시 확인하다 요청 제한을 받아도 앞선 저장 여부는 여전히 모른다.
    mode = "limited";
    await user.click(within(dialog).getByRole("button", { name: "저장 결과 확인" }));
    expect(await within(dialog).findByText(/요청이 너무 많습니다/)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "저장 결과 확인" })).toBeTruthy();

    mode = "normal";
    await user.click(within(dialog).getByRole("button", { name: "저장 결과 확인" }));
    await screen.findByRole("dialog", { name: "저장했습니다" });
    expect(new Set(keys).size).toBe(1);
    expect(customersNamed("끊긴고객")).toHaveLength(1);
  });

  it("서버가 거절하면 칸 아래에 이유를 보이고 고쳐서 다시 저장할 수 있다", async () => {
    server.use(
      http.post(
        CUSTOMERS_URL,
        () =>
          mockErrors.validation([{ field: "phone", code: "INVALID_FORMAT", message: "형식 오류" }]),
        { once: true },
      ),
    );
    const sent = recordBodies("POST", CUSTOMERS_URL);
    const { user, dialog } = await openDialog();
    const phone = within(dialog).getByLabelText<HTMLInputElement>("연락처");
    await user.type(within(dialog).getByLabelText("이름"), "거절고객");
    await user.type(phone, "010-9999-0000");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    await waitFor(() => expect(phone.getAttribute("aria-invalid")).toBe("true"));
    expect(within(dialog).getByLabelText<HTMLInputElement>("이름").value).toBe("거절고객");
    await user.clear(phone);
    await user.type(phone, "010-8888-0000");
    expect(phone.getAttribute("aria-invalid")).not.toBe("true");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await screen.findByRole("dialog", { name: "저장했습니다" })).toBeTruthy();
    expect(sent.map((item) => item.body)).toEqual([
      { name: "거절고객", phone: "010-9999-0000" },
      { name: "거절고객", phone: "010-8888-0000" },
    ]);
    expect(new Set(sent.map((item) => item.key)).size).toBe(2);
    expect(customersNamed("거절고객").map((item) => item.phone)).toEqual(["010-8888-0000"]);
  });

  it("신규 고객 등록이 닫혀 있으면 코드 대신 안내를 보인다", async () => {
    server.use(http.post(CUSTOMERS_URL, () => errorResponse(403, "FEATURE_NOT_OPEN", "닫힘")));
    const { user, dialog } = await openDialog();
    await user.type(within(dialog).getByLabelText("이름"), "닫힘고객");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).not.toContain("FEATURE_NOT_OPEN");
    expect(within(dialog).queryByRole("button", { name: "저장 결과 확인" })).toBeNull();
  });
});

describe("저장할 대상을 바꾼 뒤 남은 입력", () => {
  const value = (label: string | RegExp) => screen.getByLabelText<HTMLInputElement>(label).value;

  async function fillBoth() {
    const { user, dialog } = await openDialog();
    await user.type(within(dialog).getByLabelText("이름"), "적던고객");
    await user.type(within(dialog).getByLabelText("연락처"), "010-7777-0000");
    await user.type(within(dialog).getByLabelText("업무 메모"), "전세 문의");
    await user.click(within(dialog).getByRole("radio", { name: "매물" }));
    await user.type(within(dialog).getByLabelText(/매물명/), "먼저 저장할 매물");
    await user.type(within(dialog).getByLabelText("업무 메모"), "집주인 전화");
    return user;
  }

  it("매물을 저장해도 적던 고객 정보는 남아 이어서 저장할 수 있다", async () => {
    const sent = recordBodies("POST", CUSTOMERS_URL);
    const user = await fillBoth();
    await user.click(saveButton());
    const result = await screen.findByRole("dialog", { name: "저장했습니다" });
    await user.click(within(result).getByRole("button", { name: "하나 더 저장" }));
    expect(value(/매물명/)).toBe("");
    expect(value("업무 메모")).toBe("");
    await user.click(screen.getByRole("radio", { name: "고객" }));
    expect(value("이름")).toBe("적던고객");
    expect(value("연락처")).toBe("010-7777-0000");
    expect(value("업무 메모")).toBe("전세 문의");
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    await user.click(saveButton());
    await screen.findByRole("dialog", { name: "저장했습니다" });
    expect(sent.map((item) => item.body)).toEqual([
      { name: "적던고객", phone: "010-7777-0000", memo: "전세 문의" },
    ]);
  });

  it("고객을 저장하고 창을 닫아도 적던 매물 정보는 남고, 결과 화면에서 알린다", async () => {
    const user = await fillBoth();
    await user.click(screen.getByRole("radio", { name: "고객" }));
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    await user.click(saveButton());
    const result = await screen.findByRole("dialog", { name: "저장했습니다" });
    expect(within(result).getByText(/적던 매물 정보는 지우지 않았습니다/)).toBeTruthy();
    await user.click(within(result).getByRole("button", { name: "닫기" }));
    await user.click(await screen.findByRole("button", { name: "빠른 저장" }));
    expect(value("이름")).toBe("");
    expect(value("연락처")).toBe("");
    await user.click(screen.getByRole("radio", { name: "매물" }));
    expect(value(/매물명/)).toBe("먼저 저장할 매물");
    expect(value("업무 메모")).toBe("집주인 전화");
  });

  it("결과를 모르는 매물을 두고 새로 입력해도 적던 고객 정보는 남는다", async () => {
    server.use(http.post("/api/quick-records/properties", () => HttpResponse.error()));
    const user = await fillBoth();
    await user.click(saveButton());
    await user.click(await screen.findByRole("button", { name: "새로 입력" }));
    expect(value(/매물명/)).toBe("");
    await user.click(screen.getByRole("radio", { name: "고객" }));
    expect(value("이름")).toBe("적던고객");
  });

  it("다른 입력이 없으면 남았다고 알리지 않는다", async () => {
    const { user, dialog } = await openDialog();
    await user.type(within(dialog).getByLabelText("이름"), "혼자고객");
    await user.click(saveButton());
    const result = await screen.findByRole("dialog", { name: "저장했습니다" });
    expect(within(result).queryByText(/지우지 않았습니다/)).toBeNull();
  });
});

describe("같은 연락처 고객과 문의", () => {
  const hasMoreCases: Array<[boolean | undefined, RegExp | null]> = [
    [true, /고객이 더 있습니다/],
    [undefined, /일부만 보일 수 있습니다/],
    [false, null],
  ];
  it.each(hasMoreCases)("더 있는지(%s)에 맞춰 안내한다", async (samePhoneHasMore, notice) => {
    server.use(
      http.post(CUSTOMERS_URL, () =>
        HttpResponse.json(
          {
            customerId: 1,
            name: "새 고객",
            phone: "010-1234-5678",
            samePhoneCustomers: [{ customerId: 301, name: "김수요" }],
            samePhoneHasMore,
          },
          { status: 201 },
        ),
      ),
    );
    const { user, dialog } = await openDialog();
    await user.type(within(dialog).getByLabelText("연락처"), "01012345678");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    const region = await screen.findByRole("region", { name: "같은 연락처의 기존 고객" });
    if (notice) expect(within(region).getByText(notice)).toBeTruthy();
    else expect(region.textContent).not.toMatch(/더 있습니다|일부만/);
  });

  it.each([true, false])("문의 기능이 %s여도 문의를 만들지 않고 고객만 저장한다", async (isOn) => {
    setMockWorkFeatures({ quickRecords: true, inquiryStatus: isOn });
    const paths: string[] = [];
    server.events.on("request:start", ({ request }) => {
      if (request.method !== "GET") paths.push(new URL(request.url).pathname);
    });
    const { user, dialog } = await openDialog();
    expect(within(dialog).queryByLabelText(/문의/)).toBeNull();
    await user.type(within(dialog).getByLabelText("이름"), "문의없는고객");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    await screen.findByRole("dialog", { name: "저장했습니다" });
    server.events.removeAllListeners();
    expect(paths).toEqual([CUSTOMERS_URL]);
  });
});

describe("고객 수집 안내 기본값", () => {
  it("직원에게는 대표에게 설정을 요청하라고 안내하고 저장을 막는다", async () => {
    resetMockQuickRecords();
    const { dialog } = await openDialog({ role: "AGENT" });
    expect(await within(dialog).findByText(/대표에게 설정을 요청해 주세요/)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "기본값 정하기" })).toBeNull();
    expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "저장" }).disabled).toBe(
      true,
    );
  });

  it("대표는 빈 칸에서 직접 정하고 적던 고객을 이어서 저장한다", async () => {
    resetMockQuickRecords();
    const { user, dialog } = await openDialog({ role: "OWNER" });
    await user.type(within(dialog).getByLabelText("이름"), "이어서저장");
    await user.click(await within(dialog).findByRole("button", { name: "기본값 정하기" }));
    const form = await screen.findByRole("dialog", { name: "고객 수집 안내 기본값" });
    const field = (label: RegExp) => within(form).getByLabelText<HTMLInputElement>(label);
    expect(field(/수집 경로/).value).toBe("");
    expect(field(/수집 목적/).value).toBe("");
    expect(field(/처리 근거/).value).toBe("");
    expect(field(/보유 기한/).value).toBe("");
    await user.click(within(form).getByRole("button", { name: "기본값 저장" }));
    expect(within(form).getByText("보유 기한을 1~120개월로 입력해 주세요.")).toBeTruthy();
    expect(getMockQuickRecords().defaults.configured).toBe(false);

    await user.type(field(/수집 경로/), "전화 문의");
    await user.type(field(/수집 목적/), "매물 상담");
    await user.selectOptions(field(/처리 근거/), "CONTRACT_PERFORMANCE");
    await user.type(field(/보유 기한/), "12");
    await user.click(within(form).getByRole("button", { name: "기본값 저장" }));

    const back = await screen.findByRole("dialog", { name: "빠른 저장" });
    expect(within(back).getByLabelText<HTMLInputElement>("이름").value).toBe("이어서저장");
    await user.click(within(back).getByRole("button", { name: "저장" }));
    expect(await screen.findByRole("dialog", { name: "저장했습니다" })).toBeTruthy();
  });

  describe.each([
    ["수집 경로", { dataSource: null }],
    ["수집 목적", { dataPurpose: null }],
    ["처리 근거", { processingBasis: null }],
    ["고를 수 있는 처리 근거", { processingBasis: "UNSPECIFIED" }],
    ["보유 기한", { retentionMonths: null }],
    ["정할 수 있는 범위의 보유 기한", { retentionMonths: 121 }],
  ])("정했다는 응답에 %s 값이 없으면", (_, missing) => {
    beforeEach(() => {
      setMockQuickRecords({ defaults: { ...MOCK_CUSTOMER_DEFAULTS, ...missing } });
    });

    it.each([
      ["OWNER" as const, /먼저 정해야 합니다/],
      ["AGENT" as const, /대표에게 설정을 요청해 주세요/],
    ])("%s의 빠른 저장을 막고 정하지 않은 것으로 안내한다", async (role, notice) => {
      const { dialog } = await openDialog({ role });
      expect(await within(dialog).findByText(notice)).toBeTruthy();
      expect(within(dialog).queryByText(/보유 기한/)).toBeNull();
      expect(within(dialog).queryAllByRole("button", { name: "기본값 정하기" })).toHaveLength(
        role === "OWNER" ? 1 : 0,
      );
      expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "저장" }).disabled).toBe(
        true,
      );
    });

    it.each([
      ["OWNER" as const, /아직 정하지 않았습니다/],
      ["AGENT" as const, /대표에게 설정을 요청해 주세요/],
    ])("%s의 정리할 기록 화면도 정하지 않은 것으로 안내한다", async (role, notice) => {
      renderOffice(<PendingRecordsScreen />, { role });
      expect(await screen.findByText(notice)).toBeTruthy();
      expect(screen.queryByText(/보유 기한/)).toBeNull();
      expect(screen.queryByRole("button", { name: "기본값 고치기" })).toBeNull();
      expect(screen.queryAllByRole("button", { name: "기본값 정하기" })).toHaveLength(
        role === "OWNER" ? 1 : 0,
      );
    });
  });

  it("기본값을 확인하는 동안에는 고객을 저장하지 않고, 확인되면 저장한다", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(DEFAULTS_URL, async () => {
        await held;
        return undefined;
      }),
    );
    const sent = recordBodies("POST", CUSTOMERS_URL);
    const { user, dialog } = await openDialog({ role: "AGENT" }, false);
    await user.type(within(dialog).getByLabelText("이름"), "기다린고객{Enter}");
    expect(saveButton().disabled).toBe(true);
    expect(within(dialog).getByText(CHECKING_DEFAULTS)).toBeTruthy();
    expect(sent).toEqual([]);
    release();
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    await user.click(saveButton());
    await screen.findByRole("dialog", { name: "저장했습니다" });
    expect(sent.map((item) => item.body)).toEqual([{ name: "기다린고객" }]);
  });

  it("기본값을 불러오지 못하면 고객 저장을 막고, 다시 불러오면 적던 내용으로 저장한다", async () => {
    let fails = true;
    server.use(http.get(DEFAULTS_URL, () => (fails ? mockErrors.server() : undefined)));
    const sent = recordBodies("POST", CUSTOMERS_URL);
    const { user, dialog } = await openDialog();
    await user.type(within(dialog).getByLabelText("이름"), "다시부른고객{Enter}");
    expect(saveButton().disabled).toBe(true);
    expect(within(dialog).getByText(/기본값을 불러오지 못해/)).toBeTruthy();
    expect(within(dialog).queryByText(/먼저 정해야|대표에게 설정을 요청/)).toBeNull();
    expect(sent).toEqual([]);

    await user.click(within(dialog).getByRole("button", { name: "다시 불러오기" }));
    expect(document.activeElement).toBe(within(dialog).getByLabelText("이름"));
    expect(await within(dialog).findByText(/기본값을 불러오지 못해/)).toBeTruthy();
    fails = false;
    await user.click(within(dialog).getByRole("button", { name: "다시 불러오기" }));
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    await user.click(saveButton());
    await screen.findByRole("dialog", { name: "저장했습니다" });
    expect(sent.map((item) => item.body)).toEqual([{ name: "다시부른고객" }]);
  });

  it("전에 확인한 값이 있어도 창을 다시 열 때 확인하지 못하면 고객을 저장하지 않는다", async () => {
    let fails = false;
    server.use(http.get(DEFAULTS_URL, () => (fails ? mockErrors.server() : undefined)));
    const { user, dialog } = await openDialog();
    expect(within(dialog).getByText(/수집 경로 전화 문의/)).toBeTruthy();
    fails = true;
    await user.click(within(dialog).getByRole("button", { name: "닫기" }));
    await user.click(await screen.findByRole("button", { name: "빠른 저장" }));
    expect(await screen.findByText(/기본값을 불러오지 못해/)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    expect(screen.queryByText(/수집 경로 전화 문의/)).toBeNull();
  });

  it.each<[string, () => void]>([
    ["확인하는 중이어도", () => server.use(http.get(DEFAULTS_URL, () => new Promise(() => {})))],
    ["불러오지 못해도", () => server.use(http.get(DEFAULTS_URL, () => mockErrors.server()))],
    ["정하지 않았어도", () => resetMockQuickRecords()],
  ])("고객 기본값을 %s 매물은 저장한다", async (_, prepare) => {
    prepare();
    const sent = recordBodies("POST", "/api/quick-records/properties");
    const { user, dialog } = await openDialog({ role: "AGENT" }, false);
    await user.click(within(dialog).getByRole("radio", { name: "매물" }));
    await user.type(within(dialog).getByLabelText(/매물명/), "막히지 않는 매물");
    expect(within(dialog).queryByText(/기본값/)).toBeNull();
    await user.click(saveButton());
    await screen.findByRole("dialog", { name: "저장했습니다" });
    expect(sent.map((item) => item.body)).toEqual([{ name: "막히지 않는 매물" }]);
  });

  describe("기본값을 저장한 응답이 끊기면", () => {
    const mine = { ...MOCK_CUSTOMER_DEFAULTS, dataPurpose: "내가 정한 목적" };
    const field = (form: HTMLElement, label: RegExp) =>
      within(form).getByLabelText<HTMLInputElement>(label);

    /** 수집 목적을 고쳐 저장하지만 응답을 잃는다. 서버에는 stored가 남는다. */
    async function loseResponse(stored: typeof MOCK_CUSTOMER_DEFAULTS) {
      server.use(
        http.put(
          DEFAULTS_URL,
          () => {
            setMockQuickRecords({ defaults: stored });
            return HttpResponse.error();
          },
          { once: true },
        ),
      );
      const sent = recordBodies("PUT", DEFAULTS_URL);
      const user = userEvent.setup();
      renderOffice(<PendingRecordsScreen />, { role: "OWNER" });
      await user.click(await screen.findByRole("button", { name: "기본값 고치기" }));
      const form = await screen.findByRole("dialog", { name: "고객 수집 안내 기본값" });
      await user.clear(field(form, /수집 목적/));
      await user.type(field(form, /수집 목적/), "내가 정한 목적");
      await user.click(within(form).getByRole("button", { name: "기본값 저장" }));
      await user.click(await within(form).findByRole("button", { name: "저장된 값 확인" }));
      return { user, form, sent };
    }
    const changedByOther = {
      ...MOCK_CUSTOMER_DEFAULTS,
      dataPurpose: "다른 사람이 정한 목적",
      retentionMonths: 24,
      version: 2,
    };

    it("그 사이 바뀐 값을 보여 주고 다른 점을 알리며, 그대로 저장해도 바뀐 값을 덮지 않는다", async () => {
      const { user, form, sent } = await loseResponse(changedByOther);
      await waitFor(() => expect(field(form, /수집 목적/).value).toBe("다른 사람이 정한 목적"));
      expect(field(form, /보유 기한/).value).toBe("24");
      const review = within(form).getByRole("region", { name: "저장된 값과 다른 내 입력" });
      expect(review.textContent).toContain("내가 정한 목적");
      expect(review.textContent).toContain("12개월");
      expect(review.textContent).not.toContain("수집 경로");
      expect(sent).toHaveLength(1);
      await expectNoAxeViolations(form);

      await user.click(within(form).getByRole("button", { name: "기본값 저장" }));
      expect(await screen.findByText(/기본값을 저장했습니다/)).toBeTruthy();
      expect(sent[1]).toMatchObject({
        body: { dataPurpose: "다른 사람이 정한 목적", retentionMonths: 24 },
        version: "2",
      });
    });

    it("내 입력을 다시 넣겠다고 고른 뒤에만 바뀐 값을 내 값으로 저장한다", async () => {
      const { user, form, sent } = await loseResponse(changedByOther);
      await user.click(await within(form).findByRole("button", { name: "내 입력 다시 넣기" }));
      expect(field(form, /수집 목적/).value).toBe("내가 정한 목적");
      expect(field(form, /보유 기한/).value).toBe("12");
      expect(sent).toHaveLength(1);
      await user.click(within(form).getByRole("button", { name: "기본값 저장" }));
      expect(await screen.findByText(/기본값을 저장했습니다/)).toBeTruthy();
      expect(sent[1]).toMatchObject({
        body: { dataPurpose: "내가 정한 목적", retentionMonths: 12 },
        version: "2",
      });
    });

    it("다시 조회한 값이 보낸 값과 같으면 저장된 것으로 보고 다시 보내지 않는다", async () => {
      const { sent } = await loseResponse({ ...mine, version: 2 });
      expect(await screen.findByText(/기본값을 저장했습니다/)).toBeTruthy();
      expect(sent).toHaveLength(1);
    });

    it("아무것도 바뀌지 않았으면 입력을 그대로 두고 같은 버전으로 다시 저장한다", async () => {
      const { user, form, sent } = await loseResponse(MOCK_CUSTOMER_DEFAULTS);
      expect(await within(form).findByText(/아직 저장되지 않았습니다/)).toBeTruthy();
      expect(field(form, /수집 목적/).value).toBe("내가 정한 목적");
      await user.click(within(form).getByRole("button", { name: "기본값 저장" }));
      expect(await screen.findByText(/기본값을 저장했습니다/)).toBeTruthy();
      expect(sent.map((item) => item.version)).toEqual(["1", "1"]);
      expect(getMockQuickRecords().defaults).toMatchObject({ dataPurpose: "내가 정한 목적" });
    });
  });

  it("기본값 저장 결과를 확인하지 않고 돌아오면 기본값을 다시 확인한 뒤 고객을 저장하게 한다", async () => {
    setMockQuickRecords({ defaults: { ...MOCK_CUSTOMER_DEFAULTS, dataPurpose: null } });
    const { user, dialog } = await openDialog({ role: "OWNER" });
    await user.click(await within(dialog).findByRole("button", { name: "기본값 정하기" }));
    const form = await screen.findByRole("dialog", { name: "고객 수집 안내 기본값" });
    server.use(
      http.put(DEFAULTS_URL, () => {
        setMockQuickRecords({ defaults: { ...MOCK_CUSTOMER_DEFAULTS, version: 2 } });
        return HttpResponse.error();
      }),
    );
    await user.type(within(form).getByLabelText(/수집 목적/), "매물 상담");
    await user.click(within(form).getByRole("button", { name: "기본값 저장" }));
    await within(form).findByRole("button", { name: "저장된 값 확인" });
    await user.click(within(form).getByRole("button", { name: "취소" }));
    expect(await screen.findByText(/수집 목적 매물 상담/)).toBeTruthy();
    await waitFor(() => expect(saveButton().disabled).toBe(false));
  });

  it("비어 있던 값만 채우면 지금 버전으로 저장하고 정한 값을 보인다", async () => {
    setMockQuickRecords({ defaults: { ...MOCK_CUSTOMER_DEFAULTS, dataPurpose: null } });
    const user = userEvent.setup();
    renderOffice(<PendingRecordsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "기본값 정하기" }));
    const form = await screen.findByRole("dialog", { name: "고객 수집 안내 기본값" });
    expect(within(form).getByLabelText<HTMLInputElement>(/수집 경로/).value).toBe("전화 문의");
    await user.type(within(form).getByLabelText(/수집 목적/), "매물 상담");
    await user.click(within(form).getByRole("button", { name: "기본값 저장" }));
    expect(await screen.findByRole("button", { name: "기본값 고치기" })).toBeTruthy();
    expect(getMockQuickRecords().defaults).toMatchObject({ dataPurpose: "매물 상담", version: 2 });
  });

  it("다른 사람이 먼저 고쳤으면 최신 값을 불러온 뒤 새 버전으로 저장한다", async () => {
    const user = userEvent.setup();
    renderOffice(<PendingRecordsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "기본값 고치기" }));
    const form = await screen.findByRole("dialog", { name: "고객 수집 안내 기본값" });
    setMockQuickRecords({
      defaults: { ...MOCK_CUSTOMER_DEFAULTS, dataPurpose: "다른 목적", version: 2 },
    });
    await user.click(within(form).getByRole("button", { name: "기본값 저장" }));
    await user.click(await within(form).findByRole("button", { name: "저장된 값 확인" }));
    await waitFor(() =>
      expect(within(form).getByLabelText<HTMLInputElement>(/수집 목적/).value).toBe("다른 목적"),
    );
    await user.click(within(form).getByRole("button", { name: "기본값 저장" }));
    expect(await screen.findByText(/기본값을 저장했습니다/)).toBeTruthy();
    expect(getMockQuickRecords().defaults.version).toBe(3);
  });
});

describe("매물 빠른 저장", () => {
  it("분류 없는 저장이 꺼져 있으면 카테고리를 꼭 고르게 하고, 고르면 저장한다", async () => {
    setMockWorkFeatures({ quickRecords: true, unclassifiedProperty: false });
    const { user, dialog } = await openDialog();
    await user.click(within(dialog).getByRole("radio", { name: "매물" }));
    await user.type(within(dialog).getByLabelText(/매물명/), "분류한 매물");
    const category = within(dialog).getByLabelText<HTMLSelectElement>(/카테고리/);
    await waitFor(() => expect(category.options.length).toBeGreaterThan(2));
    expect(within(dialog).queryByRole("option", { name: "나중에 고르기" })).toBeNull();
    const before = getMockPropertyState().properties.length;
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(category.getAttribute("aria-invalid")).toBe("true");
    expect(getMockPropertyState().properties).toHaveLength(before);

    await user.selectOptions(category, "주차장");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    const result = await screen.findByRole("dialog", { name: "저장했습니다" });
    expect(within(result).getByText("매물을 임시저장했습니다.")).toBeTruthy();
    expect(getMockPropertyState().properties[0]?.categoryName).toBe("주차장");
  });

  it("창을 연 뒤 분류 없는 저장이 닫히면 서버의 거절을 카테고리 칸에 보인다", async () => {
    const { user, dialog } = await openDialog();
    await user.click(within(dialog).getByRole("radio", { name: "매물" }));
    await user.type(within(dialog).getByLabelText(/매물명/), "닫힌 매물");
    setMockWorkFeatures({ quickRecords: true, unclassifiedProperty: false });
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    await waitFor(() =>
      expect(
        within(dialog)
          .getByLabelText(/카테고리/)
          .getAttribute("aria-invalid"),
      ).toBe("true"),
    );
  });

  it("매물명만으로 미분류 임시저장하고 카테고리를 지정하도록 안내한다", async () => {
    const { user, dialog } = await openDialog();
    await user.click(within(dialog).getByRole("radio", { name: "매물" }));
    await user.type(within(dialog).getByLabelText(/매물명/), "역삼 투룸");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    const result = await screen.findByRole("dialog", { name: "저장했습니다" });
    expect(within(result).getByText(/미분류 매물로 임시저장했습니다/)).toBeTruthy();
    const created = getMockPropertyState().properties[0];
    expect(created?.name).toBe("역삼 투룸");
    expect(
      within(result)
        .getByRole("link", { name: "카테고리와 나머지 정보 입력하기" })
        .getAttribute("href"),
    ).toBe(`/properties/${created?.propertyId}/edit`);
  });
});

describe("정리할 기록", () => {
  it("내 기록과 사무소 기록을 나눠 보고 부족한 항목과 원래 기록 링크를 보인다", async () => {
    setMockQuickRecords({
      records: [
        buildMockQuickRecord({ quickRecordId: 1, targetId: 301 }),
        buildMockQuickRecord({
          quickRecordId: 2,
          targetType: "PROPERTY",
          targetId: 77,
          name: "역삼 투룸",
          missing: ["CATEGORY", "ADDRESS", "NEW_CODE"],
          mine: false,
        }),
      ],
    });
    const user = userEvent.setup();
    const { container } = renderOffice(<PendingRecordsScreen />, { role: "OWNER" });
    const link = await screen.findByRole("link", { name: "이름 미확인" });
    expect(link.getAttribute("href")).toBe("/customers/301");
    expect(screen.getByText("이름 없음")).toBeTruthy();
    expect(screen.queryByText("역삼 투룸")).toBeNull();
    await user.click(screen.getByRole("button", { name: "사무소 기록" }));
    expect((await screen.findByRole("link", { name: "역삼 투룸" })).getAttribute("href")).toBe(
      "/properties/77",
    );
    expect(
      screen.getByRole("link", { name: "역삼 투룸 카테고리 지정하기" }).getAttribute("href"),
    ).toBe("/properties/77/edit");
    expect(screen.queryByText("NEW_CODE")).toBeNull();
    await expectNoAxeViolations(container);
  });

  it("부족한 항목이 있으면 한 번 확인하고 정리 끝으로 뺀다", async () => {
    setMockQuickRecords({ records: [buildMockQuickRecord({ quickRecordId: 1 })] });
    const user = userEvent.setup();
    renderOffice(<PendingRecordsScreen />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "이름 미확인 정리 끝" }));
    const confirm = await screen.findByRole("dialog", { name: "정리 끝으로 표시할까요?" });
    await user.click(within(confirm).getByRole("button", { name: "정리 끝" }));
    expect(await screen.findByText("보여 줄 기록이 없습니다")).toBeTruthy();
    expect(getMockQuickRecords().records).toEqual([]);
  });

  it("정리 끝의 응답이 끊기면 실패로 단정하지 않고 목록을 다시 불러온다", async () => {
    setMockQuickRecords({ records: [buildMockQuickRecord({ quickRecordId: 1, missing: [] })] });
    server.use(
      http.post("/api/quick-records/:id/complete", () => {
        setMockQuickRecords({ records: [] });
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<PendingRecordsScreen />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "이름 미확인 정리 끝" }));
    expect(await screen.findByText(/처리 결과를 확인하지 못해/)).toBeTruthy();
    expect(await screen.findByText("보여 줄 기록이 없습니다")).toBeTruthy();
  });

  it("25건이 넘으면 이어서 불러온다", async () => {
    setMockQuickRecords({
      records: Array.from({ length: 26 }, (_, index) =>
        buildMockQuickRecord({ quickRecordId: index + 1, name: `기록 ${index + 1}` }),
      ),
    });
    const user = userEvent.setup();
    renderOffice(<PendingRecordsScreen />, { role: "AGENT" });
    await screen.findByRole("link", { name: "기록 26" });
    expect(screen.queryByRole("link", { name: "기록 1" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "더 보기" }));
    expect(await screen.findByRole("link", { name: "기록 1" })).toBeTruthy();
  });

  it("홈 링크는 기능이 있는 서버에서만 보인다", async () => {
    renderOffice(<QuickRecordsLink />, { role: "AGENT" });
    expect(
      (await screen.findByRole("link", { name: /정리할 기록 보기/ })).getAttribute("href"),
    ).toBe("/quick-records");
  });
});

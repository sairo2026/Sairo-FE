// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { MOCK_ACTIVE_CONTEXT, resetMockAuthState, setMockAuthContext } from "@/mocks/handlers/auth";
import {
  buildMockCustomer,
  getMockCustomerState,
  resetMockCustomerState,
  setMockCustomerState,
} from "@/mocks/handlers/customer";
import {
  resetMockSubprocessing,
  setMockSubprocessing,
} from "@/mocks/handlers/subprocessing-consent";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { ToastProvider } from "@/shared/components/ui/toast";
import { OfficeAccessProvider } from "@/shared/session/office-access-context";
import { accessContext, renderOffice } from "@/shared/testing/office-render";
import { CustomerCreateScreen, CustomerEditScreen } from "./customer-form-screen";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => "/customers/new",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockCustomerState();
  resetMockSubprocessing();
  resetMockAuthState();
  navigation.push.mockClear();
});

afterAll(() => stopServer());

type User = ReturnType<typeof userEvent.setup>;

async function fillRequired(user: User, name = "신규고객") {
  await screen.findByRole("option", { name: "이중개" });
  await user.type(screen.getByLabelText(/^이름/), name);
  await user.selectOptions(await screen.findByLabelText(/담당자/), "2");
  await user.type(screen.getByLabelText(/수집 경로/), "전화 문의");
  await user.selectOptions(screen.getByLabelText(/처리 근거/), "CONSENT");
  await user.type(screen.getByLabelText(/수집 목적/), "매물 상담");
  await user.type(screen.getByLabelText(/보유 기한/), "2029-11-10");
}

describe("고객 등록", () => {
  it("필수 재위탁 동의가 없으면 대표에게 적기 전에 동의 화면을 알려 준다", async () => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });
    setMockSubprocessing({ enabled: true, restrictionActive: true });
    renderOffice(<CustomerCreateScreen />, { role: "OWNER" });
    expect(await screen.findByText(/고객 정보를 적기 전에 동의 여부를 먼저/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "동의 화면으로" }).getAttribute("href")).toBe(
      "/privacy/subprocessing",
    );
  });

  it("적던 내용이 있으면 동의 화면으로 옮기기 전에 확인하고, 머무르면 내용을 그대로 둔다", async () => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });
    setMockSubprocessing({ enabled: true, restrictionActive: true });
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "OWNER" });
    await screen.findByRole("link", { name: "동의 화면으로" });
    await user.type(screen.getByLabelText(/^이름/), "적던고객");
    expect(screen.queryByRole("link", { name: "동의 화면으로" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "동의 화면으로" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("적던 내용은 아직 저장되지 않았습니다");
    await user.click(within(dialog).getByRole("button", { name: "계속 적기" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByLabelText<HTMLInputElement>(/^이름/).value).toBe("적던고객");
    expect(navigation.push).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "동의 화면으로" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "동의 화면으로" }),
    );
    expect(navigation.push).toHaveBeenCalledWith("/privacy/subprocessing");
  });

  it("재위탁 동의 상태를 확인하지 못하면 안내를 보이지 않고 등록은 막지 않는다", async () => {
    let reads = 0;
    server.use(
      http.get("/api/offices/current/subprocessing-consent", () => {
        reads += 1;
        return mockErrors.forbidden();
      }),
    );
    renderOffice(<CustomerCreateScreen />, { role: "OWNER" });
    await waitFor(() => expect(reads).toBe(1));
    await screen.findByRole("option", { name: "이중개" });
    expect(screen.queryByText(/고객 정보를 적기 전에/)).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "등록" }).disabled).toBe(false);
  });

  it("필수 재위탁 동의가 없으면 직원에게는 대표가 동의해야 한다고만 알린다", async () => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "AGENT" });
    setMockSubprocessing({ enabled: true, restrictionActive: true });
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    expect(await screen.findByText("대표가 동의해야 합니다")).not.toBeNull();
    expect(screen.queryByRole("link", { name: "동의 화면으로" })).toBeNull();
  });

  it.each([
    ["서버가 저장을 막지 않으면", { enabled: true, restrictionActive: false }],
    ["기능이 꺼져 있으면", { enabled: false, restrictionActive: true }],
    [
      "동의 기준 문서가 아직 게시되지 않았으면",
      { enabled: true, open: false, restrictionActive: true },
    ],
  ])("%s 재위탁 동의 안내를 보이지 않는다", async (_when, consent) => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });
    setMockSubprocessing(consent);
    let reads = 0;
    server.events.on("response:mocked", ({ request }) => {
      if (new URL(request.url).pathname.endsWith("/subprocessing-consent")) reads += 1;
    });
    renderOffice(<CustomerCreateScreen />, { role: "OWNER" });
    await waitFor(() => expect(reads).toBe(1));
    await screen.findByRole("option", { name: "이중개" });
    expect(screen.queryByText(/고객 정보를 적기 전에/)).toBeNull();
    server.events.removeAllListeners();
  });

  it("수집 목적과 처리 근거와 민감정보 금지 안내를 보여준다", async () => {
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    expect(
      screen.getByText(/주민등록번호와 전체 금융계좌번호는 입력할 수 없습니다/),
    ).not.toBeNull();
    expect(
      screen.getByText(
        /선택지는 동의, 계약 이행, 법령상 의무, 정당한 이익, 그 밖의 법령 근거입니다/,
      ),
    ).not.toBeNull();
    expect(screen.getByText(/이 고객 정보를 얼마 동안 보관할지 선택해 주세요/)).not.toBeNull();
    expect(
      screen.getByText(
        /업무 메모에 건강, 종교, 정치 성향 같은 민감한 정보와 전체 계좌번호를 입력하지 말아 주세요/,
      ),
    ).not.toBeNull();
    expect(
      screen.getByText(
        "고객 정보를 등록하면 그 고객에게 수집 사실, 이용 목적, 보관 기간을 알릴 책임은 사무소에 있습니다.",
      ),
    ).not.toBeNull();
    expect(screen.getByLabelText(/수집 경로/)).not.toBeNull();
  });

  it("필수 항목이 비어 있으면 저장하지 않고 항목별 오류를 보여준다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await user.click(screen.getByRole("button", { name: "등록" }));
    expect(await screen.findByText("이름을 입력해 주세요.")).not.toBeNull();
    const alerts = screen.getAllByRole("alert").map((item) => item.textContent);
    expect(alerts).toContain("담당자를 선택해 주세요.");
    expect(alerts).toContain("처리 근거를 선택해 주세요.");
    expect(getMockCustomerState().customers).toHaveLength(3);
  });

  it("법인을 고르면 법인명 입력으로 바뀐다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await user.click(screen.getByRole("radio", { name: "법인" }));
    expect(screen.getByLabelText(/^법인명/)).not.toBeNull();
  });

  it("주민등록번호 형태를 입력하면 저장 전에 막는다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await fillRequired(user, "홍길동");
    await user.type(screen.getByLabelText("업무 메모"), "900101-1234567");
    await user.click(screen.getByRole("button", { name: "등록" }));
    expect(
      await screen.findByText(/주민등록번호나 전체 금융계좌번호는 입력할 수 없습니다. 해당 내용을/),
    ).not.toBeNull();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("서버가 민감정보를 감지하면 안내 문구를 보여준다", async () => {
    server.use(
      http.post("/api/customers", () =>
        Response.json(
          { code: "SENSITIVE_DATA_DETECTED", message: "감지", traceId: "t" },
          { status: 400 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "등록" }));
    expect(
      await screen.findByText(/금융계좌번호는 입력할 수 없습니다. 해당 내용을 지워 주세요/),
    ).not.toBeNull();
  });

  it("서버의 필드 오류를 해당 입력에 보여준다", async () => {
    server.use(
      http.post("/api/customers", () =>
        mockErrors.validation([
          { field: "email", code: "INVALID_FORMAT", message: "서버: 이미 쓰는 이메일입니다." },
        ]),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "등록" }));
    expect(
      await screen.findByText("형식이 올바르지 않습니다. 입력한 내용을 확인해 주세요."),
    ).not.toBeNull();
    expect(screen.queryByText(/서버:/)).toBeNull();
  });

  it("이름과 연락처가 겹치지 않으면 바로 등록하고 상세로 이동한다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await fillRequired(user);
    await user.type(screen.getByLabelText("연락처"), "01099998888");
    await user.click(screen.getByRole("button", { name: "등록" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
    const created = getMockCustomerState().customers[0];
    expect(created?.name).toBe("신규고객");
    expect(created?.phone).toBe("010-9999-8888");
    expect(navigation.push).toHaveBeenCalledWith(`/customers/${created?.customerId}`);
  });

  it("입력 중에는 떠나기 전에 확인을 요구하고 저장에 성공한 뒤에는 요구하지 않는다", async () => {
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    expect(leave()).toBe(false);
    await fillRequired(user);
    await user.type(screen.getByLabelText("연락처"), "01099998888");
    expect(leave()).toBe(true);
    await user.click(screen.getByRole("button", { name: "등록" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
    expect(leave()).toBe(false);
  });

  it("중복 후보 확인과 등록이 진행 중이면 다음 제출을 무시한다", async () => {
    const user = userEvent.setup();
    const check = vi.fn(() => HttpResponse.json({ items: [] }));
    const create = vi.fn(() =>
      HttpResponse.json(
        {
          customerId: 503,
          officeId: 1,
          deletedAt: null,
          createdAt: "2026-12-03T00:00:00+09:00",
          updatedAt: "2026-12-03T00:00:00+09:00",
          version: 1,
          processingBasis: "CONSENT",
        },
        { status: 201 },
      ),
    );
    server.use(http.post("/api/customers/duplicate-candidates", check));
    server.use(http.post("/api/customers", create));
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await fillRequired(user);
    await user.type(screen.getByLabelText("연락처"), "01099998888");
    const form = screen.getByRole("button", { name: "등록" }).closest("form");
    if (!form) throw new Error("고객 등록 폼을 찾을 수 없습니다.");

    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/customers/503"));

    expect(check).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("중복 후보 확인과 저장에는 같은 입력을 사용한다", async () => {
    const user = userEvent.setup();
    const checkedNames: (string | null)[] = [];
    const releaseCheck = Promise.withResolvers<void>();
    server.use(
      http.post("/api/customers/duplicate-candidates", async ({ request }) => {
        expect(new URL(request.url).search).toBe("");
        const { name, phone } = (await request.json()) as { name: string; phone: string };
        checkedNames.push(name);
        expect(phone).toBe("010-9999-8888");
        await releaseCheck.promise;
        return HttpResponse.json({ items: [] });
      }),
    );
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await fillRequired(user, "확인할 고객");
    await user.type(screen.getByLabelText("연락처"), "01099998888");
    const name = screen.getByLabelText<HTMLInputElement>(/^이름/);

    await user.click(screen.getByRole("button", { name: "등록" }));
    try {
      await waitFor(() => expect(checkedNames).toEqual(["확인할 고객"]));
      expect(name.matches(":disabled")).toBe(true);
      await user.type(name, " 변경");
      expect(name.value).toBe("확인할 고객");
    } finally {
      releaseCheck.resolve();
    }

    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
    expect(getMockCustomerState().customers[0]?.name).toBe("확인할 고객");
  });

  it("사무소를 바꾸면 중복 확인을 중단하고 이전 입력으로 등록하지 않는다", async () => {
    const user = userEvent.setup();
    const queryClient = createQueryClient();
    const lookupStarted = Promise.withResolvers<AbortSignal>();
    const allowOldReply = Promise.withResolvers<void>();
    const create = vi.fn(() => HttpResponse.json({}, { status: 500 }));
    server.use(
      http.post("/api/customers/duplicate-candidates", async ({ request }) => {
        lookupStarted.resolve(request.signal);
        await allowOldReply.promise;
        return HttpResponse.json({ items: [] });
      }),
      http.post("/api/customers", create),
    );
    function officeForm(officeId: number) {
      return (
        <QueryClientProvider client={queryClient}>
          <OfficeAccessProvider
            value={{
              role: "AGENT",
              isReadOnly: false,
              context: accessContext({ officeId, accessCondition: "ACTIVE", role: "AGENT" }),
            }}
          >
            <ToastProvider>
              <CustomerCreateScreen />
            </ToastProvider>
          </OfficeAccessProvider>
        </QueryClientProvider>
      );
    }
    const view = render(officeForm(12));
    await fillRequired(user, "이전 사무소 시험 고객");
    await user.type(screen.getByLabelText("연락처"), "01099998888");
    await user.click(screen.getByRole("button", { name: "등록" }));
    const requestSignal = await lookupStarted.promise;
    try {
      view.rerender(officeForm(13));
      expect(requestSignal.aborted).toBe(true);
      expect(screen.getByLabelText<HTMLInputElement>(/^이름/).value).toBe("");
    } finally {
      await act(async () => allowOldReply.resolve());
    }
    expect(create).not.toHaveBeenCalled();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("등록 실패 뒤 같은 입력으로 다시 제출할 수 있다", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(
        "/api/customers",
        () =>
          HttpResponse.json(
            { code: "INTERNAL_ERROR", message: "오류", traceId: "t" },
            { status: 500 },
          ),
        { once: true },
      ),
    );
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await fillRequired(user);
    const button = screen.getByRole("button", { name: "등록" });

    await user.click(button);
    expect(
      await screen.findByText(
        "서버에서 요청을 처리하지 못했습니다. 원인은 아직 확인되지 않았으며, 저장하던 내용이 있었다면 저장되었는지 확인한 뒤 다시 시도해 주세요.",
      ),
    ).not.toBeNull();
    await user.click(button);

    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
    expect(getMockCustomerState().customers[0]?.name).toBe("신규고객");
  });

  it("같은 이름과 연락처가 있으면 자동으로 합치지 않고 기존 고객을 쓸지 묻는다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await fillRequired(user, "김수요");
    await user.type(screen.getByLabelText("연락처"), "01012345678");
    await user.click(screen.getByRole("button", { name: "등록" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/자동으로 합치지 않습니다/)).not.toBeNull();
    expect(within(dialog).getAllByRole("button", { name: "기존 고객 사용" })).toHaveLength(2);
    await user.click(
      within(dialog).getAllByRole("button", { name: "기존 고객 사용" })[0] as HTMLElement,
    );
    expect(navigation.push).toHaveBeenCalledWith("/customers/301");
    expect(getMockCustomerState().customers).toHaveLength(3);
  });

  it("새 고객으로 등록을 고르면 별도 고객을 만든다", async () => {
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await fillRequired(user, "김수요");
    await user.type(screen.getByLabelText("연락처"), "01012345678");
    await user.click(screen.getByRole("button", { name: "등록" }));
    const createNew = await screen.findByRole("button", { name: "새 고객으로 등록" });
    fireEvent.click(createNew);
    fireEvent.click(createNew);
    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
    expect(getMockCustomerState().customers).toHaveLength(4);
  });

  it("보관된 고객 후보에는 보관됨 표시를 단다", async () => {
    setMockCustomerState({
      customers: [
        buildMockCustomer({
          customerId: 500,
          name: "보관후보",
          phone: "010-5555-6666",
          deletedAt: "2026-11-01T09:00:00+09:00",
          status: "ARCHIVED",
        }),
      ],
    });
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await fillRequired(user, "보관후보");
    await user.type(screen.getByLabelText("연락처"), "01055556666");
    await user.click(screen.getByRole("button", { name: "등록" }));
    expect(await within(await screen.findByRole("dialog")).findByText("보관됨")).not.toBeNull();
  });

  it("읽기 전용 상태에서는 저장 버튼이 막힌다", async () => {
    renderOffice(<CustomerCreateScreen />, { role: "AGENT", isReadOnly: true });
    expect(screen.getByText(/읽기만 가능합니다/)).not.toBeNull();
    expect(screen.getByRole("button", { name: "등록" }).hasAttribute("disabled")).toBe(true);
  });
});

describe("고객 수정", () => {
  it("불러오는 동안 로딩을 보여주고 현재 값을 채운다", async () => {
    renderOffice(<CustomerEditScreen customerId={301} />, { role: "AGENT" });
    expect(screen.getByText("고객 정보를 불러오는 중입니다.")).not.toBeNull();
    expect(await screen.findByDisplayValue("010-1234-5678")).not.toBeNull();
    expect(screen.getByDisplayValue("방문상담")).not.toBeNull();
  });

  it("없는 고객이면 찾을 수 없음 화면을 보여준다", async () => {
    renderOffice(<CustomerEditScreen customerId={9999} />, { role: "AGENT" });
    expect(await screen.findByText("페이지를 찾을 수 없습니다")).not.toBeNull();
  });

  it("수정하면 버전을 함께 보내 저장하고 상세로 이동한다", async () => {
    let ifMatch: string | null = null;
    server.use(
      http.patch("/api/customers/301", async ({ request }) => {
        ifMatch = request.headers.get("If-Match");
        return Response.json(getMockCustomerState().customers[0]);
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerEditScreen customerId={301} />, { role: "AGENT" });
    const memo = await screen.findByLabelText("업무 메모");
    await user.type(memo, "새 메모");
    await user.click(screen.getByRole("button", { name: "저장" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/customers/301"));
    expect(ifMatch).toBe("1");
  });

  it.each(["+82-10-1234-5678", "01012345678", "0212345678"])(
    "이전한 고객의 연락처 %s는 다른 항목만 고쳐도 저장된다",
    async (phone) => {
      setMockCustomerState({
        customers: [buildMockCustomer({ customerId: 303, name: "이전고객", phone })],
      });
      let sentPhone: unknown = null;
      server.use(
        http.patch("/api/customers/303", async ({ request }) => {
          sentPhone = ((await request.json()) as { phone?: unknown }).phone;
          return Response.json(getMockCustomerState().customers[0]);
        }),
      );
      const user = userEvent.setup();
      renderOffice(<CustomerEditScreen customerId={303} />, { role: "AGENT" });
      await user.type(await screen.findByLabelText("업무 메모"), "메모");
      await user.click(screen.getByRole("button", { name: "저장" }));
      await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/customers/303"));
      expect(sentPhone).toBe(phone);
    },
  );

  it("다른 사용자가 먼저 고쳤으면 충돌을 알리고 최신 내용을 다시 불러온다", async () => {
    server.use(http.patch("/api/customers/301", () => mockErrors.versionConflict(3)));
    const user = userEvent.setup();
    renderOffice(<CustomerEditScreen customerId={301} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "저장" }));
    expect(await screen.findByText(/다른 사용자가 먼저 수정했습니다/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "최신 내용 불러오기" }));
    expect(await screen.findByDisplayValue("010-1234-5678")).not.toBeNull();
  });

  it("병합된 고객은 수정할 수 없다고 안내하고 남은 고객으로 보낸다", async () => {
    setMockCustomerState({
      customers: [
        buildMockCustomer({
          customerId: 302,
          name: "병합됨",
          status: "MERGED",
          mergedIntoCustomerId: 301,
        }),
      ],
    });
    renderOffice(<CustomerEditScreen customerId={302} />, { role: "AGENT" });
    expect(await screen.findByText(/병합된 고객은 수정할 수 없습니다/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "남은 고객으로 이동" }).getAttribute("href")).toBe(
      "/customers/301",
    );
  });

  it("보관된 고객은 수정할 수 없다고 안내한다", async () => {
    setMockCustomerState({
      customers: [
        buildMockCustomer({
          customerId: 301,
          name: "보관",
          status: "ARCHIVED",
          deletedAt: "2026-11-01T09:00:00+09:00",
        }),
      ],
    });
    renderOffice(<CustomerEditScreen customerId={301} />, { role: "AGENT" });
    expect(await screen.findByText(/보관된 고객은 수정할 수 없습니다/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "상세로 돌아가기" }).getAttribute("href")).toBe(
      "/customers/301",
    );
  });
});

describe("고객 등록 요청 멱등 키", () => {
  function captureKeys() {
    const keys: Array<string | null> = [];
    server.events.on("request:start", ({ request }) => {
      if (request.method === "POST" && new URL(request.url).pathname === "/api/customers") {
        keys.push(request.headers.get("Idempotency-Key"));
      }
    });
    return keys;
  }

  afterEach(() => server.events.removeAllListeners());

  it("연결 오류 뒤 다시 누르면 같은 키로 보내 고객이 한 명만 생긴다", async () => {
    const keys = captureKeys();
    server.use(http.post("/api/customers", () => HttpResponse.error(), { once: true }));
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await fillRequired(user);
    const before = getMockCustomerState().customers.length;
    await user.click(screen.getByRole("button", { name: "등록" }));
    await screen.findByText(/서버에 연결하지 못했습니다/);
    await user.click(screen.getByRole("button", { name: "등록" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^\S{1,100}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(getMockCustomerState().customers).toHaveLength(before + 1);
  });

  it("입력을 고쳐 다시 보내면 새 키를 쓴다", async () => {
    const keys = captureKeys();
    server.use(http.post("/api/customers", () => HttpResponse.error(), { once: true }));
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "등록" }));
    await screen.findByText(/서버에 연결하지 못했습니다/);
    await user.type(screen.getByLabelText(/^이름/), "님");
    await user.click(screen.getByRole("button", { name: "등록" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it("모의 서버는 같은 키와 같은 본문이면 첫 응답을, 같은 키에 다른 본문이면 400을 돌려준다", async () => {
    const send = (name: string) =>
      fetch("/api/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "key-1" },
        body: JSON.stringify({ name }),
      });
    const first = await send("가");
    const replay = await send("가");
    const other = await send("나");
    expect(first.status).toBe(201);
    expect(await replay.json()).toEqual(await first.clone().json());
    expect(other.status).toBe(400);
    expect(getMockCustomerState().customers.filter((item) => item.name === "가")).toHaveLength(1);
  });
});

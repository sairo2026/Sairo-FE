// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import { resetMockCustomerState } from "@/mocks/handlers/customer";
import { server, startMockServer } from "@/mocks/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { createQueryClient } from "@/shared/api/query-client";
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
  navigation.push.mockClear();
});

afterAll(() => stopServer());

type User = ReturnType<typeof userEvent.setup>;

const WAIT = { timeout: 4000 };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const EXISTING = {
  customerId: 701,
  name: "중복고객",
  isCorporation: false,
  phone: "010-9999-8888",
  roles: ["DEMAND"],
  deletedAt: null,
  managingMembershipId: 2,
};
const ARCHIVED = {
  ...EXISTING,
  customerId: 702,
  roles: [],
  deletedAt: "2026-12-01T10:00:00+09:00",
};

function watchDuplicates(items: unknown[] = [], seen: { name: string; phone: string }[] = []) {
  server.use(
    http.post("/api/customers/duplicate-candidates", async ({ request }) => {
      expect(new URL(request.url).search).toBe("");
      seen.push((await request.json()) as { name: string; phone: string });
      return HttpResponse.json({ items });
    }),
  );
  return seen;
}

async function fillRequired(user: User) {
  await screen.findByRole("option", { name: "이중개" });
  await user.selectOptions(screen.getByLabelText(/담당자/), "2");
  await user.type(screen.getByLabelText(/수집 경로/), "전화 문의");
  await user.selectOptions(screen.getByLabelText(/처리 근거/), "CONSENT");
  await user.type(screen.getByLabelText(/수집 목적/), "매물 상담");
  await user.type(screen.getByLabelText(/보유 기한/), "2029-11-10");
}

describe("고객 등록 중 같은 고객 안내", () => {
  it("이름과 연락처가 모두 유효해지고 입력이 멈추면 한 번만 확인하고 기존 고객 링크를 보여 준다", async () => {
    const seen = watchDuplicates([EXISTING, ARCHIVED]);
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await user.type(screen.getByLabelText(/^이름/), "중복고객");
    await sleep(900);
    expect(seen).toEqual([]);
    await user.type(screen.getByLabelText("연락처"), "01099998888");

    expect(await screen.findByText("같은 이름·연락처의 고객이 있습니다", {}, WAIT)).toBeTruthy();
    const links = screen.getAllByRole("link", { name: /기존 고객 보기/ });
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/customers/701",
      "/customers/702",
    ]);
    expect(links[0]?.getAttribute("target")).toBe("_blank");
    expect(links[0]?.getAttribute("rel")).toContain("noopener");
    expect(screen.getByText("보관됨")).toBeTruthy();
    expect(screen.getByText("수요 고객")).toBeTruthy();
    // 연락처는 방금 입력한 값이라 안내에 다시 싣지 않고, 중복이 없다고 단정하는 문구도 없다.
    expect(screen.queryByText("010-9999-8888")).toBeNull();
    await sleep(900);
    expect(seen).toEqual([{ name: "중복고객", phone: "010-9999-8888" }]);
  });

  it("같은 이름·연락처 쌍은 다시 묻지 않고 쌍이 바뀔 때만 새로 묻는다", async () => {
    const seen = watchDuplicates([]);
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    const name = screen.getByLabelText(/^이름/);
    await user.type(name, "시험고객");
    await user.type(screen.getByLabelText("연락처"), "01099998888");
    await waitFor(() => expect(seen).toHaveLength(1), WAIT);

    await user.type(name, "2");
    await waitFor(() => expect(seen).toHaveLength(2), WAIT);
    await user.type(name, "{Backspace}");
    await sleep(1200);
    expect(seen).toEqual([
      { name: "시험고객", phone: "010-9999-8888" },
      { name: "시험고객2", phone: "010-9999-8888" },
    ]);
    // 없다는 결과는 안내로 보이지 않는다(완전 일치만 찾으므로 중복이 없다고 단정하지 않는다).
    expect(screen.queryByText(/같은 이름·연락처의 고객이 있습니다/)).toBeNull();
    expect(screen.queryByText(/중복이 없|중복 없음/)).toBeNull();
  });

  it("연락처 형식이 틀리면 묻지 않는다", async () => {
    const seen = watchDuplicates([EXISTING]);
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await user.type(screen.getByLabelText(/^이름/), "중복고객");
    await user.type(screen.getByLabelText("연락처"), "전화번호아님");
    await sleep(1000);
    expect(seen).toEqual([]);
  });

  it("확인에 실패해도 화면에는 알리지 않고 등록할 때 다시 확인한다", async () => {
    let calls = 0;
    server.use(
      http.post("/api/customers/duplicate-candidates", () => {
        calls += 1;
        return calls === 1
          ? errorResponse(500, "INTERNAL_ERROR", "실패")
          : HttpResponse.json({ items: [EXISTING] });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await user.type(screen.getByLabelText(/^이름/), "중복고객");
    await user.type(screen.getByLabelText("연락처"), "01099998888");
    await waitFor(() => expect(calls).toBe(1), WAIT);
    await sleep(200);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/같은 이름·연락처의 고객이 있습니다/)).toBeNull();

    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "등록" }));
    expect(
      await screen.findByRole("dialog", { name: "같은 이름과 연락처의 고객이 있습니다" }),
    ).toBeTruthy();
    expect(calls).toBe(2);
  });

  it("방금 확인한 같은 쌍은 등록할 때 다시 묻지 않고 결과로 확인 창을 연다", async () => {
    const seen = watchDuplicates([EXISTING]);
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await user.type(screen.getByLabelText(/^이름/), "중복고객");
    await user.type(screen.getByLabelText("연락처"), "01099998888");
    await screen.findByText("같은 이름·연락처의 고객이 있습니다", {}, WAIT);
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "등록" }));
    const dialog = await screen.findByRole("dialog", {
      name: "같은 이름과 연락처의 고객이 있습니다",
    });
    expect(within(dialog).getByRole("button", { name: "새 고객으로 등록" })).toBeTruthy();
    expect(seen).toHaveLength(1);
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("후보를 찾았던 쌍으로 되돌아오면 다시 묻지 않고 안내를 그대로 보여 주며 결과는 화면을 쓰는 동안 남는다", async () => {
    const seen = watchDuplicates([EXISTING]);
    const user = userEvent.setup();
    const { queryClient } = renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    const name = screen.getByLabelText(/^이름/);
    await user.type(name, "중복고객");
    await user.type(screen.getByLabelText("연락처"), "01099998888");
    await screen.findByText("같은 이름·연락처의 고객이 있습니다", {}, WAIT);
    await user.type(name, "2");
    await waitFor(() => expect(seen).toHaveLength(2), WAIT);
    await user.type(name, "{Backspace}");
    expect(await screen.findByText("같은 이름·연락처의 고객이 있습니다", {}, WAIT)).toBeTruthy();
    await sleep(1200);
    expect(seen).toHaveLength(2);
    const cached = queryClient
      .getQueryCache()
      .findAll({ queryKey: ["customer", "duplicate-hint"] });
    expect(cached.length).toBeGreaterThan(0);
    // 같은 쌍을 다시 묻지 않으므로 결과를 시간이 지났다고 지우지 않는다.
    expect(cached.every((query) => query.gcTime === Number.POSITIVE_INFINITY)).toBe(true);
  });

  it("확인에 실패한 쌍으로 되돌아와도 자동으로 다시 묻지 않는다", async () => {
    let calls = 0;
    server.use(
      http.post("/api/customers/duplicate-candidates", () => {
        calls += 1;
        return calls === 1
          ? errorResponse(429, "RATE_LIMITED", "한도")
          : HttpResponse.json({ items: [] });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    const name = screen.getByLabelText(/^이름/);
    await user.type(name, "시험고객");
    await user.type(screen.getByLabelText("연락처"), "01099998888");
    await waitFor(() => expect(calls).toBe(1), WAIT);
    await sleep(200);
    await user.type(name, "2");
    await waitFor(() => expect(calls).toBe(2), WAIT);
    await user.type(name, "{Backspace}");
    await sleep(1500);
    expect(calls).toBe(2);
  });

  it("입력 중 확인이 진행되는 동안 등록을 눌렀다가 그 확인이 한도로 실패하면 같은 쌍을 곧바로 다시 보내지 않는다", async () => {
    let calls = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post("/api/customers/duplicate-candidates", async () => {
        calls += 1;
        await gate;
        return errorResponse(429, "RATE_LIMITED", "한도");
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await user.type(screen.getByLabelText(/^이름/), "중복고객");
    await user.type(screen.getByLabelText("연락처"), "01099998888");
    await waitFor(() => expect(calls).toBe(1), WAIT);
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "등록" }));
    await sleep(200);
    release();
    await sleep(800);
    expect(calls).toBe(1);
    expect(navigation.push).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  }, 30_000);

  it("등록할 때 직접 확인한 쌍은 확인 창에서 돌아와도 자동으로 다시 묻지 않는다", async () => {
    let calls = 0;
    server.use(
      http.post("/api/customers/duplicate-candidates", () => {
        calls += 1;
        return calls === 1
          ? errorResponse(500, "INTERNAL_ERROR", "실패")
          : HttpResponse.json({ items: [EXISTING] });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CustomerCreateScreen />, { role: "AGENT" });
    await user.type(screen.getByLabelText(/^이름/), "중복고객");
    await user.type(screen.getByLabelText("연락처"), "01099998888");
    await waitFor(() => expect(calls).toBe(1), WAIT);
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: "등록" }));
    const dialog = await screen.findByRole("dialog", {
      name: "같은 이름과 연락처의 고객이 있습니다",
    });
    expect(calls).toBe(2);
    await user.click(within(dialog).getByRole("button", { name: "돌아가기" }));
    await sleep(1500);
    expect(calls).toBe(2);
    expect(await screen.findByText("같은 이름·연락처의 고객이 있습니다")).toBeTruthy();
  });

  it("다른 사무소나 이전 화면에서 남은 확인 결과는 쓰지 않고 새로 묻는다", async () => {
    const seen = watchDuplicates([]);
    const queryClient = createQueryClient();
    const stale = { items: [EXISTING] };
    queryClient.setQueryData(
      ["customer", "duplicate-hint", "99:AGENT", "시험고객", "010-9999-8888"],
      stale,
    );
    queryClient.setQueryData(
      ["customer", "duplicate-hint", "12:AGENT", "시험고객", "010-9999-8888"],
      stale,
    );
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={queryClient}>
        <OfficeAccessProvider
          value={{
            context: accessContext({ accessCondition: "ACTIVE", officeId: 12, role: "AGENT" }),
            role: "AGENT",
            isReadOnly: false,
          }}
        >
          <CustomerCreateScreen />
        </OfficeAccessProvider>
      </QueryClientProvider>,
    );
    await user.type(screen.getByLabelText(/^이름/), "시험고객");
    await user.type(screen.getByLabelText("연락처"), "01099998888");
    await waitFor(() => expect(seen).toHaveLength(1), WAIT);
    expect(screen.queryByText(/같은 이름·연락처의 고객이 있습니다/)).toBeNull();
  });

  it("고객 수정 화면에서는 묻지 않는다", async () => {
    const seen = watchDuplicates([EXISTING]);
    renderOffice(<CustomerEditScreen customerId={301} />, { role: "AGENT" });
    await screen.findByLabelText(/^이름/);
    await sleep(1000);
    expect(seen).toEqual([]);
  });
});

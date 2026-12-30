// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMockAccountState, setMockPhoneVerificationRequired } from "@/mocks/handlers/account";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockAuthState } from "@/mocks/handlers/auth";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { ContactChangeScreen } from "./contact-change-screen";
import { KakaoSignupForm } from "./kakao-signup-form";
import { SignupEmailFlow } from "./signup-email-flow";
import { resetSignupDraftMemory } from "../model/signup-draft";
import { confirmLegalNotice } from "@/shared/testing/legal-notice";
import { renderWithQuery } from "./test-utils";

const navigation = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: navigation.replace }),
  usePathname: () => "/signup/email",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  window.localStorage.clear();
  resetSignupDraftMemory();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockAuthState();
  resetMockAccountState();
  navigation.replace.mockClear();
});

afterAll(() => stopServer());

const VALID_TOKEN = "valid-token-0000000000";

function captureBody(path: string) {
  const captured: { body?: Record<string, unknown> } = {};
  server.use(
    http.post(path, async ({ request }) => {
      captured.body = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json(
        {
          accessCondition: "PRE_VERIFICATION",
          officeId: null,
          role: null,
          pendingRegistrationId: null,
          pendingMembershipId: null,
        },
        { status: 201 },
      );
    }),
  );
  return captured;
}

describe("휴대폰 번호를 인증 없이 저장할 때 이메일 가입", () => {
  it("인증번호 입력 없이 번호만 받고 미인증 안내를 작은 글씨로 보여준다", async () => {
    const user = userEvent.setup();
    const captured = captureBody("/api/auth/signup/email");
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await screen.findByText("기본 가입 정보 입력");
    // 인증한 주소를 서버가 돌려주지 않으므로 다시 입력할 빈 칸 대신 완료 안내만 보인다.
    expect(screen.getByText(/방금 연 인증 메일을 받은 이메일로 가입합니다/)).not.toBeNull();
    expect(screen.queryByRole("textbox", { name: /이메일/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "인증번호 받기" })).toBeNull();
    expect(screen.getByText(/이메일로 본인을 확인하며/)).not.toBeNull();
    // 문자 인증이 꺼진 가입은 번호를 어디에 쓰는지도 함께 알린다.
    expect(
      screen.getByText(
        "이메일로 본인을 확인하며 휴대폰 번호는 인증 없이 저장됩니다. 계정 담당자 연락과 이후 계정 소유 확인에만 사용합니다.",
      ),
    ).not.toBeNull();
    await user.type(screen.getByLabelText(/^이름/), "김중개");
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
    await user.click(screen.getByLabelText(/이용약관에 동의합니다/));
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "다음" }));
    await screen.findByRole("heading", { name: "비밀번호 설정" });
    expect(screen.getByText(/방금 연 인증 메일을 받은 이메일로 가입합니다/)).not.toBeNull();
    expect(screen.queryByRole("textbox", { name: /이메일/ })).toBeNull();
    await user.type(screen.getByLabelText(/^비밀번호 설정\*?$/), "abcd1234!");
    await user.type(screen.getByLabelText(/^비밀번호 확인/), "abcd1234!");
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/office/start"));
    expect(captured.body?.phone).toBe("010-1234-5678");
    expect(captured.body).not.toHaveProperty("verifiedPhoneTicket");
  });

  it("가입 단계에서 인증이 만료되면 이메일 인증만 다시 하도록 안내한다", async () => {
    server.use(
      http.post("/api/auth/signup/email", () =>
        HttpResponse.json(
          { code: "TOKEN_EXPIRED", message: "만료", traceId: "t" },
          { status: 422 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await screen.findByText("기본 가입 정보 입력");
    await user.type(screen.getByLabelText(/^이름/), "김중개");
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
    await user.click(screen.getByLabelText(/이용약관에 동의합니다/));
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "다음" }));
    await screen.findByRole("heading", { name: "비밀번호 설정" });
    await user.type(screen.getByLabelText(/^비밀번호 설정\*?$/), "abcd1234!");
    await user.type(screen.getByLabelText(/^비밀번호 확인/), "abcd1234!");
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    expect(
      await screen.findByText(
        "인증 시간이 지났거나 인증 정보가 올바르지 않습니다. 이메일 인증을 다시 해 주세요.",
      ),
    ).not.toBeNull();
    expect(screen.queryByText(/휴대폰 인증/)).toBeNull();
    expect(screen.getByRole("heading", { name: "기본 가입 정보 입력" })).not.toBeNull();
  });

  it("번호 형식이 틀리면 다음으로 가지 않는다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await screen.findByText("기본 가입 정보 입력");
    await user.type(screen.getByLabelText(/^이름/), "김중개");
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "0101234");
    await user.click(screen.getByLabelText(/이용약관에 동의합니다/));
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(screen.queryByRole("heading", { name: "비밀번호 설정" })).toBeNull();
  });
});

describe("휴대폰 번호를 인증 없이 저장할 때 카카오 가입", () => {
  it("번호만 보내 가입한다", async () => {
    const user = userEvent.setup();
    const captured = captureBody("/api/auth/signup/kakao");
    renderWithQuery(<KakaoSignupForm />);
    await screen.findByRole("heading", { name: "카카오 회원가입" });
    expect(screen.queryByRole("button", { name: "인증번호 받기" })).toBeNull();
    expect(
      screen.getByText(
        "카카오 계정 확인으로 가입하며 휴대폰 번호는 인증 없이 저장됩니다. 계정 담당자 연락과 이후 계정 소유 확인에만 사용합니다.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/이메일로 본인을 확인하며/)).toBeNull();
    expect(screen.getByText("인증하지 않으며 로그인에는 쓰이지 않습니다.")).toBeTruthy();
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
    await user.click(screen.getByLabelText(/이용약관에 동의합니다/));
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/office/start"));
    expect(captured.body?.phone).toBe("010-1234-5678");
    expect(captured.body).not.toHaveProperty("verifiedPhoneTicket");
  });
});

describe("휴대폰 번호를 인증 없이 저장할 때 카카오 가입 만료", () => {
  it("인증 정보 만료 응답에 휴대폰 재인증을 요구하지 않는다", async () => {
    server.use(
      http.post("/api/auth/signup/kakao", () =>
        HttpResponse.json(
          { code: "TOKEN_EXPIRED", message: "만료", traceId: "t" },
          { status: 422 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderWithQuery(<KakaoSignupForm />);
    await screen.findByRole("heading", { name: "카카오 회원가입" });
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
    await user.click(screen.getByLabelText(/이용약관에 동의합니다/));
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    expect(await screen.findByText(/인증 시간이 지났습니다/)).not.toBeNull();
    expect(screen.queryByText(/휴대폰 번호를 다시 인증/)).toBeNull();
  });
});

describe("휴대폰 번호를 인증 없이 저장할 때 휴대폰 변경", () => {
  it("티켓 없이 번호만 보내 바꾼다", async () => {
    const user = userEvent.setup();
    const captured: { body?: Record<string, unknown> } = {};
    server.use(
      http.patch("/api/me/contact", async ({ request }) => {
        captured.body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          field: "phone",
          value: "010-9999-0000",
          verifiedAt: "2026-11-10T09:00:00+09:00",
        });
      }),
    );
    renderWithQuery(<ContactChangeScreen />);
    await user.click(await screen.findByRole("tab", { name: "휴대폰" }));
    await screen.findByLabelText(/^새 휴대폰 번호/);
    expect(
      screen.getByText(
        "휴대폰 번호는 인증 없이 저장됩니다. 계정 담당자 연락과 이후 계정 소유 확인에만 사용합니다.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/이메일로 본인을 확인하며/)).toBeNull();
    await user.type(screen.getByLabelText(/^새 휴대폰 번호/), "01099990000");
    await user.click(screen.getByRole("button", { name: "휴대폰 번호 변경" }));
    await screen.findByText("휴대폰 번호를 바꿨습니다.");
    expect(captured.body).toEqual({ phone: "010-9999-0000" });
  });
});

describe("서버 설정을 확인하기 전 휴대폰 변경", () => {
  it("설정 조회에 실패하면 인증번호 입력을 보여 주지 않고 다시 시도로 복구한다", async () => {
    const user = userEvent.setup();
    let calls = 0;
    server.use(
      http.get("/api/terms", () => {
        calls += 1;
        if (calls === 1) {
          return mockErrors.server();
        }
        return HttpResponse.json({ items: [], phoneVerificationRequired: false });
      }),
    );
    renderWithQuery(<ContactChangeScreen />);
    await user.click(await screen.findByRole("tab", { name: "휴대폰" }));
    expect(await screen.findByText(/휴대폰 번호 변경 방식을 확인하지 못했습니다/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "인증번호 받기" })).toBeNull();
    expect(screen.queryByLabelText(/^새 휴대폰 번호/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    await screen.findByLabelText(/^새 휴대폰 번호/);
    expect(screen.queryByRole("button", { name: "인증번호 받기" })).toBeNull();
    expect(
      screen.getByText(
        "휴대폰 번호는 인증 없이 저장됩니다. 계정 담당자 연락과 이후 계정 소유 확인에만 사용합니다.",
      ),
    ).toBeTruthy();
  });

  it("설정을 받아 오는 동안에는 인증번호 입력을 보여 주지 않는다", async () => {
    // CSRF 쿠키가 없으면 같은 주소(/api/terms)를 먼저 받아 오므로, 붙잡아 둔 응답이 다른 요청까지 막지 않게 쿠키를 둔다.
    document.cookie = "XSRF-TOKEN=test-token; path=/";
    const user = userEvent.setup();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/terms", async () => {
        await gate;
        return HttpResponse.json({ items: [], phoneVerificationRequired: false });
      }),
    );
    try {
      renderWithQuery(<ContactChangeScreen />);
      await user.click(await screen.findByRole("tab", { name: "휴대폰" }));
      expect(await screen.findByText(/휴대폰 번호 변경 방식을 확인하는 중입니다/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "인증번호 받기" })).toBeNull();
      release();
      await screen.findByLabelText(/^새 휴대폰 번호/);
      expect(screen.queryByText(/확인하는 중입니다/)).toBeNull();
    } finally {
      release();
      document.cookie = "XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
    }
  });
});

describe("이전에 받은 설정 값으로는 휴대폰 변경에서 인증번호를 안내하지 않는다", () => {
  it("같은 세션에서 true를 받은 뒤 서버가 false로 바뀌면 재조회 중에도 끝난 뒤에도 인증번호 받기를 보이지 않는다", async () => {
    // CSRF 쿠키가 없으면 같은 주소(/api/terms)를 먼저 받아 오므로, 붙잡아 둔 응답이 다른 요청까지 막지 않게 쿠키를 둔다.
    document.cookie = "XSRF-TOKEN=test-token; path=/";
    const user = userEvent.setup();
    const client = createQueryClient();
    const view = () => (
      <QueryClientProvider client={client}>
        <ContactChangeScreen />
      </QueryClientProvider>
    );
    setMockPhoneVerificationRequired(true);
    const first = render(view());
    await user.click(await screen.findByRole("tab", { name: "휴대폰" }));
    expect(await screen.findByRole("button", { name: "인증번호 받기" })).toBeTruthy();
    first.unmount();

    // 서버 설정이 꺼진 상태로 바뀌었고 새 응답은 아직 오지 않았다.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/terms", async () => {
        await gate;
        return HttpResponse.json({ items: [], phoneVerificationRequired: false });
      }),
    );
    try {
      render(view());
      await user.click(await screen.findByRole("tab", { name: "휴대폰" }));
      expect(await screen.findByText(/휴대폰 번호 변경 방식을 확인하는 중입니다/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "인증번호 받기" })).toBeNull();
      release();
      await screen.findByLabelText(/^새 휴대폰 번호/);
      expect(screen.queryByRole("button", { name: "인증번호 받기" })).toBeNull();
      expect(
        screen.getByText(
          "휴대폰 번호는 인증 없이 저장됩니다. 계정 담당자 연락과 이후 계정 소유 확인에만 사용합니다.",
        ),
      ).toBeTruthy();
    } finally {
      release();
      document.cookie = "XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
    }
  });

  it("가입 화면의 terms 캐시에 true가 있어도 서버가 false이면 인증번호 받기를 보이지 않는다", async () => {
    const user = userEvent.setup();
    const client = createQueryClient();
    client.setQueryData(["auth", "terms", "SIGNUP"], {
      items: [],
      phoneVerificationRequired: true,
    });
    render(
      <QueryClientProvider client={client}>
        <ContactChangeScreen />
      </QueryClientProvider>,
    );
    await user.click(await screen.findByRole("tab", { name: "휴대폰" }));
    await screen.findByLabelText(/^새 휴대폰 번호/);
    expect(screen.queryByRole("button", { name: "인증번호 받기" })).toBeNull();
  });
});

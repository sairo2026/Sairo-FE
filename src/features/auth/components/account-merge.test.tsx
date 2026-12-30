// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import {
  MOCK_ME,
  resetMockAccountState,
  setMockAccountMerge,
  setMockMe,
} from "@/mocks/handlers/account";
import { resetMockAuthState } from "@/mocks/handlers/auth";
import { resetMockOfficeExtraState, setMockOfficeExtra } from "@/mocks/handlers/office-extra";
import { server, startMockServer } from "@/mocks/server";
import { setStepUpHandler } from "@/shared/api/auth-events";
import { forgetConfirmedSessionPrincipalInTab } from "@/shared/session/session-principal";
import {
  KakaoLinkCallback,
  LoginMethodEmailVerify,
  LoginMethodsScreen,
} from "./login-methods-screen";
import { SignupEmailFlow } from "./signup-email-flow";
import { renderWithQuery } from "./test-utils";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/settings/login-methods",
}));

const KAKAO_ONLY = {
  ...MOCK_ME,
  email: null,
  emailVerified: false,
  loginMethods: ["KAKAO"],
  kakaoLinked: true,
};
const KAKAO_PATH = "/api/me/login-methods/kakao";
const EMAIL_PATH = "/api/me/login-methods/email";
const ACCOUNT_A = { maskedName: "홍*동", joinedOn: "2026-12-02" };
const ACCOUNT_B = { joinedOn: "2026-11-20" };
const FIRST_LINK = { code: "code-a", state: "xyz" };
const CONSENT_A = { mergeTicket: "mock-merge-ticket-code-a", mergeUnusedAccount: true };
const LEGACY_CONSENT_KEY = "sairo-kakao-merge-consent";
const MERGE_REQUIRED = {
  fieldErrors: [{ field: "mergeUnusedAccount", code: "REQUIRED", message: "동의가 필요합니다." }],
};

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

let fetchSpy: MockInstance<typeof fetch>;

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  fetchSpy = vi.spyOn(globalThis, "fetch");
});

afterEach(() => {
  cleanup();
  fetchSpy.mockRestore();
  setStepUpHandler(null);
  server.resetHandlers();
  resetMockAccountState();
  resetMockAuthState();
  resetMockOfficeExtraState();
});

afterAll(() => stopServer());

/** 이 주소로 보낸 본문을 순서대로 모은다. */
function sent(path: string): unknown[] {
  return fetchSpy.mock.calls
    .filter(([url]) => url === path)
    .map(([, init]) => JSON.parse(String(init?.body)) as unknown);
}

function openKakao(code = "code-a") {
  return renderWithQuery(<KakaoLinkCallback code={code} state="xyz" hasError={false} />);
}

const findAgree = () => screen.findByRole("button", { name: "계정을 닫고 합치기" });

async function agree() {
  await userEvent.setup().click(await findAgree());
}

/** 첫 연결은 모의 서버가 되묻게 두고, 합치기 동의에만 다르게 답한다. */
function answerConsent(answer: () => Response | Promise<Response>) {
  server.use(
    http.post(KAKAO_PATH, async ({ request }) => {
      const body = (await request.clone().json()) as Record<string, unknown>;
      return "mergeTicket" in body ? answer() : undefined;
    }),
  );
}

describe("카카오 계정 합치기", () => {
  beforeEach(() => setMockAccountMerge({ kakao: { "code-a": ACCOUNT_A, "code-b": ACCOUNT_B } }));

  it("닫을 계정을 보여 묻고, 동의하면 카카오 인증 없이 받은 토큰만 보낸다", async () => {
    openKakao();
    expect(await screen.findByText("닫을 계정: 홍*동, 2026-12-02 가입")).not.toBeNull();
    expect(screen.getByText(/닫은 계정은 되돌릴 수 없습니다/)).not.toBeNull();
    expect(sent(KAKAO_PATH)).toEqual([FIRST_LINK]);
    await agree();
    expect(await screen.findByText("카카오 로그인을 연결했습니다")).not.toBeNull();
    expect(sent(KAKAO_PATH)).toEqual([FIRST_LINK, CONSENT_A]);
  });

  it("합치지 않기를 누르면 보내지 않고 연결하지 않았다고 알린다", async () => {
    openKakao();
    await userEvent.setup().click(await screen.findByRole("button", { name: "합치지 않기" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("아직 연결하지 않았습니다");
    expect(sent(KAKAO_PATH)).toEqual([FIRST_LINK]);
  });

  it("두 번 눌러도 동의는 한 번만 보낸다", async () => {
    openKakao();
    const button = await findAgree();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByText("카카오 로그인을 연결했습니다")).not.toBeNull();
    expect(sent(KAKAO_PATH)).toEqual([FIRST_LINK, CONSENT_A]);
  });

  it("다른 카카오로 다시 인증하면 앞선 동의를 쓰지 않고 새 계정으로 다시 묻는다", async () => {
    window.sessionStorage.setItem(
      LEGACY_CONSENT_KEY,
      JSON.stringify({ userId: MOCK_ME.userId, at: Date.now() }),
    );
    const first = openKakao();
    await findAgree();
    first.unmount();
    openKakao("code-b");
    expect(await screen.findByText("닫을 계정: 2026-11-20 가입")).not.toBeNull();
    expect(sent(KAKAO_PATH)).toEqual([FIRST_LINK, { code: "code-b", state: "xyz" }]);
    expect(window.sessionStorage.getItem(LEGACY_CONSENT_KEY)).toBeNull();
  });

  it("토큰을 주소, 브라우저 저장소, 조회 캐시에 남기지 않는다", async () => {
    window.history.replaceState(null, "", "/settings/login-methods/kakao-callback?code=code-a");
    const { queryClient } = openKakao();
    await findAgree();
    const traces = () =>
      JSON.stringify([
        window.location.href,
        window.history.state,
        { ...window.sessionStorage },
        { ...window.localStorage },
        queryClient
          .getQueryCache()
          .getAll()
          .map((query) => [query.queryKey, query.state]),
        queryClient
          .getMutationCache()
          .getAll()
          .map((mutation) => mutation.state),
      ]);
    expect(traces()).not.toContain("mock-merge-ticket");
    expect(window.location.search).toBe("");
    await agree();
    await screen.findByText("카카오 로그인을 연결했습니다");
    expect(traces()).not.toContain("mock-merge-ticket");
    expect(document.body.innerHTML).not.toContain("mock-merge-ticket");
  });

  it("10분이 지났으면 처음부터 하도록 안내한다", async () => {
    setMockAccountMerge({ ticketLifetimeMs: 0 });
    openKakao();
    await agree();
    expect(await screen.findByText(/10분이 지났습니다/)).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent(KAKAO_PATH)).toHaveLength(2);
  });

  it.each([
    ["이미 연결됐으면 연결됐다고 알린다", ["EMAIL", "KAKAO"], "카카오 로그인을 연결했습니다"],
    ["연결되지 않았으면 처음부터 안내한다", ["EMAIL"], /카카오가 연결되지 않았습니다/],
  ])("쓸 수 없는 토큰이면 목록을 다시 읽어 %s", async (_, loginMethods, text) => {
    answerConsent(() => {
      setMockMe({ ...MOCK_ME, loginMethods });
      return errorResponse(422, "TOKEN_INVALID", "올바르지 않습니다.");
    });
    openKakao();
    await agree();
    expect(await screen.findByText(text)).not.toBeNull();
    expect(sent(KAKAO_PATH)).toHaveLength(2);
  });

  it.each([
    ["연결됐으면 연결됐다고 알린다", ["EMAIL", "KAKAO"], "카카오 로그인을 연결했습니다"],
    ["아니면 먼저 확인하도록 안내한다", ["EMAIL"], /연결 결과를 확인하지 못했습니다/],
  ])("응답이 끊기면 다시 보내지 않고 목록을 읽어 %s", async (_, loginMethods, text) => {
    answerConsent(() => {
      setMockMe({ ...MOCK_ME, loginMethods });
      return HttpResponse.error();
    });
    openKakao();
    await agree();
    expect(await screen.findByText(text)).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent(KAKAO_PATH)).toHaveLength(2);
  });

  it("그 사이 쓰기 시작한 계정이면 합칠 수 없다고 안내한다", async () => {
    answerConsent(() => errorResponse(409, "KAKAO_ALREADY_LINKED", "이미 연결되었습니다."));
    openKakao();
    await agree();
    expect(await screen.findByText(/합칠 수 없습니다/)).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("동의하는 사이 내 계정에 카카오가 연결됐으면 먼저 해제하라고 안내한다", async () => {
    answerConsent(() =>
      errorResponse(409, "KAKAO_ALREADY_LINKED", "이미 연결되었습니다.", {
        reason: "OWN_KAKAO_LINKED",
      }),
    );
    openKakao();
    await agree();
    expect(await screen.findByText(/지금 카카오를 먼저 해제해 주세요/)).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("내 계정에 이미 카카오가 있으면 먼저 해제하라고 안내한다", async () => {
    server.use(
      http.post(KAKAO_PATH, () =>
        errorResponse(409, "KAKAO_ALREADY_LINKED", "이미 연결되었습니다.", {
          reason: "OWN_KAKAO_LINKED",
        }),
      ),
    );
    openKakao();
    expect(await screen.findByText(/지금 카카오를 먼저 해제해 주세요/)).not.toBeNull();
    expect(screen.queryByText(/합칠 수 없습니다/)).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("일회용 토큰이 없는 이전 서버에서는 합치기를 제안하지 않는다", async () => {
    server.use(
      http.post(KAKAO_PATH, () =>
        errorResponse(409, "KAKAO_ALREADY_LINKED", "이미 연결되었습니다.", MERGE_REQUIRED),
      ),
    );
    openKakao();
    expect(await screen.findByText(/합칠 수 없습니다/)).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("재인증이 끝났으면 본인 확인 뒤 같은 토큰으로 이어서 보낸다", async () => {
    setMockAccountMerge({ isStepUpExpired: true });
    setStepUpHandler(async () => {
      setMockAccountMerge({ isStepUpExpired: false });
      return true;
    });
    openKakao();
    await agree();
    expect(await screen.findByText("카카오 로그인을 연결했습니다")).not.toBeNull();
    expect(sent(KAKAO_PATH)).toEqual([FIRST_LINK, CONSENT_A, CONSENT_A]);
  });

  it("본인 확인을 취소하면 합치지 않고 다시 누를 수 있게 둔다", async () => {
    setMockAccountMerge({ isStepUpExpired: true });
    setStepUpHandler(async () => false);
    openKakao();
    await agree();
    expect(await screen.findByText(/본인 확인을 마쳐야/)).not.toBeNull();
    expect(await findAgree()).not.toBeNull();
    expect(sent(KAKAO_PATH)).toHaveLength(2);
  });

  it("본인 확인을 마쳤을 때 토큰 기한이 지났으면 보내지 않는다", async () => {
    setMockAccountMerge({ isStepUpExpired: true, ticketLifetimeMs: 0 });
    setStepUpHandler(async () => true);
    openKakao();
    await agree();
    expect(await screen.findByText(/10분이 지났습니다/)).not.toBeNull();
    expect(sent(KAKAO_PATH)).toHaveLength(2);
  });

  it("동의하기 전에 다른 사용자로 바뀌면 동의를 보내지 않고 버린다", async () => {
    openKakao();
    await findAgree();
    setMockMe({ ...MOCK_ME, userId: MOCK_ME.userId + 1 });
    await agree();
    expect(await screen.findByText(/로그인한 계정이 바뀌어/)).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent(KAKAO_PATH)).toEqual([FIRST_LINK]);
  });

  it("본인 확인을 하는 사이 세션이 바뀌면 이어서 보내지 않는다", async () => {
    setMockAccountMerge({ isStepUpExpired: true });
    setStepUpHandler(async () => {
      forgetConfirmedSessionPrincipalInTab("member");
      return true;
    });
    openKakao();
    await agree();
    expect(await screen.findByText(/로그인한 계정이 바뀌어/)).not.toBeNull();
    expect(sent(KAKAO_PATH)).toHaveLength(2);
  });
});

describe("이메일 계정 합치기", () => {
  async function submitPassword() {
    const user = userEvent.setup();
    render(<LoginMethodEmailVerify token="valid-token-0000000000" />);
    await user.type(await screen.findByLabelText("비밀번호"), "abcd1234!");
    await user.type(screen.getByLabelText("비밀번호 확인"), "abcd1234!");
    await user.click(screen.getByRole("button", { name: "연결하기" }));
  }
  const FIRST = { verifiedEmailTicket: "link-ticket-verified", password: "abcd1234!" };
  const CONSENT = { ...FIRST, mergeUnusedAccount: true };

  it("발송 단계에서는 합치기를 묻지 않고 오류만 알린다", async () => {
    setMockMe(KAKAO_ONLY);
    server.use(
      http.post("/api/me/login-methods/email/verification", () =>
        errorResponse(409, "EMAIL_ALREADY_REGISTERED", "이미 가입된 이메일입니다.", {
          ...MERGE_REQUIRED,
          mergeAccount: ACCOUNT_A,
        }),
      ),
    );
    const user = userEvent.setup();
    renderWithQuery(<LoginMethodsScreen />);
    const field = await screen.findByLabelText("연결할 이메일");
    await user.type(field, "a@example.com");
    await user.click(screen.getByRole("button", { name: "인증 링크 받기" }));
    await waitFor(() => expect(field.getAttribute("aria-invalid")).toBe("true"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent("/api/me/login-methods/email/verification")).toEqual([{ email: "a@example.com" }]);
  });

  it("연결 단계에서 닫을 계정을 보여 묻고 같은 인증 결과로 다시 보낸다", async () => {
    setMockAccountMerge({ email: ACCOUNT_A });
    await submitPassword();
    expect(await screen.findByText("닫을 계정: 홍*동, 2026-12-02 가입")).not.toBeNull();
    const button = await findAgree();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByText("이메일 로그인을 연결했습니다")).not.toBeNull();
    expect(sent(EMAIL_PATH)).toEqual([FIRST, CONSENT]);
  });

  it("동의한 사이 닫을 계정이 바뀌면 자동으로 보내지 않고 새 계정으로 다시 묻는다", async () => {
    setMockAccountMerge({ email: ACCOUNT_A });
    await submitPassword();
    await findAgree();
    setMockAccountMerge({ email: ACCOUNT_B });
    await agree();
    expect(await screen.findByText("닫을 계정: 2026-11-20 가입")).not.toBeNull();
    expect(screen.getByText(/합칠 계정을 다시 확인해야 합니다/)).not.toBeNull();
    expect(sent(EMAIL_PATH)).toEqual([FIRST, CONSENT]);
  });

  it("합칠 수 없는 계정이면 묻지 않고 그 이메일로 로그인하도록 안내한다", async () => {
    server.use(
      http.post(EMAIL_PATH, () =>
        errorResponse(409, "EMAIL_ALREADY_REGISTERED", "이미 가입된 이메일입니다."),
      ),
    );
    await submitPassword();
    expect(await screen.findByText(/합칠 수 없습니다/)).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    ["연결됐으면 연결됐다고 알린다", ["EMAIL"], "이메일 로그인을 연결했습니다"],
    ["아니면 먼저 확인하도록 안내한다", ["KAKAO"], /연결 결과를 확인하지 못했습니다/],
  ])("동의한 뒤 응답이 끊기면 목록을 읽어 %s", async (_, loginMethods, text) => {
    setMockMe(KAKAO_ONLY);
    setMockAccountMerge({ email: ACCOUNT_A });
    await submitPassword();
    await findAgree();
    server.use(
      http.post(EMAIL_PATH, () => {
        setMockMe({ ...KAKAO_ONLY, loginMethods });
        return HttpResponse.error();
      }),
    );
    await agree();
    expect(await screen.findByText(text)).not.toBeNull();
    expect(sent(EMAIL_PATH)).toHaveLength(2);
  });

  it("세션이 바뀌면 동의 창을 닫고 인증 결과를 쓰지 않는다", async () => {
    setMockAccountMerge({ email: ACCOUNT_A });
    await submitPassword();
    await findAgree();
    act(() => forgetConfirmedSessionPrincipalInTab("member"));
    expect(await screen.findByText(/로그인한 계정이 바뀌어/)).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent(EMAIL_PATH)).toEqual([FIRST]);
  });
});

describe("인증 링크 상태", () => {
  it("메일을 보낸 화면에 다른 탭에서 인증을 마쳤다고 알린다", async () => {
    setMockMe(KAKAO_ONLY);
    setMockOfficeExtra({ emailLinkStates: { "status-1": "VERIFIED" } });
    server.use(
      http.post("/api/me/login-methods/email/verification", () =>
        HttpResponse.json({ accepted: true, resendAfterSeconds: 60, statusTicket: "status-1" }),
      ),
    );
    const user = userEvent.setup();
    renderWithQuery(<LoginMethodsScreen />);
    await user.type(await screen.findByLabelText("연결할 이메일"), "a@example.com");
    await user.click(screen.getByRole("button", { name: "인증 링크 받기" }));
    expect(await screen.findByText(/다른 탭에서 인증을 마쳤습니다/)).not.toBeNull();
  });

  it.each([
    ["reason", "REPLACED", undefined, /가장 최근에 받은 메일의 링크/],
    ["상태 조회", undefined, "VERIFIED", /이미 인증에 쓴 링크입니다/],
  ])("못 쓰는 링크의 이유를 %s로 알린다", async (_, reason, state, message) => {
    setMockOfficeExtra({ emailLinkStates: state ? { "old-token-00000000000": state } : {} });
    server.use(
      http.post("/api/me/login-methods/email/verify", () =>
        errorResponse(422, "TOKEN_INVALID", "링크가 올바르지 않습니다.", reason ? { reason } : {}),
      ),
    );
    render(<LoginMethodEmailVerify token="old-token-00000000000" />);
    expect((await screen.findByRole("alert")).textContent).toMatch(message);
  });

  it("가입 화면은 서버가 돌려준 인증 주소를 보여주고 입력칸을 다시 열지 않는다", async () => {
    server.use(
      http.post("/api/auth/signup/email/verify", () =>
        HttpResponse.json({
          verifiedEmailTicket: "email-ticket-verified",
          verifiedEmail: "agent@example.com",
        }),
      ),
    );
    renderWithQuery(<SignupEmailFlow token="valid-token-0000000000" />);
    expect(await screen.findByText(/agent@example\.com\(으\)로 가입합니다/)).not.toBeNull();
    expect(screen.queryByRole("textbox", { name: /이메일/ })).toBeNull();
  });

  it("가입 화면도 서버가 알려 준 이유로 못 쓰는 링크를 안내한다", async () => {
    server.use(
      http.post("/api/auth/signup/email/verify", () =>
        errorResponse(422, "TOKEN_INVALID", "링크가 올바르지 않습니다.", { reason: "REPLACED" }),
      ),
    );
    renderWithQuery(<SignupEmailFlow token="old-token-00000000000" />);
    expect(await screen.findByText(/가장 최근에 받은 메일의 링크/)).not.toBeNull();
  });
});

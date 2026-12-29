// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import { MOCK_ME, resetMockAccountState, setMockMe } from "@/mocks/handlers/account";
import { resetMockAuthState } from "@/mocks/handlers/auth";
import { resetMockOfficeExtraState, setMockOfficeExtra } from "@/mocks/handlers/office-extra";
import { server, startMockServer } from "@/mocks/server";
import { rememberKakaoMergeConsent, takeKakaoMergeConsent } from "../model/account-merge";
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
const MERGE_REQUIRED = {
  fieldErrors: [{ field: "mergeUnusedAccount", code: "REQUIRED", message: "동의가 필요합니다." }],
};

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => window.sessionStorage.clear());

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockAccountState();
  resetMockAuthState();
  resetMockOfficeExtraState();
});

afterAll(() => stopServer());

/** 합치기에 동의하지 않은 요청은 409로 되묻고, 받은 본문을 순서대로 남긴다. */
function askMerge(
  path: string,
  code: string,
  success: Record<string, unknown>,
): Array<Record<string, unknown>> {
  const bodies: Array<Record<string, unknown>> = [];
  server.use(
    http.post(path, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      bodies.push(body);
      return body.mergeUnusedAccount === true
        ? HttpResponse.json(success)
        : errorResponse(409, code, "이미 가입된 계정입니다.", MERGE_REQUIRED);
    }),
  );
  return bodies;
}

describe("쓰지 않은 계정 합치기", () => {
  it("서버가 합칠 수 있다고 한 때만 묻고 동의하면 같은 주소로 다시 보낸다", async () => {
    setMockMe(KAKAO_ONLY);
    const bodies = askMerge(
      "/api/me/login-methods/email/verification",
      "EMAIL_ALREADY_REGISTERED",
      { accepted: true, resendAfterSeconds: 60 },
    );
    const user = userEvent.setup();
    renderWithQuery(<LoginMethodsScreen />);
    await user.type(await screen.findByLabelText("연결할 이메일"), "a@example.com");
    await user.click(screen.getByRole("button", { name: "인증 링크 받기" }));
    expect(await screen.findByText(/닫은 계정은 되돌릴 수 없습니다/)).not.toBeNull();
    expect(bodies).toEqual([{ email: "a@example.com" }]);
    await user.click(screen.getByRole("button", { name: "계정을 닫고 합치기" }));
    expect(await screen.findByText(/인증 링크를 보냈습니다/)).not.toBeNull();
    expect(bodies[1]).toEqual({ email: "a@example.com", mergeUnusedAccount: true });
  });

  it("합칠 수 없는 계정이면 묻지 않고 오류만 알린다", async () => {
    setMockMe(KAKAO_ONLY);
    server.use(
      http.post("/api/me/login-methods/email/verification", () =>
        errorResponse(409, "EMAIL_ALREADY_REGISTERED", "이미 가입된 이메일입니다."),
      ),
    );
    const user = userEvent.setup();
    renderWithQuery(<LoginMethodsScreen />);
    const field = await screen.findByLabelText("연결할 이메일");
    await user.type(field, "a@example.com");
    await user.click(screen.getByRole("button", { name: "인증 링크 받기" }));
    await waitFor(() => expect(field.getAttribute("aria-invalid")).toBe("true"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("비밀번호 설정 단계에서도 동의한 뒤에만 합치기를 요청한다", async () => {
    const bodies = askMerge("/api/me/login-methods/email", "EMAIL_ALREADY_REGISTERED", {
      method: "EMAIL",
      linked: true,
    });
    const user = userEvent.setup();
    render(<LoginMethodEmailVerify token="valid-token-0000000000" />);
    await user.type(await screen.findByLabelText("비밀번호"), "abcd1234!");
    await user.type(screen.getByLabelText("비밀번호 확인"), "abcd1234!");
    await user.click(screen.getByRole("button", { name: "연결하기" }));
    await user.click(await screen.findByRole("button", { name: "계정을 닫고 합치기" }));
    expect(await screen.findByText("이메일 로그인을 연결했습니다")).not.toBeNull();
    expect(bodies.map((body) => body.mergeUnusedAccount)).toEqual([undefined, true]);
  });

  it("카카오는 같은 계정이 동의한 경우에만 합치기를 요청하고 동의는 한 번만 쓴다", async () => {
    const bodies = askMerge("/api/me/login-methods/kakao", "KAKAO_ALREADY_LINKED", {
      method: "KAKAO",
      linked: true,
    });
    rememberKakaoMergeConsent(MOCK_ME.userId + 1);
    const { unmount } = render(<KakaoLinkCallback code="abc" state="xyz" hasError={false} />);
    expect(await screen.findByText(/닫은 계정은 되돌릴 수 없습니다/)).not.toBeNull();
    expect(bodies).toEqual([{ code: "abc", state: "xyz" }]);
    unmount();
    rememberKakaoMergeConsent(MOCK_ME.userId);
    render(<KakaoLinkCallback code="def" state="xyz" hasError={false} />);
    expect(await screen.findByText("카카오 로그인을 연결했습니다")).not.toBeNull();
    expect(bodies[1]).toEqual({ code: "def", state: "xyz", mergeUnusedAccount: true });
    expect(takeKakaoMergeConsent()).toBeNull();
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

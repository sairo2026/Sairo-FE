// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMockAccountState } from "@/mocks/handlers/account";
import { resetMockAuthState } from "@/mocks/handlers/auth";
import { server, startMockServer } from "@/mocks/server";
import { confirmLegalNotice, legalNoticeCheckbox } from "@/shared/testing/legal-notice";
import { KakaoSignupForm } from "./kakao-signup-form";
import { SignupEmailFlow } from "./signup-email-flow";
import { renderWithQuery } from "./test-utils";

const navigation = vi.hoisted(() => ({ replace: vi.fn() }));
const port = vi.hoisted(() => ({ record: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: navigation.replace }),
  usePathname: () => "/signup/email",
}));
vi.mock("@/shared/legal-notices/confirmation-port", () => ({
  recordLegalNoticeConfirmation: port.record,
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  port.record.mockResolvedValue({ recorded: false, reason: "NOT_CONNECTED" });
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockAuthState();
  resetMockAccountState();
  navigation.replace.mockClear();
  port.record.mockReset();
  vi.unstubAllEnvs();
});

afterAll(() => stopServer());

const VALID_TOKEN = "valid-token-0000000000";
const NOTICE_TITLE = "서비스 이용 권한 안내";
const NOTICE_BODY =
  "사이로는 공인중개사무소의 업무와 정보 관리를 돕는 소프트웨어 서비스입니다. 이용자를 대신해 부동산 중개행위를 하거나 공인중개사 자격을 부여하지 않습니다. 사이로에서 정해지는 계정 역할(대표·직원)과 기능 이용 권한은 법에 따른 중개행위 권한과 별개입니다.";

type Captured = { body?: Record<string, unknown> };

function captureBody(path: string): Captured {
  const captured: Captured = {};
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

async function fillEmailInfo(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByText("기본 가입 정보 입력");
  await user.type(screen.getByLabelText(/^이름/), "김중개");
  await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
  await user.click(screen.getByLabelText(/이용약관에 동의합니다/));
}

function expectOnlyTermsAgreed(captured: Captured) {
  const agreed = captured.body?.agreedTerms as Array<{ termsCode: string }>;
  const codes = agreed.map((item) => item.termsCode);
  expect(codes).toContain("TOS");
  expect(codes.every((code) => ["TOS", "PRIVACY", "MARKETING"].includes(code))).toBe(true);
  expect(JSON.stringify(captured.body)).not.toMatch(/LN_|2026-12-24|SIGNUP_NOTICE/);
}

describe("① 회원가입 서비스 이용 권한 안내(이메일 가입)", () => {
  it("원문 그대로 보이고 체크박스는 해제되어 있으며 다음 버튼이 막혀 있다", async () => {
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    const group = await screen.findByRole("group", { name: NOTICE_TITLE });
    expect(group.textContent).toBe(`${NOTICE_TITLE}${NOTICE_BODY}위 내용을 확인했습니다.`);
    expect((legalNoticeCheckbox() as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("button", { name: "다음" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("확인 전에는 약관을 모두 채워도 다음으로 가지 못하고 Enter 제출도 막힌다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await fillEmailInfo(user);
    expect((screen.getByRole("button", { name: "다음" }) as HTMLButtonElement).disabled).toBe(true);
    await user.type(screen.getByLabelText(/^이름/), "{Enter}");
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(screen.queryByRole("heading", { name: "비밀번호 설정" })).toBeNull();
    expect(port.record).not.toHaveBeenCalled();
  });

  it("확인하면 다음이 열리고 확인을 풀면 다시 막힌다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await fillEmailInfo(user);
    await confirmLegalNotice(user);
    expect((screen.getByRole("button", { name: "다음" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    await confirmLegalNotice(user);
    expect((legalNoticeCheckbox() as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("button", { name: "다음" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("확인한 뒤 가입하면 확인 기록 포트를 한 번 부르고 약관 동의 목록에는 섞지 않는다", async () => {
    const user = userEvent.setup();
    const captured = captureBody("/api/auth/signup/email");
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await fillEmailInfo(user);
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "다음" }));
    await screen.findByRole("heading", { name: "비밀번호 설정" });
    expect(port.record).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/^비밀번호 설정\*?$/), "abcd1234!");
    await user.type(screen.getByLabelText(/^비밀번호 확인/), "abcd1234!");
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/office/start"));
    expect(port.record).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        path: "SIGNUP",
        itemCode: "LN_SIGNUP_ROLE_SCOPE",
        version: "2026-12-24.v1",
      }),
    );
    expectOnlyTermsAgreed(captured);
  });

  it("SHOW_ONLY에서는 체크박스 없이 안내만 보이고 확인 없이 가입하며 포트를 부르지 않는다", async () => {
    vi.stubEnv("NEXT_PUBLIC_LEGAL_NOTICE_MODE", "SHOW_ONLY");
    const user = userEvent.setup();
    const captured = captureBody("/api/auth/signup/email");
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await fillEmailInfo(user);
    expect((await screen.findByRole("group", { name: NOTICE_TITLE })).textContent).toBe(
      `${NOTICE_TITLE}${NOTICE_BODY}`,
    );
    expect(screen.queryByRole("checkbox", { name: "위 내용을 확인했습니다." })).toBeNull();
    await user.click(screen.getByRole("button", { name: "다음" }));
    await screen.findByRole("heading", { name: "비밀번호 설정" });
    await user.type(screen.getByLabelText(/^비밀번호 설정\*?$/), "abcd1234!");
    await user.type(screen.getByLabelText(/^비밀번호 확인/), "abcd1234!");
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/office/start"));
    expect(port.record).not.toHaveBeenCalled();
    expectOnlyTermsAgreed(captured);
  });
});

describe("① 회원가입 서비스 이용 권한 안내(카카오 가입)", () => {
  async function fillKakao(user: ReturnType<typeof userEvent.setup>) {
    await screen.findByRole("heading", { name: "카카오 회원가입" });
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
    await user.click(screen.getByLabelText(/이용약관에 동의합니다/));
  }

  it("원문 그대로 보이고 확인 전에는 회원가입하기가 막혀 있다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<KakaoSignupForm />);
    await fillKakao(user);
    const group = screen.getByRole("group", { name: NOTICE_TITLE });
    expect(group.textContent).toBe(`${NOTICE_TITLE}${NOTICE_BODY}위 내용을 확인했습니다.`);
    expect((legalNoticeCheckbox() as HTMLInputElement).checked).toBe(false);
    expect(
      (screen.getByRole("button", { name: "회원가입하기" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.type(screen.getByLabelText(/^이름/), "{Enter}");
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(port.record).not.toHaveBeenCalled();
  });

  it("확인하면 가입하고 확인 기록 포트를 한 번 부른다", async () => {
    const user = userEvent.setup();
    const captured = captureBody("/api/auth/signup/kakao");
    renderWithQuery(<KakaoSignupForm />);
    await fillKakao(user);
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/office/start"));
    expect(port.record).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ path: "SIGNUP", version: "2026-12-24.v1" }),
    );
    expectOnlyTermsAgreed(captured);
  });

  it("SHOW_ONLY에서는 확인 없이 가입하고 포트를 부르지 않는다", async () => {
    vi.stubEnv("NEXT_PUBLIC_LEGAL_NOTICE_MODE", "SHOW_ONLY");
    const user = userEvent.setup();
    captureBody("/api/auth/signup/kakao");
    renderWithQuery(<KakaoSignupForm />);
    await fillKakao(user);
    expect(screen.queryByRole("checkbox", { name: "위 내용을 확인했습니다." })).toBeNull();
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/office/start"));
    expect(port.record).not.toHaveBeenCalled();
  });
});

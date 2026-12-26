// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMockAccountState } from "@/mocks/handlers/account";
import { resetMockAuthState } from "@/mocks/handlers/auth";
import { errorResponse } from "@/mocks/error-responses";
import { mockLegalNoticeCatalogItems } from "@/mocks/handlers/legal-notices";
import { server, startMockServer } from "@/mocks/server";
import { confirmLegalNotice, legalNoticeCheckbox } from "@/shared/testing/legal-notice";
import { KakaoSignupForm } from "./kakao-signup-form";
import { SignupEmailFlow } from "./signup-email-flow";
import { resetSignupDraftMemory } from "../model/signup-draft";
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
  vi.unstubAllEnvs();
});

afterAll(() => stopServer());

const VALID_TOKEN = "valid-token-0000000000";
const NOTICE_TITLE = "서비스 이용 권한 안내";
const NOTICE_BODY =
  "사이로는 공인중개사무소의 업무와 정보 관리를 돕는 소프트웨어 서비스입니다. 이용자를 대신해 부동산 중개행위를 하거나 공인중개사 자격을 부여하지 않습니다. 사이로에서 정해지는 계정 역할(대표·직원)과 기능 이용 권한은 법에 따른 중개행위 권한과 별개입니다.";

type Captured = { body?: Record<string, unknown> };

// 격리 환경에서 확인한 BE 400 계약: 확인 값 누락은 legalNoticeConfirmation REQUIRED, 항목 코드 불일치는 itemCode INVALID_VALUE.
const REJECTIONS = [
  {
    name: "확인 값이 없다",
    field: "legalNoticeConfirmation",
    code: "REQUIRED",
    copy: "고지 내용을 확인해 주세요.",
    stillChecked: true,
  },
  {
    name: "항목 코드가 다르다",
    field: "itemCode",
    code: "INVALID_VALUE",
    copy: "화면이 오래되었을 수 있습니다. 새로고침한 뒤 다시 시도해 주세요.",
    stillChecked: false,
  },
] as const;

function rejection(field: string, code: string) {
  return errorResponse(400, "INVALID_REQUEST", "검증 실패", {
    fieldErrors: [{ field, code, message: "검증 실패" }],
  });
}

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

/** 약관 동의 목록에는 법적 고지 값이 섞이지 않는다. 확인 값은 별도 필드로만 간다. */
function expectOnlyTermsAgreed(captured: Captured) {
  const agreed = captured.body?.agreedTerms as Array<{ termsCode: string }>;
  const codes = agreed.map((item) => item.termsCode);
  expect(codes).toContain("TOS");
  expect(codes.every((code) => ["TOS", "PRIVACY", "MARKETING"].includes(code))).toBe(true);
  expect(JSON.stringify(captured.body?.agreedTerms)).not.toMatch(/LN_|2026-12-24/);
}

/** 서버 카탈로그가 준 항목 코드·버전·내용 해시를 그대로 돌려보냈는지 본다. */
async function expectLegalConfirmationSent(captured: Captured) {
  const items = await mockLegalNoticeCatalogItems();
  const signup = items.find((item) => item.routeCode === "SIGNUP");
  expect(captured.body?.legalNoticeConfirmation).toEqual({
    itemCode: "LN_SIGNUP_ROLE_SCOPE",
    version: "2026-12-24.v1",
    contentHash: signup?.contentHash,
  });
}

async function waitForNoticeReady() {
  await waitFor(() => expect((legalNoticeCheckbox() as HTMLInputElement).disabled).toBe(false));
}

describe("① 회원가입 서비스 이용 권한 안내(이메일 가입)", () => {
  it("원문 그대로 보이고 체크박스는 해제되어 있으며 다음 버튼이 막혀 있다", async () => {
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    const group = await screen.findByRole("group", { name: NOTICE_TITLE });
    await waitForNoticeReady();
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

  it("확인한 뒤 가입하면 요청 본문에 카탈로그 값 그대로 legalNoticeConfirmation을 싣고 약관 동의 목록에는 섞지 않는다", async () => {
    const user = userEvent.setup();
    const captured = captureBody("/api/auth/signup/email");
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await fillEmailInfo(user);
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "다음" }));
    await screen.findByRole("heading", { name: "비밀번호 설정" });
    await user.type(screen.getByLabelText(/^비밀번호 설정\*?$/), "abcd1234!");
    await user.type(screen.getByLabelText(/^비밀번호 확인/), "abcd1234!");
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/office/start"));
    await expectLegalConfirmationSent(captured);
    expectOnlyTermsAgreed(captured);
  });

  it("안내 문구를 받지 못하면 확인 체크와 다음이 막히고 입력은 보존되며 다시 시도하면 풀린다", async () => {
    const user = userEvent.setup();
    let calls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        calls += 1;
        if (calls === 1) return errorResponse(500, "INTERNAL_ERROR", "서버 오류");
        return HttpResponse.json({ items: await mockLegalNoticeCatalogItems() });
      }),
    );
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await fillEmailInfo(user);
    expect((await screen.findByRole("alert")).textContent).toContain("안내 문구");
    expect((legalNoticeCheckbox() as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "다음" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText(/^이름/) as HTMLInputElement).value).toBe("김중개");
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    await waitForNoticeReady();
    await confirmLegalNotice(user);
    expect((screen.getByRole("button", { name: "다음" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect((screen.getByLabelText(/^이름/) as HTMLInputElement).value).toBe("김중개");
  });

  it("서버가 안내 문구가 바뀌었다고(409) 하면 첫 단계로 돌아와 입력을 보존한 채 다시 확인하게 한다", async () => {
    const user = userEvent.setup();
    let catalogCalls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        catalogCalls += 1;
        return HttpResponse.json({ items: await mockLegalNoticeCatalogItems() });
      }),
      http.post("/api/auth/signup/email", () =>
        errorResponse(409, "LEGAL_NOTICE_STALE", "문구가 바뀌었습니다."),
      ),
    );
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await fillEmailInfo(user);
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "다음" }));
    await screen.findByRole("heading", { name: "비밀번호 설정" });
    await user.type(screen.getByLabelText(/^비밀번호 설정\*?$/), "abcd1234!");
    await user.type(screen.getByLabelText(/^비밀번호 확인/), "abcd1234!");
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    await screen.findByText("기본 가입 정보 입력");
    expect(screen.getByText(/안내 문구가 바뀌었습니다/)).toBeTruthy();
    await waitFor(() => expect(catalogCalls).toBe(2));
    await waitForNoticeReady();
    expect((legalNoticeCheckbox() as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText(/^이름/) as HTMLInputElement).value).toBe("김중개");
    expect((screen.getByRole("button", { name: "다음" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("SHOW_ONLY에서는 체크박스 없이 안내만 보이고 확인 없이 가입하며 확인 값을 싣지 않는다", async () => {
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
    expect(captured.body).not.toHaveProperty("legalNoticeConfirmation");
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
    await waitForNoticeReady();
    expect(group.textContent).toBe(`${NOTICE_TITLE}${NOTICE_BODY}위 내용을 확인했습니다.`);
    expect((legalNoticeCheckbox() as HTMLInputElement).checked).toBe(false);
    expect(
      (screen.getByRole("button", { name: "회원가입하기" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.type(screen.getByLabelText(/^이름/), "{Enter}");
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("확인하면 가입하고 요청 본문에 카탈로그 값 그대로 legalNoticeConfirmation을 싣는다", async () => {
    const user = userEvent.setup();
    const captured = captureBody("/api/auth/signup/kakao");
    renderWithQuery(<KakaoSignupForm />);
    await fillKakao(user);
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/office/start"));
    await expectLegalConfirmationSent(captured);
    expectOnlyTermsAgreed(captured);
  });

  it("SHOW_ONLY에서는 확인 없이 가입하고 확인 값을 싣지 않는다", async () => {
    vi.stubEnv("NEXT_PUBLIC_LEGAL_NOTICE_MODE", "SHOW_ONLY");
    const user = userEvent.setup();
    const captured = captureBody("/api/auth/signup/kakao");
    renderWithQuery(<KakaoSignupForm />);
    await fillKakao(user);
    expect(screen.queryByRole("checkbox", { name: "위 내용을 확인했습니다." })).toBeNull();
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/office/start"));
    expect(captured.body).not.toHaveProperty("legalNoticeConfirmation");
  });

  it("서버가 안내 문구가 바뀌었다고(409) 하면 입력을 보존한 채 다시 확인하게 한다", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/auth/signup/kakao", () =>
        errorResponse(409, "LEGAL_NOTICE_STALE", "문구가 바뀌었습니다."),
      ),
    );
    renderWithQuery(<KakaoSignupForm />);
    await fillKakao(user);
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    expect((await screen.findByText(/안내 문구가 바뀌었습니다/)).textContent).toBeTruthy();
    await waitForNoticeReady();
    expect((legalNoticeCheckbox() as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText(/^휴대폰 번호/) as HTMLInputElement).value).toBe("010-1234-5678");
    expect(
      (screen.getByRole("button", { name: "회원가입하기" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe.each(REJECTIONS)("서버가 고지 확인 값을 거절하면($name)", (item) => {
  it("이메일 가입은 첫 단계로 돌아와 입력을 보존하고 안내 문구를 보인다", async () => {
    const user = userEvent.setup();
    server.use(http.post("/api/auth/signup/email", () => rejection(item.field, item.code)));
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await fillEmailInfo(user);
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "다음" }));
    await screen.findByRole("heading", { name: "비밀번호 설정" });
    await user.type(screen.getByLabelText(/^비밀번호 설정\*?$/), "abcd1234!");
    await user.type(screen.getByLabelText(/^비밀번호 확인/), "abcd1234!");
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    await screen.findByText("기본 가입 정보 입력");
    expect(await screen.findByText(item.copy)).toBeTruthy();
    await waitForNoticeReady();
    expect((legalNoticeCheckbox() as HTMLInputElement).checked).toBe(item.stillChecked);
    expect((screen.getByLabelText(/^이름/) as HTMLInputElement).value).toBe("김중개");
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("카카오 가입은 입력을 보존한 채 안내 문구를 보인다", async () => {
    const user = userEvent.setup();
    server.use(http.post("/api/auth/signup/kakao", () => rejection(item.field, item.code)));
    renderWithQuery(<KakaoSignupForm />);
    await screen.findByRole("heading", { name: "카카오 회원가입" });
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
    await user.click(screen.getByLabelText(/이용약관에 동의합니다/));
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    expect(await screen.findByText(item.copy)).toBeTruthy();
    await waitForNoticeReady();
    expect((legalNoticeCheckbox() as HTMLInputElement).checked).toBe(item.stillChecked);
    expect((screen.getByLabelText(/^휴대폰 번호/) as HTMLInputElement).value).toBe("010-1234-5678");
    expect(navigation.replace).not.toHaveBeenCalled();
  });
});

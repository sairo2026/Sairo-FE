// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MOCK_ME,
  resetMockAccountState,
  setMockPhoneVerificationRequired,
  setMockMe,
  setMockTermsVersion,
} from "@/mocks/handlers/account";
import { resetMockAuthState } from "@/mocks/handlers/auth";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { server, startMockServer } from "@/mocks/server";
import { KakaoSignupForm } from "./kakao-signup-form";
import { PhoneVerificationField } from "./phone-verification-field";
import { SignupEmailFlow } from "./signup-email-flow";
import {
  clearSignupDraftForSessionChange,
  loadSignupDraft,
  resetSignupDraftMemory,
} from "../model/signup-draft";
import { confirmLegalNotice } from "@/shared/testing/legal-notice";
import { renderWithQuery } from "./test-utils";
import { useState } from "react";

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
  setMockPhoneVerificationRequired(true);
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

async function verifyPhone(user: ReturnType<typeof userEvent.setup>, code = "123456") {
  await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
  await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
  await user.type(await screen.findByLabelText(/^인증번호/), code);
  await user.click(screen.getByRole("button", { name: "확인" }));
}

async function fillInfoStep(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByText("기본 가입 정보 입력");
  await user.type(screen.getByLabelText(/^이름/), "김중개");
  await verifyPhone(user);
  await waitFor(() => expect(screen.getAllByText("인증이 완료되었습니다.")).toHaveLength(2));
  await user.click(screen.getByLabelText(/이용약관에 동의합니다/));
  await confirmLegalNotice(user);
}

/** setup.ts가 대체한 localStorage 인스턴스의 프로토타입(전역 Storage.prototype과 다를 수 있다). */
function storagePrototype(): Storage {
  return Object.getPrototypeOf(window.localStorage) as Storage;
}

describe("이메일 가입 기본 정보", () => {
  it("회원 세션이 바뀌면 열린 가입 폼의 이전 인증과 입력을 폐기한다", async () => {
    setMockPhoneVerificationRequired(false);
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await screen.findByText("인증이 완료되었습니다.");
    await user.type(screen.getByLabelText(/^이름/), "이전 가입자");
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
    expect(loadSignupDraft().name).toBe("");
    expect(loadSignupDraft().phone).toBe("");
    act(clearSignupDraftForSessionChange);
    expect(screen.queryByText("인증이 완료되었습니다.")).toBeNull();
    expect(screen.queryByLabelText(/^휴대폰 번호/)).toBeNull();
    expect(screen.queryByLabelText(/^이름/)).toBeNull();
    expect(screen.getByLabelText(/^이메일 인증/)).toHaveProperty("value", "");
  });

  it("서버 약관의 원문 버전이 없으면 전체 동의를 막고 정확한 오류를 안내한다", async () => {
    setMockTermsVersion("9.9");
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await screen.findByText("기본 가입 정보 입력");
    expect(screen.getByRole("checkbox", { name: "필수 약관 전체 동의" })).toHaveProperty(
      "disabled",
      true,
    );
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(screen.getAllByText(/약관 버전이 갱신되었습니다/).length).toBeGreaterThan(0);
    expect(screen.queryByText("이용약관에 동의해야 가입할 수 있습니다.")).toBeNull();
  });
  it("이메일 입력 화면에서 약관을 불러와도 인증 전까지 동의는 받지 않는다", async () => {
    renderWithQuery(<SignupEmailFlow />);
    expect(screen.getByText("약관을 불러오는 중입니다.")).not.toBeNull();
    await screen.findByLabelText(/^이메일 인증/);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /전문 보기/ })).toBeNull();
  });

  it("링크를 확인하는 동안에는 입력을 막고 인증 성공 후 카탈로그 항목을 그대로 표시한다", async () => {
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    expect(screen.getByText("이메일 인증을 확인하는 중입니다.")).not.toBeNull();
    expect(screen.queryByLabelText(/^이름/)).toBeNull();
    expect(screen.queryByLabelText(/^휴대폰 번호/)).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(await screen.findByLabelText(/이용약관에 동의합니다/)).not.toBeNull();
    expect(screen.getByText("개인정보처리방침을 확인했습니다.")).not.toBeNull();
    expect(screen.getByLabelText(/광고성 정보를 받고/)).not.toBeNull();
    expect(screen.getAllByRole("button", { name: /전문 보기/ })).toHaveLength(3);
    expect(screen.getAllByText("시행 버전 1.0")).toHaveLength(2);
  });

  it("약관 목록을 불러오지 못하면 오류 화면에서 다시 시도할 수 있다", async () => {
    server.use(http.get("/api/terms", () => mockErrors.server()));
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow />);
    expect(await screen.findByRole("button", { name: /다시 시도/ })).not.toBeNull();
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: /다시 시도/ }));
    expect(await screen.findByText("기본 가입 정보 입력")).not.toBeNull();
  });

  it("시행 중인 약관이 하나도 없으면 가입할 수 없다는 빈 화면을 보여준다", async () => {
    server.use(http.get("/api/terms", () => Response.json({ items: [] })));
    renderWithQuery(<SignupEmailFlow />);
    expect(await screen.findByText("지금은 가입할 수 없습니다")).not.toBeNull();
  });

  it("이메일 형식이 틀리면 링크를 보내지 않는다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow />);
    await screen.findByText("기본 가입 정보 입력");
    await user.type(screen.getByLabelText(/^이메일 인증/), "bad");
    await user.click(screen.getByRole("button", { name: "인증 링크 받기" }));
    expect(await screen.findByText("이메일 주소를 올바르게 입력해 주세요.")).not.toBeNull();
  });

  it("인증 링크 요청을 접수하면 메일함 확인과 재발송 대기를 안내한다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow />);
    await screen.findByText("기본 가입 정보 입력");
    await user.type(screen.getByLabelText(/^이메일 인증/), "new@example.com");
    await user.click(screen.getByRole("button", { name: "인증 링크 받기" }));
    expect(await screen.findByText(/인증 링크 요청을 접수했습니다.*60초 뒤 재발송/)).not.toBeNull();
    expect(screen.getByText(/받은편지함과 스팸함을 확인/)).not.toBeNull();
    expect(screen.queryByText(/인증 링크를 보냈습니다/)).toBeNull();
    expect(screen.getByText(/30분 동안 한 번만/)).not.toBeNull();
    expect(screen.queryByLabelText(/^이름/)).toBeNull();
    expect(
      screen.getByText(
        "메일의 링크를 열면 그 화면에서 가입이 이어집니다. 다시 보내면 이전 링크는 쓸 수 없습니다.",
      ),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "재발송" }).hasAttribute("disabled")).toBe(true);
  });

  it("이메일 앞뒤에 공백이 붙어 있어도 공백을 지우고 링크를 보낸다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow />);
    await screen.findByText("기본 가입 정보 입력");
    await user.type(screen.getByLabelText(/^이메일 인증/), "  new@example.com  ");
    await user.click(screen.getByRole("button", { name: "인증 링크 받기" }));
    expect(await screen.findByText(/인증 링크 요청을 접수했습니다/)).not.toBeNull();
    expect(screen.queryByText("이메일 주소를 올바르게 입력해 주세요.")).toBeNull();
  });

  it("인증 전에는 이름·휴대폰·동의를 받지 않고 Enter로 링크를 요청한다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow />);
    const email = await screen.findByLabelText(/^이메일 인증/);
    expect(screen.queryByLabelText(/^이름/)).toBeNull();
    expect(screen.queryByLabelText(/^휴대폰/)).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "다음" })).toBeNull();
    await user.type(email, "step@example.com{Enter}");
    expect(await screen.findByText(/인증 링크 요청을 접수했습니다/)).toBeTruthy();
    expect(screen.queryByLabelText(/^이름/)).toBeNull();
    expect(screen.queryByLabelText(/^휴대폰/)).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "다음" })).toBeNull();
  });

  it("인증 전에는 등록된 이메일에도 같은 인증 링크 완료 안내를 보여준다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow />);
    await screen.findByText("기본 가입 정보 입력");
    await user.type(screen.getByLabelText(/^이메일 인증/), "registered@example.com");
    await user.click(screen.getByRole("button", { name: "인증 링크 받기" }));
    expect(await screen.findByText(/인증 링크 요청을 접수했습니다/)).not.toBeNull();
    expect(screen.queryByText(/이미 가입된/)).toBeNull();
    expect(screen.queryByRole("link", { name: "비밀번호 찾기" })).toBeNull();
  });

  it.each([
    [409, "EMAIL_ALREADY_REGISTERED"],
    [503, "EMAIL_DELIVERY_UNAVAILABLE"],
  ])("구형 서버의 %s %s 사유가 있어도 같은 요청 안내를 보여준다", async (status, code) => {
    server.use(
      http.post("/api/auth/signup/email/verification", () =>
        errorResponse(status, code, "내부 발송 사유"),
      ),
    );
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow />);
    await screen.findByText("기본 가입 정보 입력");
    await user.type(screen.getByLabelText(/^이메일 인증/), "registered@example.com");
    await user.click(screen.getByRole("button", { name: "인증 링크 받기" }));
    expect(
      await screen.findByText("인증 링크를 요청하지 못했습니다. 다시 시도해 주세요."),
    ).toBeTruthy();
    expect(screen.queryByText(/내부 발송 사유/)).toBeNull();
  });

  it("응답이 늦어도 이전 이메일의 접수 상태와 대기 시간을 새 이메일에 적용하지 않는다", async () => {
    let respond: (value: Response) => void = () => {};
    const response = new Promise<Response>((resolve) => {
      respond = resolve;
    });
    const requested = vi.fn();
    server.use(
      http.post("/api/auth/signup/email/verification", async () => {
        requested();
        return response;
      }),
    );
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow />);
    await screen.findByText("기본 가입 정보 입력");
    const email = screen.getByLabelText(/^이메일 인증/);
    await user.type(email, "before@example.com");
    await user.click(screen.getByRole("button", { name: "인증 링크 받기" }));
    await waitFor(() => expect(requested).toHaveBeenCalledOnce());
    await user.clear(email);
    await user.type(email, "after@example.com");
    respond(Response.json({ accepted: true, resendAfterSeconds: 60 }, { status: 202 }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "인증 링크 받기" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    expect(screen.queryByText(/인증 링크 요청을 접수했습니다/)).toBeNull();
  });

  it("주소 인증 뒤 기존 계정의 복구 수단을 POST 본문으로 확인한다", async () => {
    const check = vi.fn();
    server.use(
      http.post("/api/auth/signup/email/verify", () =>
        Response.json({ verifiedEmailTicket: "existing-email-proof", existingAccountFound: true }),
      ),
      http.post("/api/auth/recovery-options", async ({ request }) => {
        check(new URL(request.url).search, await request.json());
        return Response.json({
          existingAccountFound: true,
          availableLoginMethods: ["EMAIL"],
          passwordResetAvailable: true,
        });
      }),
    );
    window.history.replaceState(null, "", `/signup/verify-email?token=${VALID_TOKEN}`);
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);

    expect(await screen.findByText("이미 가입된 계정이 있습니다.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "이메일로 로그인" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "비밀번호 찾기" })).toBeTruthy();
    expect(window.location.search).toBe("");
    expect(check).toHaveBeenCalledExactlyOnceWith("", {
      verifiedEmailTicket: "existing-email-proof",
    });
    await user.click(screen.getByRole("button", { name: "가입 화면으로 돌아가기" }));
    expect(await screen.findByRole("button", { name: "인증 링크 받기" })).toBeTruthy();
  });

  it("링크 발송이 너무 잦으면 기다릴 시간을 알려준다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow />);
    await screen.findByText("기본 가입 정보 입력");
    await user.type(screen.getByLabelText(/^이메일 인증/), "limited@example.com");
    await user.click(screen.getByRole("button", { name: "인증 링크 받기" }));
    expect((await screen.findByText(/2분 뒤에 다시 시도/)).getAttribute("role")).toBe("alert");
    expect(screen.getByRole("button", { name: "인증 링크 받기" }).hasAttribute("disabled")).toBe(
      true,
    );
  });

  it("가입 입력은 저장소에 쓰지 않고 같은 탭에서 화면을 다시 열면 이어지며 새로고침하면 비어 있다", async () => {
    window.localStorage.setItem("sairo.signup.draft", JSON.stringify({ name: "옛값", savedAt: 1 }));
    const setItem = vi.spyOn(storagePrototype(), "setItem");
    const user = userEvent.setup();
    try {
      const first = renderWithQuery(<SignupEmailFlow />);
      await screen.findByText("기본 가입 정보 입력");
      await user.type(screen.getByLabelText(/^이메일 인증/), "memory@example.com");
      expect(setItem).not.toHaveBeenCalled();
      expect(window.localStorage.getItem("sairo.signup.draft")).toBeNull();
      expect(window.sessionStorage.length).toBe(0);
      first.unmount();

      renderWithQuery(<SignupEmailFlow />);
      await screen.findByText("기본 가입 정보 입력");
      expect((screen.getByLabelText(/^이메일 인증/) as HTMLInputElement).value).toBe(
        "memory@example.com",
      );
      cleanup();

      resetSignupDraftMemory();
      renderWithQuery(<SignupEmailFlow />);
      await screen.findByText("기본 가입 정보 입력");
      expect((screen.getByLabelText(/^이메일 인증/) as HTMLInputElement).value).toBe("");
    } finally {
      setItem.mockRestore();
    }
  });

  it("인증 링크로 열면 토큰을 확인해 인증 완료로 표시하고 주소에서 토큰을 지운다", async () => {
    window.history.replaceState(null, "", `/signup/verify-email?token=${VALID_TOKEN}`);
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    expect(screen.getByText("이메일 인증을 확인하는 중입니다.")).not.toBeNull();
    await screen.findByText("기본 가입 정보 입력");
    expect(screen.getByText("인증이 완료되었습니다.")).not.toBeNull();
    expect(
      screen.getByText("새로고침하면 다시 인증해야 합니다. 인증 후 10분 안에 가입을 마쳐 주세요."),
    ).not.toBeNull();
    expect(window.location.search).toBe("");
  });

  it("만료된 인증 링크는 오류와 함께 새 링크를 받도록 안내한다", async () => {
    renderWithQuery(<SignupEmailFlow token="expired-token-000000" />);
    expect((await screen.findAllByRole("alert"))[0]?.textContent).toContain(
      "인증 링크를 쓸 수 있는 시간(30분)이 지났습니다",
    );
    expect(screen.getByRole("button", { name: "인증 링크 받기" })).not.toBeNull();
    expect(screen.queryByLabelText(/^이름/)).toBeNull();
    expect(screen.queryByLabelText(/^휴대폰 번호/)).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("이미 사용한 인증 링크도 같은 방식으로 안내한다", async () => {
    renderWithQuery(<SignupEmailFlow token="used-token-0000000000" />);
    const alert = (await screen.findAllByRole("alert"))[0];
    expect(alert?.textContent).toContain("더 이상 쓸 수 없는 인증 링크입니다");
    expect(alert?.textContent).toContain("가장 최근 메일의 링크");
  });

  it("새 링크 요청이 실패해도 지난 링크 오류를 함께 남기지 않는다", async () => {
    server.use(http.post("/api/auth/signup/email/verification", () => mockErrors.server()));
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow token="used-token-0000000000" />);
    await screen.findByText(/더 이상 쓸 수 없는 인증 링크입니다/);
    await user.type(screen.getByLabelText(/^이메일 인증/), "new@example.com");
    await user.click(screen.getByRole("button", { name: "인증 링크 받기" }));
    await waitFor(() =>
      expect(screen.queryByText(/더 이상 쓸 수 없는 인증 링크입니다/)).toBeNull(),
    );
    expect(await screen.findAllByRole("alert")).toHaveLength(1);
  });

  it("인증 뒤 이름과 필수 약관이 비어 있으면 다음으로 가지 않는다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await screen.findByText("기본 가입 정보 입력");
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(await screen.findByText(/이름을 1자 이상/)).not.toBeNull();
    expect(screen.getByText("인증이 완료되었습니다.")).toBeTruthy();
    expect(screen.getByText("이용약관에 동의해야 가입할 수 있습니다.")).not.toBeNull();
    expect(screen.queryByText("비밀번호 설정")).toBeNull();
  });

  it("필수 이용약관만 체크해도 가입을 이어 가고 선택 항목은 따로 고른다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await screen.findByText("기본 가입 정보 입력");
    const tos = screen.getByLabelText(/이용약관에 동의합니다/) as HTMLInputElement;
    const marketing = screen.getByLabelText(/광고성 정보를 받고/) as HTMLInputElement;
    expect(tos.checked).toBe(false);
    expect(marketing.checked).toBe(false);
    await user.click(marketing);
    expect(tos.checked).toBe(false);
    expect(marketing.checked).toBe(true);
    const allRequired = screen.getByLabelText(/필수 약관 전체 동의/) as HTMLInputElement;
    expect(allRequired.checked).toBe(false);
    await user.click(allRequired);
    expect(tos.checked).toBe(true);
    expect(marketing.checked).toBe(true);
    await user.click(allRequired);
    expect(tos.checked).toBe(false);
    expect(marketing.checked).toBe(true);
  });

  it("개인정보처리방침은 체크 없는 열람 고지로 보여준다", async () => {
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await screen.findByText("기본 가입 정보 입력");
    expect(screen.getByText("개인정보처리방침을 확인했습니다.")).not.toBeNull();
    expect(screen.queryByLabelText(/개인정보처리방침을 확인했습니다/)).toBeNull();
    expect(screen.getByText(/개인정보처리방침에 따라 처리됩니다/)).not.toBeNull();
  });

  it("전문 보기는 약관 본문을 대화상자로 보여준다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await screen.findByText("기본 가입 정보 입력");
    await user.click(screen.getByRole("button", { name: "이용약관 전문 보기" }));
    const dialog = await screen.findByRole("dialog", { name: "서비스 이용 약관 동의" });
    expect(within(dialog).getByRole("heading", { name: "제1조 (목적)" })).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "닫기" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("수집·이용 안내표와 휴대폰 번호 안내를 문서 문구대로 보여준다", async () => {
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await screen.findByText("기본 가입 정보 입력");
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(9);
    expect(within(table).getByText("기록한 날부터 1년")).not.toBeNull();
    expect(
      screen.getByText(/입력한 휴대폰 번호는 계정 소유 확인과 계정 복구에만 사용합니다/),
    ).not.toBeNull();
    expect(screen.getByText(/동의를 거부할 권리가 있으며/)).not.toBeNull();
  });
});

describe("휴대폰 본인확인", () => {
  function Harness() {
    const [phone, setPhone] = useState("");
    const [ticket, setTicket] = useState<string | null>(null);
    return (
      <>
        <PhoneVerificationField
          purpose="SIGNUP"
          phone={phone}
          onPhoneChange={setPhone}
          isVerified={ticket !== null}
          onVerified={setTicket}
          onReset={() => setTicket(null)}
        />
        <p data-testid="ticket">{ticket ?? "없음"}</p>
      </>
    );
  }

  it("번호 형식이 틀리면 발송하지 않는다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<Harness />);
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "0101234");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    expect(await screen.findByText(/010-0000-0000 형식/)).not.toBeNull();
  });

  it("발송하면 입력 중 하이픈을 붙이고 6자리 입력과 5분 타이머를 보여준다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<Harness />);
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
    expect((screen.getByLabelText(/^휴대폰 번호/) as HTMLInputElement).value).toBe("010-1234-5678");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    expect(await screen.findByLabelText(/^인증번호/)).not.toBeNull();
    expect(screen.getByRole("timer").textContent).toBe("5:00");
    expect(screen.getByText(/60초 뒤 재발송/)).not.toBeNull();
    expect(screen.getByText(/문자가 오지 않으면 번호가 맞는지 확인한 뒤 재발송/)).not.toBeNull();
    expect(screen.getByRole("button", { name: "재발송" }).hasAttribute("disabled")).toBe(true);
  });

  it("인증번호가 맞으면 완료 상태가 되고 티켓을 넘긴다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<Harness />);
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    await user.type(await screen.findByLabelText(/^인증번호/), "123456");
    await user.click(screen.getByRole("button", { name: "확인" }));
    expect(await screen.findByText("인증이 완료되었습니다.")).not.toBeNull();
    expect(screen.getByTestId("ticket").textContent).toBe("phone-ticket:010-1234-5678");
  });

  it("6자리가 아니면 확인하지 않는다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<Harness />);
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    await user.type(await screen.findByLabelText(/^인증번호/), "123");
    await user.click(screen.getByRole("button", { name: "확인" }));
    expect(await screen.findByText("인증번호 6자리를 입력해 주세요.")).not.toBeNull();
  });

  it("인증번호가 틀리면 같은 칸에서 다시 입력하게 한다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<Harness />);
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    await user.type(await screen.findByLabelText(/^인증번호/), "000000");
    await user.click(screen.getByRole("button", { name: "확인" }));
    expect(await screen.findByText(/인증번호가 맞지 않습니다\. 4회 더/)).not.toBeNull();
    expect(screen.getByLabelText(/^인증번호/)).not.toBeNull();
  });

  it("남은 입력 횟수가 0이면 새 인증번호를 받도록 안내한다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<Harness />);
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    await user.type(await screen.findByLabelText(/^인증번호/), "000005");
    await user.click(screen.getByRole("button", { name: "확인" }));
    expect(await screen.findByText(/새 인증번호를 받아 주세요/)).not.toBeNull();
    expect(screen.queryByLabelText(/^인증번호/)).toBeNull();
  });

  it("시간이 지나면 새 인증번호를 받도록 안내한다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<Harness />);
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    await user.type(await screen.findByLabelText(/^인증번호/), "999999");
    await user.click(screen.getByRole("button", { name: "확인" }));
    expect(await screen.findByText(/새 인증번호를 받아 주세요/)).not.toBeNull();
    expect(screen.queryByLabelText(/^인증번호/)).toBeNull();
  });

  it("5회 틀려 폐기되면 새 인증번호를 받도록 안내한다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<Harness />);
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    await user.type(await screen.findByLabelText(/^인증번호/), "111111");
    await user.click(screen.getByRole("button", { name: "확인" }));
    expect(await screen.findByText(/5회 틀렸거나/)).not.toBeNull();
  });

  it("발송이 너무 잦으면 응답이 알려준 시간만큼 재발송을 막는다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<Harness />);
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01099999999");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    expect(await screen.findByText(/30초 뒤에 다시 시도/)).not.toBeNull();
    expect(screen.getByRole("button", { name: "인증번호 받기" }).hasAttribute("disabled")).toBe(
      true,
    );
  });

  it("인증 뒤 번호를 바꾸면 완료 상태를 되돌린다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<Harness />);
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    await user.type(await screen.findByLabelText(/^인증번호/), "123456");
    await user.click(screen.getByRole("button", { name: "확인" }));
    await screen.findByText("인증이 완료되었습니다.");
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "1");
    expect(screen.getByTestId("ticket").textContent).toBe("없음");
  });

  it("서버 오류는 일반 문구로 안내한다", async () => {
    server.use(http.post("/api/auth/phone-verification", () => mockErrors.server()));
    const user = userEvent.setup();
    renderWithQuery(<Harness />);
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    expect(await screen.findByText(/서버에서 요청을 처리하지 못했습니다/)).not.toBeNull();
  });
});

describe("이메일 가입 완료", () => {
  async function toPasswordStep(user: ReturnType<typeof userEvent.setup>) {
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await fillInfoStep(user);
    await user.click(screen.getByRole("button", { name: "다음" }));
    await screen.findByRole("heading", { name: "비밀번호 설정" });
  }

  it("인증과 약관을 마치면 비밀번호를 정해 가입하고 접근 상태에 맞는 화면으로 간다", async () => {
    const user = userEvent.setup();
    await toPasswordStep(user);
    await user.type(screen.getByLabelText(/^비밀번호 설정\*?$/), "abcd1234!");
    await user.type(screen.getByLabelText(/^비밀번호 확인/), "abcd1234!");
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/office/start"));
  });

  it("비밀번호가 8자보다 짧거나 12자보다 길면 안내한다", async () => {
    const user = userEvent.setup();
    await toPasswordStep(user);
    await user.type(screen.getByLabelText(/^비밀번호 설정\*?$/), "abc");
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    expect(await screen.findByText("8~12자 이내로 설정해 주세요.")).not.toBeNull();
    await user.clear(screen.getByLabelText(/^비밀번호 설정\*?$/));
    await user.type(screen.getByLabelText(/^비밀번호 설정\*?$/), "abcd1234abcd1");
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    expect(await screen.findByText("8~12자 이내로 설정해 주세요.")).not.toBeNull();
  });

  it("안전성이 낮은 비밀번호는 막고 두 칸이 다르면 안내한다", async () => {
    const user = userEvent.setup();
    await toPasswordStep(user);
    await user.type(screen.getByLabelText(/^비밀번호 설정\*?$/), "12345678");
    await user.type(screen.getByLabelText(/^비밀번호 확인/), "1234567");
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    expect(await screen.findByText(/안전성이 낮은 비밀번호/)).not.toBeNull();
    expect(screen.getByText("비밀번호가 일치하지 않습니다.")).not.toBeNull();
  });

  it("입력한 비밀번호의 강도를 표시한다", async () => {
    const user = userEvent.setup();
    await toPasswordStep(user);
    await user.type(screen.getByLabelText(/^비밀번호 설정\*?$/), "abcdefgh");
    expect(screen.getByText(/^강도 약함 · 영문 대소문자·숫자·특수문자를/)).not.toBeNull();
    await user.clear(screen.getByLabelText(/^비밀번호 설정\*?$/));
    await user.type(screen.getByLabelText(/^비밀번호 설정\*?$/), "Abcd1234!x");
    // 쓸 수 있는 비밀번호에는 강도를 붙이지 않는다.
    expect(screen.queryByText(/^강도 /)).toBeNull();
    const password = screen.getByLabelText(/^비밀번호 설정\*?$/);
    await user.type(password, "yzw");
    expect(screen.queryByText(/^강도 /)).toBeNull();
    expect(screen.getByText("8~12자 이내로 설정해 주세요.")).not.toBeNull();
    await user.clear(password);
    await user.type(password, "abcd1234");
    expect(screen.queryByText(/^강도 /)).toBeNull();
    expect(screen.getByText(/안전성이 낮은 비밀번호/)).not.toBeNull();
    expect(screen.getByText(/특수문자 조합은 권장 사항입니다/)).not.toBeNull();
  });

  it("서버가 비밀번호를 거부하면 그 칸에 사유를 보여준다", async () => {
    const user = userEvent.setup();
    await toPasswordStep(user);
    await user.type(screen.getByLabelText(/^비밀번호 설정\*?$/), "weakpass1");
    await user.type(screen.getByLabelText(/^비밀번호 확인/), "weakpass1");
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    expect(
      await screen.findByText("안전성이 낮은 비밀번호입니다. 다른 비밀번호를 입력해 주세요."),
    ).not.toBeNull();
    expect(screen.queryByText(/유출된 적/)).toBeNull();
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("가입하는 동안 약관이 바뀌면 안내를 겹쳐 띄우고 입력값을 지키며 바뀐 항목만 비운다", async () => {
    const user = userEvent.setup();
    await toPasswordStep(user);
    setMockTermsVersion("1.1");
    await user.type(screen.getByLabelText(/^비밀번호 설정\*?$/), "abcd1234!");
    await user.type(screen.getByLabelText(/^비밀번호 확인/), "abcd1234!");
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/아직 가입되지 않았습니다/)).not.toBeNull();
    expect(within(dialog).getAllByText("바뀜").length).toBeGreaterThan(0);
    expect(within(dialog).getAllByText("새 약관 보기").length).toBeGreaterThan(0);
    await user.click(within(dialog).getByRole("button", { name: "바뀐 약관 확인" }));
    expect((screen.getByLabelText(/^이름/) as HTMLInputElement).value).toBe("김중개");
    expect(screen.getAllByText("인증이 완료되었습니다.").length).toBe(2);
    expect((screen.getByLabelText(/이용약관에 동의합니다/) as HTMLInputElement).checked).toBe(
      false,
    );
    expect(screen.getAllByText("바뀜").length).toBeGreaterThan(0);
    await user.click(screen.getByLabelText(/이용약관에 동의합니다/));
    expect(screen.queryByText("바뀜")).toBeNull();
    await user.click(screen.getByRole("button", { name: "다음" }));
    await screen.findByRole("heading", { name: "비밀번호 설정" });
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/office/start"));
  });

  it("이미 다른 계정에 인증된 휴대폰이면 기존 계정 로그인 안내로 보낸다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await screen.findByText("기본 가입 정보 입력");
    await user.type(screen.getByLabelText(/^이름/), "김중개");
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01011111111");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    await user.type(await screen.findByLabelText(/^인증번호/), "123456");
    await user.click(screen.getByRole("button", { name: "확인" }));
    await screen.findAllByText("인증이 완료되었습니다.");
    await user.click(screen.getByLabelText(/이용약관에 동의합니다/));
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "다음" }));
    await user.type(await screen.findByLabelText(/^비밀번호 설정\*?$/), "abcd1234!");
    await user.type(screen.getByLabelText(/^비밀번호 확인/), "abcd1234!");
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    expect(await screen.findByText("이미 가입된 계정이 있습니다.")).not.toBeNull();
    expect(screen.getByRole("link", { name: "이메일로 로그인" })).not.toBeNull();
    expect(screen.getByRole("link", { name: "비밀번호 찾기" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "가입 화면으로 돌아가기" }));
    expect(await screen.findByText("기본 가입 정보 입력")).not.toBeNull();
  });

  it("기존 계정 조회가 실패하면 오류 화면을 보여준다", async () => {
    server.use(http.post("/api/auth/recovery-options", () => mockErrors.server()));
    const user = userEvent.setup();
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await screen.findByText("기본 가입 정보 입력");
    await user.type(screen.getByLabelText(/^이름/), "김중개");
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01011111111");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    await user.type(await screen.findByLabelText(/^인증번호/), "123456");
    await user.click(screen.getByRole("button", { name: "확인" }));
    await screen.findAllByText("인증이 완료되었습니다.");
    await user.click(screen.getByLabelText(/이용약관에 동의합니다/));
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "다음" }));
    await user.type(await screen.findByLabelText(/^비밀번호 설정\*?$/), "abcd1234!");
    await user.type(screen.getByLabelText(/^비밀번호 확인/), "abcd1234!");
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    expect(await screen.findByRole("button", { name: /다시 시도/ })).not.toBeNull();
  });

  it("인증이 만료되면 인증을 다시 하도록 첫 단계로 돌려보낸다", async () => {
    server.use(
      http.post("/api/auth/signup/email", () =>
        Response.json({ code: "TOKEN_EXPIRED", message: "만료", traceId: "t" }, { status: 422 }),
      ),
    );
    const user = userEvent.setup();
    await toPasswordStep(user);
    await user.type(screen.getByLabelText(/^비밀번호 설정\*?$/), "abcd1234!");
    await user.type(screen.getByLabelText(/^비밀번호 확인/), "abcd1234!");
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    expect(
      await screen.findByText(
        "인증 시간이 지났거나 인증 정보가 올바르지 않습니다. 이메일과 휴대폰 인증을 다시 해 주세요.",
      ),
    ).not.toBeNull();
    expect(screen.getByRole("heading", { name: "기본 가입 정보 입력" })).not.toBeNull();
    expect(screen.queryByLabelText(/^이름/)).toBeNull();
    expect(screen.queryByLabelText(/^휴대폰 번호/)).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "다음" })).toBeNull();
  });

  it("이전을 누르면 입력한 기본 정보로 돌아간다", async () => {
    const user = userEvent.setup();
    await toPasswordStep(user);
    await user.click(screen.getByRole("button", { name: "이전" }));
    expect((screen.getByLabelText(/^이름/) as HTMLInputElement).value).toBe("김중개");
  });

  it("서버가 다운되어도 가입 화면에 일반 문구를 보여준다", async () => {
    server.use(http.post("/api/auth/signup/email", () => mockErrors.server()));
    const user = userEvent.setup();
    await toPasswordStep(user);
    await user.type(screen.getByLabelText(/^비밀번호 설정\*?$/), "abcd1234!");
    await user.type(screen.getByLabelText(/^비밀번호 확인/), "abcd1234!");
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "서버에서 요청을 처리하지 못했습니다",
    );
  });

  it("다른 인증 링크에서 이전 이름과 전화번호를 복원하지 않는다", async () => {
    const user = userEvent.setup();
    const first = renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    await user.type(await screen.findByLabelText(/^이름/), "김중개");
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01012345678");
    await user.click(screen.getByLabelText(/이용약관에 동의합니다/));
    first.unmount();
    renderWithQuery(<SignupEmailFlow token={VALID_TOKEN} />);
    expect(await screen.findByLabelText(/^이름/)).toHaveProperty("value", "");
    expect(screen.getByLabelText(/^휴대폰 번호/)).toHaveProperty("value", "");
    expect(screen.getByLabelText(/이용약관에 동의합니다/)).toHaveProperty("checked", false);
  });
});

describe("카카오 가입 보완 입력", () => {
  it("서버 약관의 원문 버전이 없으면 가입을 막고 정확한 오류를 안내한다", async () => {
    setMockTermsVersion("9.9");
    const user = userEvent.setup();
    renderWithQuery(<KakaoSignupForm />);
    await screen.findByRole("heading", { name: "카카오 회원가입" });
    expect(screen.getByRole("checkbox", { name: "필수 약관 전체 동의" })).toHaveProperty(
      "disabled",
      true,
    );
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    expect(screen.getAllByText(/약관 버전이 갱신되었습니다/).length).toBeGreaterThan(0);
    expect(screen.queryByText("이용약관에 동의해야 가입할 수 있습니다.")).toBeNull();
  });
  it("계정 조회 응답의 이름을 채워 보여주고 마케팅 항목은 숨긴다", async () => {
    setMockMe({
      ...MOCK_ME,
      displayName: "카카오 사용자",
      loginMethods: ["KAKAO"],
      kakaoLinked: true,
    });
    renderWithQuery(<KakaoSignupForm />);
    await waitFor(() =>
      expect((screen.getByLabelText(/^이름/) as HTMLInputElement).value).toBe("카카오 사용자"),
    );
    expect(screen.queryByText(/마케팅 정보 수신 동의/)).toBeNull();
    expect(
      screen.getByText(
        "이메일을 연결하면 내 정보에서 이메일 광고성 정보 수신을 선택할 수 있습니다.",
      ),
    ).not.toBeNull();
    expect(screen.getByLabelText(/^휴대폰 번호/)).not.toBeNull();
  });

  it("로그인되지 않았으면 로그인으로 보낸다", async () => {
    server.use(http.get("/api/me", () => mockErrors.unauthenticated()));
    renderWithQuery(<KakaoSignupForm />);
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/login"));
  });

  it("계정 조회가 실패하면 오류 화면을 보여준다", async () => {
    server.use(http.get("/api/me", () => mockErrors.server()));
    renderWithQuery(<KakaoSignupForm />);
    expect(await screen.findByRole("button", { name: /다시 시도/ })).not.toBeNull();
  });

  it("휴대폰 인증과 필수 약관 없이는 가입하지 않는다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<KakaoSignupForm />);
    await screen.findByRole("heading", { name: "카카오 회원가입" });
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    expect(await screen.findByText("휴대폰 번호 인증을 완료해 주세요.")).not.toBeNull();
    expect(screen.getByText("이용약관에 동의해야 가입할 수 있습니다.")).not.toBeNull();
  });

  it("참고 이메일 형식이 틀리면 안내한다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<KakaoSignupForm />);
    await screen.findByRole("heading", { name: "카카오 회원가입" });
    await user.type(screen.getByLabelText(/^참고 이메일/), "nope");
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    expect(await screen.findByText("이메일 주소를 올바르게 입력해 주세요.")).not.toBeNull();
  });

  it("이름과 인증과 약관을 마치면 가입한다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<KakaoSignupForm />);
    await screen.findByRole("heading", { name: "카카오 회원가입" });
    await verifyPhone(user);
    await screen.findByText("인증이 완료되었습니다.");
    await user.click(screen.getByLabelText(/이용약관에 동의합니다/));
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/office/start"));
  });

  it("약관이 바뀌면 안내를 띄우고 바뀐 항목을 다시 동의받는다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<KakaoSignupForm />);
    await screen.findByRole("heading", { name: "카카오 회원가입" });
    await verifyPhone(user);
    await screen.findByText("인증이 완료되었습니다.");
    await user.click(screen.getByLabelText(/이용약관에 동의합니다/));
    setMockTermsVersion("1.1");
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/아직 가입되지 않았습니다/)).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "바뀐 약관 확인" }));
    expect((screen.getByLabelText(/이용약관에 동의합니다/) as HTMLInputElement).checked).toBe(
      false,
    );
  });

  it("이미 가입된 휴대폰이면 기존 계정 안내로 보낸다", async () => {
    const user = userEvent.setup();
    renderWithQuery(<KakaoSignupForm />);
    await screen.findByRole("heading", { name: "카카오 회원가입" });
    await user.type(screen.getByLabelText(/^휴대폰 번호/), "01011111111");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    await user.type(await screen.findByLabelText(/^인증번호/), "123456");
    await user.click(screen.getByRole("button", { name: "확인" }));
    await screen.findByText("인증이 완료되었습니다.");
    await user.click(screen.getByLabelText(/이용약관에 동의합니다/));
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    expect(await screen.findByText("이미 가입된 계정이 있습니다.")).not.toBeNull();
    expect(screen.getByRole("link", { name: "카카오로 로그인" })).not.toBeNull();
  });

  it("요청 제한이나 서버 오류는 일반 문구로 안내한다", async () => {
    server.use(http.post("/api/auth/signup/kakao", () => mockErrors.rateLimited(60)));
    const user = userEvent.setup();
    renderWithQuery(<KakaoSignupForm />);
    await screen.findByRole("heading", { name: "카카오 회원가입" });
    await verifyPhone(user);
    await screen.findByText("인증이 완료되었습니다.");
    await user.click(screen.getByLabelText(/이용약관에 동의합니다/));
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "회원가입하기" }));
    expect(
      (await screen.findAllByRole("alert")).some((el) =>
        /1분 뒤에 다시 시도/.test(el.textContent ?? ""),
      ),
    ).toBe(true);
  });
});

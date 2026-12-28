// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, type ReactNode } from "react";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { buildMockGuestLinkConsent } from "@/mocks/guest-link-consent-fixture";
import { resetMockAccountState, setMockPhoneVerificationRequired } from "@/mocks/handlers/account";
import {
  MOCK_CO_APPROVER_TOKEN,
  MOCK_PRIMARY_TOKEN,
  getMockApproverState,
  resetMockApproverState,
  setMockApproverConsent,
  setMockApproverState,
} from "@/mocks/handlers/visit-approver";
import type { MockPortalApproval } from "@/mocks/handlers/visit-approver";
import {
  getMockVisitReviewState,
  resetMockVisitReviewState,
  setMockVisitReviewState,
} from "@/mocks/handlers/visit-review";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { APPROVER_PHONE_ACCOUNT_QUERY_KEY } from "../hooks/approver-phone-account";
import { ApproverAccountScreen } from "./approver-account-screen";
import { ApproverBulkScreen } from "./approver-bulk-screen";
import { ApproverLoginFromFragment, ApproverLoginScreen } from "./approver-login-screen";
import { ApproverPortalApprovalScreen } from "./approver-link-screen";
import { resetDocumentFragmentTokenForTest } from "../lib/document-fragment-token";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => "/approver/account",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  // 서버가 휴대폰 인증을 쓰는 환경이 기본이다. 쓰지 않는 환경은 해당 시험에서 따로 정한다.
  setMockPhoneVerificationRequired(true);
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockAccountState();
  resetMockApproverState();
  resetMockVisitReviewState();
  resetDocumentFragmentTokenForTest();
  navigation.push.mockClear();
});

afterAll(() => stopServer());

function renderPage(ui: ReactNode, client = createQueryClient()) {
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function portalApproval(partial: Partial<MockPortalApproval> & { approvalId: number }) {
  return {
    linkState: "LINKED",
    propertyDisplayName: `매물 ${partial.approvalId}`,
    propertyAddress: "서울특별시 성북구 정릉로 77",
    propertyRegion: "성북구 정릉동",
    approverType: "OWNER",
    approvalRole: "PRIMARY",
    ownerOfficeName: "사이로공인중개사",
    officeContactPhone: "02-1234-5678",
    approvalValidFrom: "2026-10-01T00:00:00+09:00",
    approvalValidUntil: "2026-12-31T23:59:59+09:00",
    approvalActive: true,
    activeConditionVersionNo: 2,
    conditionAppliesUntil: "2026-12-31T23:59:59+09:00",
    pendingRequestCount: 0,
    upcomingConfirmedVisitCount: 0,
    nextConfirmedVisitAt: null,
    ...partial,
  } as MockPortalApproval;
}

function login(approvals: MockPortalApproval[] = []) {
  setMockApproverState({ portalSession: true, portalApprovals: approvals });
}

describe("승인자 번호 인증", () => {
  async function sendCode(user: ReturnType<typeof userEvent.setup>, phone = "010-1234-5678") {
    await user.type(screen.getByLabelText("휴대폰 번호"), phone);
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    return screen.findByLabelText("인증번호 6자리");
  }

  it("fragment 토큰을 읽자마자 URL에서 지우고 기존 계정 생성 입력으로 전달한다", async () => {
    const submitted: Array<Record<string, unknown>> = [];
    server.use(
      http.post("/api/public/approver-auth/verify", async ({ request }) => {
        submitted.push((await request.clone().json()) as Record<string, unknown>);
        return undefined;
      }),
    );
    window.history.replaceState(null, "", `/approver/account/login#${MOCK_PRIMARY_TOKEN}`);
    try {
      renderPage(
        <StrictMode>
          <ApproverLoginFromFragment />
        </StrictMode>,
      );
      await screen.findByText("번호 인증으로 계정 만들기");
      expect(window.location.pathname).toBe("/approver/account/login");
      expect(window.location.search).toBe("");
      expect(window.location.hash).toBe("");
      const user = userEvent.setup();
      await user.type(screen.getByLabelText("휴대폰 번호"), "01012345678");
      await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
      await user.type(await screen.findByLabelText("인증번호 6자리"), "123456");
      await screen.findByText("개인정보 수집 안내");
      await user.click(screen.getByRole("button", { name: "인증하고 계정 만들기" }));
      await waitFor(() => expect(submitted).toHaveLength(1));
      expect(submitted[0]).toMatchObject({ purpose: "CLAIM", linkToken: MOCK_PRIMARY_TOKEN });
      expect(submitted[0]?.acknowledgedNoticeVersion).toBe(getMockApproverState().noticeVersion);
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("해지·로그아웃 뒤 같은 문서에서 라우터가 되살린 fragment 토큰은 쓰지 않고 로그인으로 보여준다", async () => {
    const reads = vi.fn();
    server.use(
      http.post("/api/public/approver-property-links/access/conditions/read", () => {
        reads();
        return undefined;
      }),
    );
    window.history.replaceState(null, "", `/approver/account/login#${MOCK_PRIMARY_TOKEN}`);
    try {
      const first = renderPage(<ApproverLoginFromFragment />);
      await screen.findByText("번호 인증으로 계정 만들기");
      first.unmount();
      const readsBeforeReturn = reads.mock.calls.length;

      // Next 라우터는 문서를 처음 연 주소를 기억해 같은 경로로 돌아올 때 fragment를 다시 붙인다.
      window.history.replaceState(null, "", `/approver/account/login#${MOCK_PRIMARY_TOKEN}`);
      renderPage(<ApproverLoginFromFragment />);
      expect(await screen.findByRole("heading", { name: "번호 인증 로그인" })).toBeDefined();
      expect(screen.queryByText("번호 인증으로 계정 만들기")).toBeNull();
      expect(window.location.hash).toBe("");
      expect(window.location.search).toBe("");
      expect(reads.mock.calls.length).toBe(readsBeforeReturn);
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("계정 만들기 링크를 바꾸면 이전 응답을 취소하고 새 링크의 고지로 번호를 확인한다", async () => {
    const started = vi.fn();
    const aborted = vi.fn();
    const newRead = vi.fn();
    const submitted: unknown[] = [];
    const oldCondition = getMockApproverState().conditions.find((item) => item.approvalId === 7001);
    if (!oldCondition) throw new Error("Missing approver test fixture");
    let releaseOld!: () => void;
    const oldResponse = new Promise<void>((resolve) => {
      releaseOld = resolve;
    });
    server.use(
      http.post(
        "/api/public/approver-property-links/access/conditions/read",
        async ({ request }) => {
          const { token } = (await request.clone().json()) as { token: string };
          if (token === MOCK_PRIMARY_TOKEN) {
            request.signal.addEventListener("abort", aborted, { once: true });
            started();
            await oldResponse;
            return HttpResponse.json({
              ...oldCondition,
              normalizedRanges: [],
              normalizationApplied: false,
              privacyNotice: {
                noticeCode: "GUEST_LINK_NOTICE_APPROVER",
                noticeVersion: "notice-a",
                retentionDays: 365,
              },
            });
          }
          if (token === MOCK_CO_APPROVER_TOKEN) newRead();
          return undefined;
        },
      ),
      http.post("/api/public/approver-auth/verify", async ({ request }) => {
        submitted.push(await request.clone().json());
        return undefined;
      }),
    );
    const client = createQueryClient();
    const screenFor = (token: string) => (
      <QueryClientProvider client={client}>
        <ApproverLoginScreen token={token} />
      </QueryClientProvider>
    );
    setMockApproverState({ noticeVersion: "notice-a" });
    const { rerender } = render(screenFor(MOCK_PRIMARY_TOKEN));
    try {
      await waitFor(() => expect(started).toHaveBeenCalledOnce());
      const user = userEvent.setup();
      await user.type(screen.getByLabelText("휴대폰 번호"), "01099998888");
      setMockApproverState({ noticeVersion: "notice-b" });
      rerender(screenFor(MOCK_CO_APPROVER_TOKEN));
      await waitFor(() => expect(newRead).toHaveBeenCalledOnce());
      await waitFor(() => expect(aborted).toHaveBeenCalledOnce());
      expect((screen.getByLabelText("휴대폰 번호") as HTMLInputElement).value).toBe("");
      releaseOld();
      await user.type(await sendCode(user), "123456");
      await user.click(screen.getByRole("button", { name: "인증하고 계정 만들기" }));
      await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/approver/account"));
      expect(submitted).toMatchObject([
        {
          purpose: "CLAIM",
          linkToken: MOCK_CO_APPROVER_TOKEN,
          acknowledgedNoticeVersion: "notice-b",
        },
      ]);
    } finally {
      releaseOld();
    }
  });

  it("휴대폰 번호 입력란보다 개인정보 수집 안내를 먼저 보여준다", async () => {
    renderPage(<ApproverLoginScreen token={MOCK_PRIMARY_TOKEN} />);
    const notice = await screen.findByRole("region", { name: "개인정보 수집 안내" });
    const phone = screen.getByLabelText("휴대폰 번호");
    expect(notice.compareDocumentPosition(phone) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("번호를 보내면 남은 시간과 재발송 대기와 남은 입력 횟수를 보여준다", async () => {
    const user = userEvent.setup();
    renderPage(<ApproverLoginScreen />);
    expect(screen.getByText(/번호의 해시와/)).not.toBeNull();
    await sendCode(user);
    expect(screen.getByText("5:00")).not.toBeNull();
    expect(screen.getByText(/60초 뒤 재발송/)).not.toBeNull();
    expect(screen.getByText("남은 입력 횟수 5회")).not.toBeNull();
  });

  it("올바른 인증번호로 로그인하면 모아보기로 이동한다", async () => {
    const user = userEvent.setup();
    renderPage(<ApproverLoginScreen />);
    await user.type(await sendCode(user), "123456");
    await user.click(screen.getByRole("button", { name: "로그인" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/approver/account"));
    expect(getMockApproverState().portalSession).toBe(true);
  });

  it("틀린 인증번호는 남은 입력 횟수를 줄이고 안내한다", async () => {
    const user = userEvent.setup();
    renderPage(<ApproverLoginScreen />);
    await user.type(await sendCode(user), "000000");
    await user.click(screen.getByRole("button", { name: "로그인" }));
    expect(await screen.findByText("인증번호가 맞지 않습니다. 다시 확인해 주세요.")).not.toBeNull();
    expect(screen.getByText("남은 입력 횟수 4회")).not.toBeNull();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("6자리가 아니면 서버에 묻지 않고 안내한다", async () => {
    const user = userEvent.setup();
    renderPage(<ApproverLoginScreen />);
    await user.type(await sendCode(user), "12");
    await user.click(screen.getByRole("button", { name: "로그인" }));
    expect(await screen.findByText("인증번호 6자리를 입력해 주세요.")).not.toBeNull();
  });

  it("휴대폰 번호 형식이 틀리면 인증번호를 보내지 않는다", async () => {
    const user = userEvent.setup();
    renderPage(<ApproverLoginScreen />);
    await user.type(screen.getByLabelText("휴대폰 번호"), "123");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    expect(await screen.findByText("휴대폰 번호를 숫자로 정확히 입력해 주세요.")).not.toBeNull();
  });

  it("문자 수단이 없으면 제공하지 않는 기능 안내로 바꾸고 번호 입력을 막는다", async () => {
    setMockVisitReviewState({ smsUnavailable: true });
    const user = userEvent.setup();
    renderPage(<ApproverLoginScreen />);
    await user.type(screen.getByLabelText("휴대폰 번호"), "01012345678");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    expect(await screen.findByText(/현재 제공하지 않는 기능입니다/)).not.toBeNull();
    expect(screen.queryByLabelText("휴대폰 번호")).toBeNull();
  });

  it("문자 수단이 없다는 응답에는 링크로 돌아가는 링크를 함께 보여준다", async () => {
    setMockVisitReviewState({ smsUnavailable: true });
    const user = userEvent.setup();
    renderPage(<ApproverLoginScreen token={MOCK_PRIMARY_TOKEN} />);
    await user.type(screen.getByLabelText("휴대폰 번호"), "01012345678");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    expect(await screen.findByText(/현재 제공하지 않는 기능입니다/)).not.toBeNull();
    const back = screen.getByRole("link", { name: "승인자 링크로 돌아가기" });
    const url = new URL(back.getAttribute("href") ?? "", window.location.origin);
    expect(url.pathname).toBe("/approver");
    expect(url.search).toBe("");
    expect(url.hash).toBe(`#${MOCK_PRIMARY_TOKEN}`);
    expect(back.getAttribute("referrerpolicy")).toBe("no-referrer");
  });

  describe("서버가 휴대폰 인증을 쓰지 않는 환경", () => {
    const UNAVAILABLE = /현재 제공하지 않는 기능입니다/;

    it("새로 확인되면 폼 위에 안내를 더하지만 폼과 발송은 막지 않는다", async () => {
      setMockPhoneVerificationRequired(false);
      const user = userEvent.setup();
      renderPage(<ApproverLoginScreen />);
      expect(await screen.findByText(UNAVAILABLE)).not.toBeNull();
      expect(screen.getByText(/받은 승인자 링크를 다시 열어/)).not.toBeNull();
      expect(screen.queryByRole("link", { name: "승인자 링크로 돌아가기" })).toBeNull();
      // 폼은 그대로 있어 인증번호 요청을 보낼 수 있다.
      await user.type(screen.getByLabelText("휴대폰 번호"), "01012345678");
      await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
      expect(await screen.findByLabelText("인증번호 6자리")).not.toBeNull();
      // 발송이 성공했으면(SMS가 복구됨) 사전 안내는 걷힌다. 발송 응답이 설정보다 우선한다.
      expect(screen.queryByText(UNAVAILABLE)).toBeNull();
      expect(screen.queryByText(/받은 승인자 링크를 다시 열어/)).toBeNull();
    });

    it("발송이 성공해 인증번호 입력 단계에 들어서면 사전 안내와 복귀 링크가 사라지고 설정이 다시 바뀌어도 되살아나지 않는다", async () => {
      setMockPhoneVerificationRequired(false);
      const user = userEvent.setup();
      const client = createQueryClient();
      renderPage(<ApproverLoginScreen token={MOCK_PRIMARY_TOKEN} />, client);
      expect(await screen.findByText(UNAVAILABLE)).not.toBeNull();
      expect(screen.getByRole("link", { name: "승인자 링크로 돌아가기" })).not.toBeNull();
      await user.type(screen.getByLabelText("휴대폰 번호"), "01012345678");
      await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
      expect(await screen.findByLabelText("인증번호 6자리")).not.toBeNull();
      expect(screen.queryByText(UNAVAILABLE)).toBeNull();
      expect(screen.queryByRole("link", { name: "승인자 링크로 돌아가기" })).toBeNull();
      // 진행 중에 설정을 다시 받아 와도(false로 남아 있어도) 사전 안내는 다시 뜨지 않는다.
      await client.invalidateQueries({ queryKey: APPROVER_PHONE_ACCOUNT_QUERY_KEY });
      await waitFor(() =>
        expect(client.getQueryState(APPROVER_PHONE_ACCOUNT_QUERY_KEY)?.fetchStatus).toBe("idle"),
      );
      expect(client.getQueryData(APPROVER_PHONE_ACCOUNT_QUERY_KEY)).toMatchObject({
        phoneVerificationRequired: false,
      });
      expect(screen.getByLabelText("인증번호 6자리")).not.toBeNull();
      expect(screen.queryByText(UNAVAILABLE)).toBeNull();
      expect(screen.queryByRole("link", { name: "승인자 링크로 돌아가기" })).toBeNull();
    });

    it("설정이 true로 끝난 뒤 진행 중 흐름에서 설정이 false로 바뀌어도 사전 안내를 띄우지 않는다", async () => {
      const user = userEvent.setup();
      const client = createQueryClient();
      renderPage(<ApproverLoginScreen />, client);
      await user.type(await sendCode(user), "123456");
      setMockPhoneVerificationRequired(false);
      await client.invalidateQueries({ queryKey: APPROVER_PHONE_ACCOUNT_QUERY_KEY });
      await waitFor(() =>
        expect(client.getQueryData(APPROVER_PHONE_ACCOUNT_QUERY_KEY)).toMatchObject({
          phoneVerificationRequired: false,
        }),
      );
      expect(screen.queryByText(UNAVAILABLE)).toBeNull();
      expect(screen.getByRole("button", { name: "로그인" })).not.toBeNull();
    });

    it("발송 실패(SMS_UNAVAILABLE)로 안내가 되면 번호 입력이 없고, 인증번호를 이미 받은 뒤의 재발송 실패도 안내로 바뀐다", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
        renderPage(<ApproverLoginScreen token={MOCK_PRIMARY_TOKEN} />);
        await user.type(await sendCode(user), "12");
        setMockVisitReviewState({ smsUnavailable: true });
        await vi.advanceTimersByTimeAsync(61_000);
        await user.click(screen.getByRole("button", { name: "재발송" }));
        expect(await screen.findByText(UNAVAILABLE)).not.toBeNull();
        expect(screen.queryByLabelText("휴대폰 번호")).toBeNull();
        expect(screen.queryByLabelText("인증번호 6자리")).toBeNull();
        expect(screen.getByRole("link", { name: "승인자 링크로 돌아가기" })).not.toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("링크에서 들어온 계정 만들기는 링크 화면으로 돌아가는 링크를 보여준다", async () => {
      setMockPhoneVerificationRequired(false);
      renderPage(<ApproverLoginScreen token={MOCK_PRIMARY_TOKEN} />);
      expect(await screen.findByText(UNAVAILABLE)).not.toBeNull();
      expect(screen.getByLabelText("휴대폰 번호")).not.toBeNull();
      const back = screen.getByRole("link", { name: "승인자 링크로 돌아가기" });
      expect(back.getAttribute("href")).toBe(`/approver#${MOCK_PRIMARY_TOKEN}`);
    });

    it("해지 재인증은 설정 값으로 폼을 숨기거나 안내를 더하지 않는다", async () => {
      setMockPhoneVerificationRequired(false);
      login([portalApproval({ approvalId: 1 })]);
      const user = userEvent.setup();
      const client = createQueryClient();
      renderPage(<ApproverAccountScreen />, client);
      await screen.findByText("연결된 매물 1개");
      await user.click(screen.getByLabelText(/^위 내용을 확인했고 계정을 해지합니다/));
      await user.click(screen.getByRole("button", { name: "계정 해지" }));
      expect(await screen.findByText(/10분 안에 번호 인증으로 다시 확인/)).not.toBeNull();
      await waitFor(() =>
        expect(client.getQueryState(APPROVER_PHONE_ACCOUNT_QUERY_KEY)?.status).toBe("success"),
      );
      expect(screen.getByLabelText("휴대폰 번호")).not.toBeNull();
      expect(screen.queryByText(UNAVAILABLE)).toBeNull();
      expect(screen.queryByText(/계정 해지를 진행할 수 없습니다/)).toBeNull();
    });

    it("해지 재인증의 발송이 SMS_UNAVAILABLE이면 해지를 이어갈 수 없다는 안내만 보이고 링크 복귀는 없다", async () => {
      setMockVisitReviewState({ smsUnavailable: true });
      login([portalApproval({ approvalId: 1 })]);
      const user = userEvent.setup();
      renderPage(<ApproverAccountScreen />);
      await screen.findByText("연결된 매물 1개");
      await user.click(screen.getByLabelText(/^위 내용을 확인했고 계정을 해지합니다/));
      await user.click(screen.getByRole("button", { name: "계정 해지" }));
      await user.type(await screen.findByLabelText("휴대폰 번호"), "01012345678");
      await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
      expect(await screen.findByText(/계정 해지를 진행할 수 없습니다/)).not.toBeNull();
      expect(screen.getByText(/담당 사무소에 문의해 주세요/)).not.toBeNull();
      expect(screen.queryByText(/승인자 링크/)).toBeNull();
      expect(screen.queryByRole("link", { name: /돌아가기/ })).toBeNull();
      expect(screen.queryByLabelText("휴대폰 번호")).toBeNull();
    });

    describe("이전에 받은 캐시 값은 폼을 숨기지 않고 안내도 만들지 않는다", () => {
      const cached = (phoneVerificationRequired: boolean) => ({
        items: [],
        phoneVerificationRequired,
      });

      it("캐시에 false가 있어도 재조회가 끝나기 전에 안내 없이 폼을 쓸 수 있고, 새 조회가 true이면 안내가 없다", async () => {
        const client = createQueryClient();
        client.setQueryData(APPROVER_PHONE_ACCOUNT_QUERY_KEY, cached(false));
        renderPage(<ApproverLoginScreen />, client);
        expect(screen.getByLabelText("휴대폰 번호")).not.toBeNull();
        expect(screen.queryByText(UNAVAILABLE)).toBeNull();
        await waitFor(() =>
          expect(client.getQueryData(APPROVER_PHONE_ACCOUNT_QUERY_KEY)).toMatchObject({
            phoneVerificationRequired: true,
          }),
        );
        expect(screen.getByLabelText("휴대폰 번호")).not.toBeNull();
        expect(screen.queryByText(UNAVAILABLE)).toBeNull();
      });

      it("캐시에 false가 있고 재조회가 실패해도 안내 없이 폼이 보인다", async () => {
        server.use(
          http.get("/api/terms", () => errorResponse(400, "INVALID_REQUEST", "잘못된 요청입니다.")),
        );
        const client = createQueryClient();
        client.setQueryData(APPROVER_PHONE_ACCOUNT_QUERY_KEY, cached(false));
        renderPage(<ApproverLoginScreen />, client);
        await waitFor(() =>
          expect(client.getQueryState(APPROVER_PHONE_ACCOUNT_QUERY_KEY)?.status).toBe("error"),
        );
        expect(screen.getByLabelText("휴대폰 번호")).not.toBeNull();
        expect(screen.queryByText(UNAVAILABLE)).toBeNull();
      });
    });
  });

  describe("발송 실패(SMS_UNAVAILABLE) 안내에서 다시 시도", () => {
    const UNAVAILABLE = /현재 제공하지 않는 기능입니다|계정 해지를 진행할 수 없습니다/;

    async function failFirstSend(user: ReturnType<typeof userEvent.setup>) {
      setMockVisitReviewState({ smsUnavailable: true });
      await user.type(await screen.findByLabelText("휴대폰 번호"), "01012345678");
      await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
      expect(await screen.findByText(UNAVAILABLE)).not.toBeNull();
      expect(screen.queryByLabelText("휴대폰 번호")).toBeNull();
    }

    async function retryAndExpectCodeStep(user: ReturnType<typeof userEvent.setup>) {
      // 같은 안내에서 다시 시도하면 입력했던 번호로 보내고 인증번호 입력 단계로 간다.
      const otpBodies: Array<{ phone?: string; purpose?: string }> = [];
      server.use(
        http.post("/api/public/approver-auth/otp", async ({ request }) => {
          otpBodies.push((await request.clone().json()) as { phone?: string });
          return undefined;
        }),
      );
      await user.click(screen.getByRole("button", { name: "다시 시도" }));
      expect(await screen.findByLabelText("인증번호 6자리")).not.toBeNull();
      expect(screen.queryByText(UNAVAILABLE)).toBeNull();
      expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
      expect(otpBodies).toHaveLength(1);
      expect(otpBodies[0]?.phone).toBe("01012345678");
      expect((screen.getByLabelText("휴대폰 번호") as HTMLInputElement).value).toBe(
        "010-1234-5678",
      );
    }

    it("로그인: 다시 시도가 여전히 실패하면 같은 안내를 유지하고, SMS가 복구되면 인증번호 입력으로 간다", async () => {
      const user = userEvent.setup();
      renderPage(<ApproverLoginScreen />);
      await failFirstSend(user);
      let retried = 0;
      server.use(
        http.post("/api/public/approver-auth/otp", () => {
          retried += 1;
          return undefined;
        }),
      );
      await user.click(screen.getByRole("button", { name: "다시 시도" }));
      // 첫 재시도의 실패 응답이 끝나(버튼이 처리 중에서 돌아옴) 다음 단계로 넘어간다.
      await waitFor(() => expect(retried).toBe(1));
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "다시 시도" }).getAttribute("aria-busy"),
        ).toBeNull(),
      );
      expect(screen.getByText(UNAVAILABLE)).not.toBeNull();
      setMockVisitReviewState({ smsUnavailable: false });
      await retryAndExpectCodeStep(user);
    });

    it("계정 만들기: 안내의 링크 복귀를 유지하고 다시 시도로 인증번호 입력으로 간다", async () => {
      const user = userEvent.setup();
      renderPage(<ApproverLoginScreen token={MOCK_PRIMARY_TOKEN} />);
      await failFirstSend(user);
      expect(screen.getByRole("link", { name: "승인자 링크로 돌아가기" })).not.toBeNull();
      setMockVisitReviewState({ smsUnavailable: false });
      await retryAndExpectCodeStep(user);
      expect(screen.queryByRole("link", { name: "승인자 링크로 돌아가기" })).toBeNull();
    });

    it("해지 재인증: 링크 없이 다시 시도 버튼만 보이고 SMS가 복구되면 인증번호 입력으로 간다", async () => {
      login([portalApproval({ approvalId: 1 })]);
      const user = userEvent.setup();
      renderPage(<ApproverAccountScreen />);
      await screen.findByText("연결된 매물 1개");
      await user.click(screen.getByLabelText(/^위 내용을 확인했고 계정을 해지합니다/));
      await user.click(screen.getByRole("button", { name: "계정 해지" }));
      await failFirstSend(user);
      expect(screen.queryByRole("link", { name: /돌아가기/ })).toBeNull();
      setMockVisitReviewState({ smsUnavailable: false });
      await retryAndExpectCodeStep(user);
      expect(screen.getByRole("button", { name: "다시 인증하고 해지" })).not.toBeNull();
    });

    function gatedFirstSend() {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const phones: string[] = [];
      let first = true;
      server.use(
        http.post("/api/public/approver-auth/otp", async ({ request }) => {
          phones.push(((await request.clone().json()) as { phone: string }).phone);
          if (first) {
            first = false;
            await gate;
            return errorResponse(503, "SMS_UNAVAILABLE", "문자 발송 수단이 구성되지 않았습니다.");
          }
          return undefined;
        }),
      );
      return { phones, release: () => release() };
    }

    async function sendAndTryEditWhilePending(
      user: ReturnType<typeof userEvent.setup>,
      phones: string[],
    ) {
      const field = (await screen.findByLabelText("휴대폰 번호")) as HTMLInputElement;
      await user.type(field, "01012345678");
      await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
      await waitFor(() => expect(phones).toEqual(["01012345678"]));
      // 발송 응답을 기다리는 동안 번호 입력은 잠겨 바꿀 수 없다.
      expect(field.readOnly).toBe(true);
      await user.type(field, "9");
      expect(field.value).toBe("010-1234-5678");
    }

    it.each([
      ["로그인", undefined],
      ["계정 만들기", MOCK_PRIMARY_TOKEN],
    ])(
      "%s: 발송 응답을 기다리는 동안 번호 입력이 잠기고 다시 시도는 같은 번호로 나간다",
      async (_name, token) => {
        const user = userEvent.setup();
        const { phones, release } = gatedFirstSend();
        renderPage(<ApproverLoginScreen token={token} />);
        await sendAndTryEditWhilePending(user, phones);
        release();
        expect(await screen.findByText(/현재 제공하지 않는 기능입니다/)).not.toBeNull();
        await user.click(screen.getByRole("button", { name: "다시 시도" }));
        expect(await screen.findByLabelText("인증번호 6자리")).not.toBeNull();
        expect(phones).toEqual(["01012345678", "01012345678"]);
        const field = screen.getByLabelText("휴대폰 번호") as HTMLInputElement;
        expect(field.value).toBe("010-1234-5678");
        // 응답이 끝나면 입력 잠금도 풀린다.
        expect(field.readOnly).toBe(false);
      },
    );

    it("해지 재인증: 발송 응답을 기다리는 동안 번호 입력이 잠기고 다시 시도는 같은 번호로 나간다", async () => {
      login([portalApproval({ approvalId: 1 })]);
      const user = userEvent.setup();
      const { phones, release } = gatedFirstSend();
      renderPage(<ApproverAccountScreen />);
      await screen.findByText("연결된 매물 1개");
      await user.click(screen.getByLabelText(/^위 내용을 확인했고 계정을 해지합니다/));
      await user.click(screen.getByRole("button", { name: "계정 해지" }));
      await sendAndTryEditWhilePending(user, phones);
      release();
      expect(await screen.findByText(/계정 해지를 진행할 수 없습니다/)).not.toBeNull();
      await user.click(screen.getByRole("button", { name: "다시 시도" }));
      expect(await screen.findByLabelText("인증번호 6자리")).not.toBeNull();
      expect(phones).toEqual(["01012345678", "01012345678"]);
    });

    it("계정 만들기: 다시 시도가 번호 불일치(APPROVER_CLAIM_NOT_ALLOWED)로 실패해도 표시 번호는 요청한 번호와 같다", async () => {
      const user = userEvent.setup();
      renderPage(<ApproverLoginScreen token={MOCK_PRIMARY_TOKEN} />);
      setMockVisitReviewState({ smsUnavailable: true });
      // 링크에 등록된 번호(01012345678)와 다른 번호로 요청한다.
      await user.type(await screen.findByLabelText("휴대폰 번호"), "01099998888");
      await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
      expect(await screen.findByText(/현재 제공하지 않는 기능입니다/)).not.toBeNull();
      setMockVisitReviewState({ smsUnavailable: false });
      await user.click(screen.getByRole("button", { name: "다시 시도" }));
      expect(await screen.findByText(/인증을 진행할 수 없는 번호입니다/)).not.toBeNull();
      const field = screen.getByLabelText("휴대폰 번호") as HTMLInputElement;
      expect(field.value).toBe("010-9999-8888");
      expect(field.readOnly).toBe(false);
    });

    it("다시 시도가 다른 오류(요청 과다)로 끝나면 번호가 남은 폼으로 돌아가 그 안내를 보인다", async () => {
      const user = userEvent.setup();
      renderPage(<ApproverLoginScreen />);
      await failFirstSend(user);
      server.use(http.post("/api/public/approver-auth/otp", () => mockErrors.rateLimited(45)));
      await user.click(screen.getByRole("button", { name: "다시 시도" }));
      expect(await screen.findByText(/약 45초 뒤에 시도해 주세요/)).not.toBeNull();
      expect((screen.getByLabelText("휴대폰 번호") as HTMLInputElement).value).toBe(
        "010-1234-5678",
      );
    });
  });

  it("설정 조회에 실패해도 기존 번호 인증 입력은 막지 않는다", async () => {
    setMockPhoneVerificationRequired(false);
    server.use(
      http.get("/api/terms", () => errorResponse(400, "INVALID_REQUEST", "잘못된 요청입니다.")),
    );
    const user = userEvent.setup();
    renderPage(<ApproverLoginScreen />);
    await user.type(await sendCode(user), "123456");
    expect(screen.getByRole("button", { name: "로그인" })).not.toBeNull();
    expect(screen.queryByText(/현재 제공하지 않는 기능입니다/)).toBeNull();
  });

  it("만료된 인증번호는 다시 받으라고 안내한다", async () => {
    setMockVisitReviewState({ otpExpired: true });
    const user = userEvent.setup();
    renderPage(<ApproverLoginScreen />);
    await user.type(await sendCode(user), "123456");
    await user.click(screen.getByRole("button", { name: "로그인" }));
    expect(await screen.findByText(/인증번호 유효 시간이 지났습니다/)).not.toBeNull();
  });

  it("발송이 429이면 대기 안내를 보여준다", async () => {
    server.use(http.post("/api/public/approver-auth/otp", () => mockErrors.rateLimited(45)));
    const user = userEvent.setup();
    renderPage(<ApproverLoginScreen />);
    await user.type(screen.getByLabelText("휴대폰 번호"), "01012345678");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    expect(await screen.findByText(/약 45초 뒤에 시도해 주세요/)).not.toBeNull();
  });

  it("링크에서 들어오면 계정 만들기이며 링크의 번호와 맞지 않으면 일반 안내를 보여준다", async () => {
    const user = userEvent.setup();
    renderPage(<ApproverLoginScreen token={MOCK_PRIMARY_TOKEN} />);
    expect(screen.getByText("번호 인증으로 계정 만들기")).not.toBeNull();
    await user.type(screen.getByLabelText("휴대폰 번호"), "01099998888");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    expect(await screen.findByText(/인증을 진행할 수 없는 번호입니다/)).not.toBeNull();
  });

  it("링크에서 계정을 만들 때 개인정보 안내 버전을 담아 인증한다", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    server.use(
      http.post("/api/public/approver-auth/verify", async ({ request }) => {
        bodies.push((await request.clone().json()) as Record<string, unknown>);
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderPage(<ApproverLoginScreen token={MOCK_PRIMARY_TOKEN} />);
    await user.type(screen.getByLabelText("휴대폰 번호"), "01012345678");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    await user.type(await screen.findByLabelText("인증번호 6자리"), "123456");
    await waitFor(() => expect(screen.getByText("개인정보 수집 안내")).not.toBeNull());
    await user.click(screen.getByRole("button", { name: "인증하고 계정 만들기" }));
    await waitFor(() => expect(bodies.length).toBe(1));
    expect(bodies[0]?.purpose).toBe("CLAIM");
    expect(bodies[0]?.acknowledgedNoticeVersion).toBe(getMockApproverState().noticeVersion);
  });
});

describe("승인자 내 매물 모아보기", () => {
  it("세션이 없으면 로그인으로 돌아가는 안내를 보여준다", async () => {
    renderPage(<ApproverAccountScreen />);
    expect(await screen.findByText("로그인이 만료되었습니다")).not.toBeNull();
    expect(screen.getByRole("link", { name: "로그인으로 이동" })).not.toBeNull();
  });

  it("연결된 매물이 없으면 빈 안내를 보여준다", async () => {
    login();
    renderPage(<ApproverAccountScreen />);
    expect(await screen.findByText("연결된 매물이 없습니다")).not.toBeNull();
  });

  it("연결 제안과 매물 카드와 개인정보 안내를 보여준다", async () => {
    login([
      portalApproval({ approvalId: 1, pendingRequestCount: 2, upcomingConfirmedVisitCount: 1 }),
      portalApproval({ approvalId: 2, approvalRole: "CO_APPROVER" }),
      portalApproval({ approvalId: 3, approvalActive: false }),
      portalApproval({ approvalId: 4, linkState: "PENDING_CONFIRM", ownerOfficeName: "새사무소" }),
    ]);
    renderPage(<ApproverAccountScreen />);
    expect(await screen.findByText("연결된 매물 3개")).not.toBeNull();
    expect(screen.getByText("신청 대기 2건")).not.toBeNull();
    expect(screen.getByText("공동 승인자")).not.toBeNull();
    expect(screen.getByText("종료된 출입승인")).not.toBeNull();
    expect(screen.getByText("연결 제안")).not.toBeNull();
    expect(screen.getByText(/새사무소 · 성북구 정릉동/)).not.toBeNull();
    expect(screen.getByText("개인정보 수집 안내")).not.toBeNull();
    expect(screen.queryByLabelText("매물 2 일괄 적용 선택")).toBeNull();
  });

  it("연결 제안을 수락하면 매물 카드로 옮겨지고 거절하면 사라진다", async () => {
    login([
      portalApproval({ approvalId: 4, linkState: "PENDING_CONFIRM", ownerOfficeName: "새사무소" }),
      portalApproval({
        approvalId: 5,
        linkState: "PENDING_CONFIRM",
        ownerOfficeName: "다른사무소",
      }),
    ]);
    const user = userEvent.setup();
    renderPage(<ApproverAccountScreen />);
    await user.click(await screen.findByRole("button", { name: "새사무소 연결 수락" }));
    expect(await screen.findByText("연결된 매물 1개")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "다른사무소 연결 거절" }));
    await waitFor(() => expect(screen.queryByText("연결 제안")).toBeNull());
  });

  it("이미 처리된 연결 제안은 오류 문구를 보여준다", async () => {
    login([portalApproval({ approvalId: 4, linkState: "PENDING_CONFIRM" })]);
    server.use(
      http.post("/api/approver-portal/approvals/:id/link-decision", () =>
        errorResponse(409, "APPROVER_APPROVAL_ALREADY_LINKED", "중복"),
      ),
    );
    const user = userEvent.setup();
    renderPage(<ApproverAccountScreen />);
    await user.click(await screen.findByRole("button", { name: /연결 수락/ }));
    expect(await screen.findByText("이미 다른 계정에 연결된 출입승인입니다.")).not.toBeNull();
  });

  it("연결을 해제하면 목록에서 빠진다", async () => {
    login([portalApproval({ approvalId: 1 })]);
    const user = userEvent.setup();
    renderPage(<ApproverAccountScreen />);
    await user.click(await screen.findByRole("button", { name: "매물 1 연결 해제" }));
    expect(screen.getByText(/해제한 출입승인은 다시 제안되지 않습니다/)).not.toBeNull();
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "연결 해제" }));
    expect(await screen.findByText("연결된 매물이 없습니다")).not.toBeNull();
  });

  it("카드를 골라 일괄 적용으로 이동하는 링크가 생긴다", async () => {
    login([portalApproval({ approvalId: 1 }), portalApproval({ approvalId: 6 })]);
    const user = userEvent.setup();
    renderPage(<ApproverAccountScreen />);
    await user.click(await screen.findByLabelText("매물 1 일괄 적용 선택"));
    await user.click(screen.getByLabelText("매물 6 일괄 적용 선택"));
    const link = screen.getByRole("link", { name: /2개에 조건 일괄 적용/ });
    expect(link.getAttribute("href")).toBe("/approver/account/bulk?ids=1,6");
  });

  it("로그아웃하면 로그인 화면으로 이동한다", async () => {
    login([portalApproval({ approvalId: 1 })]);
    const user = userEvent.setup();
    renderPage(<ApproverAccountScreen />);
    await user.click(await screen.findByRole("button", { name: "로그아웃" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/approver/account/login"));
    expect(getMockApproverState().portalSession).toBe(false);
  });

  it("로그아웃하면 이전 승인자의 조회 결과를 캐시에서 모두 지운다", async () => {
    login([portalApproval({ approvalId: 1 })]);
    const client = createQueryClient();
    client.setQueryData(["visit", "review", "profile"], { maskedPhone: "010-****-1111" });
    client.setQueryData(["approver", "other"], { linkedCount: 3 });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={client}>
        <ApproverAccountScreen />
      </QueryClientProvider>,
    );
    await user.click(await screen.findByRole("button", { name: "로그아웃" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/approver/account/login"));
    expect(client.getQueryData(["visit", "review", "profile"])).toBeUndefined();
    expect(client.getQueryData(["approver", "other"])).toBeUndefined();
  });

  it("서버 오류는 다시 시도할 수 있다", async () => {
    login();
    server.use(http.get("/api/approver-portal/approvals", () => mockErrors.server()));
    renderPage(<ApproverAccountScreen />);
    expect(await screen.findByText("문제가 발생했습니다")).not.toBeNull();
  });

  it("해지는 확인 체크 뒤에만 되고 재인증을 거친 뒤 완료된다", async () => {
    login([portalApproval({ approvalId: 1 })]);
    const user = userEvent.setup();
    renderPage(<ApproverAccountScreen />);
    await screen.findByText("연결된 매물 1개");
    const close = screen.getByRole("button", { name: "계정 해지" });
    expect(close.getAttribute("aria-disabled")).toBe("true");
    await user.click(screen.getByLabelText(/^위 내용을 확인했고 계정을 해지합니다/));
    await user.click(close);
    expect(await screen.findByText(/10분 안에 번호 인증으로 다시 확인/)).not.toBeNull();
    await user.type(screen.getByLabelText("휴대폰 번호"), "01012345678");
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    await user.type(await screen.findByLabelText("인증번호 6자리"), "123456");
    await user.click(screen.getByRole("button", { name: "다시 인증하고 해지" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/approver/account/login"));
    expect(getMockApproverState().portalApprovals).toEqual([]);
  });
});

describe("승인자 계정 화면의 매물 업무", () => {
  it("세션 경로에서 신규 평가 입력을 숨기고 기존 평가의 권리 요청과 선호 설정을 유지한다", async () => {
    login([portalApproval({ approvalId: 7001 })]);
    const user = userEvent.setup();
    renderPage(<ApproverPortalApprovalScreen approvalId={7001} />);
    expect(await screen.findByDisplayValue("30")).not.toBeNull();
    expect(screen.getByRole("link", { name: "내 매물 모아보기로 돌아가기" })).not.toBeNull();
    expect(screen.queryByRole("tab", { name: "방문 평가" })).toBeNull();
    expect(screen.getByText(/이전에 제출한 평가의 확인이나 철회/)).not.toBeNull();
    expect(screen.getByRole("button", { name: "내 정보 요청하기" })).not.toBeNull();
    await user.click(screen.getByRole("tab", { name: "선호 중개사" }));
    expect(await screen.findByText("지정할 수 있는 후보가 없습니다")).not.toBeNull();
  });

  it("세션이 만료되면 로그인으로 돌아가는 안내를 보여준다", async () => {
    renderPage(<ApproverPortalApprovalScreen approvalId={7001} />);
    expect(await screen.findByText("로그인이 만료되었습니다")).not.toBeNull();
  });

  it("연결되지 않은 출입승인은 찾을 수 없다고 안내한다", async () => {
    login([]);
    renderPage(<ApproverPortalApprovalScreen approvalId={9999} />);
    expect(await screen.findByText("페이지를 찾을 수 없습니다")).not.toBeNull();
  });
});

describe("승인자 조건 일괄 적용", () => {
  async function addWindow(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: "월요일 시간대 추가" }));
  }

  function portal() {
    login([
      portalApproval({ approvalId: 1 }),
      portalApproval({ approvalId: 2 }),
      portalApproval({ approvalId: 3, approvalRole: "CO_APPROVER" }),
      portalApproval({ approvalId: 4, linkState: "PENDING_CONFIRM" }),
    ]);
  }

  it("대표 승인자로 연결된 출입승인만 대상으로 보여주고 하루 최대 횟수 기본값 3을 채운다", async () => {
    portal();
    renderPage(<ApproverBulkScreen initialIds={[1]} />);
    expect(await screen.findByText("대상 출입승인 1/20")).not.toBeNull();
    expect(screen.getByLabelText("매물 1")).not.toBeNull();
    expect(screen.getByLabelText("매물 2")).not.toBeNull();
    expect(screen.queryByLabelText("매물 3")).toBeNull();
    expect(screen.queryByLabelText("매물 4")).toBeNull();
    expect(screen.getByDisplayValue("3")).not.toBeNull();
  });

  it("선택 없이 미리보기를 누르면 안내한다", async () => {
    portal();
    const user = userEvent.setup();
    renderPage(<ApproverBulkScreen initialIds={[]} />);
    await addWindow(user);
    await user.click(await screen.findByRole("button", { name: "영향 미리보기" }));
    expect(await screen.findByText("적용할 출입승인을 선택해 주세요.")).not.toBeNull();
  });

  it("영향이 없으면 바로 적용되어 적용됨으로 표시한다", async () => {
    portal();
    const user = userEvent.setup();
    renderPage(<ApproverBulkScreen initialIds={[1, 2]} />);
    await addWindow(user);
    await user.click(await screen.findByRole("button", { name: "영향 미리보기" }));
    expect(await screen.findAllByText("영향 없음")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "선택한 출입승인에 적용" }));
    expect(await screen.findAllByText("적용됨")).toHaveLength(2);
  });

  it("주소의 알 수 없는 대상을 제외하고 적용 응답 유실 후 재전송을 막는다", async () => {
    portal();
    const user = userEvent.setup();
    const sent: number[][] = [];
    server.use(
      http.post("/api/approver-portal/condition-bulk", async ({ request }) => {
        sent.push(((await request.json()) as { approvalIds: number[] }).approvalIds);
        return HttpResponse.error();
      }),
    );
    renderPage(<ApproverBulkScreen initialIds={[1, 1, 999]} />);
    await addWindow(user);
    await user.click(screen.getByRole("button", { name: "영향 미리보기" }));
    await user.click(await screen.findByRole("button", { name: "선택한 출입승인에 적용" }));
    expect(await screen.findByText(/저장 결과를 확인하지 못했습니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "선택한 출입승인에 적용" })).toBeNull();
    const preview = screen.getByRole("button", { name: "영향 미리보기" });
    expect(preview.hasAttribute("disabled")).toBe(true);
    await user.click(preview);
    expect(screen.queryByRole("button", { name: "선택한 출입승인에 적용" })).toBeNull();
    expect(sent).toEqual([[1]]);
  });

  it("영향이 있는 출입승인은 확인 체크 뒤에만 적용된다", async () => {
    portal();
    setMockVisitReviewState({ bulkImpactIds: [2] });
    const user = userEvent.setup();
    renderPage(<ApproverBulkScreen initialIds={[1, 2]} />);
    await addWindow(user);
    await user.click(await screen.findByRole("button", { name: "영향 미리보기" }));
    expect(await screen.findByText(/영향 받는 확정 방문 1건/)).not.toBeNull();
    const apply = screen.getByRole("button", { name: "선택한 출입승인에 적용" });
    expect(apply.getAttribute("aria-disabled")).toBe("true");
    await user.click(screen.getByLabelText("매물 2 영향을 확인했습니다"));
    await user.click(apply);
    expect(await screen.findAllByText("적용됨")).toHaveLength(2);
  });

  it("대상이 될 수 없는 출입승인은 실패로 구분해 보여준다", async () => {
    portal();
    const user = userEvent.setup();
    renderPage(<ApproverBulkScreen initialIds={[1, 3]} />);
    await addWindow(user);
    await user.click(await screen.findByRole("button", { name: "영향 미리보기" }));
    expect(
      await screen.findByText(/적용할 수 없음 · 대표 승인자 출입승인이 아닙니다/),
    ).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "선택한 출입승인에 적용" }));
    expect(await screen.findByText("실패")).not.toBeNull();
    expect(screen.getAllByText("적용됨")).toHaveLength(1);
  });

  it("서버가 영향 확인 필요로 돌려주면 확인 필요로 표시한다", async () => {
    portal();
    server.use(
      http.post("/api/approver-portal/condition-bulk", () =>
        Response.json({
          batchId: 1,
          requestedCount: 1,
          appliedCount: 0,
          needsImpactAckCount: 1,
          failedCount: 0,
          items: [
            {
              approvalId: 1,
              result: "NEEDS_IMPACT_ACK",
              conditionId: null,
              versionNo: null,
              failureCode: null,
              affectedItemCount: 1,
            },
          ],
        }),
      ),
    );
    const user = userEvent.setup();
    renderPage(<ApproverBulkScreen initialIds={[1]} />);
    await addWindow(user);
    await user.click(await screen.findByRole("button", { name: "영향 미리보기" }));
    await user.click(await screen.findByRole("button", { name: "선택한 출입승인에 적용" }));
    expect(await screen.findByText("영향 확인 필요")).not.toBeNull();
    expect(screen.getByText(/영향을 확인한 뒤 다시 적용해 주세요/)).not.toBeNull();
  });

  it("승인된 매물 중에서만 검색하고 다른 조건을 불러오면 기존 영향 확인을 폐기한다", async () => {
    login([
      portalApproval({ approvalId: 7001 }),
      portalApproval({ approvalId: 7002 }),
      portalApproval({ approvalId: 7003, approvalRole: "CO_APPROVER" }),
    ]);
    const user = userEvent.setup();
    renderPage(<ApproverBulkScreen initialIds={[7001]} />);
    await addWindow(user);
    await user.click(screen.getByRole("button", { name: "영향 미리보기" }));
    await screen.findByText("미리보기 결과");
    await user.click(screen.getByRole("button", { name: "매물 이름 검색" }));
    const search = screen.getByRole("combobox", { name: "매물 이름" });
    await user.type(search, "7003");
    expect(screen.getByText("일치하는 매물이 없습니다.")).toBeTruthy();
    await user.clear(search);
    await user.type(search, "매물 70 01");
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(screen.queryByText("미리보기 결과")).toBeNull());
    expect(screen.queryByRole("button", { name: "선택한 출입승인에 적용" })).toBeNull();
    expect((screen.getByLabelText("한 매물의 현재 조건 불러오기") as HTMLSelectElement).value).toBe(
      "7001",
    );
  });

  it("한 매물의 현재 조건을 불러와 폼에 채운다", async () => {
    login([portalApproval({ approvalId: 7001 })]);
    const user = userEvent.setup();
    renderPage(<ApproverBulkScreen initialIds={[]} />);
    await user.selectOptions(await screen.findByLabelText("한 매물의 현재 조건 불러오기"), "7001");
    await waitFor(() =>
      expect(
        screen.getAllByDisplayValue("30").length + screen.getAllByDisplayValue("10:00").length,
      ).toBeGreaterThan(0),
    );
  });

  it("서버가 상한 초과를 거절하면 안내한다", async () => {
    portal();
    server.use(
      http.post("/api/approver-portal/condition-bulk/preview", () =>
        errorResponse(422, "BULK_LIMIT_EXCEEDED", "상한"),
      ),
    );
    const user = userEvent.setup();
    renderPage(<ApproverBulkScreen initialIds={[1]} />);
    await addWindow(user);
    await user.click(await screen.findByRole("button", { name: "영향 미리보기" }));
    expect(
      await screen.findByText("한 번에 최대 20개 출입승인까지 적용할 수 있습니다."),
    ).not.toBeNull();
  });

  it("세션이 없으면 로그인 안내를 보여준다", async () => {
    renderPage(<ApproverBulkScreen initialIds={[]} />);
    expect(await screen.findByText("로그인이 만료되었습니다")).not.toBeNull();
  });

  it("선택은 20개까지만 담긴다", async () => {
    login(Array.from({ length: 22 }, (_, index) => portalApproval({ approvalId: index + 1 })));
    renderPage(
      <ApproverBulkScreen initialIds={Array.from({ length: 22 }, (_, index) => index + 1)} />,
    );
    expect(await screen.findByText("대상 출입승인 20/20")).not.toBeNull();
    expect(getMockVisitReviewState().bulkLimit).toBe(20);
  });
});

describe("승인자 세션 경로 필수 동의", () => {
  it("세션 경로 조건 저장은 동의 체크 전에는 막고 체크하면 privacyConsent를 보낸다", async () => {
    setMockApproverConsent(buildMockGuestLinkConsent("approver"));
    login([portalApproval({ approvalId: 7001 })]);
    const puts: Record<string, unknown>[] = [];
    server.use(
      http.put("/api/approver-portal/approvals/:approvalId/conditions", async ({ request }) => {
        puts.push((await request.json()) as Record<string, unknown>);
        return errorResponse(500, "INTERNAL", "stop");
      }),
    );
    const user = userEvent.setup();
    renderPage(<ApproverPortalApprovalScreen approvalId={7001} />);
    const box = await screen.findByRole("region", { name: "개인정보 수집·이용 동의" });
    await screen.findByDisplayValue("30");
    const save = screen.getByRole("button", { name: "조건 저장" });
    expect(save.getAttribute("aria-disabled")).toBe("true");
    await user.click(within(box).getByRole("checkbox"));
    await user.click(save);
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({ privacyConsent: { copyVersion: "1.0", accepted: true } });
  });

  it("일괄 적용은 동의 체크 전에는 막고 체크하면 privacyConsent를 보내며 미리보기에는 보내지 않는다", async () => {
    setMockApproverConsent(buildMockGuestLinkConsent("approver"));
    login([portalApproval({ approvalId: 1 })]);
    const applies: Record<string, unknown>[] = [];
    const previews: Record<string, unknown>[] = [];
    server.use(
      http.post("/api/approver-portal/condition-bulk/preview", async ({ request }) => {
        previews.push((await request.clone().json()) as Record<string, unknown>);
        return undefined;
      }),
      http.post("/api/approver-portal/condition-bulk", async ({ request }) => {
        applies.push((await request.json()) as Record<string, unknown>);
        return errorResponse(500, "INTERNAL", "stop");
      }),
    );
    const user = userEvent.setup();
    renderPage(<ApproverBulkScreen initialIds={[1]} />);
    await user.click(await screen.findByRole("button", { name: "월요일 시간대 추가" }));
    await user.click(await screen.findByRole("button", { name: "영향 미리보기" }));
    const apply = await screen.findByRole("button", { name: "선택한 출입승인에 적용" });
    expect(apply.getAttribute("aria-disabled")).toBe("true");
    const box = screen.getByRole("region", { name: "개인정보 수집·이용 동의" });
    await user.click(within(box).getByRole("checkbox"));
    await user.click(apply);
    await waitFor(() => expect(applies).toHaveLength(1));
    expect(applies[0]).toMatchObject({ privacyConsent: { copyVersion: "1.0", accepted: true } });
    expect(previews.every((body) => !("privacyConsent" in body))).toBe(true);
  });

  it("일괄 적용 화면은 열 때마다 동의 근거 조회를 다시 받는다(목록 화면의 캐시를 그대로 쓰지 않는다)", async () => {
    setMockApproverConsent(buildMockGuestLinkConsent("approver"));
    login([portalApproval({ approvalId: 1 })]);
    let reads = 0;
    server.use(
      http.get("/api/approver-portal/approvals", () => {
        reads += 1;
        return undefined;
      }),
    );
    const client = createQueryClient();
    const first = renderPage(<ApproverBulkScreen initialIds={[1]} />, client);
    await screen.findByRole("button", { name: "월요일 시간대 추가" });
    expect(reads).toBe(1);
    first.unmount();
    renderPage(<ApproverBulkScreen initialIds={[1]} />, client);
    await waitFor(() => expect(reads).toBe(2));
  });

  it("일괄 적용이 고지 버전 변경(409 NOTICE_VERSION_CHANGED)으로 거절되면 체크를 풀고 안내하며 다시 보내지 않는다", async () => {
    setMockApproverConsent(buildMockGuestLinkConsent("approver"));
    login([portalApproval({ approvalId: 1 })]);
    let applies = 0;
    server.use(
      http.post("/api/approver-portal/condition-bulk", () => {
        applies += 1;
        return errorResponse(409, "NOTICE_VERSION_CHANGED", "개인정보 안내가 바뀌었습니다.");
      }),
    );
    const user = userEvent.setup();
    renderPage(<ApproverBulkScreen initialIds={[1]} />);
    await user.click(await screen.findByRole("button", { name: "월요일 시간대 추가" }));
    await user.click(await screen.findByRole("button", { name: "영향 미리보기" }));
    const apply = await screen.findByRole("button", { name: "선택한 출입승인에 적용" });
    const box = screen.getByRole("region", { name: "개인정보 수집·이용 동의" });
    await user.click(within(box).getByRole("checkbox"));
    await user.click(apply);
    expect(
      await screen.findByText(/동의 문구가 바뀌어 최신 내용을 다시 불러왔습니다/),
    ).not.toBeNull();
    await waitFor(() =>
      expect(
        (
          within(screen.getByRole("region", { name: "개인정보 수집·이용 동의" })).getByRole(
            "checkbox",
          ) as HTMLInputElement
        ).checked,
      ).toBe(false),
    );
    expect(
      screen.getByRole("button", { name: "선택한 출입승인에 적용" }).getAttribute("aria-disabled"),
    ).toBe("true");
    expect(applies).toBe(1);
  });
});

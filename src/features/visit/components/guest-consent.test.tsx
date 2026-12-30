// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { HttpResponse } from "msw";
import { guestLinkHttp as http } from "@/mocks/guest-link-http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { MOCK_COMPANY_INFO } from "@/mocks/handlers/billing";
import { resetSupportInquiryState, supportInquiryState } from "@/mocks/handlers/support";
import {
  MOCK_CUSTOMER_EXPIRED_TOKEN,
  MOCK_CUSTOMER_TOKEN,
  resetMockVisitFollowState,
} from "@/mocks/handlers/visit-follow";
import {
  MOCK_GUEST_CONSENT_MISSING_TOKEN,
  getMockGuestConsent,
  resetMockGuestConsent,
  setMockGuestConsent,
  setMockGuestPurpose,
} from "@/mocks/handlers/visit-guest-consent";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { CustomerLinkScreen } from "./customer-link-screen";
import { CustomerPortalPreferences } from "./customer-portal-preferences";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  // 링크의 응답 마감(2026-11-20) 전으로 시계를 고정해 시간 제출 화면이 열린 상태로 시험한다.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-10T00:00:00+09:00"));
  // 접수 모의 서버의 안내 버전을 링크 화면이 보내는 값과 맞춘다.
  supportInquiryState.guestNoticeVersion = getMockGuestConsent().noticeVersion;
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  server.resetHandlers();
  resetMockVisitFollowState();
  resetMockGuestConsent();
  resetSupportInquiryState();
});

afterAll(() => stopServer());

const RECORDED = "2026-11-09T09:00:00+09:00";
const EMAIL = "CUSTOMER_EMAIL_VERIFICATION";
const PREFERENCE = "CUSTOMER_DEFAULT_VISIT_PREFERENCE";

function renderLink(token = MOCK_CUSTOMER_TOKEN, client = createQueryClient()) {
  render(
    <QueryClientProvider client={client}>
      <CustomerLinkScreen token={token} />
    </QueryClientProvider>,
  );
  return client;
}

function portalAvailable(verified = false) {
  return http.get("*/api/public/customer-visit-links/:token/portal", () =>
    HttpResponse.json({ available: true, verified, items: [] }),
  );
}

function enableConsent() {
  setMockGuestConsent({ enabled: true });
}

describe("선택 동의 기능이 꺼진 상태", () => {
  it("동의 화면과 동의 철회·상태 조회 선택지가 없고 인증번호를 그대로 받을 수 있다", async () => {
    server.use(portalAvailable());
    const user = userEvent.setup();
    renderLink();
    const send = await screen.findByRole("button", { name: "인증번호 받기" });
    expect((send as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole("heading", { name: "선택 동의" })).toBeNull();
    expect(screen.queryByRole("button", { name: "이메일 인증 없이 계속하기" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "내 정보 요청하기" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByLabelText("동의 철회")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "접수 처리 상태 확인" })).toBeNull();
  });
});

describe("선택 동의 화면", () => {
  it("서버가 준 문구를 미리 체크하지 않고 보여 주며 동의하지 않아도 일정 응답을 할 수 있음을 알린다", async () => {
    enableConsent();
    renderLink();
    const section = await screen.findByRole("region", { name: "선택 동의" });
    expect(
      within(section).getByText(
        /동의하지 않거나 철회하셔도 방문 가능한 시간 입력과 제출, 이 링크의 나머지 기능은 그대로 사용할 수 있습니다/,
      ),
    ).not.toBeNull();
    const checkbox = within(section).getByRole("checkbox") as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(
      within(section).getByText(
        /방문 조율 사무소가 등록한 내 이메일로 인증번호를 받는 데 동의합니다/,
      ),
    ).not.toBeNull();
    expect(
      (within(section).getByRole("button", { name: "동의 저장" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    // 기본 방문 선호는 동의 기록이 없으면 이 화면에 나타나지 않는다.
    expect(within(section).queryByText(/자주 쓰는 방문 시간과 조건을 저장/)).toBeNull();
    // 동의하지 않아도 시간 제출 화면은 그대로 쓸 수 있다.
    expect(await screen.findByRole("group", { name: "날짜 선택" })).not.toBeNull();
  });

  it.each([
    ["문구에 채우지 않은 자리가 남으면", { text: "{수탁사}로 인증번호를 받는 데 동의합니다" }, {}],
    ["문구에 ### 자리가 남으면", { text: "###로 인증번호를 받는 데 동의합니다" }, {}],
    ["문구가 비면", { text: " " }, {}],
    ["문구 버전이 비면", { version: "" }, {}],
    ["안내 버전이 비면", {}, { noticeVersion: "" }],
  ])("%s 동의할 수 없다", async (_name, copy, patch) => {
    enableConsent();
    server.use(
      http.get("*/api/public/customer-visit-links/:token/consents", () =>
        HttpResponse.json({
          enabled: true,
          customerEmailGateEnforced: true,
          noticeVersion: "1.1",
          purposes: [
            {
              purposeCode: EMAIL,
              state: "NOT_CONSENTED",
              effective: false,
              copy: { version: "C1", text: "인증번호 동의", ...copy },
            },
          ],
          ...patch,
        }),
      ),
    );
    renderLink();
    const section = await screen.findByRole("region", { name: "선택 동의" });
    expect(within(section).getByText(/동의 안내를 모두 확인하지 못해/)).not.toBeNull();
    expect((within(section).getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
    expect(
      (within(section).getByRole("button", { name: "동의 저장" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("동의하면 서버가 준 안내 버전과 문구 버전, 이메일 인증 목적 하나만 보낸다", async () => {
    enableConsent();
    let body: unknown;
    server.use(
      http.post("*/api/public/customer-visit-links/:token/consents", async ({ request }) => {
        body = await request.clone().json();
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderLink();
    const section = await screen.findByRole("region", { name: "선택 동의" });
    await user.click(within(section).getByRole("checkbox"));
    await user.click(within(section).getByRole("button", { name: "동의 저장" }));
    expect(await within(section).findByRole("button", { name: "동의 철회" })).not.toBeNull();
    expect(body).toEqual({
      noticeVersion: getMockGuestConsent().noticeVersion,
      copyVersion: "GUEST-EMAIL-COPY-C1",
      purposeCodes: [EMAIL],
    });
    expect(within(section).getByText(/동의함/)).not.toBeNull();
  });

  it("동의 상태 쿼리 키에는 링크 토큰이 들어가지 않는다", async () => {
    enableConsent();
    const client = renderLink();
    await screen.findByRole("region", { name: "선택 동의" });
    const keys = client
      .getQueryCache()
      .getAll()
      .map((query) => query.queryKey)
      .filter((key) => key[0] === "visit" && key[1] === "guest-consent");
    expect(keys).toHaveLength(1);
    expect(JSON.stringify(keys)).not.toContain(MOCK_CUSTOMER_TOKEN);
  });

  it("동의를 기록하면 이전 인증 세션의 화면 데이터를 비우고 서버에서 다시 받는다", async () => {
    enableConsent();
    let portalReads = 0;
    server.use(
      http.get("*/api/public/customer-visit-links/:token/portal", () => {
        portalReads += 1;
        return HttpResponse.json({ available: true, verified: false, items: [] });
      }),
    );
    const user = userEvent.setup();
    const client = renderLink();
    const section = await screen.findByRole("region", { name: "선택 동의" });
    client.setQueryData(["customer-visit-portal", MOCK_CUSTOMER_TOKEN, "stale"], { stale: true });
    await waitFor(() => expect(portalReads).toBeGreaterThan(0));
    const before = portalReads;
    await user.click(within(section).getByRole("checkbox"));
    await user.click(within(section).getByRole("button", { name: "동의 저장" }));
    expect(await within(section).findByRole("button", { name: "동의 철회" })).not.toBeNull();
    await waitFor(() => expect(portalReads).toBeGreaterThan(before));
    expect(
      client.getQueryData(["customer-visit-portal", MOCK_CUSTOMER_TOKEN, "stale"]),
    ).toBeUndefined();
  });

  it("안내 버전이 바뀌면 최신 상태를 다시 받고 체크를 비운다", async () => {
    enableConsent();
    server.use(
      http.post("*/api/public/customer-visit-links/:token/consents", () => {
        // 동의를 기록하는 사이 서버의 안내 버전이 바뀐 상황
        setMockGuestConsent({ noticeVersion: "visit-customer-v2" });
        return errorResponse(409, "NOTICE_VERSION_CHANGED", "x");
      }),
    );
    const user = userEvent.setup();
    renderLink();
    const section = await screen.findByRole("region", { name: "선택 동의" });
    await user.click(within(section).getByRole("checkbox"));
    await user.click(within(section).getByRole("button", { name: "동의 저장" }));
    expect(
      await within(section).findByText(/안내가 바뀌어 최신 내용을 다시 불러왔습니다/),
    ).not.toBeNull();
    await waitFor(() =>
      expect((within(section).getByRole("checkbox") as HTMLInputElement).checked).toBe(false),
    );
  });

  it("버전이 바뀌어 다시 동의가 필요하면 안내하고 체크 없이는 저장하지 못한다", async () => {
    enableConsent();
    setMockGuestPurpose(EMAIL, { state: "RECONSENT_REQUIRED", recordedAt: RECORDED });
    renderLink();
    const section = await screen.findByRole("region", { name: "선택 동의" });
    expect(within(section).getByText(/안내가 바뀌어 다시 동의가 필요합니다/)).not.toBeNull();
    expect(
      (within(section).getByRole("button", { name: "동의 저장" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(within(section).getByRole("button", { name: "동의 철회" })).not.toBeNull();
  });

  it("철회한 상태는 철회함으로 보이고 다시 동의할 수 있다", async () => {
    enableConsent();
    setMockGuestPurpose(EMAIL, { state: "WITHDRAWN", recordedAt: RECORDED });
    renderLink();
    const section = await screen.findByRole("region", { name: "선택 동의" });
    expect(within(section).getByText("철회함")).not.toBeNull();
    expect(within(section).queryByRole("button", { name: "동의 철회" })).toBeNull();
    expect((within(section).getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  });

  it("기능이 닫히는 응답(FEATURE_NOT_OPEN)을 받으면 다시 조회해 화면을 숨긴다", async () => {
    enableConsent();
    server.use(
      http.post("*/api/public/customer-visit-links/:token/consents", () => {
        setMockGuestConsent({ enabled: false });
        return errorResponse(403, "FEATURE_NOT_OPEN", "x");
      }),
    );
    const user = userEvent.setup();
    renderLink();
    const section = await screen.findByRole("region", { name: "선택 동의" });
    await user.click(within(section).getByRole("checkbox"));
    await user.click(within(section).getByRole("button", { name: "동의 저장" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "선택 동의" })).toBeNull());
  });

  it("상태를 불러오지 못해도 방문 일정 응답 화면은 그대로 쓸 수 있다", async () => {
    server.use(
      http.get("*/api/public/customer-visit-links/:token/consents", () => mockErrors.server()),
    );
    renderLink();
    expect(await screen.findByRole("group", { name: "날짜 선택" })).not.toBeNull();
    expect(screen.queryByRole("region", { name: "선택 동의" })).toBeNull();
  });
});

describe("이메일 인증번호 요청", () => {
  it("동의가 유효하지 않으면 인증번호 요청을 막고 이메일 인증 없이 계속하기를 보여 준다", async () => {
    enableConsent();
    let requested = 0;
    server.use(
      portalAvailable(),
      http.post("*/api/public/customer-visit-links/:token/portal/otp", () => {
        requested += 1;
        return HttpResponse.json({
          accepted: true,
          maskedEmail: "a***@example.test",
          expiresInSeconds: 300,
        });
      }),
    );
    const user = userEvent.setup();
    renderLink();
    const send = (await screen.findByRole("button", {
      name: "인증번호 받기",
    })) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    await user.click(send);
    expect(requested).toBe(0);
    await user.click(screen.getByRole("button", { name: "이메일 인증 없이 계속하기" }));
    expect(
      screen.getByText(/이메일 인증 없이 계속합니다.*사무소\(02-1234-5678\)에 직접 문의해 주세요/),
    ).not.toBeNull();
    // 동의하면 요청을 보낼 수 있다.
    const section = screen.getByRole("region", { name: "선택 동의" });
    await user.click(within(section).getByRole("checkbox"));
    await user.click(within(section).getByRole("button", { name: "동의 저장" }));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "인증번호 받기" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    await user.click(screen.getByRole("button", { name: "인증번호 받기" }));
    expect(await screen.findByText(/a\*\*\*@example.test로 보낸 6자리 인증번호/)).not.toBeNull();
    expect(requested).toBe(1);
  });

  it("일정 탭에서 돌아오면 이전 발송과 대기는 유지하고 입력했던 번호는 비운다", async () => {
    enableConsent();
    setMockGuestPurpose(EMAIL, { state: "CONSENTED", recordedAt: RECORDED });
    let sends = 0;
    server.use(
      portalAvailable(),
      http.post("*/api/public/customer-visit-links/:token/portal/otp", () => {
        sends++;
        return HttpResponse.json({
          accepted: true,
          maskedEmail: "a***@example.test",
          expiresInSeconds: 300,
          resendAvailableInSeconds: 60,
        });
      }),
    );
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("button", { name: "인증번호 받기" }));
    await user.type(await screen.findByLabelText("인증번호"), "123");
    await user.click(screen.getByRole("tab", { name: "확정 일정" }));
    await user.click(screen.getByRole("tab", { name: "가능한 시간" }));
    const input = await screen.findByLabelText("인증번호");
    expect((input as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("button", { name: /초 뒤 다시 받기/ }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(sends).toBe(1);
  });

  it("다른 탭에서 재동의한 뒤 새 세션 조회가 실패해도 이전 방문 목록을 보여주지 않는다", async () => {
    enableConsent();
    setMockGuestPurpose(EMAIL, { state: "CONSENTED", recordedAt: RECORDED });
    server.use(portalAvailable(true));
    const client = renderLink();
    await screen.findByRole("link", { name: "내 방문 요청 모아보기" });
    let failures = 0;
    server.use(
      http.get("*/api/public/customer-visit-links/:token/portal", () => {
        failures++;
        return errorResponse(503, "INTERNAL_ERROR", "일시 오류");
      }),
    );
    setMockGuestPurpose(EMAIL, { state: "CONSENTED", recordedAt: "2026-11-09T11:00:00+09:00" });
    await client.invalidateQueries({ queryKey: ["visit", "guest-consent"] });
    await waitFor(() => expect(failures).toBeGreaterThan(0));
    expect(screen.queryByRole("link", { name: "내 방문 요청 모아보기" })).toBeNull();
  });

  it("인증 전 목록 조회가 늦게 도착해도 인증한 뒤에 받은 목록을 유지한다", async () => {
    enableConsent();
    setMockGuestPurpose(EMAIL, { state: "CONSENTED", recordedAt: RECORDED });
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    let verified = false;
    let delayed = false;
    server.use(
      http.get("*/api/public/customer-visit-links/:token/portal", async () => {
        const snapshot = verified;
        if (delayed && !snapshot) {
          started.resolve();
          await resume.promise;
        }
        return HttpResponse.json({ available: true, verified: snapshot, items: [] });
      }),
      http.post("*/api/public/customer-visit-links/:token/portal/otp", () =>
        HttpResponse.json({
          accepted: true,
          maskedEmail: "a***@example.test",
          expiresInSeconds: 300,
        }),
      ),
      http.post("*/api/public/customer-visit-links/:token/portal/verify", () => {
        verified = true;
        return HttpResponse.json({ verified: true, expiresInSeconds: 3600 });
      }),
      http.get("*/api/public/customer-visit-links/:token/portal/reusable-times", () =>
        HttpResponse.json({ timeSlots: [] }),
      ),
    );
    const user = userEvent.setup();
    const client = renderLink();
    await user.click(await screen.findByRole("button", { name: "인증번호 받기" }));
    await user.type(await screen.findByLabelText("인증번호"), "123456");
    delayed = true;
    const old = client.invalidateQueries({ queryKey: ["customer-visit-portal"] });
    await started.promise;
    try {
      await user.click(screen.getByRole("button", { name: "내 방문 요청 확인하기" }));
      await waitFor(() =>
        expect(
          client
            .getQueriesData<{ verified: boolean }>({ queryKey: ["customer-visit-portal"] })
            .some(([, value]) => value?.verified === true),
        ).toBe(true),
      );
    } finally {
      resume.resolve();
    }
    await old;
    expect(await screen.findByRole("link", { name: "내 방문 요청 모아보기" })).toBeTruthy();
  });

  it("철회 직전 시작한 동의 조회가 늦게 와도 다시 인증할 수 없다", async () => {
    enableConsent();
    setMockGuestPurpose(EMAIL, { state: "CONSENTED", recordedAt: RECORDED });
    server.use(
      portalAvailable(true),
      http.post(
        "*/api/public/customer-visit-links/:token/portal/logout",
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    const user = userEvent.setup();
    const client = renderLink();
    await screen.findByRole("link", { name: "내 방문 요청 모아보기" });
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const previous = structuredClone(getMockGuestConsent());
    server.use(
      http.get("*/api/public/customer-visit-links/:token/consents", async () => {
        started.resolve();
        await resume.promise;
        return HttpResponse.json(previous);
      }),
    );
    const delayed = client.invalidateQueries({ queryKey: ["visit", "guest-consent"] });
    await started.promise;
    try {
      await user.click(screen.getByRole("button", { name: "동의 철회" }));
      await screen.findByText(/이메일 인증 동의를 철회했습니다/);
    } finally {
      resume.resolve();
    }
    await delayed;
    await waitFor(() =>
      expect(client.isFetching({ queryKey: ["visit", "guest-consent"] })).toBe(0),
    );
    expect(screen.getByRole("button", { name: "인증번호 받기" }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(screen.queryByRole("link", { name: "내 방문 요청 모아보기" })).toBeNull();
  });

  it("철회 후 재동의해도 이전 인증번호·수신처와 재발송 대기를 혼동하지 않는다", async () => {
    enableConsent();
    setMockGuestPurpose(EMAIL, { state: "CONSENTED", recordedAt: RECORDED });
    let sends = 0;
    server.use(
      portalAvailable(),
      http.post("*/api/public/customer-visit-links/:token/portal/otp", () => {
        sends++;
        return HttpResponse.json({
          accepted: true,
          maskedEmail: "a***@example.test",
          expiresInSeconds: 300,
          resendAvailableInSeconds: 60,
        });
      }),
      http.post(
        "*/api/public/customer-visit-links/:token/portal/logout",
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("button", { name: "인증번호 받기" }));
    await user.type(await screen.findByLabelText("인증번호"), "123");
    await user.click(screen.getByRole("button", { name: "동의 철회" }));
    await screen.findByText(/이메일 인증 동의를 철회했습니다/);
    const section = screen.getByRole("region", { name: "선택 동의" });
    await user.click(within(section).getByRole("checkbox"));
    await user.click(within(section).getByRole("button", { name: "동의 저장" }));
    const wait = await screen.findByRole("button", { name: /초 뒤 다시 받기/ });
    expect(wait.hasAttribute("disabled")).toBe(true);
    expect(screen.queryByLabelText("인증번호")).toBeNull();
    expect(screen.queryByText(/a\*\*\*@example.test로 보낸/)).toBeNull();
    expect(sends).toBe(1);
  });

  it("동의가 유효하면 철회하는 즉시 인증번호 요청이 다시 막힌다", async () => {
    enableConsent();
    setMockGuestPurpose(EMAIL, { state: "CONSENTED", recordedAt: RECORDED });
    server.use(
      portalAvailable(),
      http.post(
        "*/api/public/customer-visit-links/:token/portal/logout",
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    const user = userEvent.setup();
    renderLink();
    const send = (await screen.findByRole("button", {
      name: "인증번호 받기",
    })) as HTMLButtonElement;
    expect(send.disabled).toBe(false);
    await user.click(screen.getByRole("button", { name: "동의 철회" }));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "인증번호 받기" }) as HTMLButtonElement).disabled,
      ).toBe(true),
    );
    expect(
      await screen.findByText(
        "이메일 인증 동의를 철회했습니다. 이 기기에서 방문 요청 보기도 종료했습니다.",
      ),
    ).not.toBeNull();
  });

  it.each([
    [403, "GUEST_CONSENT_REQUIRED", /이메일 인증에 대한 선택 동의가 확인되지 않았습니다/],
    [403, "FEATURE_NOT_OPEN", /이메일 인증 없이 이번 방문 가능 시간을 제출할 수 있습니다/],
    [409, "NOTICE_VERSION_CHANGED", /개인정보 안내가 바뀌어 동의 상태를 다시 불러왔습니다/],
    [503, "EMAIL_DELIVERY_UNAVAILABLE", "이메일을 보내지 못했습니다. 잠시 후 다시 시도해 주세요."],
  ])("인증번호 요청이 %s %s이면 정해진 문구로 안내한다", async (status, code, message) => {
    enableConsent();
    setMockGuestPurpose(EMAIL, { state: "CONSENTED", recordedAt: RECORDED });
    let statusReads = 0;
    server.use(
      portalAvailable(),
      http.get("*/api/public/customer-visit-links/:token/consents", () => {
        statusReads += 1;
        return undefined;
      }),
      http.post("*/api/public/customer-visit-links/:token/portal/otp", () =>
        errorResponse(status, code, "서버 설명은 화면에 쓰지 않는다"),
      ),
    );
    const user = userEvent.setup();
    renderLink();
    const send = await screen.findByRole("button", { name: "인증번호 받기" });
    await screen.findByRole("region", { name: "선택 동의" });
    await waitFor(() => expect(statusReads).toBeGreaterThan(0));
    const readsBeforeSend = statusReads;
    await user.click(send);
    const alert = await screen.findByText(message);
    expect(alert.textContent).not.toContain("서버 설명");
    if (code === "EMAIL_DELIVERY_UNAVAILABLE") {
      expect(alert.textContent).toBe("이메일을 보내지 못했습니다. 잠시 후 다시 시도해 주세요.");
    } else {
      // 동의 상태를 서버에서 다시 받는다.
      await waitFor(() => expect(statusReads).toBeGreaterThan(readsBeforeSend));
    }
  });
});

describe("동의 철회와 캐시 정리", () => {
  it("이메일 인증 동의를 철회하면 인증 해제를 요청하고 인증된 화면과 선호 캐시를 비운다", async () => {
    enableConsent();
    setMockGuestPurpose(EMAIL, { state: "CONSENTED", recordedAt: RECORDED });
    let loggedOut = false;
    server.use(
      http.get("*/api/public/customer-visit-links/:token/portal", () =>
        HttpResponse.json({
          available: true,
          verified: !loggedOut,
          items: loggedOut
            ? []
            : [
                {
                  coordinationId: 1,
                  periodStartDate: "2026-11-11",
                  periodEndDate: "2026-11-20",
                  status: "TIME_COLLECTING",
                },
              ],
        }),
      ),
      http.get("*/api/public/customer-visit-links/:token/portal/preferences", () =>
        loggedOut
          ? errorResponse(404, "PUBLIC_LINK_NOT_FOUND", "x")
          : HttpResponse.json({
              exists: true,
              version: 1,
              preferredWeekdays: ["MONDAY"],
              preferredStartTime: "10:00:00",
              preferredEndTime: "12:00:00",
              confirmedAt: "2026-11-10T00:00:00Z",
              retentionUntil: "2026-12-31",
              noticeVersion: "1.0",
              preferenceDisclosureVersion: "1.0",
              preferenceDisclosureText: "수집 항목: 선호 요일과 선호 시간대.",
              sessionBinding: "binding",
            }),
      ),
      http.get("*/api/public/customer-visit-links/:token/portal/reusable-times", () =>
        HttpResponse.json({ timeSlots: [] }),
      ),
      http.post("*/api/public/customer-visit-links/:token/portal/logout", () => {
        loggedOut = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    const client = renderLink();
    expect(await screen.findByText(/저장한 기본 선호: 월/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "동의 철회" }));
    await waitFor(() => expect(screen.queryByText(/저장한 기본 선호: 월/)).toBeNull());
    expect(loggedOut).toBe(true);
    expect(screen.queryByRole("link", { name: "내 방문 요청 모아보기" })).toBeNull();
    expect(client.getQueryData(["customer-visit-preference", MOCK_CUSTOMER_TOKEN])).toBeUndefined();
  });

  it("이메일 인증 해제 요청이 실패하면 방문 요청 보기를 종료했다고 말하지 않는다", async () => {
    enableConsent();
    setMockGuestPurpose(EMAIL, { state: "CONSENTED", recordedAt: RECORDED });
    server.use(
      http.post("*/api/public/customer-visit-links/:token/portal/logout", () =>
        errorResponse(500, "INTERNAL_ERROR", "x"),
      ),
    );
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("button", { name: "동의 철회" }));
    expect(await screen.findByText("이메일 인증 동의를 철회했습니다.")).not.toBeNull();
    expect(screen.queryByText(/방문 요청 보기도 종료/)).toBeNull();
  });

  it("이미 철회된 상태(changed=false)였다면 철회했다거나 인증 보기를 종료했다고 말하지 않는다", async () => {
    enableConsent();
    setMockGuestPurpose(EMAIL, { state: "CONSENTED", recordedAt: RECORDED });
    server.use(
      http.post("*/api/public/customer-visit-links/:token/consents/withdrawals", () => {
        // 다른 탭에서 먼저 철회한 상황
        setMockGuestPurpose(EMAIL, { state: "WITHDRAWN", recordedAt: RECORDED });
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("button", { name: "동의 철회" }));
    expect(await screen.findByText("이미 철회된 상태입니다.")).not.toBeNull();
    expect(screen.queryByText(/방문 요청 보기도 종료/)).toBeNull();
  });

  it("기본 방문 선호 동의는 철회만 할 수 있고 저장한 선호 캐시를 비운다", async () => {
    enableConsent();
    setMockGuestPurpose(PREFERENCE, { state: "CONSENTED", recordedAt: RECORDED });
    const user = userEvent.setup();
    const client = renderLink();
    const section = await screen.findByRole("region", { name: "선택 동의" });
    expect(
      within(section).getByText(
        /자주 쓰는 방문 시간과 조건을 저장해 다음 방문 조율에 불러오는 데 동의합니다/,
      ),
    ).not.toBeNull();
    // 동의 체크는 이메일 인증용 하나뿐이다.
    expect(within(section).getAllByRole("checkbox")).toHaveLength(1);
    client.setQueryData(["customer-visit-preference", MOCK_CUSTOMER_TOKEN], { exists: true });
    const box = section.querySelector(`[data-purpose="${PREFERENCE}"]`) as HTMLElement;
    await user.click(within(box).getByRole("button", { name: "동의 철회" }));
    await waitFor(() => expect(getMockGuestConsent().preferenceClearedCount).toBe(1));
    expect(
      await within(section).findByText(
        "기본 방문 선호 동의를 철회했습니다. 저장해 둔 기본 선호는 삭제되었습니다.",
      ),
    ).not.toBeNull();
    expect(client.getQueryData(["customer-visit-preference", MOCK_CUSTOMER_TOKEN])).toBeUndefined();
    expect(section.querySelector(`[data-purpose="${PREFERENCE}"]`)).toBeNull();
    // 이메일 인증 동의는 건드리지 않는다.
    expect(getMockGuestConsent().purposes[EMAIL].state).toBe("NOT_CONSENTED");
  });

  it("철회 요청이 실패하면 서버 상태를 다시 받아 보여 준다", async () => {
    enableConsent();
    setMockGuestPurpose(EMAIL, { state: "CONSENTED", recordedAt: RECORDED });
    server.use(
      http.post("*/api/public/customer-visit-links/:token/consents/withdrawals", () =>
        mockErrors.rateLimited(10),
      ),
    );
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("button", { name: "동의 철회" }));
    expect(
      await screen.findByText("요청이 너무 많습니다. 잠시 후 다시 시도해 주세요."),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "동의 철회" })).not.toBeNull();
  });
});

describe("내 정보 요청하기", () => {
  async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
    await user.type(within(dialog).getByRole("textbox", { name: /이메일/ }), "me@example.com");
    await user.click(within(dialog).getByRole("button", { name: "요청 접수" }));
  }

  it("동의 철회 요청을 접수하면 확인 코드를 한 번 보여 주고 복사할 수 있으며 이 코드로 상태를 조회한다", async () => {
    enableConsent();
    let intakeBody: { requestType?: string; token?: string } = {};
    server.use(
      http.post("*/api/public/privacy-intakes", async ({ request }) => {
        intakeBody = (await request.clone().json()) as typeof intakeBody;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("button", { name: "내 정보 요청하기" }));
    const dialog = screen.getByRole("dialog");
    await user.click(await within(dialog).findByLabelText("동의 철회"));
    await fillAndSubmit(user, dialog);
    const code = (await within(dialog).findByLabelText("접수 확인 코드")) as HTMLInputElement;
    expect(intakeBody.requestType).toBe("CONSENT_WITHDRAWAL");
    expect(code.value).toMatch(/^mock-receipt-0001-/);
    expect(within(dialog).getByText(/이 화면에서만 보여 드립니다/)).not.toBeNull();
    expect(within(dialog).queryByText(/접수 번호는 따로 드리지 않습니다/)).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "코드 복사" }));
    expect(await within(dialog).findByText("복사했습니다.")).not.toBeNull();
    expect(await navigator.clipboard.readText()).toBe(code.value);
    await user.click(within(dialog).getByRole("button", { name: "이 코드로 처리 상태 확인" }));
    expect((within(dialog).getByLabelText("접수 확인 코드") as HTMLInputElement).value).toBe(
      code.value,
    );
    await user.click(within(dialog).getByRole("button", { name: "상태 확인" }));
    expect(await within(dialog).findByText("접수됨")).not.toBeNull();
    expect(within(dialog).getByText("본인 확인 전")).not.toBeNull();
    expect(within(dialog).getByText("동의 철회")).not.toBeNull();
    expect(within(dialog).getByText("사이로 공인중개사사무소")).not.toBeNull();
    expect(
      within(dialog).getByText(/본인 확인 전에는 열람·삭제를 처리하지 않습니다/),
    ).not.toBeNull();
    // 코드는 주소나 저장소에 남지 않는다.
    expect(window.location.href).not.toContain(code.value);
    expect(JSON.stringify({ ...window.localStorage })).not.toContain(code.value);
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain(code.value);
  });

  it("서버가 확인 코드를 주지 않으면(기능 꺼짐) 접수 번호를 보여 주지 않는다", async () => {
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("button", { name: "내 정보 요청하기" }));
    const dialog = screen.getByRole("dialog");
    await fillAndSubmit(user, dialog);
    expect(await within(dialog).findByText(/접수일부터 3일 안에 본인 확인을 거쳐/)).not.toBeNull();
    expect(within(dialog).queryByLabelText("접수 확인 코드")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "코드 복사" })).toBeNull();
  });

  it("접수에 실패하면 성공 화면과 확인 코드를 보이지 않는다", async () => {
    enableConsent();
    server.use(http.post("*/api/public/privacy-intakes", () => mockErrors.server()));
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("button", { name: "내 정보 요청하기" }));
    const dialog = screen.getByRole("dialog");
    await fillAndSubmit(user, dialog);
    expect(await within(dialog).findByRole("alert")).not.toBeNull();
    expect(within(dialog).queryByText(/요청을 접수했습니다/)).toBeNull();
    expect(within(dialog).queryByLabelText("접수 확인 코드")).toBeNull();
  });

  it("동의 철회 접수가 FEATURE_NOT_OPEN이면 그 선택지를 숨기고 안내한다", async () => {
    enableConsent();
    server.use(
      http.post("*/api/public/privacy-intakes", () => errorResponse(403, "FEATURE_NOT_OPEN", "x")),
    );
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("button", { name: "내 정보 요청하기" }));
    const dialog = screen.getByRole("dialog");
    await user.click(await within(dialog).findByLabelText("동의 철회"));
    await fillAndSubmit(user, dialog);
    expect(
      await within(dialog).findByText(/동의 철회 요청은 지금 접수하지 않습니다/),
    ).not.toBeNull();
    expect(within(dialog).queryByLabelText("동의 철회")).toBeNull();
  });

  it.each([
    [403, "FEATURE_NOT_OPEN", /지금은 접수 처리 상태를 조회할 수 없습니다/],
    [404, "RESOURCE_NOT_FOUND", /확인 코드가 올바르지 않거나 사용 기한이 지났습니다/],
    [429, "RATE_LIMITED", /30초 뒤에 다시 시도해 주세요/],
  ])("상태 조회가 %s %s이면 안내한다", async (status, code, message) => {
    enableConsent();
    server.use(
      http.post("*/api/public/privacy-intakes/status", () =>
        errorResponse(status, code, "x", status === 429 ? { retryAfterSeconds: 30 } : {}),
      ),
    );
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("button", { name: "내 정보 요청하기" }));
    const dialog = screen.getByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: "접수 처리 상태 확인" }));
    await user.click(within(dialog).getByRole("button", { name: "상태 확인" }));
    expect(await within(dialog).findByText("접수 확인 코드를 입력해 주세요.")).not.toBeNull();
    await user.type(within(dialog).getByLabelText("접수 확인 코드"), "unknown-code");
    await user.click(within(dialog).getByRole("button", { name: "상태 확인" }));
    expect(await within(dialog).findByText(message)).not.toBeNull();
  });
});

describe("만료·폐기된 링크", () => {
  const privacyInfo = http.get("*/api/public/company-info", () =>
    HttpResponse.json(MOCK_COMPANY_INFO),
  );

  it("별도 폼 없이 개인정보 문의 이메일과 알려 줄 내용을 안내하고, 서버가 접수를 허용하지 않으면 요청 단추는 없다", async () => {
    server.use(privacyInfo);
    renderLink(MOCK_CUSTOMER_EXPIRED_TOKEN);
    expect(
      await screen.findByText(
        /개인정보 요청은 개인정보 담당 연락처\(privacy@example.com\)로 문의해 주세요. 사무소 이름과 방문 조율을 한 날짜를 알려 주세요/,
      ),
    ).not.toBeNull();
    // 기능이 꺼져 있으면 동의 철회 접수를 안내하지 않는다.
    expect(screen.queryByText(/동의 철회/)).toBeNull();
    expect(screen.queryByRole("button", { name: "내 정보 요청하기" })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("서버가 만료 링크 접수를 허용하면(기능 켜짐) 만료된 링크로 내 정보 요청하기를 쓸 수 있다", async () => {
    enableConsent();
    server.use(privacyInfo);
    let intakeBody: { token?: string; acknowledgedNoticeVersion?: string } = {};
    server.use(
      http.post("*/api/public/privacy-intakes", async ({ request }) => {
        intakeBody = (await request.clone().json()) as typeof intakeBody;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderLink(MOCK_CUSTOMER_EXPIRED_TOKEN);
    await user.click(await screen.findByRole("button", { name: "내 정보 요청하기" }));
    // 접수가 열린 만료 링크에서만 동의 철회 접수를 안내한다.
    expect(
      screen.getByText(/선택 동의 철회도 아래 내 정보 요청하기에서 접수할 수 있습니다/),
    ).not.toBeNull();
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: /이메일/ }), "me@example.com");
    await user.click(within(dialog).getByRole("button", { name: "요청 접수" }));
    expect(await within(dialog).findByLabelText("접수 확인 코드")).not.toBeNull();
    expect(intakeBody.token).toBe(MOCK_CUSTOMER_EXPIRED_TOKEN);
    expect(intakeBody.acknowledgedNoticeVersion).toBe(getMockGuestConsent().noticeVersion);
  });

  it("없거나 폐기된 링크는 동의 상태를 알 수 없으므로 문의 안내만 보여 준다", async () => {
    enableConsent();
    server.use(privacyInfo);
    renderLink(MOCK_GUEST_CONSENT_MISSING_TOKEN);
    expect(
      await screen.findByText(/개인정보 담당 연락처\(privacy@example.com\)로 문의/),
    ).not.toBeNull();
    expect(screen.queryByText(/동의 철회/)).toBeNull();
    expect(screen.queryByRole("button", { name: "내 정보 요청하기" })).toBeNull();
  });
});

describe("방문 선호 저장 동의 문구 버전", () => {
  const preference = {
    exists: false,
    version: 0,
    preferredWeekdays: [],
    preferredStartTime: null,
    preferredEndTime: null,
    confirmedAt: null,
    retentionUntil: "2026-12-31",
    noticeVersion: "1.0",
    preferenceDisclosureVersion: "1.0",
    preferenceDisclosureText: "수집 항목: 선호 요일과 선호 시간대.",
    sessionBinding: "test-session-binding",
  };
  const sessionConsent = {
    version: "GUEST-PREF-COPY-C1",
    status: "INTERNAL_CONFIRMED",
    text: "자주 쓰는 방문 시간과 조건을 저장해 다음 방문 조율에 불러오는 데 동의합니다.",
    sha256: "c".repeat(64),
  };

  function serveSavedPreference(
    bodies: unknown[],
    consentCopy: typeof sessionConsent | null = null,
  ) {
    server.use(
      http.get("*/api/public/customer-visit-links/portal/preferences", () =>
        HttpResponse.json({ ...preference, consentCopy }),
      ),
      http.put("*/api/public/customer-visit-links/portal/preferences", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ ...preference, consentCopy, exists: true, version: 1 });
      }),
    );
  }

  async function fillPreference(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("checkbox", { name: "월요일" }));
    fireEvent.change(screen.getByLabelText("선호 시작 시간"), { target: { value: "10:00" } });
    fireEvent.change(screen.getByLabelText("선호 종료 시간"), { target: { value: "18:00" } });
    await user.click(
      screen.getByRole("checkbox", { name: "기본 방문 선호 저장 안내를 확인했습니다. (필수)" }),
    );
  }

  function renderPreferences() {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <CustomerPortalPreferences />
      </QueryClientProvider>,
    );
  }

  it("서버가 동의 문구를 내려 주지 않는 상태(플래그 꺼짐)에서는 기존 요청 본문을 그대로 보낸다", async () => {
    const bodies: unknown[] = [];
    serveSavedPreference(bodies);
    const user = userEvent.setup();
    // 링크 화면이 꺼짐 상태를 본 뒤에도 동의 항목은 나타나지 않는다.
    renderLink();
    await screen.findByRole("group", { name: "날짜 선택" });
    cleanup();
    renderPreferences();
    await fillPreference(user);
    expect(
      screen.queryByRole("checkbox", { name: /자주 쓰는 방문 시간과 조건을 저장/ }),
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "선호 저장" }));
    expect(await screen.findByText("기본 선호를 저장했습니다.")).not.toBeNull();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toHaveProperty("acknowledgedConsentCopyVersion");
  });

  it("직접 연 선호 화면에서 인증 세션의 동의 문구를 보여 주고 문구 버전을 보낸다", async () => {
    const bodies: unknown[] = [];
    serveSavedPreference(bodies, sessionConsent);
    const user = userEvent.setup();
    renderPreferences();
    await fillPreference(user);
    const consent = screen.getByRole("checkbox", {
      name: /자주 쓰는 방문 시간과 조건을 저장해 다음 방문 조율에 불러오는 데 동의합니다/,
    }) as HTMLInputElement;
    expect(consent.checked).toBe(false);
    await user.click(screen.getByRole("button", { name: "선호 저장" }));
    expect(await screen.findByText(/저장 동의\(선택\)를 확인해 주세요/)).not.toBeNull();
    expect(bodies).toHaveLength(0);
    await user.click(consent);
    await user.click(screen.getByRole("button", { name: "선호 저장" }));
    expect(await screen.findByText("기본 선호를 저장했습니다.")).not.toBeNull();
    expect(bodies[0]).toMatchObject({ acknowledgedConsentCopyVersion: "GUEST-PREF-COPY-C1" });
  });

  it("선호 저장 동의 문구에 채우지 않은 자리가 남으면 저장하지 않는다", async () => {
    const bodies: unknown[] = [];
    serveSavedPreference(bodies, { ...sessionConsent, text: "### 저장에 동의합니다" });
    const user = userEvent.setup();
    renderPreferences();
    await fillPreference(user);
    const consent = screen.getByRole("checkbox", { name: /저장에 동의합니다/ }) as HTMLInputElement;
    expect(consent.disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "선호 저장" }));
    expect(await screen.findByText(/동의 안내를 모두 확인하지 못해/)).not.toBeNull();
    expect(bodies).toHaveLength(0);
  });

  it("문구 버전이 바뀌면 최신 세션 문구를 읽고 이전 확인을 지우면서 입력을 보존한다", async () => {
    let versionChanged = false;
    const newerConsent = {
      ...sessionConsent,
      version: "GUEST-PREF-COPY-C2",
      text: "새로 게시된 선호 저장 동의 문구입니다.",
      sha256: "d".repeat(64),
    };
    server.use(
      http.get("*/api/public/customer-visit-links/portal/preferences", () =>
        HttpResponse.json({
          ...preference,
          consentCopy: versionChanged ? newerConsent : sessionConsent,
        }),
      ),
      http.put("*/api/public/customer-visit-links/portal/preferences", () => {
        versionChanged = true;
        return errorResponse(409, "NOTICE_VERSION_CHANGED", "x");
      }),
    );
    const user = userEvent.setup();
    renderPreferences();
    await fillPreference(user);
    const consent = screen.getByRole("checkbox", { name: /자주 쓰는 방문 시간과 조건을/ });
    await user.click(consent);
    await user.click(screen.getByRole("button", { name: "선호 저장" }));
    expect(await screen.findByText(/저장 안내가 바뀌었습니다/)).not.toBeNull();
    const newConsent = (await screen.findByRole("checkbox", {
      name: newerConsent.text,
    })) as HTMLInputElement;
    expect(newConsent.checked).toBe(false);
    expect((screen.getByRole("checkbox", { name: "월요일" }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((screen.getByLabelText("선호 시작 시간") as HTMLInputElement).value).toBe("10:00");
  });

  it("오래된 서버 응답에 문구가 없더라도 409 뒤 현재 세션에서 새 문구를 받는다", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.get("*/api/public/customer-visit-links/portal/preferences", () =>
        HttpResponse.json(
          bodies.length ? { ...preference, consentCopy: sessionConsent } : preference,
        ),
      ),
      http.put("*/api/public/customer-visit-links/portal/preferences", async ({ request }) => {
        bodies.push(await request.json());
        return errorResponse(409, "NOTICE_VERSION_CHANGED", "x");
      }),
    );
    const user = userEvent.setup();
    renderPreferences();
    await fillPreference(user);
    expect(screen.queryByRole("checkbox", { name: /자주 쓰는 방문 시간과 조건을/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "선호 저장" }));
    expect(await screen.findByRole("checkbox", { name: sessionConsent.text })).not.toBeNull();
    expect(bodies[0]).not.toHaveProperty("acknowledgedConsentCopyVersion");
  });
});

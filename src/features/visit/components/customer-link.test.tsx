// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { HttpResponse } from "msw";
import { guestLinkHttp as http } from "@/mocks/guest-link-http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import {
  MOCK_CUSTOMER_EXPIRED_TOKEN,
  MOCK_CUSTOMER_TOKEN,
  getMockVisitFollowState,
  resetMockVisitFollowState,
  setMockVisitFollowState,
} from "@/mocks/handlers/visit-follow";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { CustomerLinkScreen, ManagerLine } from "./customer-link-screen";
import {
  acceptsCustomerResponse,
  blocksToDrafts,
  listWindowDates,
  parseSubmittedSlots,
  rangesToBlocks,
  summarizeDrafts,
  toSubmitSlots,
  validateSlots,
  weekdayLabel,
} from "../model/customer-times";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockVisitFollowState();
});

afterAll(() => stopServer());

function renderLink(token: string | undefined = MOCK_CUSTOMER_TOKEN) {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <CustomerLinkScreen token={token} />
    </QueryClientProvider>,
  );
}

describe("automatic browser reuse", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-10T00:00:00+09:00"));
  });

  afterEach(() => vi.useRealTimers());

  it("shows previously confirmed times for review without submitting the new request", async () => {
    let submissions = 0;
    server.use(
      http.get("*/api/public/customer-visit-links/:token/reusable-times", () =>
        HttpResponse.json({
          timeSlots: [
            {
              startsAt: "2026-11-12T10:00:00+09:00",
              endsAt: "2026-11-12T11:00:00+09:00",
            },
          ],
        }),
      ),
      http.post("*/api/public/customer-visit-links/:token/available-times", () => {
        submissions += 1;
        return HttpResponse.json({});
      }),
    );
    renderLink();
    expect(
      await screen.findByText(/이 브라우저에서 이전에 확인한 유효한 시간을 표시했습니다/),
    ).not.toBeNull();
    expect(
      screen.getByRole("link", { name: "개인정보처리방침 (새 탭)" }).getAttribute("href"),
    ).toBe("/legal/privacy");
    expect(screen.getByText(/10:00~11:00/)).not.toBeNull();
    expect(submissions).toBe(0);
  });

  it("clears an empty-selection error when a slow reuse preview arrives", async () => {
    let releasePreview: () => void = () => undefined;
    let markRequested: () => void = () => undefined;
    const requested = new Promise<void>((resolve) => {
      markRequested = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      releasePreview = resolve;
    });
    server.use(
      http.get("*/api/public/customer-visit-links/:token/reusable-times", async () => {
        markRequested();
        await blocked;
        return HttpResponse.json({
          timeSlots: [
            {
              startsAt: "2026-11-12T10:00:00+09:00",
              endsAt: "2026-11-12T11:00:00+09:00",
            },
          ],
        });
      }),
    );
    renderLink();
    await requested;
    const browsedDate = screen.getByRole("button", { name: /11월 13일/ });
    await userEvent.click(browsedDate);
    await userEvent.click(screen.getByRole("button", { name: "가능한 시간 제출" }));
    expect(screen.getByText("가능한 시간을 한 개 이상 선택해 주세요.")).not.toBeNull();
    releasePreview();
    await screen.findByText(/이 브라우저에서 이전에 확인한 유효한 시간을 표시했습니다/);
    expect(screen.queryByText("가능한 시간을 한 개 이상 선택해 주세요.")).toBeNull();
    expect(browsedDate.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("verified customer request view", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-10T00:00:00+09:00"));
  });

  afterEach(() => vi.useRealTimers());

  it("사무소 B 인증 뒤 사무소 A의 캐시와 선호를 보여주지 않는다", async () => {
    const secondToken = "customer-office-b-token-000001";
    let verifiedOffice = "A";
    const preferenceFor = (day: string) => ({
      exists: true,
      version: 1,
      preferredWeekdays: [day],
      preferredStartTime: "10:00:00",
      preferredEndTime: "12:00:00",
      confirmedAt: "2026-11-10T00:00:00Z",
      retentionUntil: "2026-12-31",
      noticeVersion: "1.0",
      preferenceDisclosureVersion: "1.0",
      preferenceDisclosureText: "수집 항목: 선호 요일과 선호 시간대.",
      sessionBinding: "test-session-binding",
    });
    server.use(
      http.get("*/api/public/customer-visit-links/:token", () =>
        HttpResponse.json(getMockVisitFollowState().customerLink),
      ),
      http.get("*/api/public/customer-visit-links/:token/portal", ({ params }) => {
        const office = params.token === secondToken ? "B" : "A";
        return HttpResponse.json({
          available: true,
          verified: verifiedOffice === office,
          items: [],
        });
      }),
      http.get("*/api/public/customer-visit-links/:token/portal/preferences", ({ params }) => {
        const office = params.token === secondToken ? "B" : "A";
        return verifiedOffice === office
          ? HttpResponse.json(preferenceFor(office === "A" ? "MONDAY" : "FRIDAY"))
          : errorResponse(404, "PUBLIC_LINK_NOT_FOUND", "not found");
      }),
      http.post("*/api/public/customer-visit-links/:token/portal/otp", () =>
        HttpResponse.json({
          accepted: true,
          maskedEmail: "b***@example.test",
          expiresInSeconds: 300,
        }),
      ),
      http.post("*/api/public/customer-visit-links/:token/portal/verify", () => {
        verifiedOffice = "B";
        return HttpResponse.json({ verified: true, expiresInSeconds: 2592000 });
      }),
      http.get("*/api/public/customer-visit-links/:token/portal/reusable-times", () =>
        HttpResponse.json({ timeSlots: [] }),
      ),
    );
    const client = createQueryClient();
    const user = userEvent.setup();
    const renderWithClient = (token: string) =>
      render(
        <QueryClientProvider client={client}>
          <CustomerLinkScreen token={token} />
        </QueryClientProvider>,
      );
    renderWithClient(MOCK_CUSTOMER_TOKEN);
    expect(await screen.findByText(/저장한 기본 선호: 월/)).not.toBeNull();
    cleanup();
    renderWithClient(secondToken);
    const sendCodeButton = await screen.findByRole("button", { name: "인증번호 받기" });
    const deliveryNotice = screen.getByText(/이 사무소에 등록된 이메일로 인증번호를 보냅니다/);
    expect(
      deliveryNotice.compareDocumentPosition(sendCodeButton) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(screen.queryByText(/이름이나 연락처는 입력하지 않습니다/)).toBeNull();
    await user.click(sendCodeButton);
    await user.type(screen.getByLabelText("인증번호"), "123456");
    await user.click(screen.getByRole("button", { name: "내 방문 요청 확인하기" }));
    await screen.findByText(/저장한 기본 선호: 금/);
    expect(
      JSON.stringify(
        client
          .getQueryCache()
          .getAll()
          .map((query) => query.queryKey),
      ),
    ).not.toContain(MOCK_CUSTOMER_TOKEN);
    expect(
      JSON.stringify(
        client
          .getQueryCache()
          .getAll()
          .map((query) => query.queryKey),
      ),
    ).not.toContain(secondToken);
    cleanup();
    renderWithClient(MOCK_CUSTOMER_TOKEN);
    await waitFor(() => expect(screen.queryByText(/저장한 기본 선호: 금/)).toBeNull());
    expect(screen.queryByRole("button", { name: "기본 선호를 이번 요청에 표시하기" })).toBeNull();
  });

  it("uses an email code to show the same customer's requests and proposes valid times without submitting", async () => {
    let verified = false;
    let submissions = 0;
    server.use(
      http.get("*/api/public/customer-visit-links/:token/portal", () =>
        verified
          ? HttpResponse.json({
              available: true,
              verified: true,
              items: [
                {
                  coordinationId: 71,
                  status: "TIME_COLLECTING",
                  periodStartDate: "2026-11-11",
                  periodEndDate: "2026-11-20",
                },
              ],
            })
          : HttpResponse.json({ available: true, verified: false, items: [] }),
      ),
      http.post("*/api/public/customer-visit-links/:token/portal/otp", () =>
        HttpResponse.json({
          accepted: true,
          maskedEmail: "p***@example.test",
          expiresInSeconds: 300,
        }),
      ),
      http.post("*/api/public/customer-visit-links/:token/portal/verify", async ({ request }) => {
        const body = (await request.json()) as { code: string };
        if (body.code !== "123456") return errorResponse(422, "TOKEN_INVALID", "invalid code");
        verified = true;
        return HttpResponse.json({ verified: true, expiresInSeconds: 2592000 });
      }),
      http.get("*/api/public/customer-visit-links/:token/portal/reusable-times", () =>
        HttpResponse.json({
          timeSlots: [
            {
              startsAt: "2026-11-12T10:00:00+09:00",
              endsAt: "2026-11-12T11:00:00+09:00",
            },
          ],
        }),
      ),
      http.get("*/api/public/customer-visit-links/:token/portal/preferences", () =>
        HttpResponse.json({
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
          sessionBinding: "test-session-binding",
        }),
      ),
      http.post("*/api/public/customer-visit-links/:token/available-times", () => {
        submissions += 1;
        return HttpResponse.json({});
      }),
    );
    const user = userEvent.setup();
    const portalClient = createQueryClient();
    render(
      <QueryClientProvider client={portalClient}>
        <CustomerLinkScreen token={MOCK_CUSTOMER_TOKEN} />
      </QueryClientProvider>,
    );
    await user.click(await screen.findByRole("button", { name: "인증번호 받기" }));
    expect(await screen.findByText(/p\*\*\*@example.test로 보낸 6자리/)).not.toBeNull();
    await user.type(screen.getByLabelText("인증번호"), "123456");
    await user.click(screen.getByRole("button", { name: "내 방문 요청 확인하기" }));
    expect(await screen.findByText(/2026-11-11 ~ 2026-11-20/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "내 방문 요청 모아보기" }).getAttribute("href")).toBe(
      "/visit/portal",
    );
    expect(await screen.findByText(/10:00~11:00/)).not.toBeNull();
    await user.click(
      await screen.findByRole("button", { name: "기본 선호를 이번 요청에 표시하기" }),
    );
    expect(await screen.findByText(/기본 선호에 맞는 가까운 날짜/)).not.toBeNull();
    expect(screen.getByText(/11월 16일 10:00~12:00/)).not.toBeNull();
    expect(submissions).toBe(0);
    verified = false;
    await portalClient.invalidateQueries({
      queryKey: ["customer-visit-portal"],
    });
    await waitFor(() => expect(screen.queryByText(/2026-11-11 ~ 2026-11-20/)).toBeNull());
  });

  describe("이메일 인증번호 안내와 오류 구분", () => {
    function useEmailCodeHandlers(handlers: { otp?: () => Response; verify?: () => Response }) {
      server.use(
        http.get("*/api/public/customer-visit-links/:token/portal", () =>
          HttpResponse.json({ available: true, verified: false, items: [] }),
        ),
        http.post(
          "*/api/public/customer-visit-links/:token/portal/otp",
          handlers.otp ??
            (() =>
              HttpResponse.json({
                accepted: true,
                maskedEmail: "p***@example.test",
                expiresInSeconds: 300,
              })),
        ),
        http.post(
          "*/api/public/customer-visit-links/:token/portal/verify",
          handlers.verify ?? (() => errorResponse(422, "TOKEN_INVALID", "invalid code")),
        ),
      );
    }

    async function requestCodeAndSubmit(user: ReturnType<typeof userEvent.setup>) {
      await user.click(await screen.findByRole("button", { name: "인증번호 받기" }));
      await user.type(await screen.findByLabelText("인증번호"), "123456");
      await user.click(screen.getByRole("button", { name: "내 방문 요청 확인하기" }));
    }

    it("서버가 준 유효시간을 분으로 안내한다", async () => {
      useEmailCodeHandlers({});
      const user = userEvent.setup();
      renderLink();
      await user.click(await screen.findByRole("button", { name: "인증번호 받기" }));
      expect(await screen.findByText(/인증번호는 5분 동안 사용할 수 있습니다/)).not.toBeNull();
      // 서버가 재발송 대기 값을 주지 않으면 숫자를 지어내지 않는다.
      expect(screen.queryByText(/번 더 받을 수 있습니다/)).toBeNull();
      expect(screen.getByRole("button", { name: "인증번호 다시 받기" })).not.toBeNull();
    });

    it("서버가 재발송 대기 시간과 남은 횟수를 주면 그 값만 보여 주고 버튼을 잠근다", async () => {
      useEmailCodeHandlers({
        otp: () =>
          HttpResponse.json({
            accepted: true,
            maskedEmail: "p***@example.test",
            expiresInSeconds: 300,
            resendAvailableInSeconds: 60,
            remainingSendsThisHour: 4,
          }),
      });
      const user = userEvent.setup();
      renderLink();
      await user.click(await screen.findByRole("button", { name: "인증번호 받기" }));
      expect(await screen.findByText(/1시간 안에 4번 더 받을 수 있습니다/)).not.toBeNull();
      const waiting = screen.getByRole("button", { name: /초 뒤 다시 받기/ });
      expect((waiting as HTMLButtonElement).disabled).toBe(true);
    });

    it("재발송이 실패해도 이미 받은 번호를 입력할 수 있다", async () => {
      let calls = 0;
      useEmailCodeHandlers({
        otp: () => {
          calls += 1;
          return calls === 1
            ? HttpResponse.json({
                accepted: true,
                maskedEmail: "p***@example.test",
                expiresInSeconds: 300,
              })
            : mockErrors.rateLimited(30);
        },
      });
      const user = userEvent.setup();
      renderLink();
      await user.click(await screen.findByRole("button", { name: "인증번호 받기" }));
      expect(await screen.findByLabelText("인증번호")).not.toBeNull();
      await user.click(screen.getByRole("button", { name: "인증번호 다시 받기" }));
      expect(await screen.findByText(/30초 뒤에 다시 시도해 주세요/)).not.toBeNull();
      expect(screen.getByLabelText("인증번호")).not.toBeNull();
      expect(screen.getByRole("button", { name: /초 뒤 다시 받기/ })).not.toBeNull();
    });

    it("90초 유효시간은 1분으로 내림해 실제보다 길게 말하지 않는다", async () => {
      useEmailCodeHandlers({
        otp: () =>
          HttpResponse.json({
            accepted: true,
            maskedEmail: "p***@example.test",
            expiresInSeconds: 90,
          }),
      });
      const user = userEvent.setup();
      renderLink();
      await user.click(await screen.findByRole("button", { name: "인증번호 받기" }));
      expect(await screen.findByText(/인증번호는 1분 동안 사용할 수 있습니다/)).not.toBeNull();
    });

    it("발송 횟수 제한이면 서버가 준 대기 시간을 알리고 버튼을 잠근다", async () => {
      useEmailCodeHandlers({ otp: () => mockErrors.rateLimited(30) });
      const user = userEvent.setup();
      renderLink();
      await user.click(await screen.findByRole("button", { name: "인증번호 받기" }));
      expect(await screen.findByText(/30초 뒤에 다시 시도해 주세요/)).not.toBeNull();
      expect(
        (screen.getByRole("button", { name: /초 뒤 다시 받기/ }) as HTMLButtonElement).disabled,
      ).toBe(true);
    });

    it("번호 불일치·이미 사용은 같은 한 문구로 안내한다", async () => {
      useEmailCodeHandlers({});
      const user = userEvent.setup();
      renderLink();
      await requestCodeAndSubmit(user);
      expect(
        await screen.findByText(/번호가 다르거나 이미 사용·폐기되었을 수 있습니다/),
      ).not.toBeNull();
    });

    it("유효시간이 지난 번호는 새 번호를 받으라고 안내한다", async () => {
      useEmailCodeHandlers({ verify: () => errorResponse(422, "TOKEN_EXPIRED", "expired") });
      const user = userEvent.setup();
      renderLink();
      await requestCodeAndSubmit(user);
      expect(await screen.findByText(/인증번호의 유효시간이 지났습니다/)).not.toBeNull();
    });

    it("확인 횟수 제한이면 대기 시간을 분 단위로 알린다", async () => {
      useEmailCodeHandlers({ verify: () => mockErrors.rateLimited(120) });
      const user = userEvent.setup();
      renderLink();
      await requestCodeAndSubmit(user);
      expect(await screen.findByText(/2분 뒤에 다시 시도해 주세요/)).not.toBeNull();
    });
  });

  it("keeps the existing guest link flow when a customer has no saved email", async () => {
    server.use(
      http.get("*/api/public/customer-visit-links/:token/portal", () =>
        HttpResponse.json({ available: false, verified: false, items: [] }),
      ),
    );
    renderLink();
    expect(await screen.findByLabelText("이전 방문 조율 링크")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "인증번호 받기" })).toBeNull();
  });
});

const WINDOW = { startDate: "2026-11-11", endDate: "2026-11-20" };
const NOW = new Date("2026-11-10T00:00:00Z");

describe("고객 시간 입력 모델", () => {
  it("빈 목록, 순서 오류, 기간 밖, 지난 시간을 걸러낸다", () => {
    expect(validateSlots([], WINDOW, NOW).formError).toContain("한 개 이상");
    const base = { key: 1, date: "2026-11-12", start: "10:00", end: "11:00" };
    expect(validateSlots([base], WINDOW, NOW).errors[1]).toBeUndefined();
    expect(validateSlots([{ ...base, end: "09:00" }], WINDOW, NOW).errors[1]).toContain("늦어야");
    expect(validateSlots([{ ...base, date: "2026-12-01" }], WINDOW, NOW).errors[1]).toContain(
      "방문 가능 기간",
    );
    expect(validateSlots([{ ...base, start: "" }], WINDOW, NOW).errors[1]).toContain("모두 입력");
    expect(
      validateSlots([{ ...base, date: "2026-11-11" }], WINDOW, new Date("2026-11-12T00:00:00Z"))
        .errors[1],
    ).toContain("지난 시간");
  });

  it("이미 낸 시간이 있으면 빈 목록을 제출 취소로 허용한다", () => {
    expect(validateSlots([], WINDOW, NOW, true)).toEqual({ errors: {} });
  });

  it("백엔드가 받는 상태와 제출 마감으로 제출 가능 여부를 정한다", () => {
    const later = "2026-11-17T09:00:00+09:00";
    expect(acceptsCustomerResponse("TIME_COLLECTING", later, NOW)).toBe(true);
    expect(acceptsCustomerResponse("RESCHEDULE_REQUIRED", later, NOW)).toBe(true);
    expect(acceptsCustomerResponse("CONFIRMED", later, NOW)).toBe(false);
    expect(acceptsCustomerResponse("APPLYING", later, NOW)).toBe(false);
    expect(acceptsCustomerResponse("TIME_COLLECTING", "2026-11-09T09:00:00+09:00", NOW)).toBe(
      false,
    );
  });

  it("제출 형식으로 바꾸고 서버 값은 안전하게 해석한다", () => {
    expect(toSubmitSlots([{ key: 1, date: "2026-11-12", start: "10:00", end: "11:00" }])).toEqual([
      { startsAt: "2026-11-12T10:00:00+09:00", endsAt: "2026-11-12T11:00:00+09:00" },
    ]);
    expect(parseSubmittedSlots(null)).toEqual([]);
    expect(parseSubmittedSlots([{ startsAt: "a", endsAt: "b" }])).toHaveLength(1);
  });
});

describe("고객 시간 칸 변환", () => {
  it("이어진 30분 칸은 하나의 시간대로 합치고 떨어진 칸은 나눈다", () => {
    const drafts = blocksToDrafts({ "2026-11-12": [600, 630, 660, 690, 840] });
    expect(drafts.map((d) => `${d.date} ${d.start}~${d.end}`)).toEqual([
      "2026-11-12 10:00~12:00",
      "2026-11-12 14:00~14:30",
    ]);
    expect(summarizeDrafts(drafts)).toBe("11월 12일 10:00~12:00, 14:00~14:30");
  });

  it("서버 구간을 칸으로 나누고 칸에 맞지 않는 시각은 바깥으로 넓힌다", () => {
    expect(rangesToBlocks([{ date: "2026-11-12", start: "10:00", end: "11:00" }])).toEqual({
      "2026-11-12": [600, 630],
    });
    expect(rangesToBlocks([{ date: "2026-11-12", start: "10:10", end: "10:40" }])).toEqual({
      "2026-11-12": [600, 630],
    });
    expect(rangesToBlocks([{ date: "2026-11-12", start: "07:00", end: "08:00" }])).toEqual({});
  });

  it("방문 가능 기간의 날짜를 모두 나열하고 요일을 계산한다", () => {
    expect(listWindowDates(WINDOW)).toHaveLength(10);
    expect(listWindowDates(WINDOW)[0]).toBe("2026-11-11");
    expect(weekdayLabel("2026-11-12")).toBe("목");
  });
});

describe("고객 공개 링크 화면", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-10T00:00:00+09:00"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("이전 링크의 유효한 시간을 불러와도 고객이 제출하기 전에는 저장하지 않는다", async () => {
    let submissions = 0;
    server.use(
      http.post("*/api/public/customer-visit-links/:token/reusable-times", () =>
        HttpResponse.json({
          timeSlots: [
            {
              startsAt: "2026-11-12T10:00:00+09:00",
              endsAt: "2026-11-12T11:00:00+09:00",
            },
          ],
        }),
      ),
      http.post("*/api/public/customer-visit-links/:token/available-times", () => {
        submissions += 1;
        return HttpResponse.json({
          coordinationId: 1,
          responseVersion: 1,
          respondedAt: "2026-11-10T00:00:00+09:00",
        });
      }),
    );
    renderLink();
    const input = await screen.findByLabelText("이전 방문 조율 링크");
    await userEvent.type(input, "abcdefghijklmnop.qrstuvwxyz");
    await userEvent.click(screen.getByRole("button", { name: "시간 불러오기" }));
    expect(
      await screen.findByText(/표시 가능한 이전 시간을 현재 선택에 추가했습니다/),
    ).not.toBeNull();
    expect(submissions).toBe(0);
    expect(screen.getByText(/10:00~11:00/)).not.toBeNull();
  });

  it("불러오는 동안 로딩을 보이고 사무소·담당자·후보 매물·개인정보 안내를 보여준다", async () => {
    renderLink();
    expect(document.querySelector('[role="status"], [aria-busy="true"]')).not.toBeNull();
    expect(await screen.findByText("사이로 공인중개사사무소")).not.toBeNull();
    expect(screen.getByText("담당 이중개 (소속공인중개사)")).not.toBeNull();
    expect(screen.getByText(/국민대 앞 아파트/)).not.toBeNull();
    expect(screen.getByText("개인정보 수집 안내")).not.toBeNull();
    expect(screen.getByText("받는 항목: 방문 가능한 시간")).not.toBeNull();
    expect(screen.getByText("제출하면 위 안내를 확인한 것으로 처리됩니다.")).not.toBeNull();
    expect(screen.queryByLabelText("개인정보 수집 안내를 확인했습니다")).toBeNull();
    expect(screen.getByText("방문 가능 기간")).not.toBeNull();
    expect(screen.getByText("11.11 ~ 11.20")).not.toBeNull();
    expect(screen.getByText("응답 마감")).not.toBeNull();
  });

  it("담당자가 중개보조원이면 신분 고지 문구를 보여준다", async () => {
    setMockVisitFollowState({
      customerLink: { ...getMockVisitFollowState().customerLink, managerLegalRole: "ASSISTANT" },
    });
    renderLink();
    expect(await screen.findByText(/중개보조원은 공인중개사가 아니며/)).not.toBeNull();
    expect(screen.getByText("중개보조원 신분 안내")).not.toBeNull();
    // 확정 문구(정책안 §3.0 ⑦): "담당 {이름}은 중개보조원입니다". 괄호 표기는 쓰지 않는다.
    expect(screen.getByText("담당 이중개은 중개보조원입니다")).not.toBeNull();
    expect(screen.queryByText(/\(중개보조원\)/)).toBeNull();
  });

  it("담당자 표시 문구는 신분 값별 확정 원문과 같다", () => {
    const cases: Array<[string, string]> = [
      ["REPRESENTATIVE_AGENT", "담당 대표 이중개"],
      ["AFFILIATED_AGENT", "담당 이중개 (소속공인중개사)"],
      ["ASSISTANT", "담당 이중개은 중개보조원입니다"],
      ["STAFF", "담당 직원 이중개"],
    ];
    for (const [role, expected] of cases) {
      const { unmount } = render(<ManagerLine name="이중개" role={role} />);
      expect(screen.getByText(expected)).not.toBeNull();
      unmount();
    }
  });

  it.each(["NOT_ASSISTANT", "UNCONFIRMED", "constructor", "", null, undefined])(
    "알 수 없거나 없는 담당자 신분 값(%s)은 자격을 단정하지 않고 담당 직원으로 안내한다",
    (unknownRole) => {
      // 응답 계약(zod 열거형)이 새 값을 받게 되기 전에도 화면 쪽 폴백이 안전한지 렌더러를 직접 확인한다.
      render(<ManagerLine name="이중개" role={unknownRole} />);
      expect(screen.getByText("담당 직원 이중개")).not.toBeNull();
      expect(screen.queryByText(/중개보조원|공인중개사\)/)).toBeNull();
    },
  );

  // 응답 파싱부터 화면까지: 알 수 없는 문자열·null·누락 응답도 계약 오류 없이 "담당 직원"으로 보인다.
  const UNKNOWN_ROLE_RESPONSES: Array<[string, (base: Record<string, unknown>) => void]> = [
    ["알 수 없는 문자열", (base) => (base.managerLegalRole = "NOT_ASSISTANT")],
    ["null", (base) => (base.managerLegalRole = null)],
    ["누락", (base) => delete base.managerLegalRole],
  ];

  it.each(UNKNOWN_ROLE_RESPONSES)(
    "방문 안내 응답의 담당자 신분이 %s이면 담당 직원으로 안내한다",
    async (_label, mutate) => {
      const link = { ...getMockVisitFollowState().customerLink } as Record<string, unknown>;
      mutate(link);
      setMockVisitFollowState({ customerLink: link as never });
      renderLink();
      expect(await screen.findByText("담당 직원 이중개")).not.toBeNull();
      expect(screen.queryByText(/중개보조원|공인중개사\)/)).toBeNull();
    },
  );

  it.each(UNKNOWN_ROLE_RESPONSES)(
    "확정 조회 응답의 담당자 신분이 %s이면 담당 직원으로 안내한다",
    async (_label, mutate) => {
      const confirmed: Record<string, unknown> = {
        state: "VALID",
        scheduleVersion: 2,
        managerDisplayName: "이중개",
        managerLegalRole: "ASSISTANT",
        officeContactPhone: "02-1234-5678",
        items: [],
      };
      mutate(confirmed);
      setMockVisitFollowState({
        customerLink: {
          ...getMockVisitFollowState().customerLink,
          coordinationStatus: "CONFIRMED",
        },
        customerConfirmed: confirmed as never,
      });
      renderLink();
      const user = userEvent.setup();
      await user.click(await screen.findByRole("tab", { name: "확정 일정" }));
      expect(await screen.findAllByText("담당 직원 이중개")).not.toBeNull();
      expect(screen.queryByText(/중개보조원/)).toBeNull();
    },
  );

  it("담당자 법적 신분이 확인되지 않은 직원(STAFF)이면 자격을 단정하지 않고 담당 직원으로만 안내한다", async () => {
    setMockVisitFollowState({
      customerLink: { ...getMockVisitFollowState().customerLink, managerLegalRole: "STAFF" },
    });
    renderLink();
    expect(await screen.findByText("담당 직원 이중개")).not.toBeNull();
    expect(screen.queryByText(/공인중개사\)|소속공인중개사|중개보조원/)).toBeNull();
  });

  it("날짜 칩은 방문 가능 기간 안의 날짜만 보여준다", async () => {
    renderLink();
    const group = await screen.findByRole("group", { name: "날짜 선택" });
    expect(within(group).getAllByRole("button")).toHaveLength(10);
    expect(within(group).getByRole("button", { name: "11월 11일 (수)" })).not.toBeNull();
    expect(within(group).getByRole("button", { name: "11월 20일 (금)" })).not.toBeNull();
    expect(within(group).queryByRole("button", { name: "11월 21일 (토)" })).toBeNull();
  });

  it("날짜와 시간 칩을 눌러 고르면 요약이 보이고 제출하면 저장된다", async () => {
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("button", { name: "11월 19일 (목)" }));
    expect(screen.getByText("선택한 시간이 없습니다.")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "10:00" }));
    await user.click(screen.getByRole("button", { name: "10:30" }));
    await user.click(screen.getByRole("button", { name: "14:00" }));
    expect(screen.getByRole("button", { name: "10:00" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(/선택한 시간 · 11월 19일 10:00~11:00, 14:00~14:30/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "가능한 시간 제출" }));
    expect(await screen.findByText("가능한 시간을 제출했습니다.")).not.toBeNull();
    expect(getMockVisitFollowState().customerSubmitted).toEqual([
      { startsAt: "2026-11-19T10:00:00+09:00", endsAt: "2026-11-19T11:00:00+09:00" },
      { startsAt: "2026-11-19T14:00:00+09:00", endsAt: "2026-11-19T14:30:00+09:00" },
    ]);
  });

  it("다른 날짜의 선택은 날짜 칩을 바꿔도 유지되고 다시 누르면 해제된다", async () => {
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("button", { name: "11월 12일 (목)" }));
    await user.click(screen.getByRole("button", { name: "09:00" }));
    await user.click(screen.getByRole("button", { name: "11월 13일 (금)" }));
    expect(screen.getByRole("button", { name: "09:00" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
    await user.click(screen.getByRole("button", { name: "11월 12일 (목)" }));
    expect(screen.getByRole("button", { name: "09:00" }).getAttribute("aria-pressed")).toBe("true");
    await user.click(screen.getByRole("button", { name: "09:00" }));
    expect(screen.getByText("선택한 시간이 없습니다.")).not.toBeNull();
  });

  it("이미 지난 시간 칩은 고를 수 없다", async () => {
    vi.setSystemTime(new Date("2026-11-19T10:15:00+09:00"));
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("button", { name: "11월 19일 (목)" }));
    expect((screen.getByRole("button", { name: "10:00" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole("button", { name: "10:30" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("시간 단위를 바꿔도 고른 시간이 남고 10분 단위 시각을 그대로 제출한다", async () => {
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("button", { name: "11월 19일 (목)" }));
    await user.click(screen.getByRole("button", { name: "10:00" }));
    await user.click(screen.getByRole("button", { name: "10:30" }));
    await user.click(screen.getByRole("button", { name: "10분" }));
    await user.click(screen.getByRole("button", { name: "10:00" }));
    expect(screen.getByText(/11월 19일 10:10~11:00/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "1시간" }));
    const hour = screen.getByRole("button", { name: "10:00" });
    expect(hour.getAttribute("aria-pressed")).toBe("mixed");
    expect(screen.queryByRole("button", { name: "10:30" })).toBeNull();
    expect(screen.getByText(/11월 19일 10:10~11:00/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "가능한 시간 제출" }));
    await waitFor(() => expect(getMockVisitFollowState().customerSubmitted).toHaveLength(1));
    expect(JSON.stringify(getMockVisitFollowState().customerSubmitted)).toContain(
      "2026-11-19T10:10:00+09:00",
    );
  });

  it("30분에 맞지 않게 제출해 둔 시간은 넓히지 않고 10분 단위로 연다", async () => {
    setMockVisitFollowState({
      customerSubmitted: [
        { startsAt: "2026-11-19T10:10:00+09:00", endsAt: "2026-11-19T10:50:00+09:00" },
      ],
    });
    renderLink();
    expect(await screen.findByText(/11월 19일 10:10~10:50/)).not.toBeNull();
    expect(screen.getByRole("button", { name: "10분" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("5분 경계로 제출해 둔 시간은 넓히지 않고 이어서 고쳐 다시 제출한다", async () => {
    setMockVisitFollowState({
      customerSubmitted: [
        { startsAt: "2026-11-19T10:05:00+09:00", endsAt: "2026-11-19T10:50:00+09:00" },
      ],
    });
    const user = userEvent.setup();
    renderLink();
    expect(await screen.findByText(/11월 19일 10:05~10:50/)).not.toBeNull();
    expect(screen.getByRole("button", { name: "10:00" }).getAttribute("aria-pressed")).toBe(
      "mixed",
    );
    await user.click(screen.getByRole("button", { name: "10:50" }));
    expect(screen.getByText(/11월 19일 10:05~11:00/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "가능한 시간 수정 제출" }));
    expect(await screen.findByText("가능한 시간을 제출했습니다.")).not.toBeNull();
    const [slot, ...rest] = getMockVisitFollowState().customerSubmitted;
    expect(rest).toHaveLength(0);
    expect(Date.parse(slot?.startsAt ?? "")).toBe(Date.parse("2026-11-19T10:05:00+09:00"));
    expect(Date.parse(slot?.endsAt ?? "")).toBe(Date.parse("2026-11-19T11:00:00+09:00"));
  });

  it("제출해 둔 시간의 앞부분이 지났으면 지난 칸만 해제하고 나머지를 다시 제출한다", async () => {
    vi.setSystemTime(new Date("2026-11-19T10:15:00+09:00"));
    setMockVisitFollowState({
      customerSubmitted: [
        { startsAt: "2026-11-19T10:05:00+09:00", endsAt: "2026-11-19T10:50:00+09:00" },
      ],
    });
    const user = userEvent.setup();
    renderLink();
    const first = await screen.findByRole<HTMLButtonElement>("button", { name: "10:00" });
    await user.click(screen.getByRole("button", { name: "가능한 시간 수정 제출" }));
    expect(await screen.findByText("지난 시간은 보낼 수 없습니다.")).not.toBeNull();
    // 일부만 고른 지난 칸은 채우지 않고 해제하며, 해제한 뒤에는 다시 고를 수 없다.
    expect(first.getAttribute("aria-pressed")).toBe("mixed");
    await user.click(first);
    expect(first.getAttribute("aria-pressed")).toBe("false");
    expect(first.disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "10:10" }));
    expect(screen.getByText(/11월 19일 10:20~10:50/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "가능한 시간 수정 제출" }));
    expect(await screen.findByText("가능한 시간을 제출했습니다.")).not.toBeNull();
    const [slot, ...rest] = getMockVisitFollowState().customerSubmitted;
    expect(rest).toHaveLength(0);
    expect(Date.parse(slot?.startsAt ?? "")).toBe(Date.parse("2026-11-19T10:20:00+09:00"));
  });

  it("방문에 짧은 시간대만 고르면 이어서 고르도록 알린다", async () => {
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("button", { name: "11월 19일 (목)" }));
    await user.click(screen.getByRole("button", { name: "10분" }));
    await user.click(screen.getByRole("button", { name: "10:00" }));
    expect(screen.getByText(/30분보다 짧은 시간대는 일정에 넣지 못할 수 있으니/)).not.toBeNull();
  });

  it("방향키로 시간 칩 사이를 옮긴다", async () => {
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("button", { name: "11월 19일 (목)" }));
    screen.getByRole("button", { name: "09:00" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "09:30" }));
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "11:30" }));
    await user.keyboard("{ArrowUp}{ArrowLeft}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "09:00" }));
  });

  it("시간을 고르지 않으면 제출하지 않고 안내한다", async () => {
    const user = userEvent.setup();
    renderLink();
    await screen.findByRole("button", { name: "가능한 시간 제출" });
    await user.click(screen.getByRole("button", { name: "가능한 시간 제출" }));
    expect(await screen.findByText("가능한 시간을 한 개 이상 선택해 주세요.")).not.toBeNull();
    expect(getMockVisitFollowState().customerSubmitted).toHaveLength(0);
  });

  it("이미 낸 시간은 골라진 칩으로 보이고 수정해 다시 제출할 수 있다", async () => {
    setMockVisitFollowState({
      customerSubmitted: [
        { startsAt: "2026-11-19T10:00:00+09:00", endsAt: "2026-11-19T11:00:00+09:00" },
      ],
    });
    const user = userEvent.setup();
    renderLink();
    expect(
      (await screen.findByRole("button", { name: "10:30" })).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.getByText(/선택한 시간 · 11월 19일 10:00~11:00/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "가능한 시간 수정 제출" }));
    expect(await screen.findByText("가능한 시간을 제출했습니다.")).not.toBeNull();
  });

  it("이미 낸 시간을 모두 해제하고 제출하면 제출 취소로 보낸다", async () => {
    setMockVisitFollowState({
      customerSubmitted: [
        { startsAt: "2026-11-19T10:00:00+09:00", endsAt: "2026-11-19T11:00:00+09:00" },
      ],
    });
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("button", { name: "10:00" }));
    await user.click(screen.getByRole("button", { name: "10:30" }));
    expect(screen.getByText(/앞서 보낸 가능한 시간이 모두 취소됩니다/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "제출한 시간 모두 취소" }));
    expect(await screen.findByText("제출한 시간을 모두 취소했습니다.")).not.toBeNull();
    expect(screen.queryByText("가능한 시간을 제출했습니다.")).toBeNull();
    expect(getMockVisitFollowState().customerSubmitted).toHaveLength(0);
  });

  it("고객 응답을 받지 않는 조율 상태면 제출할 수 없다", async () => {
    server.use(
      http.get("/api/public/customer-visit-links/:token/portal", () =>
        HttpResponse.json({ available: true, verified: false, items: [] }),
      ),
    );
    setMockVisitFollowState({
      customerLink: { ...getMockVisitFollowState().customerLink, coordinationStatus: "CONFIRMED" },
    });
    const user = userEvent.setup();
    renderLink();
    expect(await screen.findByText("방문 일정이 확정되었습니다")).not.toBeNull();
    expect(await screen.findByRole("button", { name: "인증번호 받기" })).not.toBeNull();
    await user.click(screen.getByRole("tab", { name: "가능한 시간" }));
    const button = await screen.findByRole("button", { name: "가능한 시간 제출" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("지금은 가능한 시간을 제출하거나 고칠 수 없습니다.")).not.toBeNull();
    expect((screen.getByRole("button", { name: "10:00" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("개인정보 안내 버전이 바뀌면 새로 고치라고 안내한다", async () => {
    server.use(
      http.post("/api/public/customer-visit-links/:token/available-times", () =>
        errorResponse(409, "NOTICE_VERSION_CHANGED", "x"),
      ),
    );
    setMockVisitFollowState({
      customerSubmitted: [
        { startsAt: "2026-11-19T10:00:00+09:00", endsAt: "2026-11-19T11:00:00+09:00" },
      ],
    });
    const user = userEvent.setup();
    renderLink();
    await screen.findByRole("button", { name: "10:30" });
    await user.click(screen.getByRole("button", { name: "가능한 시간 수정 제출" }));
    expect(
      await screen.findByText(/개인정보 안내가 바뀌었습니다. 내용을 확인한 뒤 다시 제출해 주세요/),
    ).not.toBeNull();
  });

  it("제출 속도 제한에 걸리면 대기 시간을 안내한다", async () => {
    server.use(
      http.post("/api/public/customer-visit-links/:token/available-times", () =>
        mockErrors.rateLimited(20),
      ),
    );
    setMockVisitFollowState({
      customerSubmitted: [
        { startsAt: "2026-11-19T10:00:00+09:00", endsAt: "2026-11-19T11:00:00+09:00" },
      ],
    });
    const user = userEvent.setup();
    renderLink();
    await screen.findByRole("button", { name: "10:30" });
    await user.click(screen.getByRole("button", { name: "가능한 시간 수정 제출" }));
    expect(await screen.findByText(/20초/)).not.toBeNull();
  });

  it("만료된 링크와 잘못된 링크는 같은 문구로 안내한다", async () => {
    const expected =
      /이 링크는 사용할 수 없습니다. 만료되었거나 새 링크로 바뀌었을 수 있습니다. 새 링크가 필요하면 방문을 조율하는 사무소로 문의해 주세요. 입력하신 내용은 정해진 보관 기간이 지나면 삭제됩니다./;
    renderLink(MOCK_CUSTOMER_EXPIRED_TOKEN);
    expect(await screen.findByText(expected)).not.toBeNull();
    expect(screen.getByRole("link", { name: "개인정보 관련 문의 안내" }).getAttribute("href")).toBe(
      "/legal/privacy",
    );
    cleanup();
    renderLink("unknown-token-0000001");
    expect(await screen.findByText(expected)).not.toBeNull();
    cleanup();
    renderLink("짧음");
    expect(await screen.findByText(expected)).not.toBeNull();
  });

  it("서버 오류가 나면 다시 시도 안내를 보여준다", async () => {
    server.use(http.get("/api/public/customer-visit-links/:token", () => mockErrors.server()));
    renderLink();
    expect(await screen.findByRole("button", { name: /다시 시도/ })).not.toBeNull();
  });

  it("확정 일정 탭은 일정이 없으면 안내하고 있으면 동선을 읽기 전용으로 보여준다", async () => {
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("tab", { name: "확정 일정" }));
    expect(await screen.findByText("확정된 일정이 아직 없습니다")).not.toBeNull();
    cleanup();
    setMockVisitFollowState({
      customerLink: { ...getMockVisitFollowState().customerLink, coordinationStatus: "CONFIRMED" },
      customerConfirmed: {
        state: "VALID",
        scheduleVersion: 2,
        managerDisplayName: "이중개",
        managerLegalRole: "AFFILIATED_AGENT",
        officeContactPhone: "02-1234-5678",
        items: [
          {
            sortOrder: 1,
            scheduledStartAt: "2026-11-12T10:00:00+09:00",
            scheduledEndAt: "2026-11-12T10:30:00+09:00",
            propertyAddress: "서울특별시 성북구 정릉로 77",
            travelDurationMinutes: 15,
          },
          {
            sortOrder: 2,
            scheduledStartAt: "2026-11-12T11:00:00+09:00",
            scheduledEndAt: "2026-11-12T11:30:00+09:00",
            propertyAddress: "서울특별시 성북구 정릉로 99",
            travelDurationMinutes: 20,
          },
        ],
      },
    });
    renderLink();
    await user.click(await screen.findByRole("tab", { name: "확정 일정" }));
    expect(await screen.findByText(/1\. 서울특별시 성북구 정릉로 77/)).not.toBeNull();
    expect(screen.getByText("확정 완료")).not.toBeNull();
    expect(screen.getAllByText(/다음 방문까지 이동/)).toHaveLength(1);
    expect(screen.getByText(/다음 방문까지 이동 15분/)).not.toBeNull();
    expect(screen.getByText(/24시간까지만 볼 수 있습니다/)).not.toBeNull();
  });

  it("일부만 확정된 조율은 일부 확정으로 표시하고 마지막 방문의 이동 시간은 숨긴다", async () => {
    const user = userEvent.setup();
    setMockVisitFollowState({
      customerLink: { ...getMockVisitFollowState().customerLink, coordinationStatus: "APPLYING" },
      customerConfirmed: {
        state: "VALID",
        scheduleVersion: 2,
        managerDisplayName: "이중개",
        managerLegalRole: "AFFILIATED_AGENT",
        officeContactPhone: "02-1234-5678",
        items: [
          {
            sortOrder: 1,
            scheduledStartAt: "2026-11-12T10:00:00+09:00",
            scheduledEndAt: "2026-11-12T10:30:00+09:00",
            propertyAddress: "서울특별시 성북구 정릉로 77",
            travelDurationMinutes: 15,
          },
        ],
      },
    });
    renderLink();
    await user.click(await screen.findByRole("tab", { name: "확정 일정" }));
    expect(await screen.findByText(/1\. 서울특별시 성북구 정릉로 77/)).not.toBeNull();
    expect(screen.getByText("일부 확정")).not.toBeNull();
    expect(screen.queryByText("확정 완료")).toBeNull();
    expect(screen.queryByText(/다음 방문까지 이동/)).toBeNull();
  });

  it("신청이 진행 중인 조율은 조율 중 제목과 확정 일정 탭을 먼저 보여준다", async () => {
    setMockVisitFollowState({
      customerLink: { ...getMockVisitFollowState().customerLink, coordinationStatus: "APPLYING" },
    });
    renderLink();
    expect(await screen.findByText("방문 일정을 조율하고 있습니다")).not.toBeNull();
    expect(screen.getByRole("tab", { name: "확정 일정" }).getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  it("취소·재조율 필요·대체된 일정은 비우고 사무소 문의를 안내한다", async () => {
    setMockVisitFollowState({
      customerConfirmed: {
        state: "RESCHEDULE_REQUIRED",
        scheduleVersion: 2,
        managerDisplayName: "이중개",
        managerLegalRole: "ASSISTANT",
        officeContactPhone: "02-1234-5678",
        items: [],
      },
    });
    const user = userEvent.setup();
    renderLink();
    await user.click(await screen.findByRole("tab", { name: "확정 일정" }));
    const panel = await screen.findByRole("tabpanel");
    expect(await within(panel).findByText("일정을 표시할 수 없습니다")).not.toBeNull();
    expect(within(panel).getByText("재조율 필요")).not.toBeNull();
    await waitFor(() =>
      expect(within(panel).getByRole("link", { name: "02-1234-5678" })).not.toBeNull(),
    );
  });
});

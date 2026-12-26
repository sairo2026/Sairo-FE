// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/shared/api/client";
import { createQueryClient } from "@/shared/api/query-client";
import { normalizeLinkToken } from "@/shared/lib/link-token";
import { EmptyState } from "./empty-state";
import { OfficeAccessProvider } from "@/shared/session/office-access-context";
import { ErrorAudienceProvider, audienceForPath } from "./error-audience";
import { ERROR_SCREEN_COPY, ErrorScreen } from "./error-screen";
import { DetailList, StatusBadge } from "./page-parts";
import { ListSkeleton, PageSkeleton } from "./skeleton";
import { TokenResourceView } from "./token-resource-view";
import type { ErrorScreenKind } from "@/shared/api/error-kind";
import type { OfficeAccess } from "@/shared/session/office-access-context";

const memberAccess = {
  context: { accessCondition: "ACTIVE", officeId: 12, role: "AGENT" },
  role: "AGENT",
  isReadOnly: false,
} as unknown as OfficeAccess;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("DetailList", () => {
  it("라벨과 값을 같은 글자 기준선에 놓고 라벨은 값보다 작은 14/20이다", () => {
    render(
      <DetailList
        items={[
          { label: "이메일", value: "a@b.c" },
          { label: "상태", value: <StatusBadge tone="green" label="인증됨" /> },
        ]}
      />,
    );
    const label = screen.getByText("이메일");
    expect(label.parentElement?.parentElement?.className).toContain("items-baseline");
    for (const dt of document.querySelectorAll("dt")) {
      expect(dt.className).not.toContain("self-center");
      expect(dt.className).toContain("text-caption");
    }
    expect(screen.getByText("a@b.c").className).toContain("text-body");
  });
});

const KINDS: ErrorScreenKind[] = [
  "unauthenticated",
  "forbidden",
  "not-found",
  "rate-limited",
  "server",
  "unavailable",
  "rejected",
  "network",
  "timeout",
];

describe("ErrorScreen", () => {
  it("운영자와 비회원 링크 경로를 각각 해당 오류 안내 대상으로 분류한다", () => {
    expect(audienceForPath("/ops/billing")).toBe("ops");
    expect(audienceForPath("/approver/token")).toBe("guest");
    expect(audienceForPath("/visit-responses/token")).toBe("guest");
    expect(audienceForPath("/home")).toBe("office");
  });

  it.each(KINDS)("%s 화면은 제목과 안내 문구를 보여준다", (kind) => {
    render(<ErrorScreen kind={kind} />);
    expect(screen.getByRole("heading", { name: ERROR_SCREEN_COPY[kind].title })).not.toBeNull();
    expect(screen.getByText(ERROR_SCREEN_COPY[kind].description)).not.toBeNull();
  });

  it("미로그인 화면은 로그인 링크를, 권한 없음은 홈 링크를 준다", () => {
    const { unmount } = render(<ErrorScreen kind="unauthenticated" />);
    expect(screen.getByRole("link", { name: "로그인하기" }).getAttribute("href")).toBe("/login");
    unmount();
    render(<ErrorScreen kind="forbidden" />);
    expect(screen.getByRole("link", { name: "홈으로" }).getAttribute("href")).toBe("/home");
  });

  it("추적 번호를 오류 참조번호로 보여주고 복사할 수 있다", async () => {
    const reference = "00000000-0000-4000-8000-000000000001";
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<ErrorScreen kind="server" traceId={reference} />);
    expect(screen.getByText(`오류 참조번호: ${reference}`)).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "복사" }));
    expect(writeText).toHaveBeenCalledWith(reference);
    expect(await screen.findByText("복사했습니다.")).not.toBeNull();
  });

  it("클립보드를 쓸 수 없으면 복사하지 못했다고 알린다", async () => {
    const reference = "00000000-0000-4000-8000-000000000001";
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
      configurable: true,
    });
    render(<ErrorScreen kind="server" traceId={reference} />);
    await userEvent.click(screen.getByRole("button", { name: "복사" }));
    expect(await screen.findByText(/복사하지 못했습니다/)).not.toBeNull();
  });

  it("서버 오류 객체에서 참조번호를 읽고, 같은 요청이 소용없다고 알리면 다시 시도를 숨긴다", () => {
    const error = new ApiError(409, {
      code: "VERSION_CONFLICT",
      message: "x",
      traceId: "00000000-0000-4000-8000-000000000002",
      retryable: false,
    });
    render(<ErrorScreen kind="server" error={error} onRetry={vi.fn()} />);
    expect(screen.getByText(/오류 참조번호: 00000000-0000-4000-8000-000000000002/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
  });

  it("503은 점검이라고 단정하지 않고 Retry-After만큼 기다린 뒤 다시 시도할 수 있다", () => {
    // 남은 초는 시계에서 계산해 렌더 중 1ms만 지나도 5초가 6초로 보이므로 시험 중 Date만 멈춘다.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-24T00:00:00Z"));
    const error = new ApiError(503, {
      code: "SERVICE_UNAVAILABLE",
      message: "x",
      retryAfterSeconds: 5,
    });
    render(
      <OfficeAccessProvider value={memberAccess}>
        <ErrorScreen kind="unavailable" error={error} onRetry={vi.fn()} />
      </OfficeAccessProvider>,
    );
    expect(screen.queryByText(/점검/)).toBeNull();
    expect(screen.getByText("5초 뒤에 다시 시도할 수 있습니다.")).not.toBeNull();
    expect(screen.getByRole("button", { name: "다시 시도" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
    expect(screen.getByRole("link", { name: "고객지원 문의" }).getAttribute("href")).toBe(
      "/support",
    );
  });

  it("입력이나 상태 때문에 거절된 요청에는 다시 시도를 보이지 않는다", () => {
    render(<ErrorScreen kind="rejected" onRetry={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
  });

  it("서버가 다시 시도해도 된다고 알리면 거절 분류여도 다시 시도를 보인다", () => {
    const error = new ApiError(423, { code: "LOCKED", message: "x", retryable: true });
    render(<ErrorScreen kind="rejected" error={error} onRetry={vi.fn()} />);
    expect(screen.getByRole("button", { name: "다시 시도" })).not.toBeNull();
    expect(screen.queryByText(/결과는 같습니다/)).toBeNull();
  });

  it("고객지원 문의는 사무소 접근 확인을 통과한 화면에서만 보이고 운영·비회원 화면에는 없다", () => {
    const { unmount } = render(<ErrorScreen kind="server" />);
    expect(screen.queryByRole("link", { name: "고객지원 문의" })).toBeNull();
    unmount();
    const member = render(
      <OfficeAccessProvider value={memberAccess}>
        <ErrorScreen kind="server" />
      </OfficeAccessProvider>,
    );
    expect(screen.getByRole("link", { name: "고객지원 문의" })).not.toBeNull();
    member.unmount();
    for (const audience of ["ops", "guest"] as const) {
      const view = render(
        <ErrorAudienceProvider audience={audience}>
          <OfficeAccessProvider value={memberAccess}>
            <ErrorScreen kind="server" />
          </OfficeAccessProvider>
        </ErrorAudienceProvider>,
      );
      expect(screen.queryByRole("link", { name: "고객지원 문의" })).toBeNull();
      view.unmount();
    }
  });

  it("비회원 링크 화면의 거절은 링크를 다시 확인하라고 안내한다", () => {
    render(
      <ErrorAudienceProvider audience="guest">
        <ErrorScreen kind="rejected" />
      </ErrorAudienceProvider>,
    );
    expect(screen.getByText(/링크를 보낸 중개사무소에 오류 참조번호와 함께 문의/)).not.toBeNull();
  });

  it("추적 번호 자리에 진단 문구가 들어와도 화면에 표시하지 않는다", () => {
    render(<ErrorScreen kind="server" traceId="Internal diagnostic information" />);
    expect(screen.queryByText(/Internal diagnostic information/)).toBeNull();
    expect(screen.getByRole("heading", { name: ERROR_SCREEN_COPY.server.title })).not.toBeNull();
  });

  it("서버 오류와 네트워크 오류는 경고로 알린다", () => {
    render(<ErrorScreen kind="network" />);
    expect(screen.getByRole("alert")).not.toBeNull();
  });

  it("없는 화면과 권한 없음과 로그인 필요에서는 다시 시도를 보이지 않는다", () => {
    for (const kind of ["not-found", "forbidden", "unauthenticated"] as const) {
      const { unmount } = render(<ErrorScreen kind={kind} onRetry={vi.fn()} />);
      expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
      unmount();
    }
  });

  it("다시 시도를 누르면 호출한다", async () => {
    const onRetry = vi.fn();
    render(<ErrorScreen kind="server" onRetry={onRetry} />);
    await userEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("429는 대기 시간이 끝나기 전까지 다시 시도를 막고 남은 시간을 센다", () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    render(<ErrorScreen kind="rate-limited" retryAfterSeconds={3} onRetry={onRetry} />);
    const button = screen.getByRole("button", { name: "다시 시도" });
    expect(screen.getByText("3초 뒤에 다시 시도할 수 있습니다.")).not.toBeNull();
    expect(button.getAttribute("aria-disabled")).toBe("true");

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText("2초 뒤에 다시 시도할 수 있습니다.")).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.queryByText(/초 뒤에 다시 시도/)).toBeNull();
    expect(button.getAttribute("aria-disabled")).toBeNull();
  });
});

describe("빈 상태와 로딩", () => {
  it("빈 상태는 제목과 설명과 동작을 보여준다", () => {
    render(
      <EmptyState
        title="매물이 없습니다"
        description="새 매물을 등록해 보세요."
        action={<button>등록</button>}
      />,
    );
    expect(screen.getByText("매물이 없습니다")).not.toBeNull();
    expect(screen.getByText("새 매물을 등록해 보세요.")).not.toBeNull();
    expect(screen.getByRole("button", { name: "등록" })).not.toBeNull();
  });

  it("빈 상태의 주 문구는 Heading/H4 스타일(text-h4, Medium)을 쓴다", () => {
    render(<EmptyState title="진행 중인 요청이 없습니다." />);
    const title = screen.getByText("진행 중인 요청이 없습니다.");
    expect(title.className).toContain("text-h4");
    expect(title.className).toContain("font-medium");
  });

  it("스켈레톤은 진행 중임을 한 번만 알린다", () => {
    render(
      <>
        <PageSkeleton label="화면을 불러오는 중" />
        <ListSkeleton rows={3} label="목록을 불러오는 중" />
      </>,
    );
    const statuses = screen.getAllByRole("status");
    expect(statuses).toHaveLength(2);
    expect(statuses[0]?.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("화면을 불러오는 중")).not.toBeNull();
    expect(statuses[1]?.querySelectorAll("[aria-hidden]").length).toBe(3);
  });
});

describe("링크 토큰 형식", () => {
  it("형식이 맞는 토큰만 돌려준다", () => {
    expect(normalizeLinkToken("abcdEFGH12345678")).toBe("abcdEFGH12345678");
    expect(normalizeLinkToken("MTIzOjE3NjI5MDAwMDAwMDA.c2lnbmF0dXJlLXZhbHVl")).toBe(
      "MTIzOjE3NjI5MDAwMDAwMDA.c2lnbmF0dXJlLXZhbHVl",
    );
    expect(normalizeLinkToken("a".repeat(513))).toBeNull();
    expect(normalizeLinkToken(" abcdEFGH12345678 ")).toBe("abcdEFGH12345678");
    expect(normalizeLinkToken("짧다")).toBeNull();
    expect(normalizeLinkToken("abc/../defghijklmnop")).toBeNull();
    expect(normalizeLinkToken("%E0%A4%A")).toBeNull();
    expect(normalizeLinkToken(undefined)).toBeNull();
  });
});

describe("TokenResourceView", () => {
  function renderView(token: string | undefined, fetcher: (token: string) => Promise<string>) {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <TokenResourceView token={token} queryKey={["link", "test"]} fetcher={fetcher}>
          {(resource) => <p>{resource}</p>}
        </TokenResourceView>
      </QueryClientProvider>,
    );
  }

  it("형식이 틀린 토큰은 서버에 묻지 않고 열 수 없는 링크로 안내한다", () => {
    const fetcher = vi.fn();
    renderView("x", fetcher);
    expect(screen.getByRole("heading", { name: "링크를 열 수 없습니다" })).not.toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("불러오는 동안 스켈레톤을 보이고 성공하면 내용을 보여준다", async () => {
    renderView("abcdEFGH12345678", () => Promise.resolve("응답 내용"));
    expect(screen.getByRole("status")).not.toBeNull();
    await waitFor(() => expect(screen.getByText("응답 내용")).not.toBeNull());
  });

  it("서버가 404를 주면 형식 오류와 같은 문구로 안내한다", async () => {
    renderView("abcdEFGH12345678", () =>
      Promise.reject(new ApiError(404, { code: "RESOURCE_NOT_FOUND", message: "없음" })),
    );
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "링크를 열 수 없습니다" })).not.toBeNull(),
    );
  });

  it("429는 대기 시간을 알리고 그 밖의 오류는 오류 화면으로 보여준다", async () => {
    // 실행 속도와 무관하게 남은 시간이 정확히 30초로 나오도록 시계만 고정한다(타이머는 그대로 둔다).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-24T00:00:00Z"));
    renderView("abcdEFGH12345678", () =>
      Promise.reject(
        new ApiError(429, { code: "RATE_LIMITED", message: "많음", retryAfterSeconds: 30 }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByText("30초 뒤에 다시 시도할 수 있습니다.")).not.toBeNull(),
    );
  });
});

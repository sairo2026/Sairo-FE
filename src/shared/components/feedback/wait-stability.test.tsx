// @vitest-environment jsdom
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/shared/api/api-error";
import { createQueryClient } from "@/shared/api/query-client";
import { rawAccessPollInterval } from "@/features/ops/raw-access/raw-access-api";
import { errorObservedAt, noteErrorObservedAt } from "@/shared/api/error-kind";
import { WaitButton, waitEndsAt } from "./wait-button";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const waitError = (seconds: number) =>
  new ApiError(503, { code: "SERVICE_UNAVAILABLE", message: "m", retryAfterSeconds: seconds });

function renderButton(error: ApiError, seconds: number) {
  return (
    <WaitButton
      waitSeconds={seconds}
      error={error}
      busy={false}
      label="다시 불러오기"
      busyLabel="불러오는 중"
      onClick={() => {}}
    />
  );
}

describe("WaitButton 카운트다운 안정성", () => {
  it("새 실패가 와도 버튼과 상태 영역을 다시 만들지 않고 카운트다운만 새로 시작한다", () => {
    vi.useFakeTimers();
    const { rerender } = render(renderButton(waitError(10), 10));
    const button = screen.getByRole("button", { name: /다시 불러오기/ });
    const status = screen.getByRole("status");
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(button.textContent).toContain("(6초)");

    rerender(renderButton(waitError(10), 10));
    expect(screen.getByRole("button", { name: /다시 불러오기/ })).toBe(button);
    expect(screen.getByRole("status")).toBe(status);
    expect(button.textContent).toContain("(10초)");
    expect(button.getAttribute("aria-disabled")).toBe("true");
  });

  it("같은 오류로 화면을 다시 열면 전체 초가 아니라 남은 초부터 센다", () => {
    vi.useFakeTimers();
    const error = waitError(10);
    const first = render(renderButton(error, 10));
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    first.unmount();
    render(renderButton(error, 10));
    expect(screen.getByRole("button", { name: /다시 불러오기/ }).textContent).toContain("(6초)");
  });

  it("렌더 뒤 effect가 실행되기 전에 대기가 끝나도 버튼 잠금이 풀린다", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-24T00:00:00Z"));
    const error = waitError(10);
    // 오류를 처음 본 시각을 고정해 둔 뒤, 대기 종료 직전(0.5초 남음) 화면을 연다.
    const first = render(renderButton(error, 10));
    first.unmount();
    vi.setSystemTime(new Date("2026-12-24T00:00:09.500Z"));
    const reopened = render(renderButton(error, 10));
    expect(screen.getByRole("button", { name: /다시 불러오기/ }).textContent).toContain("(1초)");
    reopened.unmount();
    // 탭 정지처럼 렌더와 effect 사이에 시간이 흘러 대기가 끝나는 경우를 흉내 낸다(effect는 act가 끝날 때 실행된다).
    vi.setSystemTime(new Date("2026-12-24T00:00:09.900Z"));
    // 같은 커밋에서 레이아웃 effect(먼저 실행)가 시계를 넘기고, 버튼의 일반 effect가 그 뒤에 실행된다.
    function Stall() {
      useLayoutEffect(() => {
        vi.setSystemTime(new Date("2026-12-24T00:00:10.100Z"));
      }, []);
      return null;
    }
    render(
      <>
        {renderButton(error, 10)}
        <Stall />
      </>,
    );
    act(() => {
      vi.advanceTimersByTime(10);
    });
    const button = screen.getByRole("button", { name: /다시 불러오기/ });
    expect(button.getAttribute("aria-disabled")).not.toBe("true");
  });

  it("초 단위 표시는 보조 기술에서 숨기고 시작 안내에는 예상 시간을 담는다(긴 대기는 분 단위)", () => {
    vi.useFakeTimers();
    render(renderButton(waitError(300), 300));
    const button = screen.getByRole("button", { name: /다시 불러오기/ });
    expect(button.querySelector("[aria-hidden=true]")?.textContent).toContain("초");
    expect(screen.getByRole("status").textContent).toBe("약 5분 뒤에 다시 시도할 수 있습니다.");
  });
});

describe("여러 조회의 대기 합산", () => {
  it("20초 간격으로 온 두 오류는 나중 오류 기준(관측 시각 + 대기)의 종료 시각까지 기다린다", () => {
    vi.useFakeTimers();
    const first = waitError(30);
    const second = waitError(30);
    const wait = (errors: ApiError[]) => (
      <WaitButton
        waitSeconds={30}
        error={errors}
        busy={false}
        label="다시 불러오기"
        busyLabel="불러오는 중"
        onClick={() => {}}
      />
    );
    const { rerender } = render(wait([first]));
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    const button = screen.getByRole("button", { name: /다시 불러오기/ });
    expect(button.textContent).toContain("(10초)");

    // 20초 뒤 다른 조회가 새 30초 대기를 받는다 → 첫 오류의 남은 10초가 아니라 두 번째 기준 30초
    rerender(wait([first, second]));
    expect(screen.getByRole("button", { name: /다시 불러오기/ })).toBe(button);
    expect(button.textContent).toContain("(30초)");
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(button.textContent).toContain("(20초)");
    expect(button.getAttribute("aria-disabled")).toBe("true");
  });

  it("조회가 오류를 받은 시각을 알려 주면 화면이 늦게 그려도 그 시각부터 센다", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-24T00:00:00Z"));
    const first = waitError(60);
    const second = waitError(10);
    const start = new Date("2026-12-24T00:00:00Z").getTime();
    // 첫 조회는 0초, 둘째 조회는 8초에 실패했고 화면은 모두 끝난 8초에 처음 그려진다.
    noteErrorObservedAt(first, start);
    noteErrorObservedAt(second, start + 8000);
    vi.setSystemTime(new Date("2026-12-24T00:00:08Z"));
    expect(waitEndsAt([first, second], 60, new Date().getTime())).toBe(start + 60_000);
    // 이미 더 이른 시각이 기록돼 있으면 늦은 시각으로 덮어쓰지 않는다.
    noteErrorObservedAt(first, start + 30_000);
    expect(errorObservedAt(first)).toBe(start);
  });

  it("재진입 시 스크린리더 시작 안내는 처음 대기가 아니라 남은 시간을 말한다", () => {
    vi.useFakeTimers();
    const error = waitError(300);
    const first = render(renderButton(error, 300));
    act(() => {
      vi.advanceTimersByTime(200_000);
    });
    first.unmount();
    render(renderButton(error, 300));
    expect(screen.getByRole("status").textContent).toBe("약 2분 뒤에 다시 시도할 수 있습니다.");
  });
});

describe("서버 대기 지시 준수(가짜 타이머)", () => {
  it("기본 재조회 옵션은 대기가 끝난 뒤에만 재연결·재진입 재조회를 허용한다", async () => {
    vi.useFakeTimers();
    const client = createQueryClient();
    await client
      .fetchQuery({
        queryKey: ["wait", "defaults"],
        queryFn: () => Promise.reject(waitError(120)),
      })
      .catch(() => undefined);
    const query = client.getQueryCache().find({ queryKey: ["wait", "defaults"] });
    if (!query) throw new Error("조회가 없습니다.");
    const queries = client.getDefaultOptions().queries;
    const reconnect = queries?.refetchOnReconnect as (q: typeof query) => unknown;
    const mount = queries?.refetchOnMount as (q: typeof query) => unknown;
    const retryOnMount = queries?.retryOnMount as (q: typeof query) => unknown;

    expect([reconnect(query), mount(query), retryOnMount(query)]).toEqual([false, false, false]);
    act(() => {
      vi.advanceTimersByTime(119_000);
    });
    expect(reconnect(query)).toBe(false);
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect([reconnect(query), mount(query), retryOnMount(query)]).toEqual([true, true, true]);
  });

  it("활성 원문 열람 폴링은 서버 대기 중에는 보내지 않고 대기가 끝나면 이어진다", async () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    let calls = 0;
    const detail = {
      requestType: "RAW_VIEW",
      grant: { expiresAt: new Date(new Date().getTime() + 3_600_000).toISOString() },
    };
    const observer = new QueryObserver(client, {
      queryKey: ["raw", "poll"],
      retry: false,
      queryFn: () => {
        calls += 1;
        // 첫 조회는 성공, 두 번째(30초 뒤)는 60초 대기 지시, 이후는 성공
        return calls === 2 ? Promise.reject(waitError(60)) : Promise.resolve(detail);
      },
      refetchInterval: (query) =>
        rawAccessPollInterval(
          query.state as unknown as Parameters<typeof rawAccessPollInterval>[0],
          new Date().getTime(),
        ),
    });
    const unsubscribe = observer.subscribe(() => {});
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(calls).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(calls).toBe(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(55_000);
    });
    expect(calls).toBe(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(calls).toBe(3);
    unsubscribe();
  });
});

// @vitest-environment jsdom
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, ApiNetworkError } from "@/shared/api/api-error";
import { createQueryClient } from "@/shared/api/query-client";
import { QueryGate } from "./query-gate";

afterEach(cleanup);

function Harness({
  results,
  failure = () => new ApiNetworkError("network", "req-1"),
}: {
  results: Array<"ok" | "fail">;
  failure?: () => unknown;
}) {
  const calls = useRef(0);
  const query = useQuery({
    queryKey: ["gate-test"],
    queryFn: async () => {
      const next = results[Math.min(calls.current, results.length - 1)];
      calls.current += 1;
      if (next === "fail") throw failure();
      return "서버에서 받은 내용";
    },
  });
  return (
    <QueryGate query={query} loadingLabel="불러오는 중">
      {(data) => <input aria-label="입력" defaultValue={data} />}
    </QueryGate>
  );
}

describe("QueryGate", () => {
  async function failAfterLoad(failure: () => unknown) {
    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <Harness results={["ok", "fail"]} failure={failure} />
      </QueryClientProvider>,
    );
    await screen.findByLabelText("입력");
    await client.refetchQueries({ queryKey: ["gate-test"] });
    await waitFor(() => expect(screen.getByText(/최신 내용을 불러오지 못했습니다/)).toBeTruthy());
  }

  it("서버가 다시 보내도 소용없다고 알린 일시 오류에서는 다시 불러오기를 보이지 않는다", async () => {
    await failAfterLoad(
      () => new ApiError(503, { code: "SERVICE_UNAVAILABLE", message: "x", retryable: false }),
    );
    expect(screen.queryByRole("button", { name: /다시 불러오기/ })).toBeNull();
  });

  it("같은 대기 시간을 연달아 받아도 새 실패마다 카운트다운을 처음부터 다시 센다", async () => {
    const wait = () =>
      new ApiError(429, { code: "RATE_LIMITED", message: "x", retryAfterSeconds: 1 });
    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <Harness results={["ok", "fail", "fail"]} failure={wait} />
      </QueryClientProvider>,
    );
    await screen.findByLabelText("입력");
    await client.refetchQueries({ queryKey: ["gate-test"] });
    const first = await screen.findByRole("button", { name: /다시 불러오기/ });
    await waitFor(() => expect(first.getAttribute("aria-disabled")).toBeNull(), { timeout: 3000 });
    await client.refetchQueries({ queryKey: ["gate-test"] });
    // 두 번째 실패도 같은 대기 시간(1초)이므로 다시 잠겨 있어야 한다.
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /다시 불러오기/ }).getAttribute("aria-disabled"),
      ).toBe("true"),
    );
  });

  it("서버가 기다릴 시간을 알린 429는 그 시간이 지나기 전에는 다시 불러오기를 막는다", async () => {
    // 남은 초는 시계에서 계산하므로 부하로 렌더가 늦어도 30초로 보이도록 Date만 멈춘다.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-24T00:00:00Z"));
    try {
      await failAfterLoad(
        () => new ApiError(429, { code: "RATE_LIMITED", message: "x", retryAfterSeconds: 30 }),
      );
      const button = screen.getByRole("button", { name: /다시 불러오기/ });
      expect(button.getAttribute("aria-disabled")).toBe("true");
      expect(screen.getByText("30초 뒤에 다시 시도할 수 있습니다.")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("처음부터 실패하면 오류 화면을 보여 준다", async () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <Harness results={["fail"]} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: /다시 시도/ })).toBeTruthy());
    expect(screen.queryByLabelText("입력")).toBeNull();
  });

  it("이미 불러온 뒤 다시 불러오다 실패하면 화면과 입력을 지키고 안내만 더한다", async () => {
    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <Harness results={["ok", "fail"]} />
      </QueryClientProvider>,
    );
    const input = (await screen.findByLabelText("입력")) as HTMLInputElement;
    await userEvent.clear(input);
    await userEvent.type(input, "작성 중인 내용");

    await client.refetchQueries({ queryKey: ["gate-test"] });

    await waitFor(() => expect(screen.getByText(/최신 내용을 불러오지 못했습니다/)).toBeTruthy());
    expect((screen.getByLabelText("입력") as HTMLInputElement).value).toBe("작성 중인 내용");
    expect(screen.getByText(/서버와 연결하지 못해/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "다시 불러오기" })).toBeTruthy();
    expect(screen.getByText(/이 화면의 입력은 유지됩니다/)).toBeTruthy();
  });
});

describe("QueryGate 비일시 오류", () => {
  it("이미 불러온 뒤 권한이 회수되면(403) 이전 내용을 계속 보이지 않고 오류 화면으로 바꾼다", async () => {
    const client = createQueryClient();
    let calls = 0;
    function Forbidden() {
      const query = useQuery({
        queryKey: ["gate-403"],
        queryFn: async () => {
          calls += 1;
          if (calls > 1) throw new ApiError(403, { code: "FORBIDDEN", message: "x" });
          return "회수 전 개인 정보";
        },
      });
      return (
        <QueryGate query={query} loadingLabel="불러오는 중">
          {(data) => <p>{data}</p>}
        </QueryGate>
      );
    }
    render(
      <QueryClientProvider client={client}>
        <Forbidden />
      </QueryClientProvider>,
    );
    await screen.findByText("회수 전 개인 정보");
    await client.refetchQueries({ queryKey: ["gate-403"] });
    await waitFor(() => expect(screen.queryByText("회수 전 개인 정보")).toBeNull());
    expect(screen.getByRole("heading", { name: "접근 권한이 없습니다" })).toBeTruthy();
  });
});

describe("조회 기본 설정", () => {
  it("연결이 돌아오면 자동으로 다시 불러오되 서버가 기다리라고 한 시간 안에는 보내지 않는다", () => {
    const queries = createQueryClient().getDefaultOptions().queries;
    const reconnect = queries?.refetchOnReconnect;
    const mount = queries?.refetchOnMount;
    if (typeof reconnect !== "function" || typeof mount !== "function") {
      throw new Error("재조회 기본 설정은 조회 상태를 보는 함수여야 한다.");
    }
    const waiting = new ApiError(503, { code: "X", message: "m", retryAfterSeconds: 600 });
    const at = (error: unknown, errorUpdatedAt: number) =>
      ({ state: { error, errorUpdatedAt } }) as never;
    const now = new Date().getTime();
    expect(reconnect(at(null, 0))).toBe(true);
    expect(reconnect(at(new ApiError(503, { code: "X", message: "m" }), now))).toBe(true);
    expect(reconnect(at(waiting, now))).toBe(false);
    expect(mount(at(waiting, now))).toBe(false);
    expect(reconnect(at(waiting, now - 601_000))).toBe(true);
  });

  it("오프라인이어도 요청을 멈춰 두지 않고 바로 보낸다", () => {
    const defaults = createQueryClient().getDefaultOptions();
    expect(defaults.queries?.networkMode).toBe("always");
    expect(defaults.mutations?.networkMode).toBe("always");
  });
});

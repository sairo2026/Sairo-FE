// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/shared/api/api-error";
import { createQueryClient } from "@/shared/api/query-client";
import { useGuestConsentStatus } from "./guest-consent-queries";

const fetchGuestConsents = vi.fn();
vi.mock("../api/guest-privacy.api", () => ({
  fetchGuestConsents: (...args: unknown[]) => fetchGuestConsents(...args),
}));
vi.mock("./guest-link-scope", () => ({ useGuestLinkScope: () => "scope-1" }));

const KEY = ["visit", "guest-consent", "scope-1"] as const;

function wrapperFor(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

function seedFailure(client: QueryClient, error: ApiError) {
  // 이미 불러온 동의 상태가 있고 그 뒤 재조회가 실패해 오류가 캐시에 남은 상태를 만든다.
  // 데이터가 있어야 재진입 때 refetchOnMount 설정이 적용된다(데이터 없는 실패는 retryOnMount가 맡는다).
  client.setQueryData(KEY, () => ({ purposes: [] }));
  client
    .getQueryCache()
    .find({ queryKey: KEY })
    ?.setState({
      status: "error",
      error,
      errorUpdatedAt: new Date().getTime(),
      fetchStatus: "idle",
    } as never);
}

describe("useGuestConsentStatus 재진입 조회", () => {
  beforeEach(() => fetchGuestConsents.mockReset());

  it("서버가 기다리라고 한 시간 안에는 화면에 다시 들어와도 조회하지 않는다", async () => {
    const client = createQueryClient();
    client.getQueryCache().build(client, { queryKey: KEY });
    seedFailure(client, new ApiError(503, { code: "X", message: "m", retryAfterSeconds: 600 }));
    fetchGuestConsents.mockResolvedValue({ purposes: [] });
    renderHook(() => useGuestConsentStatus("token-1"), { wrapper: wrapperFor(client) });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetchGuestConsents).not.toHaveBeenCalled();
  });

  it("대기 지시가 없으면 화면에 다시 들어올 때마다 조회한다", async () => {
    const client = createQueryClient();
    client.getQueryCache().build(client, { queryKey: KEY });
    seedFailure(client, new ApiError(500, { code: "X", message: "m" }));
    fetchGuestConsents.mockResolvedValue({ purposes: [] });
    renderHook(() => useGuestConsentStatus("token-1"), { wrapper: wrapperFor(client) });
    await waitFor(() => expect(fetchGuestConsents).toHaveBeenCalledTimes(1));
  });
});

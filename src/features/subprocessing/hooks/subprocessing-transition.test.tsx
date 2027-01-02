// @vitest-environment jsdom
import * as principal from "@/shared/session/session-principal";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useQuery, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  forgetConfirmedSessionPrincipalInTab,
  resetConfirmedSessionPrincipalsForTest,
} from "@/shared/session/session-principal";
import { subprocessingKeys, useRecordConsent, useWithdrawConsent } from "./subprocessing-queries";

const api = vi.hoisted(() => ({ record: vi.fn(), withdraw: vi.fn() }));
vi.mock("../api/subprocessing-consent.api", () => ({
  recordSubprocessingConsent: api.record,
  withdrawSubprocessingConsent: api.withdraw,
  fetchSubprocessingEvents: vi.fn(),
  fetchSubprocessingStatus: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  resetConfirmedSessionPrincipalsForTest();
});

it.each(["동의", "철회"])(
  "이전 사무소 %s 응답이 새 상태 조회를 취소하거나 덮지 않는다",
  async (kind) => {
    const client = new QueryClient();
    const key = subprocessingKeys.status;
    client.setQueryData(key, { canManage: true });
    const { result } = renderHook(
      () => ({ record: useRecordConsent(), withdraw: useWithdrawConsent() }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );
    let release: () => void = () => {};
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    const change = kind === "동의" ? api.record : api.withdraw;
    change.mockImplementation(async () => {
      await delayed;
      return { changed: true, status: { canManage: true } };
    });
    const first =
      kind === "동의"
        ? result.current.record.mutateAsync({
            purposeCodes: ["REQUIRED"],
            noticeVersion: "1",
            providerListVersion: "2",
            copyVersion: "3",
          })
        : result.current.withdraw.mutateAsync(["REQUIRED"]);
    await vi.waitFor(() => expect(change).toHaveBeenCalledTimes(1));
    forgetConfirmedSessionPrincipalInTab("member");
    client.removeQueries({ queryKey: key });
    const next = { canManage: false };
    client.setQueryData(key, next);
    let finish: () => void = () => {};
    const waiting = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let cancelled = false;
    const reading = client
      .fetchQuery({
        queryKey: key,
        queryFn: async ({ signal }) => {
          signal.addEventListener("abort", () => {
            cancelled = true;
          });
          await waiting;
          return next;
        },
      })
      .catch(() => null);
    await act(async () => {
      release();
      await first;
    });
    const after = client.getQueryData(key);
    finish();
    await reading;
    expect(cancelled).toBe(false);
    expect(after).toEqual(next);
    expect(client.getQueryData(key)).toEqual(next);
    client.clear();
  },
);

it("같은 계정 확인 중 철회 응답은 이전 값 대신 현재 상태와 이력을 다시 읽는다", async () => {
  const client = new QueryClient();
  const key = subprocessingKeys.status;
  const events = subprocessingKeys.events;
  const account = { userId: 1, officeId: 1 };
  const me = vi.spyOn(principal, "readConfirmedSessionPrincipal").mockReturnValue(account);
  const current = vi.fn().mockResolvedValue({ restricted: true });
  const history = vi.fn().mockResolvedValue({ items: [{ eventType: "WITHDRAWAL" }] });
  client.setQueryData(key, { restricted: false });
  client.setQueryData(events, { items: [] });
  const { result } = renderHook(
    () => {
      const status = useQuery({ queryKey: key, queryFn: current, staleTime: Infinity });
      const log = useQuery({ queryKey: events, queryFn: history, staleTime: Infinity });
      return { status, log, withdraw: useWithdrawConsent() };
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  api.withdraw.mockImplementation(async () => {
    me.mockReturnValue(null);
    return { changed: true, status: { restricted: false } };
  });
  await act(async () => {
    await result.current.withdraw.mutateAsync(["REQUIRED"]);
  });
  me.mockReturnValue(account);
  expect(current).toHaveBeenCalledTimes(1);
  expect(history).toHaveBeenCalledTimes(1);
  expect(client.getQueryData(key)).toEqual({ restricted: true });
  expect(client.getQueryData(events)).toEqual({ items: [{ eventType: "WITHDRAWAL" }] });
  client.clear();
});

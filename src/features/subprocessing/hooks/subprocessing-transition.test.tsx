// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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

// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "@/shared/api/api-error";
import { createQueryClient } from "@/shared/api/query-client";
import { forgetConfirmedSessionPrincipalInTab } from "@/shared/session/session-principal";
import { OfficeAccessProvider } from "@/shared/session/office-access-context";
import { accessContext } from "@/shared/testing/office-render";
import type * as MigrationApi from "../api/migration.api";
import { useImportPreview } from "./migration-queries";

const api = vi.hoisted(() => ({ preview: vi.fn(), batch: vi.fn() }));
vi.mock("../api/migration.api", async (importOriginal) => ({
  ...(await importOriginal<typeof MigrationApi>()),
  fetchImportPreview: api.preview,
  fetchImportBatch: api.batch,
}));

const ACCESS = {
  context: accessContext({ accessCondition: "ACTIVE", officeId: 12, role: "OWNER" }),
  role: "OWNER" as const,
  isReadOnly: false,
};
const PREVIEW = {
  rows: [],
  page: 0,
  size: 20,
  totalElements: 0,
  totalPages: 0,
  summary: { recoveryManagerRequired: false },
};
let answers: ((value: unknown) => void)[];

beforeEach(() => {
  answers = [];
  api.preview.mockReset().mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
  api.batch.mockReset().mockResolvedValue({ version: 3 });
});
afterEach(cleanup);

function openPreview(client: ReturnType<typeof createQueryClient>) {
  return renderHook(() => useImportPreview(7, 3, { page: 0, size: 20 }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <OfficeAccessProvider value={ACCESS}>{children}</OfficeAccessProvider>
      </QueryClientProvider>
    ),
  });
}

it("응답이 오기 전에 나갔다 돌아오면 같은 미리보기를 한 번 더 요청하지 않고 이어받는다", async () => {
  const client = createQueryClient();
  const first = openPreview(client);
  await waitFor(() => expect(api.preview).toHaveBeenCalledTimes(1));
  first.unmount();
  const second = openPreview(client);
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(api.preview).toHaveBeenCalledTimes(1);
  act(() => answers[0]?.(PREVIEW));
  await waitFor(() => expect(second.result.current.data?.version).toBe(3));
  expect(api.preview).toHaveBeenCalledTimes(1);
});

const busy = (seconds: number) =>
  new ApiError(429, { code: "RATE_LIMITED", message: "busy", retryAfterSeconds: seconds });

it("미리보기 자리가 없으면 서버가 알려 준 시간만큼 기다려 저절로 이어서 보인다", async () => {
  api.preview.mockRejectedValueOnce(busy(0.05)).mockResolvedValueOnce(PREVIEW);
  const view = openPreview(createQueryClient());
  await waitFor(() => expect(view.result.current.failureReason).toBeInstanceOf(ApiError));
  expect(view.result.current.isPending).toBe(true);
  await waitFor(() => expect(view.result.current.data?.version).toBe(3));
  expect(api.preview).toHaveBeenCalledTimes(2);
});

it("자리를 기다리는 사이 화면을 나가면 다시 묻지 않는다", async () => {
  api.preview.mockRejectedValue(busy(0.4));
  const view = openPreview(createQueryClient());
  await waitFor(() => expect(view.result.current.failureReason).toBeInstanceOf(ApiError));
  const sent = api.preview.mock.calls.length;
  view.unmount();
  await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
  expect(api.preview).toHaveBeenCalledTimes(sent);
});

it("자리를 기다리는 사이 세션이 바뀌면 새 계정으로 다시 묻지 않는다", async () => {
  api.preview.mockRejectedValueOnce(busy(0.4));
  const view = openPreview(createQueryClient());
  await waitFor(() => expect(view.result.current.failureReason).toBeInstanceOf(ApiError));
  forgetConfirmedSessionPrincipalInTab("member");
  await waitFor(() => expect(view.result.current.isError).toBe(true));
  expect(api.preview).toHaveBeenCalledTimes(1);
});

it.each([
  ["기다릴 시간이 없는 429", busy(0)],
  ["기다릴 시간이 너무 긴 429", busy(121)],
  ["다른 오류", new ApiError(403, { code: "FORBIDDEN", message: "no" })],
])("%s는 바로 오류로 알린다", async (_name, error) => {
  api.preview.mockRejectedValueOnce(error);
  const view = openPreview(createQueryClient());
  await waitFor(() => expect(view.result.current.isError).toBe(true));
  expect(api.preview).toHaveBeenCalledTimes(1);
});

it("기다리는 사이 세션이 바뀌면 늦게 온 미리보기를 쓰지 않는다", async () => {
  const client = createQueryClient();
  const view = openPreview(client);
  await waitFor(() => expect(api.preview).toHaveBeenCalledTimes(1));
  forgetConfirmedSessionPrincipalInTab("member");
  act(() => answers[0]?.(PREVIEW));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(view.result.current.data).toBeUndefined();
});

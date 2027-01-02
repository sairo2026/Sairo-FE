// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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

it("기다리는 사이 세션이 바뀌면 늦게 온 미리보기를 쓰지 않는다", async () => {
  const client = createQueryClient();
  const view = openPreview(client);
  await waitFor(() => expect(api.preview).toHaveBeenCalledTimes(1));
  forgetConfirmedSessionPrincipalInTab("member");
  act(() => answers[0]?.(PREVIEW));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(view.result.current.data).toBeUndefined();
});

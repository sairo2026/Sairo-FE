// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { migrationKeys } from "../hooks/migration-queries";
import { ScanIntakeScreen } from "./scan-intake-screen";

const fixture = vi.hoisted(() => ({
  officeId: 1,
  push: vi.fn(),
  upload: vi.fn(),
}));

import type * as migrationQueries from "../hooks/migration-queries";
import type * as migrationApi from "../api/migration.api";
import type * as scanIntake from "../model/scan-intake";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: fixture.push }) }));
vi.mock("@/shared/session/office-access-context", () => ({
  useOfficeAccess: () => ({
    context: { officeId: fixture.officeId },
    role: "OWNER",
    isReadOnly: false,
  }),
}));
vi.mock("@/shared/components/feedback/launch-availability", () => ({
  useCustomerIntake: () => ({ allowed: true }),
}));
vi.mock("../hooks/migration-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof migrationQueries>()),
  useImportBatches: () => ({ data: { remainingThisMonth: 1 } }),
}));
vi.mock("../api/migration.api", async (importOriginal) => ({
  ...(await importOriginal<typeof migrationApi>()),
  uploadImportFile: fixture.upload,
}));
vi.mock("../model/scan-intake", async (importOriginal) => ({
  ...(await importOriginal<typeof scanIntake>()),
  inspectScanFile: async () => ({ state: "READY", pages: 1, digest: "a".repeat(64), issues: [] }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fixture.officeId = 1;
  fixture.push.mockReset();
  fixture.upload.mockReset();
});

describe("종이 자료 검수 사무소 경계", () => {
  it("같은 대표 권한으로 사무소가 바뀌면 원본과 행을 지우고 이전 전송 결과를 버린다", async () => {
    vi.stubGlobal(
      "URL",
      class extends URL {
        static override createObjectURL() {
          return "blob:local-review";
        }
        static override revokeObjectURL() {
          return undefined;
        }
      },
    );
    let finishUpload: (value: { batchId: number }) => void = () => undefined;
    fixture.upload.mockReturnValue(
      new Promise<{ batchId: number }>((resolve) => {
        finishUpload = resolve;
      }),
    );

    const client = new QueryClient();
    const view = () => (
      <QueryClientProvider client={client}>
        <ScanIntakeScreen />
      </QueryClientProvider>
    );
    const component = render(view());

    fireEvent.change(screen.getByTestId("scan-files"), {
      target: { files: [new File(["synthetic"], "first-office.png", { type: "image/png" })] },
    });
    await screen.findByText("로컬 확인 완료");
    const result = JSON.stringify({
      name: "first-office.png",
      document_digest: "a".repeat(64),
      number: 1,
      state: "REVIEW_REQUIRED",
      flags: [],
      content: { engine: "windows-ko", confidence: null, lines: [{ text: "첫 사무소 시험 원본" }] },
    });
    const review = Object.assign(new File([result], "review.jsonl"), { text: async () => result });
    fireEvent.change(screen.getByTestId("ocr-result"), { target: { files: [review] } });
    await screen.findByText("첫 사무소 시험 원본");

    fireEvent.change(screen.getByRole("textbox", { name: "매물명 *" }), {
      target: { value: "확인한 시험 매물" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "기본주소 *" }), {
      target: { value: "서울시 모형로 1" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /원본과 입력값을 직접 대조했습니다/ }));
    fireEvent.click(screen.getByRole("button", { name: "확인한 행 추가" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /확인한 매물만 한 CSV/ }));
    fireEvent.click(screen.getByRole("button", { name: "확인한 묶음 업로드·매핑으로 이동" }));

    await waitFor(() => expect(fixture.upload).toHaveBeenCalledTimes(1));
    const upload = fixture.upload.mock.calls[0]?.[0] as { signal: AbortSignal };
    expect(upload.signal.aborted).toBe(false);

    fixture.officeId = 2;
    component.rerender(view());
    expect(upload.signal.aborted).toBe(true);
    expect(screen.queryByText("첫 사무소 시험 원본")).toBeNull();
    expect(screen.queryByText("확인한 시험 매물")).toBeNull();

    await act(async () => finishUpload({ batchId: 77 }));
    expect(client.getQueryData(migrationKeys.sheets(77))).toBeUndefined();
    expect(fixture.push).not.toHaveBeenCalled();
  });
});

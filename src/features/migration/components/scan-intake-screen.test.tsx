// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ApiNetworkError } from "@/shared/api/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { migrationKeys } from "../hooks/migration-queries";
import { ScanIntakeScreen } from "./scan-intake-screen";

const fixture = vi.hoisted(() => ({
  officeId: 1,
  push: vi.fn(),
  upload: vi.fn(),
  batches: { isError: false, data: { remainingThisMonth: 1 } } as {
    isError: boolean;
    data?: { remainingThisMonth: number; monthlyLimitUnlimited?: boolean };
  },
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
  useImportBatches: () => fixture.batches,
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
  fixture.batches = { isError: false, data: { remainingThisMonth: 1 } };
  fixture.push.mockReset();
  fixture.upload.mockReset();
});

function withReview(client: QueryClient) {
  return (
    <QueryClientProvider client={client}>
      <ScanIntakeScreen />
    </QueryClientProvider>
  );
}

async function loadReview() {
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
}

describe("종이 자료 검수 사무소 경계", () => {
  it("일치하는 영역 결과만 원문 옆에 추가하고 확인 입력에는 복사하지 않는다", async () => {
    const client = new QueryClient();
    render(withReview(client));
    await loadReview();
    const regionInput = screen.getByLabelText("영역 재인식 결과 (JSONL)");
    function pickRegion(digest: string) {
      const text = JSON.stringify({
        name: "first-office.png",
        document_digest: digest,
        number: 1,
        state: "REVIEW_REQUIRED",
        flags: [],
        content: {
          engine: "handwriting-line",
          image_width: 400,
          image_height: 800,
          box: [12, 24, 300, 40],
          text: "시험 영역 인식 결과",
        },
      });
      return Object.assign(new File([text], "region.jsonl"), { text: async () => text });
    }
    fireEvent.change(regionInput, { target: { files: [pickRegion("b".repeat(64))] } });
    await screen.findByText(/현재 원본과 파일명, SHA-256, 쪽 번호가 일치하지 않습니다/);
    expect(screen.queryByText("시험 영역 인식 결과")).toBeNull();

    const confirmation = screen.getByRole("checkbox", {
      name: /원본과 입력값을 직접 대조했습니다/,
    });
    fireEvent.click(confirmation);
    fireEvent.change(regionInput, { target: { files: [pickRegion("a".repeat(64))] } });
    await screen.findByText("시험 영역 인식 결과");
    expect(screen.getByText("첫 사무소 시험 원본")).toBeTruthy();
    expect((confirmation as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("textbox", { name: "매물명 *" }) as HTMLInputElement).value).toBe("");
    expect(fixture.upload).not.toHaveBeenCalled();
  });

  it("같은 대표 권한으로 사무소가 바뀌면 원본과 행을 지우고 이전 전송 결과를 버린다", async () => {
    let finishUpload: (value: { batchId: number }) => void = () => undefined;
    fixture.upload.mockReturnValue(
      new Promise<{ batchId: number }>((resolve) => {
        finishUpload = resolve;
      }),
    );

    const client = new QueryClient();
    const component = render(withReview(client));
    await loadReview();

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
    component.rerender(withReview(client));
    expect(upload.signal.aborted).toBe(true);
    expect(screen.queryByText("첫 사무소 시험 원본")).toBeNull();
    expect(screen.queryByText("확인한 시험 매물")).toBeNull();

    await act(async () => finishUpload({ batchId: 77 }));
    expect(client.getQueryData(migrationKeys.sheets(77))).toBeUndefined();
    expect(fixture.push).not.toHaveBeenCalled();
  });

  function confirmProperty() {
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
  }

  it("월 제한이 없으면 잔여 횟수가 0이어도 횟수를 말하지 않고 올린다", async () => {
    fixture.batches = {
      isError: false,
      data: { remainingThisMonth: 0, monthlyLimitUnlimited: true },
    };
    fixture.upload.mockResolvedValue({ batchId: 91 });
    render(withReview(new QueryClient()));
    await loadReview();
    expect(document.body.textContent).not.toMatch(/횟수|이번 달/);
    confirmProperty();
    await waitFor(() => expect(fixture.push).toHaveBeenCalledWith("/import/91"));
  });

  it("제한 필드가 없고 남은 횟수가 0이면 이유를 알리고 올리지 않는다", async () => {
    fixture.batches = { isError: false, data: { remainingThisMonth: 0 } };
    render(withReview(new QueryClient()));
    await loadReview();
    expect(screen.getByText("이번 달 가져오기 가능 횟수가 없습니다.")).toBeTruthy();
    confirmProperty();
    expect(fixture.upload).not.toHaveBeenCalled();
  });

  it.each([false, true])("이력을 아직 모르면 횟수를 단정하지 않는다 (실패 %s)", (isError) => {
    fixture.batches = { isError };
    render(withReview(new QueryClient()));
    expect(document.body.textContent).not.toMatch(/횟수|이번 달/);
  });

  it("사람이 확인한 고객 행만 올리고 응답 유실 시 동일 접수로 다시 확인한다", async () => {
    fixture.upload
      .mockRejectedValueOnce(new ApiNetworkError("timeout"))
      .mockResolvedValueOnce({ batchId: 88 });
    const client = new QueryClient();
    render(withReview(client));
    await loadReview();
    fireEvent.click(screen.getByRole("radio", { name: "고객" }));
    const name = screen.getByRole("textbox", { name: "고객명 *" });
    expect((name as HTMLInputElement).value).toBe("");
    fireEvent.change(name, { target: { value: "합성 고객" } });
    fireEvent.change(screen.getByRole("textbox", { name: "기존 고객번호" }), {
      target: { value: "C-100" },
    });
    const confirmation = screen.getByRole("checkbox", {
      name: /원본과 입력값을 직접 대조했습니다/,
    });
    fireEvent.click(confirmation);
    fireEvent.change(screen.getByRole("textbox", { name: "연락처" }), {
      target: { value: "010-0000-0000" },
    });
    const add = screen.getByRole("button", { name: "확인한 행 추가" });
    expect((add as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(confirmation);
    fireEvent.click(add);
    expect(screen.getByRole("radio", { name: "매물" }).matches(":disabled")).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /확인한 고객만 한 CSV/ }));
    fireEvent.click(screen.getByRole("button", { name: "확인한 묶음 업로드·매핑으로 이동" }));

    const retry = await screen.findByRole("button", { name: "같은 접수 결과 다시 확인" });
    expect(screen.getByRole("button", { name: /행 제거/ }).matches(":disabled")).toBe(true);
    const first = fixture.upload.mock.calls[0]?.[0] as {
      file: File;
      targetType: string;
      idempotencyKey: string;
    };
    expect(first.targetType).toBe("CUSTOMER");
    expect(first.idempotencyKey).toMatch(/^[a-f0-9-]{36}$/);
    const csv = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsText(first.file);
    });
    expect(csv).toBe('고객번호,고객명,연락처,이메일\r\n"C-100","합성 고객","010-0000-0000",""\r\n');

    fireEvent.click(retry);
    await waitFor(() => expect(fixture.push).toHaveBeenCalledWith("/import/88"));
    expect(fixture.upload).toHaveBeenCalledTimes(2);
    expect(fixture.upload.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({
        file: first.file,
        targetType: "CUSTOMER",
        idempotencyKey: first.idempotencyKey,
      }),
    );
  });
});

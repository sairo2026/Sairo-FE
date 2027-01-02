// @vitest-environment jsdom
import { HttpResponse, http } from "msw";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getMockContractState, resetMockContractState } from "@/mocks/handlers/contract";
import { resetMockContractExtraState } from "@/mocks/handlers/contract-extra";
import { errorResponse } from "@/mocks/error-responses";
import { server, startMockServer } from "@/mocks/server";
import { openMockUploadLimits, resetMockUploadLimits } from "@/mocks/upload-limits";
import { ApiError } from "@/shared/api/client";
import { recordRequests, stopRecordingRequests } from "@/shared/testing/legal-notice";
import { renderOffice } from "@/shared/testing/office-render";
import { DocumentScreen } from "./document-screen";

const uploadDocumentParts = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/upload-document-parts", () => ({ uploadDocumentParts }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/contracts/9101/documents",
  useSearchParams: () => new URLSearchParams(),
}));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
beforeEach(openMockUploadLimits);
afterEach(() => {
  cleanup();
  resetMockUploadLimits();
  server.resetHandlers();
  stopRecordingRequests();
  resetMockContractState();
  resetMockContractExtraState();
  uploadDocumentParts.mockReset();
});
afterAll(() => {
  stopServer();
});

async function submit(size: number) {
  const user = userEvent.setup();
  renderOffice(<DocumentScreen contractId={9101} />, { role: "OWNER" });
  const open = await screen.findByRole("button", { name: "+ 서류 올리기" });
  await waitFor(() => expect(open.hasAttribute("disabled")).toBe(false));
  await user.click(open);
  const dialog = await screen.findByRole("dialog");
  await user.selectOptions(within(dialog).getByLabelText(/서류 종류/), "SALES_CONTRACT");
  const file = new File(["x"], "계약서.pdf", { type: "application/pdf" });
  Object.defineProperty(file, "size", { value: size });
  await user.upload(within(dialog).getByLabelText(/^파일 \(.*20MB 이하/), file);
  fireEvent.change(within(dialog).getByLabelText("작성일"), { target: { value: "2026-10-01" } });
  fireEvent.change(within(dialog).getByLabelText("교부일"), { target: { value: "2026-10-05" } });
  await user.click(within(dialog).getByRole("checkbox", { name: /개인정보 포함 여부를 확인/ }));
  await user.click(within(dialog).getByRole("button", { name: "올리기" }));
  return { dialog, file };
}

const DOCUMENTS = /^\/api\/contracts\/9101\/documents$/;

describe("큰 계약 서류", () => {
  it("나눠 보낸 뒤 파일 대신 번호로 제출한다", async () => {
    const sent = recordRequests("POST", DOCUMENTS);
    let release: (ids: number[]) => void = () => {};
    uploadDocumentParts.mockReturnValue(new Promise((resolve) => (release = resolve)));
    const { dialog, file } = await submit(20 * 1024 * 1024);
    expect(await within(dialog).findByText(/끝날 때까지 이 창을 닫지 마세요/)).not.toBeNull();
    release([77]);
    await waitFor(() => expect(sent.count()).toBe(1));
    expect(uploadDocumentParts.mock.calls).toEqual([
      ["/api/contracts/9101/document-uploads", [file]],
    ]);
    const [fields] = await sent.fields();
    expect(fields?.uploadId).toEqual(["77"]);
    expect(fields?.file).toBeUndefined();
  });

  it("제출 응답을 놓쳐도 서버에 저장됐으면 실패로 알리지 않고, 다른 창이 낸 내용일 수 있으니 목록에서 확인하게 한다", async () => {
    uploadDocumentParts.mockResolvedValue([77]);
    let submitted = 0;
    server.use(
      http.post("/api/contracts/9101/documents", () => {
        submitted += 1;
        return submitted === 1
          ? HttpResponse.error()
          : errorResponse(409, "INVALID_TRANSITION", "이미 제출했습니다.");
      }),
      http.get("/api/contracts/9101/document-uploads/77", () =>
        HttpResponse.json({ uploadId: 77, status: "COMPLETED" }),
      ),
    );
    const { dialog } = await submit(5_000_000);
    const close = await within(dialog).findByRole("button", { name: "목록에서 확인하기" });
    expect(document.activeElement).toBe(close);
    expect(within(dialog).queryByLabelText("작성일")).toBeNull();
    expect(within(dialog).getByText(/목록에서 서류 종류와 날짜를 확인해 주세요/)).not.toBeNull();
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "올리기" })).toBeNull();
    await userEvent.setup().click(close);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(submitted).toBe(2);
  });

  it("응답을 놓치면 목록을 다시 읽되, 그사이 정정된 계약 판에는 올리지 않는다", async () => {
    const sent = recordRequests("POST", DOCUMENTS);
    const read = recordRequests("GET", /^\/api\/contracts\/9101$/);
    let submitted = 0;
    server.use(
      http.post("/api/contracts/9101/documents", () => {
        submitted += 1;
        if (submitted > 1) return errorResponse(409, "CONTRACT_REVISION_CONFLICT", "정정됨");
        const contract = getMockContractState().contracts.find(
          ({ detail }) => detail.contractId === 9101,
        );
        if (contract) contract.detail = { ...contract.detail, currentRevisionId: 999 };
        return HttpResponse.error();
      }),
    );
    const { dialog } = await submit(1_000);
    await waitFor(() => expect(read.count()).toBeGreaterThan(1));
    // 목록을 다시 읽는 동안은 버튼이 잠겨 있다.
    const cancel = within(dialog).getByRole("button", { name: "취소" });
    await waitFor(() => expect(cancel.hasAttribute("disabled")).toBe(false));
    await userEvent.setup().click(within(dialog).getByRole("button", { name: "올리기" }));
    expect(await within(dialog).findByText(/먼저 계약 핵심정보를 정정했습니다/)).not.toBeNull();
    const [first, second] = await sent.fields();
    expect(first?.contractRevisionId).not.toEqual(["999"]);
    expect(second?.contractRevisionId).toEqual(first?.contractRevisionId);
  });

  it("한 요청에 담기는 파일은 그대로 보낸다", async () => {
    await submit(4_000_000);
    expect(await screen.findByText("문서 버전 1")).not.toBeNull();
    expect(uploadDocumentParts).not.toHaveBeenCalled();
  });

  it("20MB를 넘으면 보내지 않고, 나눠 올리기가 실패하면 제출하지 않고 알린다", async () => {
    const sent = recordRequests("POST", DOCUMENTS);
    const over = await submit(20 * 1024 * 1024 + 1);
    expect(
      await within(over.dialog).findByText("파일은 한 개에 20MB 이하여야 합니다."),
    ).not.toBeNull();
    expect(uploadDocumentParts).not.toHaveBeenCalled();
    cleanup();

    uploadDocumentParts.mockRejectedValue(
      new ApiError(404, { code: "LARGE_UPLOAD_UNAVAILABLE", message: "없음" }),
    );
    const { dialog } = await submit(5_000_000);
    expect(await within(dialog).findByText(/지금은 큰 파일을 올릴 수 없습니다/)).not.toBeNull();
    expect(sent.count()).toBe(0);
  });
});
